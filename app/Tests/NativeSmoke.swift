import AppKit
import WebKit
import GhosttyKit

// No listener, real user settings or live agents. The test controller uses pipes.
// Exercise the same NSView, rendering, HTML bridge and navigation as the app.
@main struct NativeSmoke {
    @MainActor static func wait(_ label:String,timeout:Int=3200,for condition:()->Bool) async throws {
        let deadline=mono()+UInt64(timeout)*1_000_000
        while !condition() {
            if mono()>deadline { throw HostError("Timeout: "+label) }
            try await Task.sleep(nanoseconds:10_000_000)
        }
    }

    @MainActor static func snap(_ d:Desktop,_ name:String) async throws {
        try await Task.sleep(nanoseconds:120_000_000)
        try await capture(d.web,name)
    }
    @MainActor static func capture(_ web:WKWebView,_ name:String,configuration:WKSnapshotConfiguration? = nil) async throws {
        let image=try await web.takeSnapshot(configuration:configuration)
        guard let tiff=image.tiffRepresentation, let bitmap=NSBitmapImageRep(data:tiff),
              let png=bitmap.representation(using:.png,properties:[:]) else { throw HostError("Snapshot failed") }
        let url=URL(fileURLWithPath:".build/screens/"+name+".png")
        try png.write(to:url)
    }

