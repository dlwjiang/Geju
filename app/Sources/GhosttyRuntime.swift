
// Adapted from cmux v0.65.2.2, Sources/GhosttyTerminalView.swift and
// CmuxTerminal/Surface/TerminalSurface+RuntimeSurfaceCreation.swift. See app/LICENSE.
import AppKit
import GhosttyKit

enum TerminalEvent { case title(String), directory(String), bell, message(String), close(Bool), command(String), hoverLink(String), openURL(String), scrollbar }

/// The host keeps this context alive until surface_free has joined its IO thread.
/// All native view access goes through the main queue. Output never enters WebKit.
final class TerminalContext: @unchecked Sendable {
    weak var view: GhosttyNSView?
    let output = OutputRing()
    let lock = NSLock()
    private var latestTitle: String?
    private var latestPath: String?
    private var latestHoverLink: String?
    private var latestNotification: TerminalEvent?
    private var scrollbarChanged = false
    private var scheduled = false

    static func from(_ data: UnsafeMutableRawPointer?) -> TerminalContext? {
        data.map { Unmanaged<TerminalContext>.fromOpaque($0).takeUnretainedValue() }
    }
    func post(_ event: TerminalEvent) {
        lock.lock()
        switch event {
        case let .title(t): latestTitle = t
        case let .directory(p): latestPath = p
        case let .hoverLink(u): latestHoverLink = u
        case .scrollbar: scrollbarChanged = true
        case .bell, .message: latestNotification = event
        default:
            lock.unlock()
            DispatchQueue.main.async { [weak self] in self?.view?.receive(event) }
            return
        }
        let wake = !scheduled
        scheduled = true
        lock.unlock()
        if wake {
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.lock.lock()
                let events: [TerminalEvent?] = [self.latestTitle.map(TerminalEvent.title),
                                                self.latestPath.map(TerminalEvent.directory),
                                                self.latestHoverLink.map(TerminalEvent.hoverLink),
                                                self.latestNotification,
                                                self.scrollbarChanged ? .scrollbar : nil]
                self.latestTitle = nil
                self.latestPath = nil
                self.latestHoverLink = nil
                self.latestNotification = nil
                self.scrollbarChanged = false
                self.scheduled = false
                self.lock.unlock()
                for case let event? in events { self.view?.receive(event) }
            }
        }
    }
}

