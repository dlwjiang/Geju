import AppKit
import WebKit
import GhosttyKit

final class StageView:NSView {
    override var isFlipped:Bool { true }
    weak var webView:NSView?
    weak var trenchOverlay:TrenchOverlay?

    override func hitTest(_ point:NSPoint) -> NSView? {
        let local = superview != nil ? convert(point, from:superview) : point
        if let overlay = trenchOverlay, !overlay.isHidden, overlay.handle(at:local) != nil {
            for sub in subviews.reversed() {
                if sub === overlay { break }
                if let hit = sub.hitTest(local) { return hit }
            }
            if let web = webView, let hit = web.hitTest(local) { return hit }
        }
        return super.hitTest(point)
    }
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

struct SpawnCreator: Equatable {
    let surface: String
    let incarnation: UInt64
}

struct SpawnBootstrap {
    let creator: SpawnCreator
    let initialInputRev: UInt64
    let expiresAt: UInt64
    var used: Bool = false
}

final class Pane {
    let key:String
    let cap = id()+id()
    let view:GhosttyNSView
    let created = nowMs()
    var directory:String
    var branch = ""
    var repoRoot = ""
    var title = ""
    var notice = ""
    var session = Session()
    var inboxWake = InboxWake()
    var shell:Int32 = 0
    var closed = false
    var lastRemote:UInt64 = 0
    var lastCodexFooterOffset:UInt64 = 0
    var summaryTicket:UInt64 = 0
    var focusedTurn:Int?
    let turnMap = PaneTurnMap()
    var remote:RemotePermit?
    var review:ToolReview?
    var spawnedBy:SpawnCreator?
    var spawnBootstrap:SpawnBootstrap?
    var agentSpawned = false
    var state:SurfaceState { session.state }
    var canReceiveDraft:Bool {
        !closed && state.idleWithoutWorkers && activeOwner && state.recent(at:nowMs()) &&
        mono() >= state.lastHuman + 1_500_000_000 && !view.hasMarkedText() && view.hasEmptyPrompt
    }
    private(set) var completionRing:CompletionRing?
    private var shownAttention:UInt64 = 0
    var activeOwner:Bool {
        guard let o = session.owner, let tty = view.tty else { return false }
        let info = geju_peer(o.pid)
        return info.birth == o.birth && info.birth > 0 && info.group == o.group &&
            info.foreground == o.group && view.foreground == o.group && info.tty == geju_tty("/dev/"+tty)
    }
    var name:String {
        if !session.aiTitle.isEmpty { return session.aiTitle }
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
    // Ghostty sits above WebKit and dims inactive surfaces. A sibling above
    // just this surface stays bright and never changes the terminal grid.
    func updateCompletion(_ preferred:CompletionColor) {
        let reason = state.attentionReason
        guard !view.isHidden, state.unread, let reason, reason != .activity, let stage = view.superview else {
            completionRing?.removeFromSuperview()
            completionRing = nil
            return
        }
        let color:CompletionColor
        switch reason {
        case .input: color = CompletionColor("coral") ?? preferred
        case .manual: color = CompletionColor("blue") ?? preferred
        case .result: color = preferred
        case .activity: return
        }
        if completionRing?.color != color {
            completionRing?.removeFromSuperview()
            let ring = CompletionRing(frame:view.frame, color:color)
            stage.addSubview(ring, positioned:.above, relativeTo:view)
            completionRing = ring
        }
        completionRing?.fit(view.frame)
        // Geometry, focus changes, WebKit reloads and returning from Settings
        // can all present the same result again. Animate each result once.
        if shownAttention != state.attention {
            shownAttention = state.attention
            if reason == .result { completionRing?.arrive() }
        }
    }
    func shutdown() {
        completionRing?.removeFromSuperview()
        completionRing = nil
        view.shutdown()
    }
    func projection(alias:String?, beacon:PaneBeacon? = nil, forCore:Bool, forUI:Bool = false) -> JSON {
        var p = state.presentation()
        p["id"] = key
        p["title"] = alias ?? name
        if !forCore {
            p["terminalTitle"] = title
            if !session.aiTitle.isEmpty { p["sessionTitle"] = session.aiTitle }
            else if !session.title.isEmpty { p["sessionTitle"] = session.title }
            if !session.latestSummary.isEmpty { p["latestSummary"] = session.latestSummary }
            if !session.latestBrief.isEmpty { p["latestBrief"] = session.latestBrief }
            if !state.conversation.isEmpty { p["conversation"] = state.conversation }
            if forUI, let notice = inboxWake.notice, notice.incarnation == state.incarnation,
               let latest = notice.tasks.last, notice.expires > nowMs() {
                p["inbox"] = ["count":notice.tasks.count, "latest":latest, "sender":notice.sender,
                              "connected":inboxWake.connectedAt > 0, "checking":inboxWake.checking]
            }
            let turns = forUI ? session.turns : session.turns.filter { !$0.restored }
            if !turns.isEmpty {
                p["turns"] = turns.map { turn in
                    var item = turn.projection()
                    if let row = turnMap.rows[turn.index] { item["row"] = row }
                    return item
                }
                if let viewport = turnMap.viewport { p["viewport"] = viewport.projection }
                if let focusedTurn, forUI || turns.contains(where: { $0.index == focusedTurn }) { p["focusedTurn"] = focusedTurn }
            }
            if session.unsupportedCallbacks > 0 { p["unsupportedCallbacks"] = session.unsupportedCallbacks }
        }
        p["alias"] = alias ?? ""
        if let beacon {
            if !beacon.label.isEmpty { p["label"] = beacon.label }
            if !beacon.hue.isEmpty { p["hue"] = beacon.hue }
        }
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
    var configFile:UserConfigFile
    var userConfig:UserConfig { configFile.value }
    lazy var shortcutLabels = userConfig.shortcutLabels
    let scrollbackStore:ScrollbackStore
    // A pane can return to a shell or be replaced in place before resuming.
    // Keep its last named conversation here until the pane closes.
    var turnHistories: [String: TurnHistory] = [:]
    var onShortcutsChanged:((UserConfig)->Void)?
    let persistence:LayoutPersistence
    let hookTracer:HookTracer
    let window:WorkspaceWindow
    let stage = StageView()
    let trenchOverlay = TrenchOverlay()
    let petOverlay: PetOverlay
    private var petLayout: PetPaneLayout?
    let drag = DragRegion()
    let dropPreview = PaneDropPreview()
    let statusTooltip = StatusTooltipView()
    let turnPopover = TurnPopover()
    lazy var missionControl = MissionControlOverlay(desktop: self)
    var paneDrag:PaneDrag? { didSet { syncPets() } }
    var pendingSplit:PendingSplit?
    var splitAnimation:PaneSplitAnimation? { didSet { syncPets() } }
    let web:WKWebView
    var layout:Layout
    lazy var history = FocusHistory(layout.active)
    var panes:[String:Pane] = [:]
    var journal = Journal()
    var activity = ActivityBuffer()
    let supervisor:Supervisor
    var listener:LocalListener?
    var controllerListener:LocalListener?
    var poll:Timer?
    var probeTimer:Timer?
    var probePending = false
    var homeRepoRoots:[String:String] = [:]
    var liveSource:DispatchSourceFileSystemObject?
    let liveReader = DispatchQueue(label:"geju.live",qos:.userInitiated)
    var uiRevision = ""
    var devStatus:Profile.DevStatus?
    var loadingAssets:String?
    var brokenUI:String?
    var compositions:[String:String] = [:]
    var memoryDrafts = DraftRecovery()
    var briefCapture = BriefCapture()
    let briefings = Briefings()
    let summarizer = SummaryCoordinator()
    var document = ""
    var frameGuard = RevisionedFrame(generation:"",revision:"0")
    var geometry:UInt64 = 1
    var webReady = false
    var webApplied = false
    var sendPending = false
    var sending:String?
    var supportsPatches = false
    var publication:UInt64 = 0
    var fullUpdate = true
    var dirtyPanes = Set<String>()
    var wantFocus = true
    var applyingFocus = false
    var pendingStart:[String:(Agent,String)] = [:]
    var pendingStartCommand:[String:String] = [:]
    var pendingBootstrap = Set<String>()
    var workspaceSpawnTimestamps:[String:[UInt64]] = [:]
    var zoomed = false
    var relayBase = ""
    var webFailures:[UInt64] = []
    var board:JSON = [:]
    var relayRunning = false
    let relayScreens = RelayScreens()
    var relayWorkspace = ""
    var relayToken = ""
    var relayControl = false
    var relayRevision: UInt64 = 0
    var inboxGrants = [String:InboxGrant]()
    var disclosures = Set<String>()
    var toolGrants = [String:String]()
    let provider = Provider()
    var toast = ""
    var toastID = ""
    var agentSetup = AgentSetup()
    var settingsDestination = ""
    var settingsVisit: UInt64 = 0
    var mode = "terminal" {
        didSet {
            if oldValue == "settings" && mode != "settings" {
                agentSetup.dismiss()
                settingsDestination = ""
            }
            if mode == "settings" && oldValue != "settings" {
                configFile.checkForChanges()
                notifications.refreshPermission { [weak self] _ in
                    guard let self, self.mode == "settings" else { return }
                    self.schedule()
                }
            }
            if oldValue != mode { syncPets() }
        }
    }
    var chief = false
    var chiefFullManifold = false
    var chiefScope = ""
    var chiefLaunchedOnce = false
    struct ChiefPeek {
        let surface:String
        let workspace:String
        let incarnation:UInt64
        let title:String
        let text:String
        let at:Int64
    }
    var chiefPeek:ChiefPeek?
    struct ChiefStagedDispatch {
        let id:String
        let workspace:String
        let workspaceName:String
        let target:String
        let targetName:String
        let incarnation:UInt64
        let text:String
        let reason:String
        let createdAt:Int64
        let expiresAt:Int64
    }
    var chiefStaged:[ChiefStagedDispatch] = []
    var sidebarVisible = true
    var searchVisible = false
    var stopping = false
    var probing = false
    var closedTerminals:[ClosedTerminal] = []
    var canUndoClose:Bool { !closedTerminals.isEmpty }
    let notifications = DesktopNotifications()
    let disk = DispatchQueue(label:"geju.probe",qos:.utility)
    var current: Workspace { layout.spaces[layout.current] }
    var focused: Pane? { panes[layout.active] }
    var configuredRootDirectory: String? { userConfig.resolvedRootDirectory() }
    var defaultTerminalDirectory: String { configuredRootDirectory ?? NSHomeDirectory() }
    var chiefKey: String { layout.chiefPane ?? "" }
    var chiefPane: Pane? { chiefKey.isEmpty ? nil : panes[chiefKey] }
    var activeTerminalPane: Pane? {
        if mode == "chief" { return chiefFullManifold ? nil : chiefPane }
        if mode == "terminal" { return focused }
        return nil
    }
    var effectiveMemoryWorkspace: String {
        if mode == "chief", !chiefScope.isEmpty, layout.spaces.contains(where:{ $0.key == chiefScope }) {
            return chiefScope
        }
        return current.key
    }
    var visible:[String] {
        if mode == "terminal" { return zoomed ? [layout.active] : layout.visible }
        if mode == "chief" { return (!chiefFullManifold && chiefPane != nil) ? [chiefKey] : [] }
        return []
    }

    init(profile:Profile,runtime:GhosttyRuntime,configFile:UserConfigFile = UserConfigFile()) {
        self.profile = profile
        self.runtime = runtime
        petOverlay = PetOverlay(resources: profile.resources)
        self.configFile = configFile
        self.scrollbackStore = ScrollbackStore(root:profile.root)
        persistence = LayoutPersistence(profile.file)
        hookTracer = HookTracer(root:profile.root,alwaysOn:profile.dev)
        layout = Layout.restore(from:profile.file,home:configFile.value.resolvedRootDirectory() ?? NSHomeDirectory())
        _ = layout.ensureChiefPane()
        supervisor = Supervisor(profile,epoch:journal.epoch)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = .all
        config.suppressesIncrementalRendering = false
        web = WKWebView(frame:.zero,configuration:config)
        let available = NSScreen.main?.visibleFrame.size ?? NSSize(width:1440,height:900)
        window = WorkspaceWindow(contentRect:NSRect(x:0,y:0,width:min(1440,available.width*0.92),height:min(930,available.height*0.91)),
                          styleMask:[.titled,.closable,.miniaturizable,.resizable,.fullSizeContentView],
                          backing:.buffered,defer:false)
        super.init()
        if layout.summaryModel != nil {
            layout.migrateSummaryModel(available:summarizer.availableProviders(profile:profile))
        }
        summarizer.onStatusChange = { [weak self] in
            if self?.mode == "settings" { self?.schedule() }
        }
    }

    func start() throws {
        listener = try LocalListener(url:profile.socket) { [weak self] body,pid in
            guard let self else { throw LocalRejection("closed") }
            guard body["role"] as? String != "core" else { throw LocalRejection("fenced") }
            return try self.handleSocket(body,pid:pid)
        }
        // A bus worker can wait for a controller reply. Its return path must
        // have independent admission even when every ordinary slot is occupied.
        controllerListener = try LocalListener(url:profile.controllerSocket) { [weak self] body,pid in
            guard let self else { throw LocalRejection("closed") }
            guard body["role"] as? String == "core" else { throw LocalRejection("unauthorized") }
            return try self.handleSocket(body,pid:pid)
        }
        try profile.prepareShell()
        if userConfig.scrollbackRestore {
            scrollbackStore.prune(keeping:Set(layout.all))
            for (key, point) in layout.bookmarks ?? [:] {
                turnHistories[key] = scrollbackStore.loadTurns(paneID:key, for:point)
            }
        } else if configFile.editable {
            scrollbackStore.clearAll()
        }
        notifications.start(
            enabled:layout.resolvedDesktopNotifications,
            sound:layout.resolvedDesktopNotificationSound,
            onReveal:{ [weak self] key in self?.revealFromNotification(key) },
            onStatusChange:{ [weak self] in
                guard let self, self.mode == "settings" else { return }
                self.schedule()
            }
        )
        observeController()
        prepareWindow(saveFrame:true)
        let versions = profile.versions()
        supervisor.start(versions.core)
        loadUI(versions.ui)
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
                self.relayScreens.reset()
                for p in self.panes.values {
                    p.session.gate.cancel()
                    p.inboxWake.update(nil)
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
        trenchOverlay.frame = stage.bounds
        trenchOverlay.autoresizingMask = [.width,.height]
        trenchOverlay.isSuppressed = { [weak self] in
            guard let self else { return true }
            return self.missionControl.isOpen || self.paneDrag != nil || NSApp.modalWindow != nil
        }
        stage.webView = web
        stage.trenchOverlay = trenchOverlay
        stage.addSubview(trenchOverlay, positioned:.above, relativeTo:web)
        petOverlay.frame = stage.bounds
        petOverlay.autoresizingMask = [.width,.height]
        petOverlay.setEnabled(layout.resolvedPetsEnabled)
        petOverlay.setOccluded(!window.occlusionState.contains(.visible))
        stage.addSubview(petOverlay, positioned:.above, relativeTo:trenchOverlay)
        stage.addSubview(drag)
        window.onMouseMoved = { [weak self] pt in
            guard let self else { return }
            if let pt {
                self.trenchOverlay.pointerMoved(windowPoint:pt)
                self.petOverlay.pointerMoved(windowPoint:pt)
            } else {
                self.trenchOverlay.pointerLeft()
            }
        }
        window.onMouseUp = { [weak self] in
            self?.trenchOverlay.setDragging(id:"", axis:"")
        }
        window.onMouseDown = { [weak self] in self?.petOverlay.pointerLeft() }
        dropPreview.wantsLayer=true
        dropPreview.dismiss()
        stage.addSubview(dropPreview)
        stage.addSubview(statusTooltip, positioned:.above, relativeTo:dropPreview)
        stage.addSubview(missionControl, positioned:.above, relativeTo:statusTooltip)
        presentFirstSetup()
        mount()
        nativeFrames()
        if agentSetup.open { window.makeFirstResponder(web) }
    }

    func makePane(key:String, directory:String, restoring point:ResumePoint? = nil, incarnation:UInt64 = 1) -> Pane {
        let pane = Pane(key:key,runtime:runtime,directory:directory)
        pane.session = Session(restoring:point,incarnation:incarnation)
        let view = pane.view
        view.receive = { [weak self] in self?.terminal(key,$0) }
        view.onFocus = { [weak self] in self?.activated(key) }
        view.baseDirectories = { [weak self, weak pane] in
            guard let self, let pane else { return [] }
            var dirs = [pane.directory]
            if let ws = self.layout.workspace(containing:key) {
                if !ws.home.isEmpty && !dirs.contains(ws.home) { dirs.append(ws.home) }
                for siblingKey in ws.tree.all where siblingKey != key {
                    if let dir = self.panes[siblingKey]?.directory, !dir.isEmpty, !dirs.contains(dir) {
                        dirs.append(dir)
                    }
                }
            }
            return dirs
        }
        view.onHuman = { [weak self, weak pane] in
            guard let self, let pane else { return }
            pane.session.human()
            pane.remote = nil
            if let review = pane.review {
                pane.review = nil
                if pane.state.adapter == .codex { pane.session.resolved(review.request, at: nowMs()) }
                self.changed("preempt",key)
            }
            if !self.applyingFocus && !pane.view.isHidden { self.acknowledge(pane,pane.state.attention,activity:pane.state.activity) }
        }
        stage.addSubview(view, positioned:.above,relativeTo:web)
        view.show(false)
        return pane
    }

    func mount() {
        for w in layout.spaces {
            for key in w.tree.all where panes[key] == nil {
                let path = layout.directories[key] ?? w.home
                let cwd = Self.acceptable(path) ? path : defaultTerminalDirectory
                let pane = makePane(key:key,directory:cwd,restoring:layout.bookmarks?[key])
                panes[key] = pane
                // Restored, hidden shells stay descriptors until first revealed.
                // A running surface is never suspended by switching tabs.
                if pendingStart[key] == nil && !pendingBootstrap.contains(key) && w.key == current.key && visible.contains(key) { attach(pane) }
            }
        }
    }

    func mountChief(launchAgent:Bool) {
        let key = layout.ensureChiefPane()
        guard panes[key] == nil else { return }
        let pane = Pane(key:key,runtime:runtime,directory:NSHomeDirectory())
        let view = pane.view
        view.receive = { [weak self] in self?.terminal(key,$0) }
        view.onFocus = { [weak self] in self?.activated(key) }
        view.baseDirectories = { [weak self, weak pane] in
            guard let self, let pane else { return [] }
            var dirs = [pane.directory]
            for ws in self.layout.spaces where !dirs.contains(ws.home) { dirs.append(ws.home) }
            return dirs
        }
        view.onHuman = { [weak self, weak pane] in
            guard let self, let pane else { return }
            pane.session.human()
            pane.remote = nil
            if pane.review != nil {
                pane.review = nil
                self.changed("preempt",key)
            }
            if !self.applyingFocus && !pane.view.isHidden { self.acknowledge(pane,pane.state.attention,activity:pane.state.activity) }
        }
        stage.addSubview(view, positioned:.above,relativeTo:web)
        view.show(false)
        panes[key] = pane
        if launchAgent, let agent = Agent(rawValue:layout.resolvedChiefCli), agent != .shell {
            pendingStart[key] = (agent,"")
            chiefLaunchedOnce = true
        }
        if pendingStart[key] == nil { attach(pane) }
    }

    var shellCommand:String?
    func attach(_ p:Pane) {
        pendingBootstrap.remove(p.key)
        var values = profile.environment(p.key,cap:p.cap,chief:p.key == chiefKey)
        let hasPendingAgent:Bool
        if let (agent,resume) = pendingStart.removeValue(forKey:p.key) {
            values["GEJU_START_AGENT"] = agent.rawValue
            if !resume.isEmpty { values["GEJU_START_RESUME"] = resume }
            hasPendingAgent = true
        } else {
            hasPendingAgent = false
        }
        let hasPendingCommand:Bool
        if let cmd = pendingStartCommand.removeValue(forKey:p.key), !cmd.isEmpty {
            values["GEJU_START_COMMAND"] = cmd
            hasPendingCommand = true
        } else {
            hasPendingCommand = false
        }
        if p.key != chiefKey && userConfig.scrollbackRestore && !hasPendingAgent && !hasPendingCommand,
           scrollbackStore.pathIfPresent(paneID:p.key) != nil {
            values["GEJU_RESTORE_SCROLLBACK"] = scrollbackStore.directory.path
        }
        do { try p.view.attach(directory:p.directory,environment:values,command:shellCommand) }
        catch { p.closed = true; p.notice = error.localizedDescription; p.session.note(.manual); inform(p.notice) }
    }

    static func acceptable(_ path:String) -> Bool {
        path.hasPrefix("/") && path.utf8.count < 4096 && !path.utf8.contains(0)
    }

    func tick() {
        guard !stopping else { return }
        supervisor.tick()
        relayScreens.expire(at:mono())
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
            if p.state.adapter == .codex && p.activeOwner {
                let offset = p.view.context.output.mark().offset
                if offset != p.lastCodexFooterOffset {
                    p.lastCodexFooterOffset = offset
                    if let text = p.view.readText(GHOSTTY_POINT_ACTIVE),
                       let footer = CodexTelemetry.parseFooter(text),
                       p.session.seedTelemetry(footer, at: nowMs()) {
                        changed("observation", p.key)
                    }
                }
            }
            if let review=p.review, !valid(review,p) {
                p.review=nil
                if p.state.adapter == .codex { p.session.resolved(review.request, at: nowMs()) }
                changed("review_expired",p.key)
            }
            if p.inboxWake.hasNewWork { tryAutoWake(p) }
            p.view.context.output.expire()
        }
        if let pk = chiefPeek,
           panes[pk.surface] == nil || panes[pk.surface]?.closed == true || panes[pk.surface]?.state.incarnation != pk.incarnation {
            chiefPeek = nil
            schedule()
        }
        if !chiefStaged.isEmpty {
            let now = nowMs()
            let before = chiefStaged.count
            chiefStaged.removeAll { item in
                item.expiresAt <= now || panes[item.target] == nil || panes[item.target]?.closed == true ||
                    panes[item.target]?.state.incarnation != item.incarnation
            }
            if chiefStaged.count != before { schedule() }
        }
    }

    func probe() {
        guard !stopping else { return }
        if probing { probePending = true; return }
        // Also recover a marker missed during an editor's directory rename.
        if profile.live != nil { monitorAssets() }
        probing = true
        probePending = false
        let probes = panes.values.map { Probe(id:$0.key,directory:$0.directory,tty:$0.view.tty ?? "") }
        let homes = Array(Set(layout.spaces.map(\.home)))
        disk.async { [weak self] in
            var infos:[String:RepoIdentity.GitInfo] = [:]
            let result = probes.map { q -> (Probe,RepoIdentity.GitInfo,[Int]) in
                let info = infos[q.directory] ?? {
                    let resolved = Probe.gitInfo(q.directory)
                    infos[q.directory] = resolved
                    return resolved
                }()
                return (q,info,q.ports())
            }
            var resolvedHomes:[String:String] = [:]
            for home in homes {
                let info = infos[home] ?? {
                    let resolved = Probe.gitInfo(home)
                    infos[home] = resolved
                    return resolved
                }()
                resolvedHomes[home] = info.repoRoot
            }
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.probing = false
                var homeChanged = false
                for (home, root) in resolvedHomes where self.homeRepoRoots[home] != root {
                    self.homeRepoRoots[home] = root
                    homeChanged = true
                }
                for (q,info,ports) in result {
                    guard let p = self.panes[q.id], p.directory == q.directory, p.view.tty == q.tty else { continue }
                    if p.session.refresh(ports,at:nowMs()) || p.branch != info.branch || p.repoRoot != info.repoRoot {
                        p.branch = info.branch
                        p.repoRoot = info.repoRoot
                        self.changed("metadata",p.key)
                    }
                }
                if homeChanged { self.changed("metadata", self.current.active) }
                if self.probePending { self.probe() }
            }
        }
    }

    func reclaim(_ p:Pane) {
        guard p.session.owner != nil else { return }
        summarizer.cancel(paneKey:p.key, profile:profile, revision:supervisor.revision)
        p.session.end(at:nowMs())
        p.title = ""
        p.notice = ""
        p.lastCodexFooterOffset = 0
        p.focusedTurn = nil
        changed("reclaim",p.key)
    }
    func directory(_ pane:Pane,_ path:String) {
        guard Self.acceptable(path), path != pane.directory else { return }
        pane.directory = path
        pane.branch = ""
        if pane.key != chiefKey {
            layout.directories[pane.key] = path
            persistence.write(layout)
        }
        changed("directory",pane.key)
        probe()
    }
    func terminal(_ key:String,_ event:TerminalEvent) {
        guard let p = panes[key], !stopping else { return }
        switch event {
        case .scrollbar:
            queueTurnViewport(p)
        case let .title(s):
            let titleChanged = p.title != s
            if titleChanged { p.title = s }
            var promptChanged = false
            if p.state.adapter == .codex && p.activeOwner {
                promptChanged = p.session.setTuiPrompt(SurfaceState.isCodexActionRequiredTitle(s), at: nowMs())
            }
            if promptChanged { changed("observation",key) }
            else if titleChanged { changed("title",key) }
        case let .directory(path): directory(p,path)
        case let .hoverLink(url):
            p.view.hoveredLink = url
        case let .openURL(raw):
            switch TerminalPathResolver.resolve(
                hoveredLink: raw,
                selectedText: nil,
                cursorCandidates: [],
                baseDirectories: p.view.baseDirectories()
            ) {
            case let .web(url)?: NSWorkspace.shared.open(url)
            case let .file(url)?: NSWorkspace.shared.activateFileViewerSelecting([url])
            case nil: break
            }
        case .bell:
            if !isActivelyFocused(p) {
                p.session.note()
                changed("attention",key)
                if p.state.adapter == .shell && !NSApp.isActive { NSApp.requestUserAttention(.informationalRequest) }
            }
        case let .message(title):
            p.notice = title
            if p.state.adapter == .codex && p.activeOwner && SurfaceState.isCodexApprovalNotification(title) {
                if p.session.setTuiPrompt(true, title: title, at: nowMs()) {
                    changed("observation",key)
                    return
                }
            }
            p.session.note()
            changed("attention",key)
            if p.state.adapter == .shell && !NSApp.isActive { NSApp.requestUserAttention(.informationalRequest) }
        case let .close(alive):
            if key == chiefKey {
                if alive {
                    if confirm("Restart Chief session?","Restarting Chief ends its current CLI process and opens a fresh \(layout.resolvedChiefCli) shell in ~.","Restart Chief") {
                        perform("chiefRestart")
                    }
                } else if !p.closed {
                    p.closed = true
                    reclaim(p)
                    p.notice = "Chief shell exited. Use Restart in the Chief header to relaunch."
                    p.session.note()
                    changed("exit",key)
                }
            } else if alive { closePane(key) }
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
            if key == layout.active || (mode == "chief" && key == chiefKey) { perform(cmd) }
        }
    }

    func isActivelyFocused(_ p:Pane) -> Bool {
        NSApp.isActive && window.isKeyWindow && !missionControl.isOpen &&
            !p.view.isHidden && activeTerminalPane === p && window.firstResponder === p.view
    }

    @discardableResult
    func separateAgentTabIfNeeded(_ key:String) -> Bool {
        guard paneDrag == nil, key != chiefKey, let p = panes[key], p.state.adapter != .shell else { return false }
        guard let wsIndex = layout.spaces.firstIndex(where: { $0.tree.all.contains(key) }),
              let group = layout.spaces[wsIndex].tree.group(containing:key),
              group.tabs.count > 1,
              let destination = group.visible.first else { return false }
        let zone:PaneMove.Zone = splitAxis(for:destination) == "y" ? .bottom : .right
        let oldActive = layout.spaces[wsIndex].active
        let beforeGroups = Set(layout.spaces[wsIndex].tree.leafKeys)
        guard var next = layout.spaces[wsIndex].moving(PaneMove(source:key, destination:destination, zone:zone, whole:false)) else {
            return false
        }
        if oldActive != key && next.tree.all.contains(oldActive) { next.active = oldActive }
        layout.spaces[wsIndex] = next
        for gk in next.tree.leafKeys where !beforeGroups.contains(gk) {
            layout.assignDefaultBeacon(for:gk)
        }
        layout.pruneBeacons()
        markLayout(focus: wsIndex == layout.current && oldActive == key)
        return true
    }

    func changed(_ kind:String,_ key:String = "", freshAttention:Bool = false) {
        var separated = false
        if let p=panes[key] {
            if kind == "reclaim" || kind == "bind" { p.inboxWake = InboxWake() }
            if userConfig.scrollbackRestore, key != chiefKey,
               kind == "bind" || kind == "observation" || kind == "turnPrompt" {
                turnHistories[key] = p.session.syncTurnHistory(turnHistories[key])
            }
            if p.turnMap.epoch != p.session.conversationEpoch || p.turnMap.latest != p.session.turns.last?.index {
                refreshTurnViewport(p)
            }
            let scope = key == chiefKey ? nil : layout.workspace(containing:key)
            if let scope, briefCapture.reconcile(surface:key,state:p.state,at:nowMs(),workspace:scope.key) { schedule() }
            if kind == "observation", freshAttention, p.state.unread, p.state.attentionReason == .result, isActivelyFocused(p) {
                p.session.ack(p.state.attention)
                if p.state.activityUnread { p.session.ackActivity(p.state.activity) }
            }
            if let w = scope {
                let state = p.state
                if state.adapter == .shell { activity.end(key,at:nowMs()) }
                else {
                    let mark = ActivityBuffer.Mark(workspace:w.key, surface:key, incarnation:String(state.incarnation),
                        agent:state.adapter.rawValue, status:state.strip.rawValue, title:layout.names[key] ?? p.name,
                        note:state.questionTitles.first ?? (p.notice.isEmpty ? p.branch : p.notice),
                        turn:state.activeTurn, attention:String(state.attention),
                        attentionReason:state.attentionReason?.rawValue ?? "", outcome:state.outcome, activityUnread:state.activityUnread)
                    activity.observe(mark,at:nowMs())
                }
            }
            p.updateCompletion(layout.completion)
            if let review=p.review, !valid(review,p) { p.review=nil }
            if ["bind","observation","reclaim"].contains(kind) {
                var bookmarksChanged = layout.remember(p.session.bookmark,for:key)
                if p.state.adapter != .shell, let live = p.session.bookmark {
                    for other in panes.values where other.key != p.key && other.state.adapter == .shell && other.session.bookmark == live {
                        other.session.clearBookmark()
                        turnHistories[other.key] = nil
                        if layout.remember(nil,for:other.key) { bookmarksChanged = true }
                        dirtyPanes.insert(other.key)
                    }
                }
                if bookmarksChanged { persistence.write(layout) }
                separated = separateAgentTabIfNeeded(key)
            }
            maybeNotify(p)
        }
        if kind == "close" {
            activity.end(key,at:nowMs())
            notifications.forget(pane:key)
        }
        updateNotificationBadge()
        journal.record(kind,surface:key)
        supervisor.invalidate()
        let justPane = ["observation","bind","reclaim","attention","ack","suspend","metadata","directory",
                        "title","resolved","review","review_expired","preempt","exit","bookmark","turnPrompt","turnNav"].contains(kind)
        if ["observation","bind","reclaim","attention","ack","suspend","layout","close"].contains(kind) {
            syncPets()
        }
        if !separated { schedule(pane:justPane ? key : nil) }
    }
    func syncPets(frames:[PaneFrame]? = nil) {
        let ws = current
        if let frames {
            petLayout = mode == "terminal" ? PetPaneLayout(workspace: ws, frames: frames) : nil
        }
        petOverlay.setEnabled(layout.resolvedPetsEnabled)
        // Zoom and compact mode only measure the focused terminal. Pause the
        // world instead of treating every unmeasured pane as a closed split.
        guard layout.resolvedPetsEnabled, mode == "terminal", webApplied, !zoomed,
              !missionControl.isOpen, paneDrag == nil, splitAnimation == nil, NSApp.modalWindow == nil,
              let petLayout, petLayout.workspaceKey == ws.key else {
            petOverlay.setSuppressed(true)
            return
        }
        guard let petPanes = petLayout.inputs(in: ws, status: { tab in
            guard let pane = panes[tab] else { return nil }
            if pane.state.adapter == .shell {
                return .shell
            } else if pane.state.strip == .running || pane.state.strip == .swarm {
                return .working
            } else if pane.state.unread && pane.state.attentionReason == .result {
                return .result
            }
            return .ready
        }) else { return }
        let petDividers: [PetDividerInput] = trenchOverlay.handles.map { handle in
            PetDividerInput(id: handle.id, isVertical: handle.axis == "x", rect: handle.seam)
        }
        petOverlay.updateLayout(
            workspaceKey: ws.key,
            in: stage.bounds,
            panes: petPanes,
            dividers: petDividers
        )
        petOverlay.setSuppressed(false)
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
        if key != chiefKey && layout.active != key {
            layout.select(key)
            markLayout(focus:false,structural:false)
        }
        if !applyingFocus { acknowledge(p,p.state.attention,activity:p.state.activity) }
    }
    func acknowledge(_ p:Pane,_ target:UInt64, activity:UInt64? = nil) {
        let main = p.state.unread && target > p.state.acked && target <= p.state.attention
        let muted = p.state.activityUnread && activity == p.state.activity
        guard main || muted else { return }
        if main { p.session.ack(target) }
        if muted { p.session.ackActivity(p.state.activity) }
        if !p.state.unread && !p.state.activityUnread { p.notice = "" }
        if !p.state.unread { notifications.clear(pane:p.key) }
        changed("ack",p.key)
    }
    func revealFromNotification(_ key:String) {
        window.makeKeyAndOrderFront(nil)
        if key == chiefKey, let cp = chiefPane {
            mode = "chief"
            chiefFullManifold = false
            searchVisible = false
            acknowledge(cp,cp.state.attention,activity:cp.state.activity)
            notifications.clear(pane:key)
            markLayout(focus:true)
            return
        }
        reveal(key)
    }
    private func agentDisplayName(_ agent:Agent) -> String {
        switch agent {
        case .agy: return "Antigravity"
        case .claude: return "Claude"
        case .codex: return "Codex"
        case .gemini: return "Gemini"
        case .shell: return "Terminal"
        }
    }
    func maybeNotify(_ p:Pane, allowShell:Bool = false) {
        guard (allowShell || p.state.adapter != .shell), !p.closed, p.state.unread,
              let reason = p.state.attentionReason,
              reason == .result || reason == .input || (allowShell && reason == .manual) else { return }
        guard notifications.shouldNotify(pane:p.key, attention:p.state.attention) else { return }
        if isActivelyFocused(p) || !layout.resolvedDesktopNotifications {
            notifications.recordSeen(pane:p.key, attention:p.state.attention)
            return
        }
        let agentName = agentDisplayName(p.state.adapter)
        let rawPaneName = clean(layout.names[p.key] ?? p.name, limit:64)
        let paneName = rawPaneName.isEmpty ? agentName : rawPaneName
        let spaceName:String = {
            if p.key == chiefKey { return "Chief" }
            guard let ws = layout.workspace(containing:p.key) else { return "" }
            if !ws.name.isEmpty { return clean(ws.name, limit:48) }
            let dir = layout.directories[ws.active] ?? p.directory
            return clean(URL(fileURLWithPath:dir).lastPathComponent, limit:48)
        }()
        let title:String
        if spaceName.isEmpty || spaceName.caseInsensitiveCompare(paneName) == .orderedSame {
            title = paneName
        } else {
            title = "\(spaceName) · \(paneName)"
        }
        let subtitle:String
        let body:String
        switch reason {
        case .result:
            subtitle = "Done · \(agentName)"
            body = !p.notice.isEmpty ? clean(p.notice, limit:160) : "Finished its turn."
        case .input:
            subtitle = "Needs input · \(agentName)"
            let q = p.state.questionTitles.first ?? p.review?.title ?? p.notice
            body = !q.isEmpty ? clean(q, limit:160) : "Waiting for your approval or reply."
        case .manual:
            subtitle = "Notice · \(agentName)"
            body = !p.notice.isEmpty ? clean(p.notice, limit:160) : "Requested your attention."
        default:
            return
        }
        notifications.notify(
            pane:p.key,
            attention:p.state.attention,
            title:title,
            subtitle:subtitle,
            body:body,
            sound:layout.resolvedDesktopNotificationSound
        )
    }
    func updateNotificationBadge() {
        let count = panes.values.reduce(into:0) { total, p in
            guard p.state.adapter != .shell, !p.closed else { return }
            if p.state.strip == .approve || (p.state.unread && (p.state.attentionReason == .result || p.state.attentionReason == .input)) {
                total += 1
            }
        }
        notifications.updateBadge(count:count, enabled:layout.resolvedDesktopNotifications)
    }
    func focusNative() {
        guard !missionControl.isOpen, let p = activeTerminalPane, !p.view.isHidden, !p.closed else { return }
        wantFocus = false
        if window.firstResponder !== p.view {
            applyingFocus = true
            window.makeFirstResponder(p.view)
            applyingFocus = false
        }
    }

    func windowDidBecomeKey(_ notification:Notification) {
        if wantFocus { focusNative() }
        if mode == "settings" {
            configFile.checkForChanges()
            schedule()
        }
        petOverlay.setOccluded(!window.occlusionState.contains(.visible))
        syncPets()
        notifications.refreshPermission { [weak self] _ in
            guard let self, self.mode == "settings" else { return }
            self.schedule()
        }
    }
    func windowDidResignKey(_ notification:Notification) {
        missionControl.dismiss(restoreFocus:false)
        statusTooltip.dismiss()
        if !turnPopover.ownsKeyWindow(NSApp.keyWindow) {
            turnPopover.dismiss()
        }
        trenchOverlay.setDragging(id:"", axis:"")
        trenchOverlay.clearHover(immediate:true)
        petOverlay.pointerLeft()
        endPaneDrag()
        window.resetDragTracking()
    }
    func windowDidChangeOcclusionState(_ notification:Notification) {
        petOverlay.setOccluded(!window.occlusionState.contains(.visible))
    }
    func windowDidResize(_ notification:Notification) {
        missionControl.resize(to:stage.bounds)
        statusTooltip.dismiss()
        turnPopover.dismiss()
        trenchOverlay.clearHover(immediate:true)
        finishSplitAnimation()
        endPaneDrag()
        syncPets()
        if !webReady {
            nativeFrames()
        } else if window.alphaValue == 0 || !window.occlusionState.contains(.visible) {
            // WebKit suspends rendering updates on occluded windows after post-load hysteresis,
            // suppressing DOM resize events unless woken if no frame batch arrives.
            let expected = stage.bounds.size
            let batch = frameGuard.lastBatch
            DispatchQueue.main.asyncAfter(deadline:.now()+0.08) { [weak self] in
                guard let self, !self.stopping, self.webReady,
                      self.stage.bounds.size == expected, self.frameGuard.lastBatch == batch else { return }
                self.web.evaluateJavaScript("if (document.hidden) window.dispatchEvent(new Event('resize'))",completionHandler:nil)
            }
        }
    }
    func windowDidChangeBackingProperties(_ notification:Notification) {
        panes.values.forEach { $0.view.updateScale() }
    }
    // Ghostty can synchronously call back onto the main queue during free.
    // Start AppKit's modal quit loop outside any current main-queue task.
    @objc func requestQuit(_ sender:Any?) {
        RunLoop.main.perform { NSApp.terminate(nil) }
    }
    func windowShouldClose(_ sender:NSWindow) -> Bool { requestQuit(sender); return false }
    func shutdown() {
        guard !stopping else { return }
        stopping = true
        configFile.checkForChanges()
        if configFile.editable && userConfig.scrollbackRestore {
            for (key, pane) in panes where key != chiefKey && !pane.closed {
                let history = turnHistories[key]
                scrollbackStore.saveTurns(paneID:key, history:history?.point == layout.bookmarks?[key] ? history : nil)
                if let (raw, _) = pane.view.vtTail(rows:1500) {
                    scrollbackStore.save(paneID:key, raw:raw)
                }
            }
            scrollbackStore.prune(keeping:Set(layout.all))
        } else if configFile.editable {
            scrollbackStore.clearAll()
        }
        petOverlay.shutdown()
        notifications.shutdown()
        missionControl.dismiss(restoreFocus:false)
        statusTooltip.dismiss()
        turnPopover.dismiss()
        finishSplitAnimation()
        endPaneDrag(restore:false)
        listener?.stop()
        controllerListener?.stop()
        liveSource?.cancel()
        liveSource = nil
        poll?.invalidate()
        probeTimer?.invalidate()
        briefings.cancelAll()
        summarizer.cancelAll()
        provider.revoke()
        supervisor.shutdown()
        persistence.write(layout,final:true)
        web.configuration.userContentController.removeScriptMessageHandler(forName:"geju")
        web.navigationDelegate = nil
        for pane in panes.values { pane.shutdown() }
        panes.removeAll()
        runtime.stop()
    }
}
