import WebKit
import AppKit

extension Desktop:WKNavigationDelegate, WKScriptMessageHandler {
    var index:URL { profile.assets("ui",revision:uiRevision).appendingPathComponent("index.html") }

    // A CSS edit should not have to remount React or interrupt text composition.
    // Read the two immutable build fingerprints on a worker, never on the UI queue.
    func updateUI(_ version:String) {
        guard profile.dev, webApplied, webReady else { loadUI(version); return }
        let current = index.deletingLastPathComponent()
        let versionDir = profile.assets("ui",revision:version)
        let gen = document
        loadingAssets = version
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            var css:String?
            if let a=try? String(contentsOf:current.appendingPathComponent("runtime.txt"),encoding:.utf8),
               let b=try? String(contentsOf:versionDir.appendingPathComponent("runtime.txt"),encoding:.utf8),
               a.count==64, a==b {
                css=try? String(contentsOf:versionDir.appendingPathComponent("workspace.css"),encoding:.utf8)
            }
            let delta=css
            DispatchQueue.main.async { [weak self] in
                guard let self, self.loadingAssets==version, self.document==gen, !self.stopping else {return}
                guard let delta, !delta.isEmpty, self.webReady else {self.loadUI(version);return}
                self.web.callAsyncJavaScript("window.gejuStyle(css)",arguments:["css":delta],in:nil,in:.page) { [weak self] result in
                    guard let self,self.document==gen,self.loadingAssets==version else {return}
                    self.loadingAssets=nil
                    if case .failure = result {self.loadUI(version)}
                    else {self.uiRevision=version}
                }
            }
        }
    }

    func loadUI(_ version:String) {
        guard !stopping else { return }
        loadingAssets=nil
        let wasReady = webReady
        if !version.isEmpty { brokenUI=nil }
        uiRevision = version
        document = id()
        frameGuard = RevisionedFrame(generation:document,revision:String(geometry))
        webReady = false
        webApplied = false
        sendPending = false
        sending = nil
        if !wasReady { nativeFrames() }
        let control = web.configuration.userContentController
        control.removeAllUserScripts()
        control.addUserScript(WKUserScript(source:"window.gejuDocument = '\(document)'",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        web.loadFileURL(index,allowingReadAccessTo:index.deletingLastPathComponent())
        let expected = document
        DispatchQueue.main.asyncAfter(deadline:.now()+3) { [weak self] in
            guard let self, self.document == expected, !self.webApplied, !self.stopping else { return }
            self.recover()
        }
    }

    func webView(_ webView:WKWebView, decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        let exact = action.request.url?.standardizedFileURL == index.standardizedFileURL
        decisionHandler(exact && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) { recover() }

    func recover() {
        guard !stopping else { return }
        webReady = false
        webApplied = false
        document = id()
        web.isHidden = true
        mode = "terminal"
        chief = false
        searchVisible = false
        nativeFrames()
        focusNative()
        let t = mono()
        webFailures = webFailures.filter { t-$0 < 20_000_000_000 }
        webFailures.append(t)
        if profile.dev && !uiRevision.isEmpty && webFailures.count >= 2 {
            // A bad publish cannot keep the daily workspace in a reload loop.
            brokenUI = uiRevision
            uiRevision = ""
            inform("The latest interface failed. Using the bundled version until your next edit.")
        }
        if webFailures.count <= 3 {
            let expected = document
            DispatchQueue.main.asyncAfter(deadline:.now()+0.3) { [weak self] in
                guard let self, self.document == expected else { return }
                self.loadUI(self.uiRevision)
            }
        } else { window.title = "geju · Use Window → Reload Interface" }
    }

    func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) {
        guard !stopping, message.webView === web, message.frameInfo.isMainFrame, message.name == "geju",
              let body = message.body as? JSON, body["generation"] as? String == document,
              let action = body["action"] as? String else { return }
        if action == "hello" {
            webReady = true
            web.isHidden = false
            schedule()
            return
        }
        guard webReady else { return }
        if action == "fault" { recover(); return }
        if action == "compose" {
            if body["workspace"] as? String == current.key,
               let value=body["text"] as? String, value.utf8.count<=8192 {
                compositions[current.key] = value.isEmpty ? nil : value
            }
            return
        }
        guard body["layout"] as? String == String(geometry) else { schedule(); return }
        if action == "frames" {
            let measured = body["compact"] as? Bool == true && visible.contains(layout.active) ? [layout.active] : visible
            let expected = Dictionary(uniqueKeysWithValues:measured.compactMap { key in panes[key].map { (key,$0.state.incarnation) } })
            guard let frames = PaneFrame.parse(body,visible:expected,in:stage.bounds,safeLeft:sidebarVisible ? 176 : 0),
                  frameGuard.accept(body) else { return }
            webApplied = true
            drag.update(body["titlebar"] as? [JSON] ?? [],width:stage.bounds.width)
            apply(frames)
            return
        }
        if let target = body["target"] as? String, let p = panes[target],
           body["incarnation"] as? String != String(p.state.incarnation) { schedule(); return }
        perform(action,body)
    }

    func apply(_ frames:[PaneFrame]) {
        let ids = Set(frames.map(\.key))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for p in panes.values where !ids.contains(p.key) && !p.view.isHidden { p.view.show(false) }
        for frame in frames {
            guard let p = panes[frame.key] else { continue }
            if p.view.frame != frame.rect { p.view.frame = frame.rect }
            if pendingStart[frame.key] != nil && webApplied && !web.isHidden {
                // A human-launched agent starts only after React has mounted its strip.
                attach(p)
            }
            p.view.show(true,dim:p.key != layout.active)
        }
        CATransaction.commit()
        if wantFocus { focusNative() }
    }
    func nativeFrames() {
        drag.update([["x":76.0,"end":Double(stage.bounds.width),"h":34.0]],width:stage.bounds.width)
        guard mode == "terminal" else { apply([]); return }
        let b = stage.bounds
        let area = NSRect(x:4,y:36,width:max(1,b.width-8),height:max(1,b.height-40))
        let fallback = PaneFrame.fallback(current.tree,area)
        apply(fallback.count == visible.count ? fallback : [PaneFrame(key:layout.active,rect:area)])
    }
    func markLayout(focus:Bool = true,structural:Bool = true) {
        history.visit(layout.active)
        if focus { wantFocus = true }
        if structural {
            geometry += 1
            frameGuard = RevisionedFrame(generation:document,revision:String(geometry))
        }
        persistence.write(layout)
        changed("layout",layout.active)
        if !webReady { nativeFrames(); return }
        let active = Set(visible)
        for pane in panes.values where !pane.view.isHidden {
            pane.view.show(active.contains(pane.key),dim:pane.key != layout.active)
        }
        if wantFocus { focusNative() }
        if mode != "terminal" { window.makeFirstResponder(web) }
    }

    func windowState(forCore:Bool = false) -> JSON {
        let windows:[JSON] = layout.spaces.map { w in
            ["id":w.key,"name":w.name,"active":w.active,"tree":w.tree.asJSON,"home":(!forCore || relayWorkspace==w.key) ? w.home : "",
             "pinned":w.pinned,"cooperate":cooperate.contains(w.key),"cooperationId":cooperationIDs[w.key] ?? "","disclose":disclosures.contains(w.key),
             "panes":w.tree.all.compactMap { panes[$0]?.projection(alias:layout.names[$0],forCore:forCore) }]
        }
        var state:JSON = ["workspaces":windows,"current":current.key,"active":layout.active,
                          "epoch":journal.epoch,"seq":String(journal.seq),"layout":String(geometry)]
        if !forCore {
            state["generation"] = document
            state["profile"] = profile.name
            state["navigation"] = ["back":history.canGoBack,"forward":history.canGoForward]
            state["mode"] = mode
            state["theme"] = layout.theme
            state["zoomed"] = zoomed
            state["sidebar"] = layout.sidebar
            state["sidebarVisible"] = sidebarVisible
            state["chief"] = chief
            state["composition"] = chief ? compositions[current.key] ?? "" : ""
            state["search"] = searchVisible
            state["controller"] = ["status":supervisor.phase.rawValue,"hint":supervisor.description,
                                   "gen":String(supervisor.generation),"startup":supervisor.startupMs]
            state["board"] = board
            state["asking"] = provider.pending[current.key] != nil
            state["toolReview"] = toolGrants[current.key] != nil
            state["reviews"] = reviews(current.key,includeArguments:false)
            state["relay"] = ["enabled":!relayWorkspace.isEmpty,"workspace":relayWorkspace,"running":relayRunning,
                              "control":relayControl,"port":profile.port,"push":supervisor.relay["push"] as? Bool == true]
            state["toast"] = toast
            state["toastID"] = toastID
        }
        return state
    }

    // At most one outstanding evaluation per document. All intermediate title,
    // lifecycle and port changes are coalesced into the next current snapshot.
    func schedule() {
        guard webReady, !stopping, !sendPending else { return }
        sendPending = true
        if sending != nil { return }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.012) { [weak self] in self?.flush() }
    }

    private func flush() {
        guard sendPending else { return }
        sendPending = false
        guard !stopping, webReady, sending == nil else { return }
        let gen = document
        sending = gen
        let value = windowState()
        window.title = (focused?.name ?? "") + " — " + profile.name
        web.callAsyncJavaScript("window.gejuReceive(snapshot)",arguments:["snapshot":value],in:nil,in:.page) { [weak self] result in
            guard let self, self.document == gen else { return }
            self.sending = nil
            if case .failure = result {
                self.recover(); return
            }
            if self.sendPending { self.sendPending = false; self.schedule() }
        }
    }
}
