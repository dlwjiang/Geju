import AppKit
import WebKit
import GhosttyKit

final class StageView:NSView {
    override var isFlipped:Bool { true }
}

final class DragRegion:NSView {
    // Coordinates come from the same accepted WebKit layout as the terminals.
    // Pass everything outside empty title-bar spans straight through to WebKit.
    private(set) var regions = [NSRect]()
    override var isFlipped:Bool { true }
    override func acceptsFirstMouse(for event:NSEvent?) -> Bool { true }

    func update(_ spans:[JSON], width:CGFloat) {
        frame = NSRect(x:0,y:0,width:width,height:48)
        regions = spans.prefix(48).compactMap { span in
            guard let left = span["x"] as? Double, let right = span["end"] as? Double,
                  let height = span["h"] as? Double, left.isFinite, right.isFinite,
                  left >= 76, right <= width+1, right > left, (1...48).contains(height) else { return nil }
            return NSRect(x:left,y:0,width:right-left,height:height)
        }
        isHidden = regions.isEmpty
    }
    override func hitTest(_ point:NSPoint) -> NSView? {
        guard !isHidden, let superview, frame.width == superview.bounds.width else { return nil }
        let local = convert(point,from:superview)
        return regions.contains(where: { $0.contains(local) }) ? self : nil
    }
    override func mouseDown(with event:NSEvent) {
        if event.clickCount == 2 { window?.zoom(nil) } else { window?.performDrag(with:event) }
    }
}

final class Pane {
    let key:String
    let cap = id()+id()
    let view:GhosttyNSView
    let created = nowMs()
    var directory:String
    var branch = ""
    var title = ""
    var notice = ""
    var session = Session()
    var shell:Int32 = 0
    var closed = false
    var lastRemote:UInt64 = 0
    var remote:RemotePermit?
    var review:ToolReview?
    var state:SurfaceState { session.state }
    var activeOwner:Bool {
        guard let o = session.owner, let tty = view.tty else { return false }
        let info = geju_peer(o.pid)
        return info.birth == o.birth && info.birth > 0 && info.group == o.group &&
            info.foreground == o.group && view.foreground == o.group && info.tty == geju_tty("/dev/"+tty)
    }
    var name:String {
        if !session.title.isEmpty { return session.title }
        if !title.isEmpty && title != "zsh" && title != "bash" { return title }
        if state.adapter != .shell { return state.adapter.rawValue }
        return (directory as NSString).lastPathComponent
    }
    init(key:String, runtime:GhosttyRuntime, directory:String) {
        self.key = key
        self.directory = directory
        view = GhosttyNSView(runtime:runtime,surfaceID:key)
    }
    func projection(alias:String?, forCore:Bool) -> JSON {
        var p = state.presentation()
        p["id"] = key
        p["title"] = alias ?? name
        if !forCore { p["terminalTitle"] = title }
        p["alias"] = alias ?? ""
        p["cwd"] = forCore ? "" : directory
        p["branch"] = branch
        p["notice"] = notice
        p["created"] = created
        p["resumable"] = state.adapter == .shell ? session.bookmark?.agent.rawValue ?? "" : ""
        if forCore {
            p["conversation"] = state.conversation
            p["turn"] = state.activeTurn
            p["foreground"] = activeOwner
            p["input"] = String(state.inputRev)
            let grid = view.grid
            p["cols"] = grid.0
            p["rows"] = grid.1
        }
        return p
    }
}