    @MainActor static func verify(_ d:Desktop) async throws {
        d.layout = Layout(home:d.profile.root.path)
        d.layout.spaces[0].name="Workspace"
        d.shellCommand="/bin/cat"
        d.window.ignoresMouseEvents=true
        d.window.alphaValue=0
        try d.profile.prepareShell()
        d.prepareWindow(saveFrame:false)
        d.window.setContentSize(NSSize(width:1272,height:810))
        d.window.orderFront(nil)
        let start=mono()
        d.loadUI("")
        try await wait("first React layout",timeout:8000) { d.webApplied && d.webReady }
        guard let first=d.focused, first.view.terminal != nil, !first.closed, first.view.frame.minX > 240 else {
            throw HostError("Missing terminal or invalid initial frame")
        }
        print("First native frame in \(Int((mono()-start)/1_000_000)) ms. Content \(Int(first.view.frame.width)) × \(Int(first.view.frame.height)).")
        try await wait("cat foreground") {
            guard let t=first.view.tty else {return false}
            return geju_job_member(geju_tty("/dev/"+t),first.view.foreground)>0
        }
        let pid=first.view.foreground
        let tty=first.view.tty
        let member=geju_job_member(geju_tty("/dev/"+(tty ?? "")),pid)
        let info = geju_peer(member)
        guard let tty, info.tty==geju_tty("/dev/"+tty),info.group == pid else {throw HostError("TTY identity mismatch")}
        first.view.typeText("Hello-Geju-001")
        try await wait("PTY echo") { first.view.readText()?.contains("Hello-Geju-001")==true }
        try await snap(d,"workspace")
        try await windowControls(d)
        try await railFixture(d)
        try await traces(d,first,member)
        for (index,action) in ["x","y","x"].enumerated() {
            // Make a nested first child. A right-leaning tree hides CSS inheritance bugs.
            if index == 1 { d.reveal(first.key) }
            d.perform(action)
            try await wait("split "+action){d.frameGuard.lastBatch>0 && d.visible.allSatisfy { d.panes[$0]?.view.isHidden==false }}
        }
        let stableIDs=d.layout.all
        guard stableIDs.count==4, d.panes.values.allSatisfy({$0.view.frame.width>=50}) else {throw HostError("Failed split layout")}
        try await wait("four ptys"){d.panes.values.allSatisfy{$0.view.foreground>1}}
        try await dividerGestures(d,first)
        let foregrounds=d.panes.mapValues{$0.view.foreground}
        let old=d.document
        let afterDrag = d.panes.mapValues { $0.view.frame }
        let t0=mono()
        d.loadUI("")
        first.view.typeText("-live-reload")
        try await wait("surviving reload"){d.webApplied && d.document != old}
        try await wait("divider positions after remount") { d.panes.mapValues { $0.view.frame } == afterDrag }
        try await wait("independent input"){first.view.readText()?.contains("live-reload")==true}
        print("4 real PTYs survived reload in \((mono()-t0)/1_000_000) ms.")
        d.webViewWebContentProcessDidTerminate(d.web)
        guard d.focused?.view.isHidden==false && !d.webReady else {throw HostError("No native fallback")}
        first.view.typeText("-recover")
        try await wait("WebKit recovery"){d.webApplied}
        try await wait("native fallback echo"){first.view.readText()?.contains("-recover")==true}
        guard foregrounds==d.panes.mapValues({$0.view.foreground}),first.view.foreground==pid,first.view.tty==tty else {
            throw HostError("Terminal relaunched during recovery")
        }
        let prior=first.state.inputRev
        first.view.setMarkedText("拼音",selectedRange:NSRange(location:2,length:0),replacementRange:NSRange(location:NSNotFound,length:0))
        guard first.view.hasMarkedText(),first.state.inputRev>prior else {throw HostError("IME invalidation")}
        first.view.unmarkText()
        d.perform("chief")
        try await wait("drawer geometry"){d.frameGuard.lastBatch>0}
        try await snap(d,"split-chief")
        d.perform("board")
        try await wait("board hides native views"){d.frameGuard.lastBatch>0 && d.panes.values.allSatisfy{$0.view.isHidden}}
        try await snap(d,"board")
        d.perform("settings")
        try await wait("settings"){d.frameGuard.lastBatch>0}
        try await snap(d,"settings")
        d.perform("terminal")
        try await wait("terminal restore"){d.frameGuard.lastBatch>0 && d.focused?.view.isHidden==false}
        d.window.setContentSize(NSSize(width:850,height:560))
        try await Task.sleep(nanoseconds:220_000_000)
        let margin=d.stage.bounds.width
        let shown=d.panes.values.filter { !$0.view.isHidden }
        guard shown.count==1,shown.first?.key==d.layout.active,shown.allSatisfy({$0.view.frame.maxX<=margin+1}) else {
            throw HostError("Narrow split overflow or missing compact mode")
        }
        try await snap(d,"narrow")
        d.window.setContentSize(NSSize(width:1472,height:810))
        if d.chief {d.perform("chief")}
        try await wait("splits reappear"){ d.panes.values.allSatisfy{!$0.view.isHidden} }
        try await loadCheck(d)
        guard d.supervisor.phase == .stopped,d.listener == nil else { throw HostError("Unexpected service") }
        print("Passed WebKit callback recovery, native input, marked text, board, settings, drawer and resize checks.")
        try await service(d)
        try await phone(d)
        try await launchSmoke(d)
    }
    static func main() {
        let app=NSApplication.shared
        app.setActivationPolicy(.prohibited)
        Task { @MainActor in
            var desktop:Desktop?
            do {
                let root=URL(fileURLWithPath:NSHomeDirectory())
                guard root.lastPathComponent.hasPrefix("native-smoke-") else {throw HostError("Refusing a real home directory")}
                let res=URL(fileURLWithPath:CommandLine.arguments[1])
                let d=Desktop(profile:Profile(testRoot:root,resources:res),runtime:try GhosttyRuntime(resources:res,loadUserSettings:false))
                desktop=d
                try await verify(d)
                d.shutdown()
                exit(0)
            } catch {
                print("Failed: \(error.localizedDescription)")
                if let d=desktop {print("Ready \(d.webReady), applied \(d.webApplied), failures \(d.webFailures.count), size \(d.web.frame.size)");d.shutdown()}
                exit(1)
            }
        }
        app.run()
    }
}

