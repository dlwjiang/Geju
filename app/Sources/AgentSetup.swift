import AppKit

// Session-local setup state. Only an explicitly chosen Chief is persisted.
struct AgentSetup {
    var open = false
    var firstRun = false
    var checking = false
    var discovery:AgentDiscovery?

    mutating func dismiss() {
        open = false
        firstRun = false
        discovery = nil
    }

    var recommended:String? {
        guard let discovery else { return nil }
        if discovery.codexAuth == "chatgpt" { return "codex" }
        return ["claude","agy","codex"].first(where:discovery.installed.contains)
    }

    func projection(preferred:String,running:Bool) -> JSON {
        var fields:JSON = ["open":open, "firstRun":firstRun, "checking":checking,
                           "installed":discovery?.installed ?? [], "codexAuth":discovery?.codexAuth ?? "unknown",
                           "preferred":preferred, "running":running]
        fields["recommended"] = recommended
        return fields
    }
}

extension Desktop {
    // An existing window layout predates setup for many users. Leave those
    // users at their terminals and let them opt in from Settings.
    func presentFirstSetup() {
        guard !FileManager.default.fileExists(atPath:profile.file.path) else { return }
        mode = "settings"
        agentSetup.firstRun = true
        agentSetup.open = true
        refreshAgentSetup()
    }

    private func refreshAgentSetup() {
        guard agentSetup.open, !agentSetup.checking else { return }
        agentSetup.checking = true
        schedule()
        let profile = self.profile
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            let discovery = AgentDiscovery.scan(profile)
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.stopping else { return }
                self.agentSetup.checking = false
                guard self.mode == "settings", self.agentSetup.open else { return }
                self.agentSetup.discovery = discovery
                self.schedule()
            }
        }
    }

    func handleAgentSetup(_ action:String,_ text:String) {
        guard !stopping, mode == "settings" else { return }
        if action == "agentSetupOpen" {
            guard !agentSetup.open else { return }
            agentSetup.open = true
            refreshAgentSetup()
            schedule()
            return
        }
        guard agentSetup.open else { return }
        switch action {
        case "agentSetupRefresh":
            refreshAgentSetup()
        case "agentSetupCopy":
            // Never execute an install or login, or copy text supplied by the page.
            let commands = ["install":"npm install -g @openai/codex","login":"codex login"]
            guard let command = commands[text] else { return }
            NSPasteboard.general.clearContents()
            if NSPasteboard.general.setString(command,forType:.string) {
                inform("Command copied. Run it in Terminal, then refresh Agent setup.")
            }
        case "agentSetupSettings":
            if !agentSetup.firstRun {
                settingsDestination = "app"
                settingsVisit &+= 1
            }
            agentSetup.dismiss()
            schedule()
        case "agentSetupFinish":
            if !text.isEmpty {
                guard !agentSetup.checking, Layout.chiefClis.contains(text),
                      agentSetup.discovery?.installed.contains(text) == true else { return }
                layout.chiefCli = text
            }
            // The ordinary mode transition saves the preference, mounts the
            // first shell if needed and leaves any running Chief untouched.
            perform("terminal")
        default: break
        }
    }
}