final class Desktop:NSObject, NSWindowDelegate {
    let profile:Profile
    let runtime:GhosttyRuntime
    let persistence:LayoutPersistence
    let window:NSWindow
    let stage = StageView()
    let drag = DragRegion()
    let web:WKWebView
    var layout:Layout
    lazy var history = FocusHistory(layout.active)
    var panes:[String:Pane] = [:]
    var journal = Journal()
    let supervisor:Supervisor
    var listener:LocalListener?
    var poll:Timer?
    var probeTimer:Timer?
    var liveSource:DispatchSourceFileSystemObject?
    let liveReader = DispatchQueue(label:"geju.live",qos:.userInitiated)
    var uiRevision = ""
    var loadingAssets:String?
    var brokenUI:String?
    var compositions:[String:String] = [:]
    var document = ""
    var frameGuard = RevisionedFrame(generation:"",revision:"0")
    var geometry:UInt64 = 1
    var webReady = false
    var webApplied = false
    var sendPending = false
    var sending:String?
    var wantFocus = true
    var applyingFocus = false
    var pendingStart:[String:(Agent,String)] = [:]
    var zoomed = false
    var relayBase = ""
    var webFailures:[UInt64] = []
    var board:JSON = [:]
    var relayRunning = false
    var relayWorkspace = ""
    var relayToken = ""
    var relayControl = false
    var cooperate = Set<String>()
    var cooperationIDs = [String:String]()
    var disclosures = Set<String>()
    var toolGrants = [String:String]()
    let provider = Provider()
    var toast = ""
    var toastID = ""
    var mode = "terminal"
    var chief = false
    var sidebarVisible = true
    var searchVisible = false
    var stopping = false
    var probing = false
    var recent:[(String,String)] = []
    let disk = DispatchQueue(label:"geju.probe",qos:.utility)
    var current: Workspace { layout.spaces[layout.current] }
    var focused: Pane? { panes[layout.active] }
    var visible:[String] { mode == "terminal" ? (zoomed ? [layout.active] : layout.visible) : [] }

    init(profile:Profile,runtime:GhosttyRuntime) {
        self.profile = profile
        self.runtime = runtime
        persistence = LayoutPersistence(profile.file)
        layout = Layout.restore(from:profile.file,home:NSHomeDirectory())
        supervisor = Supervisor(profile,epoch:journal.epoch)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = .all
        config.suppressesIncrementalRendering = false
        web = WKWebView(frame:.zero,configuration:config)
        let available = NSScreen.main?.visibleFrame.size ?? NSSize(width:1440,height:900)
        window = NSWindow(contentRect:NSRect(x:0,y:0,width:min(1440,available.width*0.92),height:min(930,available.height*0.91)),
                          styleMask:[.titled,.closable,.miniaturizable,.resizable,.fullSizeContentView],
                          backing:.buffered,defer:false)
        super.init()
    }

    func start() throws {
        listener = try LocalListener(url:profile.socket) { [weak self] body,pid in
            guard let self else { throw LocalRejection("closed") }
            return try self.handleSocket(body,pid:pid)
        }
        try profile.prepareShell()
        observeController()
        prepareWindow(saveFrame:true)
        supervisor.start()
        loadUI(profile.revision("ui"))
        monitorAssets()
        window.makeKeyAndOrderFront(nil)
        focusNative()
        poll = Timer.scheduledTimer(withTimeInterval:profile.dev ? 0.45 : 1,repeats:true) { [weak self] _ in self?.tick() }
        probeTimer = Timer.scheduledTimer(withTimeInterval:3,repeats:true) { [weak self] _ in self?.probe() }
        probe()
    }

    func observeController() {
        supervisor.onChange = { [weak self] in
            guard let self, !self.stopping else { return }
            if self.supervisor.phase != .ready {
                self.relayRunning = false
                for p in self.panes.values {
                    p.session.gate.cancel()
                    p.remote = nil
                }
            }
            self.schedule()
        }
    }

    func prepareWindow(saveFrame:Bool) {
        history = FocusHistory(layout.active)
        window.delegate = self
        window.minSize = NSSize(width:820,height:480)
        window.isReleasedWhenClosed = false
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.title = profile.name
        window.tabbingMode = .disallowed
        window.acceptsMouseMovedEvents = true
        window.backgroundColor = NSColor(srgbRed:0.065,green:0.059,blue:0.055,alpha:1)
        window.appearance = NSAppearance(named:.darkAqua)
        window.contentView = stage
        window.center()
        if saveFrame { window.setFrameAutosaveName(profile.name+" main") }
        web.frame = stage.bounds
        web.autoresizingMask = [.width,.height]
        web.navigationDelegate = self
        web.allowsMagnification = false
        web.underPageBackgroundColor = window.backgroundColor
        web.configuration.userContentController.add(self,name:"geju")
        if #available(macOS 13.3,*), profile.dev { web.isInspectable = true }
        stage.addSubview(web)
        stage.addSubview(drag)
        mount()
        nativeFrames()
    }

