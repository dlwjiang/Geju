import AppKit
import UserNotifications

final class DesktopNotifications: NSObject, UNUserNotificationCenterDelegate {
    private var center: UNUserNotificationCenter?
    private var onReveal: ((String) -> Void)?
    private var lastNotifiedAttention: [String: UInt64] = [:]
    private(set) var permission = "notDetermined"
    private var soundEnabled = true

    static var isSupported: Bool {
        #if GEJU_TEST
        return false
        #else
        return Bundle.main.bundleURL.pathExtension == "app" &&
            !(Bundle.main.bundleIdentifier ?? "").isEmpty
        #endif
    }

    func start(enabled: Bool, sound: Bool, onReveal: @escaping (String) -> Void, onStatusChange: @escaping () -> Void) {
        self.onReveal = onReveal
        self.soundEnabled = sound
        guard Self.isSupported else {
            permission = "unsupported"
            return
        }
        let nc = UNUserNotificationCenter.current()
        nc.delegate = self
        self.center = nc
        refreshPermission { [weak self] status in
            onStatusChange()
            if enabled && status == "notDetermined" {
                self?.requestPermission(onStatusChange: onStatusChange)
            }
        }
    }

    func setSound(_ enabled: Bool) {
        soundEnabled = enabled
    }

    func refreshPermission(completion: ((String) -> Void)? = nil) {
        guard let center else {
            permission = "unsupported"
            completion?(permission)
            return
        }
        center.getNotificationSettings { [weak self] settings in
            let next: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral: next = "authorized"
            case .denied: next = "denied"
            case .notDetermined: next = "notDetermined"
            @unknown default: next = "notDetermined"
            }
            DispatchQueue.main.async {
                guard let self else { return }
                self.permission = next
                completion?(next)
            }
        }
    }

    func requestPermission(onStatusChange: @escaping () -> Void) {
        guard let center else { return }
        center.requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] _, _ in
            self?.refreshPermission { _ in onStatusChange() }
        }
    }

    func openSystemSettings() {
        let urls = [
            "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
            "x-apple.systempreferences:com.apple.preference.notifications"
        ]
        for raw in urls {
            if let url = URL(string: raw), NSWorkspace.shared.open(url) { return }
        }
    }

    func recordSeen(pane key: String, attention: UInt64) {
        if attention > (lastNotifiedAttention[key] ?? 0) {
            lastNotifiedAttention[key] = attention
        }
    }

    func shouldNotify(pane key: String, attention: UInt64) -> Bool {
        attention > (lastNotifiedAttention[key] ?? 0)
    }

    func notify(pane key: String, attention: UInt64, title: String, subtitle: String, body: String, sound: Bool) {
        guard attention > (lastNotifiedAttention[key] ?? 0) else { return }
        lastNotifiedAttention[key] = attention
        guard let center else { return }
        soundEnabled = sound
        let content = UNMutableNotificationContent()
        content.title = title
        if !subtitle.isEmpty { content.subtitle = subtitle }
        content.body = body
        if sound { content.sound = .default }
        content.userInfo = ["pane": key]
        content.threadIdentifier = key
        let request = UNNotificationRequest(identifier: "geju.pane.\(key)", content: content, trigger: nil)
        center.add(request, withCompletionHandler: nil)
    }

    func sendTest(sound: Bool, onResult: @escaping (String) -> Void) {
        guard let center else {
            onResult("Notifications require the signed .app bundle.")
            return
        }
        soundEnabled = sound
        center.getNotificationSettings { [weak self] settings in
            DispatchQueue.main.async {
                guard let self else { return }
                switch settings.authorizationStatus {
                case .denied:
                    self.permission = "denied"
                    onResult("Notifications are blocked for geju in macOS System Settings.")
                case .notDetermined:
                    center.requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, _ in
                        DispatchQueue.main.async {
                            guard let self else { return }
                            self.permission = granted ? "authorized" : "denied"
                            if granted {
                                self.deliverTest(center: center, sound: sound)
                                onResult("Sent a test notification.")
                            } else {
                                onResult("Notification permission was not granted.")
                            }
                        }
                    }
                case .authorized, .provisional, .ephemeral:
                    self.permission = "authorized"
                    self.deliverTest(center: center, sound: sound)
                    onResult("Sent a test notification.")
                @unknown default:
                    onResult("Couldn’t check macOS notification permission.")
                }
            }
        }
    }

    private func deliverTest(center: UNUserNotificationCenter, sound: Bool) {
        let content = UNMutableNotificationContent()
        content.title = "geju"
        content.subtitle = "Notifications are ready"
        content.body = "You’ll be notified here when an agent finishes, fails, or needs your input."
        if sound { content.sound = .default }
        let request = UNNotificationRequest(identifier: "geju.test", content: content, trigger: nil)
        center.add(request, withCompletionHandler: nil)
    }

    func clear(pane key: String) {
        guard let center else { return }
        let id = "geju.pane.\(key)"
        center.removeDeliveredNotifications(withIdentifiers: [id])
        center.removePendingNotificationRequests(withIdentifiers: [id])
    }

    func forget(pane key: String) {
        lastNotifiedAttention[key] = nil
        clear(pane: key)
    }

    func updateBadge(count: Int, enabled: Bool) {
        #if !GEJU_TEST
        let target = (enabled && count > 0) ? "\(count)" : nil
        if NSApp.dockTile.badgeLabel != target {
            NSApp.dockTile.badgeLabel = target
        }
        #endif
    }

    func shutdown() {
        #if !GEJU_TEST
        NSApp.dockTile.badgeLabel = nil
        #endif
    }

    // Show banners even while geju is frontmost so finishing agents in another workspace/pane still alert.
    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        var opts: UNNotificationPresentationOptions = [.banner, .list]
        if soundEnabled { opts.insert(.sound) }
        completionHandler(opts)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let paneKey = response.notification.request.content.userInfo["pane"] as? String
        DispatchQueue.main.async { [weak self] in
            NSApp.activate(ignoringOtherApps: true)
            if let paneKey, !paneKey.isEmpty {
                self?.onReveal?(paneKey)
            }
        }
        completionHandler()
    }
}
