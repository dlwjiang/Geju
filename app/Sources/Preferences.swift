import Foundation
import AppKit
import WebKit

extension Desktop {
    func stopRelay() {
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
    private func startRelay(_ control:Bool, push:Bool = false) {
        let space = current.key
        let title = control ? "Enable limited phone controls?" : "Share this workspace with Relay?"
        let detail = control
            ? "Paired devices can acknowledge alerts, interrupt work, navigate idle agents and stage unsubmitted text in a verified empty prompt. If tool review is enabled, the phone can also approve supported actions. This resets pairing."
            : "The local gateway can show terminal contents, paths, task titles and any secrets printed in this workspace. Only pair trusted devices. Sharing stops when you turn it off or quit."
        guard confirm(title,detail,control ? "Enable Controls" : "Start Read Only"), space == current.key else { return }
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
        guard space == current.key else { return }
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
        case "relay":
            if !relayWorkspace.isEmpty { stopRelay() }
            else { startRelay(false) }
        case "relayControl":
            guard relayWorkspace == space else { return }
            startRelay(!relayControl,push:supervisor.relay["push"] as? Bool == true)
        case "relayPush":
            guard relayWorkspace == space else {return}
            let on = supervisor.relay["push"] as? Bool == true
            if !on && !confirm("Enable Web Push for this workspace?",
                "A paired device can register for notifications. When registered, the gateway sends notification data through the device’s push service. Pairing will reset.","Allow Web Push") {return}
            guard current.key == space, relayWorkspace == space else { return }
            supervisor.relay["push"]=(!on)
            relayToken = id()+id()
            supervisor.relay["secret"]=relayToken
            supervisor.relay["sessions"]=nil
            relayRunning=false
            supervisor.restart()
            changed("policy")
        case "copyLink":
            guard relayRunning, relayWorkspace == space else { inform("Start Relay and wait for it to connect."); return }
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
            provider.revoke()
            if disclosures.contains(space) { disclosures.remove(space) }
            else if confirm("Allow reviewed requests in this workspace?","Chief can send a question and selected ticket titles to OpenAI only after you review them. The workspace returns to Local Only on quit.","Allow Reviews"),
                    current.key == space {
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
               ["memoryNote", "memoryEdit", "memoryRedact", "memoryAblate"].contains(action),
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