    func mount() {
        for w in layout.spaces {
            for key in w.tree.all where panes[key] == nil {
                let path = layout.directories[key] ?? w.home
                let cwd = Self.acceptable(path) ? path : NSHomeDirectory()
                let pane = Pane(key:key,runtime:runtime,directory:cwd)
                pane.session = Session(restoring:layout.bookmarks?[key])
                let view = pane.view
                view.receive = { [weak self] in self?.terminal(key,$0) }
                view.onFocus = { [weak self] in self?.activated(key) }
                view.onHuman = { [weak self, weak pane] in
                    guard let self, let pane else { return }
                    pane.session.human()
                    pane.remote = nil
                    if pane.review != nil {
                        pane.review = nil
                        self.changed("preempt",key)
                    }
                    if !self.applyingFocus && !pane.view.isHidden { self.acknowledge(pane,pane.state.attention) }
                }
                stage.addSubview(view, positioned:.above,relativeTo:web)
                view.show(false)
                panes[key] = pane
                if pendingStart[key] == nil { attach(pane) }
            }
        }
    }

    var shellCommand:String?
    func attach(_ p:Pane) {
        var values = profile.environment(p.key,cap:p.cap)
        if let (agent,resume) = pendingStart.removeValue(forKey:p.key) {
            values["GEJU_START_AGENT"] = agent.rawValue
            if !resume.isEmpty { values["GEJU_START_RESUME"] = resume }
        }
        do { try p.view.attach(directory:p.directory,environment:values,command:shellCommand) }
        catch { p.closed = true; p.notice = error.localizedDescription; p.session.note(); inform(p.notice) }
    }

    static func acceptable(_ path:String) -> Bool {
        path.hasPrefix("/") && path.utf8.count < 4096 && !path.utf8.contains(0)
    }

    func tick() {
        guard !stopping else { return }
        supervisor.tick()
        for p in panes.values where !p.closed {
            if let o = p.session.owner {
                if !o.matches(Probe.origin(o.pid)) { reclaim(p) }
                else if !p.activeOwner && !p.state.stale {
                    p.session.suspend()
                    changed("suspend",p.key)
                }
            } else {
                let fg = p.view.foreground
                if fg > 1 && fg != p.shell, let tty = p.view.tty {
                    let member = geju_job_member(geju_tty("/dev/"+tty),fg)
                    let detected = Probe.detect(member)
                    if detected != .shell && member > 1 {
                        try? p.session.begin(detected,token:id(),from:Probe.origin(member),directory:p.directory,at:nowMs())
                        changed("bind",p.key)
                    }
                }
            }
            if let review=p.review, !valid(review,p) {
                p.review=nil
                changed("review_expired",p.key)
            }
            p.view.context.output.expire()
        }
    }