extension NativeSmoke {
    // Exercise the production worker → AppKit handoff. The peer PID comes
    // from a disposable PTY foreground job, never a real hook or agent.
    @MainActor static func send(_ d:Desktop,_ p:Pane,_ pid:pid_t,_ op:String,_ fields:JSON) async throws -> JSON {
        let body = fields.merging(["v":1,"op":op,"surface":p.key,"cap":p.cap]) { _,n in n }
        return try await withCheckedThrowingContinuation { result in
            let work=DispatchWorkItem {
                do { result.resume(returning:try d.handleSocket(body,pid:pid)) }
                catch { result.resume(throwing:error) }
            }
            DispatchQueue.global(qos:.userInitiated).async(execute:work)
        }
    }
    @MainActor static func traces(_ d:Desktop,_ p:Pane,_ pid:pid_t) async throws {
        let cases=try Case.all()
        guard cases.count==16 else { throw HostError("Missing traces") }
        var last=""
        for fixture in cases {
            let key=id()
            _=try await send(d,p,pid,"launch",["token":key,"agent":"agy"])
            let start=p.state.attention
            for (step,fields) in fixture.messages(key,conversation:id()) {
                _=try await send(d,p,pid,"hook",fields)
                if step=="a" && p.state.strip != .approve { throw HostError("Missing question") }
                if step=="y" && p.state.execution != .waiting { throw HostError("Lost child wait") }
            }
            let want=fixture.settled+(fixture.name.contains("ask") ? 1:0)
            guard p.state.pending.isEmpty,p.state.unread,p.state.execution == .idle,p.state.attention-start==want else {
                throw HostError("Unexpected host state after "+fixture.name)
            }
            if !last.isEmpty {
                do {
                    _=try await send(d,p,pid,"hook",["launch":last,"mode":"Stop","event":[:]])
                    throw HostError("Accepted old launch")
                } catch let e as LocalRejection where e.code=="stale_launch" {}
            }
            last=key
        }
        let key=id()
        let scope=d.current.key
        d.toolGrants[scope]=id()
        _=try await send(d,p,pid,"launch",["token":key,"agent":"claude"])
        _=try await send(d,p,pid,"hook",["launch":key,"mode":"UserPromptSubmit","event":["session_id":"example"]])
        let fields:JSON=["launch":key,"mode":"PermissionRequest","event":["tool_name":"Read","tool_use_id":"r1"],
                         "preview":ToolReview.preview(["file_path":"README.md"])!]
        let waiting=try await send(d,p,pid,"hook",fields)
        guard let review=p.review, waiting["waiting"] as? String==review.key else {throw HostError("Missing tool review")}
        let old=d.document
        d.loadUI("")
        try await wait("pending review during reload"){d.document != old && d.webApplied}
        guard p.review?.key==review.key && d.reviews(scope,includeArguments:true).count==1 else {throw HostError("Lost review")}
        var choice=review.display(includeArguments:false)
        choice["choice"]="deny"
        try d.respond(p,choice)
        let poll:JSON=["launch":key,"review":review.key]
        let result=try await send(d,p,pid,"decision",poll)
        guard result["choice"] as? String=="deny", p.state.pending.isEmpty else {throw HostError("No decision")}
        do {
            _=try await send(d,p,pid,"decision",poll)
            throw HostError("Duplicate decision")
        } catch let e as LocalRejection where e.code=="revoked" {}
        _=try await send(d,p,pid,"hook",fields)
        guard p.review != nil else {throw HostError("No second review")}
        p.view.onHuman()
        guard p.review==nil else { throw HostError("Human input failed to revoke review") }
        d.toolGrants[scope]=nil
        d.reclaim(p)
        print("Passed 16 host queue traces, old launch rejection, review through reload, one-use decision and human preemption.")
    }

    @MainActor static func loadCheck(_ d:Desktop) async throws {
        while d.panes.count < 20 {
            let count=d.panes.count
            d.perform("workspace")
            guard d.panes.count==count+1 else {throw HostError("Could not add terminal")}
        }
        try await wait("20 live shells",timeout:14000) {
            d.panes.values.allSatisfy { $0.view.foreground > 1 && $0.view.tty != nil } &&
              d.focused?.view.isHidden==false && d.frameGuard.lastBatch>0
        }
        let kept=d.panes.mapValues { $0.view.foreground }
        guard Set(d.panes.values.compactMap{$0.view.tty}).count==20 else {throw HostError("PTY reuse")}
        for (i,p) in d.panes.values.enumerated() { p.view.typeText("surface-\(i)-ok") }
        try await wait("all terminal echoes") {d.panes.values.allSatisfy{ $0.view.readText()?.contains("surface-")==true }}
        var redraw=[Double](),echo=[Double]()
        guard let focus=d.focused else {throw HostError("Missing active session")}
        for i in 0..<25 {
            let token=String(format:"%03dX",i)
            let t=mono()
            d.loadUI("")
            focus.view.typeText(token)
            while focus.view.readText()?.contains(token) != true {
                if mono()-t>3_000_000_000 { throw HostError("No local echo") }
                try await Task.sleep(nanoseconds:700_000)
            }
            echo.append(Double(mono()-t)/1e6)
            try await wait("React reattach") {d.webApplied}
            redraw.append(Double(mono()-t)/1e6)
            guard d.panes.mapValues({$0.view.foreground})==kept else {throw HostError("PTY lost")}
        }
        func distribution(_ a:[Double])->String {
            let x=a.sorted()
            return String(format:"median %.2f ms, p95 %.2f ms",x[x.count/2],x[Int(ceil(0.95*Double(x.count)))-1])
        }
        print("20 PTYs × 25 reloads. Echo observed during reload",distribution(echo),". Reload to layout",distribution(redraw))
    }
}

