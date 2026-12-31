import Foundation
import AppKit
import WebKit

extension Desktop {
    func selectSettingsWorkspace(_ key:String, phone:Bool = false) {
        guard let index = layout.spaces.firstIndex(where:{ $0.key == key }) else { return }
        layout.current = index
        settingsDestination = phone ? "phone" : "workspace"
        settingsVisit &+= 1
        markLayout(focus:false)
    }

    func configureUserPreferences(_ action:String, _ data:JSON) {
        let previous = userConfig
        var next = previous
        defer { schedule() }
        do {
            switch action {
            case "openUserConfig":
                let url = configFile.url
                if data["text"] as? String == "edit", !FileManager.default.fileExists(atPath:url.path) {
                    try configFile.save(next)
                }
                if data["text"] as? String == "edit" { NSWorkspace.shared.open(url) }
                else { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                return
            case "reloadUserConfig":
                let disk = UserConfigFile(url:configFile.url)
                guard disk.editable else {
                    configFile.checkForChanges()
                    inform("Check config.json and try again. Your current settings are unchanged.")
                    return
                }
                if disk.state == .missing {
                    guard confirm("Use default settings?", "The configuration file was removed. Reloading restores the default shortcuts, enables terminal history and turns on Claude Teams splits.", "Use Defaults") else { return }
                } else if !disk.value.scrollbackRestore && (previous.scrollbackRestore || !configFile.editable) {
                    guard confirm("Clear saved terminal history?", "This file turns off history and removes saved scrollback and prompts.", "Reload and Clear") else { return }
                }
                configFile = disk
            case "userConfigToggle":
                guard let value = data["value"] as? Bool else { return }
                switch data["field"] as? String {
                case "ghosttyTheme": next.ghosttyTheme = value
                case "scrollbackRestore": next.scrollbackRestore = value
                case "claudeTeamsSplits": next.claudeTeamsSplits = value
                default: return
                }
            case "setRootDirectory":
                let raw = data["text"] as? String ?? ""
                guard let normalized = UserConfig.normalizeRootDirectory(raw) else {
                    inform("Enter an absolute folder path or a path starting with ~.")
                    return
                }
                if !normalized.isEmpty {
                    var isDir: ObjCBool = false
                    guard FileManager.default.fileExists(atPath: normalized, isDirectory: &isDir), isDir.boolValue else {
                        inform("That folder doesn’t exist. Choose an existing directory.")
                        return
                    }
                }
                if next.rootDirectory == normalized { return }
                next.rootDirectory = normalized
            case "chooseRootDirectory":
                guard configFile.editable else {
                    inform("Check config.json under Advanced. Your settings are unchanged.")
                    return
                }
                let panel = NSOpenPanel()
                panel.canChooseDirectories = true
                panel.canChooseFiles = false
                panel.canCreateDirectories = true
                panel.allowsMultipleSelection = false
                panel.prompt = "Choose Root Directory"
                if let existing = configuredRootDirectory {
                    panel.directoryURL = URL(fileURLWithPath: existing, isDirectory: true)
                }
                panel.beginSheetModal(for: window) { [weak self] response in
                    if response == .OK, let path = panel.url?.path {
                        self?.configureUserPreferences("setRootDirectory", ["text": path])
                    }
                }
                return
            case "setShortcut":
                guard let id = data["shortcutAction"] as? String, let binding = data["binding"] as? String else { return }
                if case let .failure(error) = next.setShortcut(id, to:binding) { inform(error.message); return }
            case "resetShortcuts":
                next.resetShortcuts()
            default: return
            }
            if action != "reloadUserConfig" { try configFile.save(next) }
        } catch {
            inform(configFile.editable ? "Couldn’t save config.json. Your settings are unchanged." :
                   "Check config.json under Advanced. Your settings are unchanged.")
            return
        }
        // Only apply side effects once the new values are safely on disk.
        if !userConfig.scrollbackRestore && (previous.scrollbackRestore || action == "reloadUserConfig") {
            turnHistories.removeAll()
            scrollbackStore.clearAll()
        }
        if userConfig.shortcuts != previous.shortcuts {
            shortcutLabels = userConfig.shortcutLabels
            onShortcutsChanged?(userConfig)
        }
        if userConfig.ghosttyTheme != previous.ghosttyTheme { inform("Relaunch Geju to apply the terminal colors.") }
        else if userConfig.rootDirectory != previous.rootDirectory {
            inform(userConfig.rootDirectory.isEmpty ? "Terminal root directory reset to default." : "Terminal root directory saved.")
        }
        else if action == "reloadUserConfig" { inform("Reloaded config.json.") }
        else if action == "resetShortcuts" { inform("Keyboard shortcuts reset to defaults.") }
    }

    func stopRelay() {
        relayRevision &+= 1
        relayScreens.reset()
        relayWorkspace = ""
        relayToken = ""
        relayRunning = false
        relayControl = false
        panes.values.forEach { $0.remote = nil }
        supervisor.relay = ["enabled":false]
        // Stop all capabilities synchronously in the host. Restarting also
        // discards the old in-memory cookie store and any connected phones.
        supervisor.restart()
        changed("policy")
    }
    // One edit rotates one secret and restarts the gateway once.
    private func configureRelay(_ data:JSON) {
        let space = current.key, generation = relayRevision
        guard mode == "settings", data["revision"] as? String == String(generation),
              relayWorkspace.isEmpty || relayWorkspace == space,
              let access = data["access"] as? String, let push = data["push"] as? Bool else { return }
        if access == "off" {
            if !relayWorkspace.isEmpty { stopRelay() }
            return
        }
        guard access == "read" || access == "control" else { return }
        let control = access == "control", updating = !relayWorkspace.isEmpty
        if updating && control == relayControl && push == (supervisor.relay["push"] as? Bool == true) { return }
        let name = clean(current.name.isEmpty ? current.home : current.name,limit:90)
        var detail = "Paired devices can see terminal output, paths, task titles and any secrets printed in this workspace."
        detail += control
            ? "\n\nLimited controls allow acknowledging alerts, interrupting work, navigating idle agents and staging replies. If tool review is enabled, the phone can also approve supported actions."
            : "\n\nDevices have read-only access."
        detail += push
            ? "\n\nWeb Push is allowed. Registered devices receive alerts through their push service."
            : "\n\nPhone alerts are off."
        detail += updating ? "\n\nExisting devices must pair again." : "\n\nOnly pair trusted devices. Sharing stops when you quit."
        guard confirm(updating ? "Update phone access for “\(name)”?" : "Share “\(name)” with your phone?",
                      detail, updating ? "Reset Pairing" : "Start Sharing"),
              mode == "settings", current.key == space, relayRevision == generation else { return }
        let local = "http://127.0.0.1:\(profile.port)"
        let base:String
        if !relayWorkspace.isEmpty && relayWorkspace == current.key { base = relayBase }
        else {
            guard let raw = ask("Relay address",local,message:"Keep the loopback URL for this Mac. For a phone, use your existing HTTPS Tailscale Serve address forwarding to port \(profile.port). Geju won’t change Tailscale settings."),
                  let url = URLComponents(string:raw.trimmingCharacters(in:.whitespacesAndNewlines)),
                  let host = url.host?.lowercased(), url.user == nil, url.password == nil, url.fragment == nil, url.query == nil,
                  url.path.isEmpty || url.path == "/",
                  (url.scheme == "https" && host.hasSuffix(".ts.net") && host.utf8.allSatisfy({(48...57).contains($0) || (97...122).contains($0) || $0 == 46 || $0 == 45})) ||
                    (url.scheme == "http" && host == "127.0.0.1" && url.port == profile.port)
            else { inform("Use this Mac’s loopback URL or an HTTPS .ts.net origin."); return }
            base = (url.scheme ?? "https")+"://"+host+(url.port.map { ":\($0)" } ?? "")
        }
        guard mode == "settings", space == current.key, relayRevision == generation else { return }
        relayRevision &+= 1
        relayScreens.reset()
        relayWorkspace = space
        relayToken = id()+id()
        relayBase = base
        relayControl = control
        relayRunning = false
        panes.values.forEach { $0.remote = nil }
        supervisor.relay = ["enabled":true,"workspace":space,"secret":relayToken,"base":base,"control":control,"push":push]
        supervisor.restart()
        changed("policy")
    }

    func preference(_ action:String,_ data:JSON) {
        let space = current.key
        if action != "apiKey" && action != "compressMemory" {
            guard data["workspace"] as? String == space else { return }
        }
        switch action {
        case "configureRelay": configureRelay(data)
        case "copyLink":
            guard mode == "settings", data["revision"] as? String == String(relayRevision) else { return }
            guard relayRunning, relayWorkspace == space else { inform("Start sharing and wait for the relay to connect."); return }
            let base = relayBase, token = relayToken
            supervisor.call(["type":"pair"]) { [weak self] response in
                guard let self, self.relayToken == token, let code = response["code"] as? String, code.utf8.count == 32,
                      Launch.validSession("p"+code) else {
                    self?.inform("Couldn’t create a pairing link."); return
                }
                let paste = NSPasteboard.general
                paste.clearContents()
                paste.setString(base+"/#pair="+code,forType:.string)
                let change = paste.changeCount
                DispatchQueue.main.asyncAfter(deadline:.now()+120) {
                    if paste.changeCount == change { paste.clearContents() }
                }
                self.inform("One-use link copied. Pair within two minutes.")
            }
        case "disclose":
            guard mode == "settings", let enabled = data["value"] as? Bool,
                  enabled != disclosures.contains(space) else { return }
            provider.revoke()
            if !enabled { disclosures.remove(space) }
            else if confirm("Allow reviewed OpenAI requests?","Geju will show you the exact text before sending a request, including any selected memory, questions or ticket titles. Each request uses this profile’s API key and may incur charges. This permission resets on quit. Background CLI summaries are separate.","Ask Every Time"),
                    mode == "settings", current.key == space {
                disclosures.insert(space)
            }
            changed("policy")
        case "apiKey":
            guard let key = ask("OpenAI API key","",message:"Stored in the macOS Keychain for \(profile.name). Save an empty value to remove the key.",secret:true) else { return }
            let value = key.trimmingCharacters(in:.whitespacesAndNewlines)
            if value.isEmpty && !confirm("Remove your saved key?","Local Chief and the board will keep working.","Remove") { return }
            guard value.utf8.count < 1024 && value.utf8.allSatisfy({33...126 ~= $0}) else { inform("Check the key for spaces or invalid characters."); return }
            provider.revoke()
            inform(KeyVault.update(value,profile) ? (value.isEmpty ? "Key removed." : "API key saved in Keychain.") : "Keychain could not save the change.")
        case "askProvider","enrich","compressMemory": sendProvider(data,mode:action)
        default: break
        }
    }

    func submit(_ fields:JSON) {
        supervisor.call(fields) { [weak self] result in
            let ok = result["ok"] as? Bool == true && result["error"] == nil
            if let self, !self.stopping, ok,
               let action = fields["action"] as? String,
               ["memoryNote", "memoryEdit", "memoryRedact", "memoryForget", "memoryAblate", "memoryClean", "askChief", "createTicket", "moveTicket"].contains(action),
               let workspace = fields["workspace"] as? String {
                self.drainMemoryRollups(workspaceKey: workspace)
            }
            if let self, !self.stopping,
               let action = fields["action"] as? String, action == "memoryNote" || action == "memoryEdit",
               let nonce = fields["nonce"] as? String, let workspace = fields["workspace"] as? String {
                // A save can finish between JS documents. Match only the
                // original nonce in both copies and never echo saved text.
                self.memoryDrafts.receive(workspace,action:action,nonce:nonce,
                                          error:ok ? nil : (result["error"] as? String ?? "outcome_unknown"))
                guard self.webReady, self.publication > 0 else { return }
                let generation = self.document
                let receipt:JSON = ["workspace":workspace, "action":action, "nonce":nonce,
                                    "ok":ok,
                                    "error":result["error"] as? String ?? ""]
                self.web.callAsyncJavaScript(
                    "if (window.gejuDocument === generation) window.dispatchEvent(new CustomEvent('geju-memory-receipt',{detail:receipt}))",
                    arguments:["generation":generation,"receipt":receipt], in:nil, in:.page) { _ in }
            }
            if let error = result["error"] as? String {
                switch error {
                case "outcome_unknown": self?.inform("No receipt. Check the latest state before trying again.")
                case "controller_offline": self?.inform("Controller unavailable. Your terminals are still running.")
                case "stale","stale_approval": self?.inform("This item changed. Review the current version.")
                default: self?.inform(error.replacingOccurrences(of:"_",with:" ").capitalized)
                }
            } else if let text = result["info"] as? String { self?.inform(text) }
        }
    }
    func commandCore(_ action:String,_ data:JSON) {
        let crossWorkspaceActions:Set<String> = [
            "memoryNote","memoryEdit","memoryRedact","memoryForget","memoryAblate","memoryClean","memoryInspect",
            "resolve","cancelTask"
        ]
        let requestedSpace = data["workspace"] as? String ?? ""
        let space:String
        if crossWorkspaceActions.contains(action),
           let matched = layout.spaces.first(where:{ $0.key == requestedSpace }) {
            space = matched.key
        } else {
            guard requestedSpace == current.key else { return }
            space = current.key
        }
        guard let target = layout.spaces.first(where:{ $0.key == space }) else { return }
        let targetName = clean(target.name.isEmpty ? target.home : target.name,limit:100)
        var request:JSON = ["type":"desktop","workspace":space,"action":action,"cut":String(journal.seq)]
        for field in ["ticket","revision","text","target","incarnation","task","approval","choice","digest","nonce","status","seq","level","lo","mode","keep","query","toggle","collapse"] {
            if let value = data[field] as? String, value.utf8.count <= 4096 { request[field] = value }
        }
        if action == "ticketName" || action == "createTicket" {
            guard let edited = ask(action == "ticketName" ? "Rename ticket" : "Create a ticket",data["text"] as? String ?? "") else { return }
            request["text"] = clean(edited,limit:140)
        }
        if action == "memoryRedact" {
            let seq = request["seq"] as? String ?? "?"
            guard confirm("Ablate memory leaf #\(seq) in “\(targetName)”?",
                          "This permanently removes the leaf’s text and anchors and rebuilds ancestor dyadic summaries without it.",
                          "Ablate Leaf") else { return }
        }
        if action == "memoryAblate" {
            let level = Int(request["level"] as? String ?? "") ?? 1
            let lo = Int(request["lo"] as? String ?? "") ?? 0
            guard (0...20).contains(level), (0...1_048_576).contains(lo) else { return }
            let hi = lo + (1 << level) - 1
            guard confirm("Ablate memory block [\(lo)..\(hi)] in “\(targetName)”?",
                          "This permanently excises every leaf and cached summary inside [\(lo)..\(hi)] and rebuilds all ancestor dyadic summaries without it.",
                          "Ablate Block") else { return }
        }
        if action == "memoryClean" {
            // Derive the loss estimate from the projected revision, never
            // from a count supplied by the web view. Core rechecks on commit.
            guard let memory = board["memory"] as? JSON, memory["workspace"] as? String == space,
                  let revision = memory["revision"] as? String, revision == request["revision"] as? String,
                  let live = memory["liveCount"] as? Int, let tombstones = memory["redactedCount"] as? Int else {
                inform("Memory changed. Check this workspace again.")
                return
            }
            let mode = request["mode"] as? String
            if mode == "clear" {
                guard confirm("Reset memory in “\(targetName)”?",
                              "Permanently delete \(live) live entries, \(tombstones) tombstones and all summaries. Tickets and chat stay intact.",
                              "Reset Memory") else { return }
            } else if mode == "compact" {
                let keep:Int
                if let value = request["keep"] as? String {
                    guard let n = Int(value), n > 0 else { return }
                    keep = min(n,live)
                } else { keep = live }
                let loss = live - keep
                let prompt = loss > 0 ? "Delete \(loss) older entries in “\(targetName)”?" : "Compact memory in “\(targetName)”?"
                let detail = loss > 0 ? "Only the latest \(keep) of \(live) live entries will remain. " : "All \(live) live entries will remain. "
                let recovery = loss > 0 ? "Restore in Maintenance until this memory changes, you prune elsewhere or the controller restarts." : "This cannot be undone."
                guard confirm(prompt, detail + "This removes \(tombstones) tombstones, renumbers entries and can discard pinned summaries. " + recovery,
                              loss > 0 ? "Delete Older Entries" : "Compact Memory") else { return }
            } else if mode == "undo" {
                guard let count = memory["undoPrune"] as? Int, count > 0,
                      confirm("Restore \(count) older entries in “\(targetName)”?",
                              "Restore the previous ordering and summaries. Redacted text stays removed.",
                              "Restore Entries") else { return }
            } else { return }
        }
        if action == "resolve" && request["choice"] as? String == "allow" {
            let items = board["approvals"] as? [JSON] ?? []
            guard let item = items.first(where:{ $0["id"] as? String == request["approval"] as? String }),
                  let prompt = item["text"] as? String,
                  let target = item["target"] as? String, let pane = panes[target],
                  confirm("Deliver a task to “\(clean(pane.name,limit:52))”?",prompt,"Send to Inbox") else { return }
        }
        if !crossWorkspaceActions.contains(action) {
            guard current.key == space else { return }
        } else {
            guard layout.spaces.contains(where:{ $0.key == space }) else { return }
        }
        request["cut"] = String(journal.seq)
        submit(request)
    }
}