    func probe() {
        guard !stopping && !probing else { return }
        // Also recover a marker missed during an editor's directory rename.
        if profile.live != nil { monitorAssets() }
        probing = true
        let probes = panes.values.map { Probe(id:$0.key,directory:$0.directory,tty:$0.view.tty ?? "") }
        disk.async { [weak self] in
            var branches:[String:String] = [:]
            let result = probes.map { q -> (Probe,String,[Int]) in
                if branches[q.directory] == nil { branches[q.directory] = Probe.git(q.directory) }
                return (q,branches[q.directory] ?? "",q.ports())
            }
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.probing = false
                for (q,branch,ports) in result {
                    guard let p = self.panes[q.id], p.directory == q.directory, p.view.tty == q.tty else { continue }
                    if p.session.refresh(ports,at:nowMs()) || p.branch != branch {
                        p.branch = branch
                        self.changed("metadata",p.key)
                    }
                }
            }
        }
    }

    func reclaim(_ p:Pane) {
        guard p.session.owner != nil else { return }
        p.session.end(at:nowMs())
        p.title = ""
        p.notice = ""
        changed("reclaim",p.key)
    }
    func directory(_ pane:Pane,_ path:String) {
        guard Self.acceptable(path), path != pane.directory else { return }
        pane.directory = path
        pane.branch = ""
        layout.directories[pane.key] = path
        persistence.write(layout)
        changed("directory",pane.key)
        probe()
    }
    func terminal(_ key:String,_ event:TerminalEvent) {
        guard let p = panes[key], !stopping else { return }
        switch event {
        case let .title(s):
            if p.title != s { p.title = s; changed("title",key) }
        case let .directory(path): directory(p,path)
        case .bell, .message:
            if case let .message(title) = event { p.notice = title }
            p.session.note()
            changed("attention",key)
            if !NSApp.isActive { NSApp.requestUserAttention(.informationalRequest) }
        case let .close(alive):
            if alive { closePane(key) }
            else if layout.all.count > 1 { removePane(key) }
            else if !p.closed {
                p.closed = true
                reclaim(p)
                p.notice = "Shell exited. Open a new workspace with ⌘N."
                p.session.note()
                changed("exit",key)
                inform(p.notice)
            }
        case let .command(cmd):
            if key == layout.active { perform(cmd) }
        }
    }

    func changed(_ kind:String,_ key:String = "") {
        if let p=panes[key] {
            if let review=p.review, !valid(review,p) { p.review=nil }
            if ["bind","observation","reclaim"].contains(kind), layout.remember(p.session.bookmark,for:key) {
                persistence.write(layout)
            }
        }
        journal.record(kind,surface:key)
        supervisor.invalidate()
        schedule()
    }
    func inform(_ message:String) {
        let event = id()
        toast = clean(message,limit:200)
        toastID = event
        schedule()
        DispatchQueue.main.asyncAfter(deadline:.now()+4.5) { [weak self] in
            if let self, self.toastID == event { self.toast = ""; self.schedule() }
        }
    }
    func activated(_ key:String) {
        guard visible.contains(key), let p = panes[key] else { return }
        if layout.active != key {
            layout.select(key)
            markLayout(focus:false,structural:false)
        }
        if !applyingFocus { acknowledge(p,p.state.attention) }
    }
    func acknowledge(_ p:Pane,_ target:UInt64) {
        guard p.state.unread, target > p.state.acked else { return }
        p.session.ack(target)
        if !p.state.unread { p.notice = "" }
        changed("ack",p.key)
    }
    func focusNative() {
        guard mode == "terminal", let p = focused, !p.view.isHidden, !p.closed else { return }
        wantFocus = false
        if window.firstResponder !== p.view {
            applyingFocus = true
            window.makeFirstResponder(p.view)
            applyingFocus = false
        }
    }

    func windowDidBecomeKey(_ notification:Notification) {
        if wantFocus { focusNative() }
    }
    func windowDidResize(_ notification:Notification) {
        if !webReady { nativeFrames() }
    }
    func windowDidChangeBackingProperties(_ notification:Notification) {
        panes.values.forEach { $0.view.updateScale() }
    }
    func windowShouldClose(_ sender:NSWindow) -> Bool { NSApp.terminate(nil); return false }
    func shutdown() {
        guard !stopping else { return }
        stopping = true
        listener?.stop()
        liveSource?.cancel()
        liveSource = nil
        poll?.invalidate()
        probeTimer?.invalidate()
        provider.revoke()
        supervisor.shutdown()
        persistence.write(layout,final:true)
        web.configuration.userContentController.removeScriptMessageHandler(forName:"geju")
        web.navigationDelegate = nil
        for pane in panes.values { pane.view.shutdown() }
        panes.removeAll()
        runtime.stop()
    }
}
