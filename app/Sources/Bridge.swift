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
        missionControl.dismiss(restoreFocus:false)
        statusTooltip.dismiss()
        turnPopover.dismiss()
        finishSplitAnimation()
        endPaneDrag()
        loadingAssets=nil
        let wasReady = webReady
        if !version.isEmpty { brokenUI=nil }
        uiRevision = version
        document = id()
        publication = 0
        fullUpdate = true
        supportsPatches = false
        dirtyPanes.removeAll()
        frameGuard = RevisionedFrame(generation:document,revision:String(geometry))
        webReady = false
        webApplied = false
        sendPending = false
        sending = nil
        if !wasReady { nativeFrames() }
        let control = web.configuration.userContentController
        control.removeAllUserScripts()
        control.addUserScript(WKUserScript(source:"window.gejuDocument = '\(document)'",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        #if GEJU_TEST
        control.addUserScript(WKUserScript(source:"window.gejuTest = true",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        #endif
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
        missionControl.dismiss(restoreFocus:false)
        statusTooltip.dismiss()
        turnPopover.dismiss()
        finishSplitAnimation()
        endPaneDrag()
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
            supportsPatches = body["patches"] as? Bool == true
            webReady = true
            web.isHidden = false
            schedule()
            return
        }
        guard webReady else { return }
        if action == "fault" {
            #if GEJU_TEST
            if let detail=body["detail"] as? String { print("WebKit fixture failure",detail) }
            #endif
            recover()
            return
        }
        if action == "memoryDraft" {
            guard let workspace = body["workspace"] as? String,
                  layout.spaces.contains(where:{ $0.key == workspace }),
                  let draft = body["draft"] as? JSON else { return }
            if !memoryDrafts.update(workspace,draft) {
                inform("This draft is too large to restore on reload. Copy it before editing Geju.")
            }
            return
        }
        if action == "compose" {
            if body["workspace"] as? String == current.key,
               let value=body["text"] as? String, value.utf8.count<=8192 {
                compositions[current.key] = value.isEmpty ? nil : value
            }
            return
        }
        if action == "tooltip" {
            if body["hide"] as? Bool == true || missionControl.isOpen {
                statusTooltip.dismiss()
                return
            }
            guard body["layout"] as? String == String(geometry) else { return }
            statusTooltip.show(body, in: stage.bounds)
            return
        }
        guard body["layout"] as? String == String(geometry) else { schedule(); return }
        if (action == "x" || action == "y"), supportsPatches {
            guard let key=body["target"] as? String, key == layout.active, mode == "terminal",
                  let p=panes[key], body["incarnation"] as? String == String(p.state.incarnation) else { schedule(); return }
        }
        if action == "activityPage" {
            guard mode == "chief", let workspace = body["workspace"] as? String, workspace == chiefScope,
                  let nonce = body["nonce"] as? String, nonce.utf8.count <= 128 else { return }
            let doc = document
            let query:JSON = ["type":"desktop","action":"activityPage","workspace":workspace,"cut":String(journal.seq),
                              "beforeAt":body["beforeAt"] as? String ?? "", "beforeID":body["beforeID"] as? String ?? ""]
            supervisor.call(query) { [weak self] value in
                guard let self,self.document == doc,self.mode == "chief",self.chiefScope == workspace else { return }
                var detail:JSON = ["workspace":workspace,"nonce":nonce,"activity":value["activity"] as? [JSON] ?? [],
                                   "more":value["more"] as? Bool ?? false]
                if let error=value["error"] as? String { detail["error"]=error }
                self.web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('geju-activity-page',{detail}))",
                    arguments:["detail":detail],in:nil,in:.page,completionHandler:nil)
            }
            return
        }
        if ["beginPaneDrag","previewPaneDrop","dropPane","cancelPaneDrag"].contains(action) {
            statusTooltip.dismiss()
            handlePaneDrag(action,body)
            return
        }
        if action == "trenchDrag" {
            let axis = body["axis"] as? String ?? ""
            let handleID = body["id"] as? String ?? ""
            if axis == "x" || axis == "y" {
                statusTooltip.dismiss()
                trenchOverlay.setDragging(id:handleID, axis:axis)
                window.setDragCursor(axis == "y" ? .resizeUpDown : .resizeLeftRight)
            } else {
                trenchOverlay.setDragging(id:"", axis:"")
                window.setDragCursor(nil)
            }
            return
        }
        if action == "frames" {
            let measured = body["compact"] as? Bool == true && visible.contains(layout.active) ? [layout.active] : visible
            let expected = Dictionary(uniqueKeysWithValues:measured.compactMap { key in panes[key].map { (key,$0.state.incarnation) } })
            guard let frames = PaneFrame.parse(body,visible:expected,in:stage.bounds,safeLeft:sidebarVisible ? 176 : 0),
                  frameGuard.accept(body) else { return }
            webApplied = true
            drag.update(body["titlebar"] as? [JSON] ?? [],width:stage.bounds.width)
            let handlesChanged = trenchOverlay.update(body["handles"] as? [JSON] ?? [], in:stage.bounds)
            apply(frames)
            if handlesChanged {
                for frame in frames {
                    if let view = panes[frame.key]?.view { window.invalidateCursorRects(for:view) }
                }
            }
            return
        }
        if let target = body["target"] as? String, let p = panes[target],
           body["incarnation"] as? String != String(p.state.incarnation) { schedule(); return }
        perform(action,body)
    }

    private func show(_ pane:Pane, _ visible:Bool) {
        let isActive = mode == "chief" ? (pane.key == chiefKey) : (pane.key == layout.active)
        pane.view.show(visible,dim:!isActive)
        if visible { queueTurnViewport(pane) }
        pane.updateCompletion(layout.completion)
    }
    func apply(_ frames:[PaneFrame]) {
        reconcileSplitAnimation(with:frames)
        let preparedSplit = preparePendingSplit(with:frames)
        let deferredParent = splitAnimation?.parentKey ?? preparedSplit?.parentKey
        let ids = Set(frames.map(\.key))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if let activeChild = splitAnimation?.childKey {
            panes[activeChild]?.view.layer?.setAffineTransform(.identity)
        }
        for p in panes.values where !ids.contains(p.key) && !p.view.isHidden { show(p,false) }
        for frame in frames {
            guard let p = panes[frame.key] else { continue }
            if frame.key != deferredParent, p.view.frame != frame.rect { p.view.frame = frame.rect }
            if p.view.terminal == nil && !p.closed && pendingStart[frame.key] == nil && !pendingBootstrap.contains(frame.key) { attach(p) }
            if pendingStart[frame.key] != nil && webApplied && !web.isHidden {
                // A human-launched agent starts only after React has mounted its strip.
                attach(p)
            }
            show(p,true)
        }
        startSplitAnimation(preparedSplit)
        CATransaction.commit()
        syncPets(frames:frames)
        if wantFocus { focusNative() }
    }
    func nativeFrames() {
        drag.update([["x":76.0,"end":Double(stage.bounds.width),"h":34.0]],width:stage.bounds.width)
        trenchOverlay.update([], in:stage.bounds)
        if mode == "chief" {
            guard !chiefFullManifold, let cp = chiefPane else { apply([]); return }
            let b = stage.bounds
            let w = max(240, (b.width - 8) * CGFloat(layout.resolvedChiefSplit))
            apply([PaneFrame(key:cp.key,rect:NSRect(x:4,y:36,width:w,height:max(1,b.height-40)))])
            return
        }
        guard mode == "terminal" else { apply([]); return }
        let b = stage.bounds
        let area = NSRect(x:4,y:36,width:max(1,b.width-8),height:max(1,b.height-40))
        let fallback = PaneFrame.fallback(current.tree,area)
        apply(fallback.count == visible.count ? fallback : [PaneFrame(key:layout.active,rect:area)])
    }
    func markLayout(focus:Bool = true,structural:Bool = true) {
        if mode == "terminal" || mode == "chief" {
            let visitTarget = (mode == "chief" && !chiefKey.isEmpty) ? chiefKey : layout.active
            history.visit(visitTarget)
        }
        if focus { wantFocus = true }
        if structural {
            statusTooltip.dismiss()
            turnPopover.dismiss()
            finishSplitAnimation()
            endPaneDrag(restore:false)
            geometry += 1
            frameGuard = RevisionedFrame(generation:document,revision:String(geometry))
        }
        persistence.write(layout)
        changed("layout",mode == "chief" ? chiefKey : layout.active)
        if !webReady { nativeFrames(); return }
        let active = Set(visible)
        for pane in panes.values where !pane.view.isHidden {
            show(pane,active.contains(pane.key))
        }
        if let anim = splitAnimation { anim.apply(progress:anim.progress,in:self) }
        if wantFocus { focusNative() }
        if activeTerminalPane == nil && !missionControl.isOpen { window.makeFirstResponder(web) }
    }

    private func workspaceMemoryKey(for w: Workspace, paneRoots: [String]) -> String {
        let activeRoot = panes[w.active]?.repoRoot ?? ""
        let homeRoot = homeRepoRoots[w.home] ?? ""
        let root = RepoIdentity.workspaceRepoRoot(homeRoot: homeRoot, activePaneRoot: activeRoot, paneRoots: paneRoots)
        return RepoIdentity.memoryKey(for: root)
    }

    func windowState(forCore:Bool = false) -> JSON {
        let windows:[JSON] = layout.spaces.map { w in
            let rows = layout.panesWithBeacons(in: w)
            let projections = rows.compactMap { row in
                panes[row.id]?.projection(alias:layout.names[row.id],beacon:row.beacon,forCore:forCore,forUI:!forCore)
            }
            let grant = inboxGrants[w.key]
            var space:JSON = ["id":w.key,"name":w.name,"active":w.active,"tree":w.tree.asJSON,"home":(!forCore || relayWorkspace==w.key) ? w.home : "",
                              "pinned":w.pinned,"cooperate":grant != nil,"cooperationId":grant?.policy ?? "","disclose":disclosures.contains(w.key),
                              "panes":projections]
            if !forCore { space["coordination"] = (grant?.mode ?? .off).rawValue }
            let memKey = workspaceMemoryKey(for:w, paneRoots:rows.compactMap { panes[$0.id]?.repoRoot })
            if !memKey.isEmpty { space["memoryKey"] = memKey }
            return space
        }
        var state:JSON = ["workspaces":windows,"current":current.key,"active":layout.active,
                          "epoch":journal.epoch,"seq":String(journal.seq),"layout":String(geometry)]
        if forCore {
            state["memoryWorkspace"] = effectiveMemoryWorkspace
            state["activityHead"] = String(activity.head)
            state["conditionalScreens"] = true
            state["compactBoard"] = mode != "chief"
            if mode == "chief" { state["chiefScope"] = chiefScope }
        } else {
            state["generation"] = document
            state["profile"] = profile.name
            if profile.dev, let devStatus { state["devStatus"] = devStatus.asJSON }
            state["paneMoves"] = true
            state["navigation"] = ["back":history.canGoBack,"forward":history.canGoForward]
            state["mode"] = mode
            if mode == "settings" || mode == "chief" {
                state["briefing"] = briefingState()
            }
            state["theme"] = layout.theme
            state["shortcutLabels"] = shortcutLabels
            state["completionColor"] = layout.completion.display
            state["petsEnabled"] = layout.resolvedPetsEnabled
            if mode == "settings" {
                state["settingsDestination"] = settingsDestination
                state["settingsVisit"] = String(settingsVisit)
                state["setup"] = agentSetup.projection(preferred:layout.resolvedChiefCli,
                                                        running:chiefPane?.closed == false)
                if !agentSetup.open {
                    state["completionPalette"] = CompletionColor.palette.map(\.display)
                    state["desktopNotifications"] = [
                        "enabled": layout.resolvedDesktopNotifications,
                        "sound": layout.resolvedDesktopNotificationSound,
                        "permission": notifications.permission
                    ]
                    state["agyIntegration"] = AgySetup.inspect().asJSON
                    let binaries = AgentBinaries(profile)
                    let installed = [Agent.codex, .claude, .agy, .gemini].filter { binaries?.executable($0) != nil }.map(\.rawValue)
                    var setup = state["setup"] as? JSON ?? [:]
                    setup["installed"] = installed
                    state["setup"] = setup
                    let available = installed.filter { $0 == "codex" || $0 == "agy" }
                    let target = layout.summaryTarget(available:available) ?? ""
                    var summaryState: JSON = [
                        "provider": layout.resolvedSummaryProvider,
                        "model": layout.model(for:target),
                        "available": available,
                        "target": target,
                        "disabled": ProcessInfo.processInfo.environment["GEJU_SUMMARY_DISABLE"] == "1"
                    ]
                    if let last = summarizer.latest, last.provider == target {
                        summaryState["activeProvider"] = last.provider
                        summaryState["activeModel"] = last.model
                        summaryState["failure"] = last.failure
                    }
                    state["summary"] = summaryState
                    let configURL = configFile.url
                    let homePrefix = NSHomeDirectory()
                    let displayConfigPath = configURL.path.hasPrefix(homePrefix + "/")
                        ? "~" + configURL.path.dropFirst(homePrefix.count)
                        : configURL.path
                    state["userConfig"] = configFile.projection(path: displayConfigPath)
                }
            }
            state["zoomed"] = zoomed
            state["sidebar"] = layout.sidebar
            state["sidebarVisible"] = sidebarVisible
            state["chief"] = chief
            state["composition"] = chief ? compositions[current.key] ?? "" : ""
            state["search"] = searchVisible
            state["controller"] = ["status":supervisor.phase.rawValue,"hint":supervisor.description,
                                   "gen":String(supervisor.generation),"startup":supervisor.startupMs]
            if mode == "chief" || !supportsPatches { state["board"] = board }
            else if mode == "settings", let inbox=board["inbox"] as? JSON { state["board"] = ["inbox":inbox] }
            else { state["board"] = JSON() }
            state["asking"] = provider.pending[current.key] != nil
            state["toolReview"] = toolGrants[current.key] != nil
            let spaces = mode == "chief" ? layout.spaces.filter { chiefScope.isEmpty || chiefScope == $0.key } : [current]
            state["reviews"] = spaces.flatMap { reviews($0.key,includeArguments:false) }
            state["relay"] = ["enabled":!relayWorkspace.isEmpty,"workspace":relayWorkspace,"running":relayRunning,"revision":String(relayRevision),
                              "control":relayControl,"port":profile.port,"push":supervisor.relay["push"] as? Bool == true]
            state["toast"] = toast
            state["toastID"] = toastID
            state["chiefDeck"] = [
                "cli": layout.resolvedChiefCli,
                "guardrail": layout.resolvedChiefGuardrail,
                "split": layout.resolvedChiefSplit,
                "fullManifold": chiefFullManifold,
                "scope": chiefScope,
                "memoryWorkspace": effectiveMemoryWorkspace,
                "pane": chiefPane?.projection(alias:"Chief",forCore:false,forUI:true) ?? NSNull(),
                "peek": chiefPeek.map { pk -> JSON in [
                    "surface": pk.surface,
                    "workspace": pk.workspace,
                    "title": pk.title,
                    "text": pk.text,
                    "at": pk.at
                ] } ?? NSNull(),
                "staged": chiefStaged.map { item -> JSON in [
                    "id": item.id,
                    "workspace": item.workspace,
                    "workspaceName": item.workspaceName,
                    "target": item.target,
                    "targetName": item.targetName,
                    "incarnation": String(item.incarnation),
                    "text": item.text,
                    "reason": item.reason,
                    "createdAt": item.createdAt,
                    "expiresAt": item.expiresAt
                ] }
            ]
        }
        return state
    }

    // At most one outstanding evaluation per document. Any layout or global
    // change upgrades the next publication to a full, self-contained snapshot.
    func schedule(pane key:String? = nil) {
        guard webReady, !stopping else { return }
        if let key, supportsPatches, mode == "terminal", key != chiefKey, panes[key] != nil {
            dirtyPanes.insert(key)
        } else {
            fullUpdate = true
        }
        guard !sendPending else { return }
        sendPending = true
        if sending == nil { enqueueFlush() }
    }

    private func enqueueFlush() {
        DispatchQueue.main.asyncAfter(deadline:.now()+0.012) { [weak self] in self?.flush() }
    }

    private func flush() {
        guard sendPending, !stopping, webReady, sending == nil else { return }
        sendPending = false
        let gen = document
        sending = gen
        let base = publication
        publication += 1
        let delta = supportsPatches && !fullUpdate && base > 0 && mode == "terminal"
        let keys = dirtyPanes
        dirtyPanes.removeAll(keepingCapacity:true)
        fullUpdate = false
        var value:JSON
        if delta {
            let updates = keys.compactMap { key in
                panes[key]?.projection(alias:layout.names[key],beacon:layout.beacon(for:key),forCore:false,forUI:true)
            }
            value = ["generation":gen,"epoch":journal.epoch,"base":String(base),"seq":String(journal.seq),
                     "layout":String(geometry),"panes":updates,"reviews":reviews(current.key,includeArguments:false)]
        } else {
            value = windowState()
            if base == 0 && !memoryDrafts.values.isEmpty { value["memoryDrafts"] = memoryDrafts.values }
        }
        value["publication"] = String(publication)
        let titlePrefix = mode == "chief" ? "Chief Command Deck" : (focused?.name ?? "")
        let nextTitle = titlePrefix + " — " + profile.name
        if window.title != nextTitle { window.title = nextTitle }
        let script = delta ? "return window.gejuPatch(snapshot)" : "window.gejuReceive(snapshot)"
        web.callAsyncJavaScript(script,arguments:["snapshot":value],in:nil,in:.page) { [weak self] result in
            guard let self, self.document == gen else { return }
            self.sending = nil
            switch result {
            case .failure where !delta: self.recover(); return
            case .failure: self.supportsPatches = false; self.fullUpdate = true; self.sendPending = true
            case .success(let accepted) where delta && accepted as? Bool != true:
                self.fullUpdate = true
                self.sendPending = true
            default: break
            }
            if self.sendPending { self.enqueueFlush() }
        }
    }
}