extension NativeSmoke {
    @MainActor static func service(_ d:Desktop) async throws {
        guard let focus=d.focused else {throw HostError("Missing active terminal")}
        let controller=d.supervisor, fixture=FixtureChannel(d)
        d.observeController()
        controller.fixture=fixture
        let directory=d.profile.root
        guard directory.lastPathComponent.hasPrefix("native-smoke-"),d.listener==nil else { throw HostError("Unsafe profile") }
        d.layout.spaces[d.layout.current].name="Launch checks"
        for p in d.panes.values {
            guard let tty=p.view.tty else {throw HostError("No tty")}
            let pid=geju_job_member(geju_tty("/dev/"+tty),p.view.foreground)
            let token=id()
            let mode=p.key==focus.key ? "claude" : "codex"
            _=try await send(d,p,pid,"launch",["token":token,"agent":mode])
            _=try await send(d,p,pid,"hook",["launch":token,"mode":"UserPromptSubmit","event":["session_id":p.key]])
        }
        focus.title="Check release notes"
        _=try await send(d,focus,focus.session.owner!.pid,"hook",["launch":focus.state.launch,
                     "mode":"PermissionRequest","event":["tool_name":"Review files","tool_use_id":"request"]])
        controller.start()
        let expectedCount=d.current.tree.all.count
        try await wait("first board",timeout:8000) {
            controller.phase == .ready && (d.board["tickets"] as? [JSON])?.count==expectedCount
        }
        var visited=Set<String>()
        for space in d.layout.spaces {
            d.reveal(space.active)
            try await wait("workspace projection",timeout:4000) {
                guard let rows = d.board["tickets"] as? [JSON] else {return false}
                return Set(rows.compactMap{$0["surface"] as? String}) == Set(space.tree.all) &&
                  rows.allSatisfy{$0["workspace"] as? String == space.key}
            }
            visited.formUnion(space.tree.all)
        }
        guard visited.count==20,d.focused===focus else {throw HostError("Incomplete workspace projections")}
        guard let old=fixture.previous else {throw HostError("No RPC")}
        let agents=d.panes.mapValues { $0.view.foreground }
        let request:JSON=["type":"desktop","action":"askChief","workspace":d.current.key,"nonce":id(),"text":"What needs me?"]
        let result:JSON=await withCheckedContinuation { result in
            controller.call(request) {result.resume(returning:$0)}
        }
        guard result["ok"] as? Bool == true else {throw HostError("Chief failed")}
        try await wait("Chief receipt"){(d.board["chat"] as? [JSON])?.count==2}
        if !d.chief {d.perform("chief")}
        d.perform("board")
        try await wait("active board layout"){d.frameGuard.lastBatch>0}
        try await snap(d,"active-board")
        try await hotEdits(d)
        d.perform("terminal")
        try await wait("visible session"){!focus.view.isHidden}
        var restarts=[Double]()
        for i in 0..<20 {
            let before=controller.generation
            let t=mono()
            controller.restart()
            let text=String(format:"-%02d",i)
            focus.view.typeText(text)
            try await wait("controller restart",timeout:4000) {controller.generation==before+1 && controller.phase == .ready}
            restarts.append(Double(mono()-t)/1e6)
            guard (d.board["chat"] as? [JSON])?.count==2,(d.board["tickets"] as? [JSON])?.count==expectedCount,
                  agents==d.panes.mapValues({$0.view.foreground}),!focus.state.pending.isEmpty else {
                throw HostError("Lost live state across reload")
            }
        }
        do {try controller.accept(old.0,pid:old.1);throw HostError("Accepted retired controller")}
        catch let error as LocalRejection where error.code=="fenced" {}
        let gen=controller.generation
        controller.endTestChild()
        try await wait("automatic restart",timeout:6500){controller.generation>gen && controller.phase == .ready}
        guard agents==d.panes.mapValues({$0.view.foreground}),d.listener==nil,
              (d.board["chat"] as? [JSON])?.count==2 else { throw HostError("State after supervisor recovery") }
        let ms=restarts.sorted()
        print(String(format:"20 supervised warm handovers with SQLite and inherited pipes, median %.2f ms, p95 %.2f ms.",ms[9],ms[18]))
        print("Passed child exit recovery, stale controller fencing, durable Chief chat and 20 agent tickets.")
    }
}