final class GhosttyRuntime: @unchecked Sendable {
    private(set) var app: ghostty_app_t?
    private(set) var config: ghostty_config_t?
    private let ticks = DispatchSource.makeUserDataAddSource(queue:.main)
    private let cleanup: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "geju.terminal.cleanup"
        queue.qualityOfService = .utility
        queue.maxConcurrentOperationCount = 2
        return queue
    }()
    // Main-thread ownership of the unretained NSView and PTY callback userdata.
    // A replacement pane can already be using the same surface ID.
    private var retiring: [ObjectIdentifier: GhosttyNSView] = [:]
    private var stopping = false
    var onStopped: (() -> Void)?

    init(resources: URL, loadUserSettings:Bool = true, preferUserTheme:Bool = false) throws {
        let ghostty = resources.appendingPathComponent("ghostty").path
        setenv("GHOSTTY_RESOURCES_DIR",ghostty,1)
        setenv("TERMINFO",ghostty + "/terminfo",1)
        // Never inherit another terminal's control socket or reusable credentials.
        for key in ProcessInfo.processInfo.environment.keys where
            key.hasPrefix("CMUX_") || key.hasPrefix("GEJU_") || key == "BRIDGE_TOKEN" || key == "E2E_KEY" {
            unsetenv(key)
        }
        guard GhosttyRuntimeCInterop.initialize() == 0, let config = ghostty_config_new() else {
            throw HostError("Cannot initialize GhosttyKit")
        }
        self.config = config
        // Calm terminal readability baseline (uses GhosttyKit's bundled JetBrains Mono).
        // Loaded before user Ghostty config files so any personal ~/.config/ghostty/config
        // font preferences override these defaults cleanly.
        let typography = """
        font-size = 13
        adjust-cell-height = 18%
        font-thicken = true
        font-feature = -calt
        font-feature = -liga
        """
        ghostty_config_load_string(config, typography, UInt(typography.utf8.count), "geju-typography.conf")
        if preferUserTheme {
            ghostty_config_load_file(config, resources.appendingPathComponent("DarkTrench.conf").path)
            if loadUserSettings {
                ghostty_config_load_default_files(config)
                ghostty_config_load_recursive_files(config)
            }
        } else {
            if loadUserSettings {
                ghostty_config_load_default_files(config)
                ghostty_config_load_recursive_files(config)
            }
            ghostty_config_load_file(config, resources.appendingPathComponent("DarkTrench.conf").path)
        }
        // Use geju's launch-local integration and explicit user-initiated paste.
        let policy = """
        shell-integration = none
        clipboard-read = deny
        clipboard-write = deny
        """
        ghostty_config_load_string(config,policy,UInt(policy.utf8.count),"geju.conf")
        ghostty_config_finalize(config)
        var rt = ghostty_runtime_config_s()
        rt.userdata = Unmanaged.passUnretained(self).toOpaque()
        rt.wakeup_cb = { ptr in
            guard let ptr else { return }
            Unmanaged<GhosttyRuntime>.fromOpaque(ptr).takeUnretainedValue().ticks.add(data:1)
        }
        rt.action_cb = { _, target, action in
            guard target.tag == GHOSTTY_TARGET_SURFACE, let s = target.target.surface,
                  let c = TerminalContext.from(ghostty_surface_userdata(s)) else { return false }
            switch action.tag {
            case GHOSTTY_ACTION_SCROLLBAR: c.post(.scrollbar)
            case GHOSTTY_ACTION_SET_TITLE:
                if let p = action.action.set_title.title { c.post(.title(clean(String(cString:p)))) }
            case GHOSTTY_ACTION_SET_TAB_TITLE:
                if let p = action.action.set_tab_title.title { c.post(.title(clean(String(cString:p)))) }
            case GHOSTTY_ACTION_PWD:
                if let p = action.action.pwd.pwd { c.post(.directory(String(cString:p))) }
            case GHOSTTY_ACTION_RING_BELL: c.post(.bell)
            case GHOSTTY_ACTION_DESKTOP_NOTIFICATION:
                let n = action.action.desktop_notification
                let title = n.title.map { clean(String(cString:$0)) } ?? ""
                let body = n.body.map { clean(String(cString:$0)) } ?? ""
                let text = body.isEmpty ? title : (title.isEmpty || title.caseInsensitiveCompare("Codex") == .orderedSame ? body : "\(title): \(body)")
                c.post(.message(text))
            case GHOSTTY_ACTION_NEW_TAB: c.post(.command("tab"))
            case GHOSTTY_ACTION_NEW_SPLIT: c.post(.command(action.action.new_split == GHOSTTY_SPLIT_DIRECTION_DOWN ? "y" : "x"))
            case GHOSTTY_ACTION_CLOSE_TAB: c.post(.close(true))
            case GHOSTTY_ACTION_TOGGLE_FULLSCREEN: c.post(.command("fullscreen"))
            case GHOSTTY_ACTION_SHOW_CHILD_EXITED: c.post(.close(false))
            case GHOSTTY_ACTION_MOUSE_OVER_LINK:
                let m = action.action.mouse_over_link
                let url = (m.url != nil && m.len > 0)
                    ? String(decoding: Data(bytes: m.url!, count: Int(m.len)), as: UTF8.self)
                    : ""
                c.post(.hoverLink(url))
            case GHOSTTY_ACTION_OPEN_URL:
                let o = action.action.open_url
                if let p = o.url, o.len > 0 {
                    let url = String(decoding: Data(bytes: p, count: Int(o.len)), as: UTF8.self)
                    c.post(.openURL(url))
                }
            default: return false
            }
            return true
        }
        rt.supports_selection_clipboard = false
        rt.read_clipboard_cb = { _,_,_ in false }
        rt.confirm_read_clipboard_cb = { _,_,_,_ in }
        rt.write_clipboard_cb = { _,_,_,_,_ in }
        rt.close_surface_cb = { userdata,alive in TerminalContext.from(userdata)?.post(.close(alive)) }
        guard let created = ghostty_app_new(&rt,config) else { throw HostError("Ghostty rejected the runtime configuration.") }
        app = created
        ticks.setEventHandler { [weak self] in if let app = self?.app { ghostty_app_tick(app) } }
        ticks.resume()
        ghostty_app_set_focus(created, NSApp.isActive)
    }

    func retire(_ surface: ghostty_surface_t, owner: GhosttyNSView) {
        dispatchPrecondition(condition: .onQueue(.main))
        let id = ObjectIdentifier(owner)
        retiring[id] = owner
        // Remove from app routing and start child termination now, even if
        // both workers are waiting for other terminals to finish.
        ghostty_surface_request_process_termination(surface)
        // The worker is the sole remaining caller of this surface's API.
        nonisolated(unsafe) let detached = surface
        cleanup.addOperation { [self] in
            ghostty_surface_free(detached)
            DispatchQueue.main.async { [self] in
                retiring[id] = nil
                finishStopIfReady()
            }
        }
    }

    func stop() {
        dispatchPrecondition(condition: .onQueue(.main))
        guard !stopping else { return }
        stopping = true
        ticks.cancel()
        finishStopIfReady()
    }

    private func finishStopIfReady() {
        guard stopping, retiring.isEmpty else { return }
        if let a = app { app = nil; ghostty_app_free(a) }
        if let c = config { config = nil; ghostty_config_free(c) }
        let completion = onStopped
        onStopped = nil
        completion?()
    }
}

struct HostError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