extension NativeSmoke {
    @MainActor static func hotEdits(_ d:Desktop) async throws {
        let parent=d.profile.live!, folder=parent.appendingPathComponent("ui")
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        let marker=parent.appendingPathComponent("ui.txt")
        let original=d.profile.resources.appendingPathComponent("ui")
        let gen=d.document
        let ws=d.current.key
        let draft="Keep this draft 格局"
        let entered=try await d.web.evaluateJavaScript("""
        (()=>{
          const el=document.querySelector('.chief textarea')
          if(!el)return false
          el.focus()
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Keep this draft 格局')
          el.dispatchEvent(new Event('input',{bubbles:true}))
          const row=document.querySelector('.strip.current').getBoundingClientRect()
          const panel=document.querySelector('.spaces').getBoundingClientRect()
          return row.top >= panel.top-1 && row.bottom <= panel.bottom+1
        })()
        """)
        guard entered as? Bool==true else {throw HostError("Current strip scrolled away")}
        try await wait("draft retained by native window"){d.compositions[ws]==draft}
        let style=folder.appendingPathComponent("fixtureCSS")
        try FileManager.default.copyItem(at:original,to:style)
        let css=style.appendingPathComponent("workspace.css")
        let text=try String(contentsOf:css,encoding:.utf8)+"\n:root {--tested:1;}\n"
        try text.write(to:css,atomically:true,encoding:.utf8)
        let alt=folder.appendingPathComponent("fixtureAlt")
        try FileManager.default.copyItem(at:original,to:alt)
        try (text+":root {--tested:2;}").write(to:alt.appendingPathComponent("workspace.css"),atomically:true,encoding:.utf8)
        d.monitorAssets()
        guard d.liveSource != nil else {throw HostError("No local file watch")}
        var times=[Double]()
        for index in 0..<20 {
            let name = index.isMultiple(of:2) ? "fixtureAlt" : "fixtureCSS"
            let expected = index.isMultiple(of:2) ? "2:" : "1:"
            let start=mono()
            try name.write(to:marker,atomically:true,encoding:.utf8)
            while d.uiRevision != name {
                if mono()-start>2_000_000_000 {throw HostError("Missed CSS rename")}
                try await Task.sleep(nanoseconds:700_000)
            }
            let result=try await d.web.evaluateJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--tested').trim()+':'+document.activeElement.value")
            times.append(Double(mono()-start)/1e6)
            guard d.document==gen,result as? String==expected+draft else {throw HostError("CSS applied out of order")}
        }
        times.sort()
        print(String(format:"20 marker renames to computed WebKit style, median %.2f ms, p95 %.2f ms.",times[9],times[18]))
        let js=folder.appendingPathComponent("fixtureJS")
        try FileManager.default.copyItem(at:original,to:js)
        try String(repeating:"0",count:64).write(to:js.appendingPathComponent("runtime.txt"),atomically:true,encoding:.utf8)
        try "fixtureJS".write(to:marker,atomically:true,encoding:.utf8)
        try await wait("JS swap"){d.webApplied && d.document != gen && d.uiRevision=="fixtureJS"}
        let restored=try await d.web.evaluateJavaScript("document.querySelector('.chief textarea').value")
        guard restored as? String==draft else {throw HostError("Lost draft on remount")}
        print("Passed marker-based CSS edit without remount, JS remount with draft restoration, and active strip visibility.")
    }
}

extension NativeSmoke {
    @MainActor static func launchSmoke(_ d:Desktop) async throws {
        // A fresh home, a single inert stand-in on PATH and explicit zsh.
        // If startup files fail to load, no agent is launched.
        let root=d.profile.root
        let folder=root.appendingPathComponent("bin")
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        let fake=folder.appendingPathComponent("codex")
        let script="""
        #!/bin/sh
        [ -z "$GEJU_CAP" ] || exit 98
        [ -z "$GEJU_START_AGENT" ] || exit 99
        printf 'ready-%s\\n' "$GEJU_SURFACE"
        """
        try script.write(to:fake,atomically:true,encoding:.utf8)
        guard chmod(fake.path,0o700)==0 else { throw HostError("No fixture") }
        // macOS login may set HOME to the account home even when the parent
        // was launched with a fixture HOME. ZDOTDIR already points at our fixture.
        try "export HOME=\"$_geju_original_rc\"\n".write(to:root.appendingPathComponent(".zshenv"),atomically:true,encoding:.utf8)
        let rc="""
        export PATH="$_geju_original_rc/bin:/usr/bin:/bin"
        PROMPT='local-shell> '
        """
        try rc.write(to:root.appendingPathComponent(".zshrc"),atomically:true,encoding:.utf8)
        d.shellCommand="/bin/zsh -i"
        d.create("workspace",path:root.path,launch:.codex)
        guard let p=d.focused, p.view.terminal==nil, d.pendingStart[p.key] != nil else {
            throw HostError("Agent attached before first render")
        }
        try await wait("scoped startup in zsh",timeout:5500) {
            if let text=p.view.readText(), text.contains("local-shell>") {
                return text.contains("ready-"+String(p.key.prefix(5)))
            }
            return false
        }
        guard !p.view.isHidden, d.pendingStart[p.key]==nil else {throw HostError("Invisible session")}
        print("Passed real zsh in Ghostty, visible-before-launch barrier and disposable CLI execution.")
    }

    @MainActor static func phone(_ d:Desktop) async throws {
        let cfg=WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        let web=WKWebView(frame:NSRect(x:0,y:0,width:390,height:844),configuration:cfg)
        d.stage.addSubview(web)
        defer { web.stopLoading();web.removeFromSuperview() }
        let file=URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent(".build/check/phone.html")
        web.loadFileURL(file,allowingReadAccessTo:file)
        try await wait("PWA fixture"){ !web.isLoading && web.url != nil }
        try await Task.sleep(nanoseconds:300_000_000)
        func js(_ command:String) async throws -> String {
            let value=try await web.evaluateJavaScript("String(window.failure || ("+command+"))")
            return value as? String ?? "?"
        }
        func require(_ condition:String) async throws {
            let v=try await js(condition)
            if v != "true" { throw HostError("Phone check failed ("+condition+"): "+v) }
        }
        try await require("!!window.loaded")
        try await require("document.getElementById('attention-section').innerText.includes('geju')")
        try await capture(web,"phone-home")
        _=try await js("document.getElementById('geju-board-btn').click()")
        try await require("document.getElementById('geju-content').innerText.includes('Check release notes')")
        try await capture(web,"phone-board")
        _=try await js("document.querySelector('[data-geju=chief]').click()")
        try await require("document.getElementById('geju-content').innerText.includes('What needs me?')")
        _=try await js("document.querySelector('[data-geju=review]').click()")
        try await require("document.getElementById('geju-content').innerText.includes('package.json')")
        try await capture(web,"phone-review")
        _=try await js("document.getElementById('geju-close').click()")
        _=try await js("window.demoScreen()")
        try await Task.sleep(nanoseconds:150_000_000)
        try await require("document.getElementById('terminal-output').innerText.includes('Ready for review')")
        try await require("window.demoReady()")
        try await capture(web,"phone-screen")
        _=try await js("window.demoNextScreen()")
        try await require("!window.demoReady() && document.querySelector('#composer-form textarea').disabled")
        _=try await js("window.demoLock()")
        try await require("!document.getElementById('auth-overlay').classList.contains('hidden')")
        try await require("document.getElementById('terminal-output').textContent===''")
        print("Passed offline WebKit PWA roster, board, Chief, tool preview, screen, lock and content clearing.")
    }
}
