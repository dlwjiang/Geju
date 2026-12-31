import Foundation
import Darwin

enum AgyIntegrationHealth: String {
    case ready
    case notInstalled = "not_installed"
    case needsUpdate = "needs_update"
    case conflict
    case disabled
    case invalidConfig = "invalid_config"
}

enum AgyStatusLineKind: String {
    case geju
    case cmux
    case custom
    case none
    case invalid
}

struct AgyIntegrationStatus: Equatable {
    let health: AgyIntegrationHealth
    let pluginInstalled: Bool
    let pluginUpToDate: Bool
    let pluginDisabled: Bool
    let statusLine: AgyStatusLineKind
    let cmuxHooks: [String]
    let invalidFiles: [String]
    let summary: String
    let detail: String

    var asJSON: JSON {
        [
            "health": health.rawValue,
            "pluginInstalled": pluginInstalled,
            "pluginUpToDate": pluginUpToDate,
            "pluginDisabled": pluginDisabled,
            "statusLine": statusLine.rawValue,
            "cmuxHooks": cmuxHooks,
            "invalidFiles": invalidFiles,
            "summary": summary,
            "detail": detail,
        ]
    }
}

struct AgySetupResult: Equatable {
    let actions: [String]
    let backups: [String]
    let status: AgyIntegrationStatus
}

struct AgySetupError: Error, LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

enum AgySetup {
    static let pluginMarker = "# geju-agy-statusline v1"
    static let statusLineCommand = "\"$HOME/.gemini/config/plugins/geju/statusline.sh\""

    static func pluginDir(home: URL) -> URL {
        home.appendingPathComponent(".gemini/config/plugins/geju", isDirectory: true)
    }
    static func pluginManifest(home: URL) -> URL {
        pluginDir(home: home).appendingPathComponent("plugin.json")
    }
    static func pluginHooks(home: URL) -> URL {
        pluginDir(home: home).appendingPathComponent("hooks.json")
    }
    static func pluginSkill(home: URL) -> URL {
        pluginDir(home: home).appendingPathComponent("skills/geju/SKILL.md")
    }
    static func pluginMCP(home: URL) -> URL {
        pluginDir(home: home).appendingPathComponent("mcp_config.json")
    }
    static func pluginStatusLine(home: URL) -> URL {
        pluginDir(home: home).appendingPathComponent("statusline.sh")
    }
    static func globalHooksFile(home: URL) -> URL {
        home.appendingPathComponent(".gemini/config/hooks.json")
    }
    static func globalConfigFile(home: URL) -> URL {
        home.appendingPathComponent(".gemini/config/config.json")
    }
    static func settingsFile(home: URL) -> URL {
        home.appendingPathComponent(".gemini/antigravity-cli/settings.json")
    }

    static func pluginManifestJSON() -> JSON {
        [
            "name": "geju",
            "version": "1.1.0",
            "description": "Geju terminal status, workspace memory and shared agent inbox."
        ]
    }

    // Run the installed executable directly. Session identity comes from the
    // integrated launch and must never go into a global plugin file.
    static func pluginMCPJSON(binary: String) -> JSON {
        ["mcpServers": ["geju": ["command": binary, "args": ["mcp", "--agy-plugin"]]]]
    }

    private static func managedBinary(_ config: JSON) -> String? {
        guard let servers = config["mcpServers"] as? JSON, let geju = servers["geju"] as? JSON,
              let binary = geju["command"] as? String, binary.hasPrefix("/"),
              Launch.config(config) == Launch.config(pluginMCPJSON(binary: binary)) else { return nil }
        return binary
    }

    static func hookCommand(_ event: String) -> String {
        let fallback = event == "PreToolUse" ? #"{"decision":"allow"}"# : "{}"
        return "if [ -n \"${GEJU_LAUNCH:-}\" ] && [ -x \"${GEJU_BIN:-}\" ]; then exec \"$GEJU_BIN\" hook --agy \(event); else printf '%s\\n' '\(fallback)'; fi"
    }

    static func pluginHooksJSON() -> JSON {
        func handler(_ event: String) -> JSON {
            ["type": "command", "command": hookCommand(event), "timeout": 10]
        }
        let askMatcher = "ask_question|request_user_input"
        return [
            "geju": [
                "SessionStart": [handler("SessionStart")],
                "PreInvocation": [handler("PreInvocation")],
                "PreToolUse": [["matcher": askMatcher, "hooks": [handler("PreToolUse")]]],
                "PostToolUse": [["matcher": askMatcher, "hooks": [handler("PostToolUse")]]],
                "Stop": [handler("Stop")],
            ]
        ]
    }

    static func statusLineScript(fallbackBin: String? = nil) -> String {
        var extraLine = ""
        if let raw = fallbackBin?.trimmingCharacters(in: .whitespacesAndNewlines),
           !raw.isEmpty, raw.hasPrefix("/"), !raw.contains("\n"), !raw.contains("\r"), !raw.utf8.contains(0) {
            let quoted = "'" + raw.replacingOccurrences(of: "'", with: "'\\''") + "'"
            extraLine = "\nif [ -x \(quoted) ]; then\n  exec \(quoted) statusline\nfi"
        }
        return """
        #!/bin/sh
        \(pluginMarker)
        # Managed by Geju. Inside a Geju pane, streams telemetry to the native cockpit bar.
        # Outside Geju, falls back to Geju's standalone ANSI statusline if available.
        if [ -n "${GEJU_LAUNCH:-}" ] && [ -x "${GEJU_BIN:-}" ]; then
          exec "$GEJU_BIN" statusline
        fi
        for bin in "${GEJU_BIN:-}" "$HOME/.local/bin/geju" "/Applications/geju.app/Contents/Resources/bin/geju"; do
          if [ -n "$bin" ] && [ -x "$bin" ]; then
            exec "$bin" statusline
          fi
        done\(extraLine)
        if command -v geju >/dev/null 2>&1; then
          exec geju statusline
        fi
        exit 0
        """
    }

    private static func isCmuxReference(_ text: String) -> Bool {
        let low = text.lowercased()
        return low.contains("agy-cmux-bridge") || low.contains("agy-statusline.py")
            || low.contains("flight-strips-bridge") || low.contains("/cmux/")
            || low.contains("cmux-dark-trench") || low.contains("cmux.app")
    }

    private static func collectCommands(_ value: Any) -> [String] {
        if let dict = value as? JSON {
            var out: [String] = []
            if let cmd = dict["command"] as? String { out.append(cmd) }
            for v in dict.values { out += collectCommands(v) }
            return out
        }
        if let list = value as? [Any] {
            return list.flatMap { collectCommands($0) }
        }
        return []
    }

    private static func detectCmuxHooks(in dict: JSON) -> [String] {
        var names: [String] = []
        for (key, value) in dict {
            let lowKey = key.lowercased()
            let keyMatches = lowKey == "cmux" || lowKey.contains("cmux") || lowKey == "flight-strips-bridge"
            let cmdMatches = collectCommands(value).contains(where: isCmuxReference)
            if keyMatches || cmdMatches { names.append(key) }
        }
        return names.sorted()
    }

    private static func classifyStatusLine(_ settings: JSON) -> AgyStatusLineKind {
        guard let raw = settings["statusLine"] else { return .none }
        guard let sl = raw as? JSON, let cmd = sl["command"] as? String else { return .custom }
        let trimmed = cmd.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return .none }
        if trimmed.contains("plugins/geju/statusline.sh") || trimmed.contains("GEJU_BIN") || trimmed.contains("geju statusline") {
            return .geju
        }
        if isCmuxReference(trimmed) { return .cmux }
        return .custom
    }

    private static func readJSON(_ url: URL) throws -> JSON? {
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        let data = try Data(contentsOf: url)
        if data.isEmpty { return [:] }
        guard let parsed = try JSONSerialization.jsonObject(with: data) as? JSON else {
            throw AgySetupError(message: "\(url.path) is not a JSON object.")
        }
        return parsed
    }

    private static func encodePrettyJSON(_ object: JSON) throws -> Data {
        var data = try JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        data.append(0x0A)
        return data
    }

    private static func writeAtomic(_ data: Data, to url: URL, mode: mode_t = 0o644) throws {
        let fm = FileManager.default
        let dir = url.deletingLastPathComponent()
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let tmp = dir.appendingPathComponent(".\(url.lastPathComponent).geju-tmp-\(id())")
        try data.write(to: tmp, options: .withoutOverwriting)
        guard chmod(tmp.path, mode) == 0 else {
            let code = errno
            try? fm.removeItem(at: tmp)
            throw AgySetupError(message: "Could not set permissions on \(url.path) (\(String(cString: strerror(code)))).")
        }
        guard rename(tmp.path, url.path) == 0 else {
            let code = errno
            try? fm.removeItem(at: tmp)
            throw AgySetupError(message: "Could not replace \(url.path) (\(String(cString: strerror(code)))).")
        }
    }

    private static func backupIfNeeded(_ url: URL) throws -> String? {
        let fm = FileManager.default
        guard fm.fileExists(atPath: url.path) else { return nil }
        let backup = URL(fileURLWithPath: url.path + ".geju.bak")
        guard !fm.fileExists(atPath: backup.path) else { return nil }
        try fm.copyItem(at: url, to: backup)
        return backup.path
    }

    static func inspect(home: URL = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)) -> AgyIntegrationStatus {
        let fm = FileManager.default
        var invalidFiles: [String] = []

        let manifestURL = pluginManifest(home: home)
        let hooksURL = pluginHooks(home: home)
        let scriptURL = pluginStatusLine(home: home)
        let hasManifest = fm.fileExists(atPath: manifestURL.path)
        let hasHooks = fm.fileExists(atPath: hooksURL.path)
        let hasScript = fm.isExecutableFile(atPath: scriptURL.path)
        let pluginInstalled = hasManifest && hasHooks && hasScript

        var pluginUpToDate = false
        if pluginInstalled,
           let manifest = try? encodePrettyJSON(pluginManifestJSON()),
           (try? Data(contentsOf: manifestURL)) == manifest,
           let mcp = try? readJSON(pluginMCP(home: home)),
           let binary = managedBinary(mcp),
           fm.isExecutableFile(atPath: binary),
           fm.isReadableFile(atPath: pluginSkill(home: home).path),
           let expectedHooks = try? encodePrettyJSON(pluginHooksJSON()),
           let actualHooks = try? Data(contentsOf: hooksURL),
           let scriptText = try? String(contentsOf: scriptURL, encoding: .utf8) {
            pluginUpToDate = (actualHooks == expectedHooks) && scriptText.contains(pluginMarker)
        }

        var pluginDisabled = false
        if let cfg = try? readJSON(globalConfigFile(home: home)),
           let plugins = cfg["plugins"] as? JSON,
           let entry = plugins["geju"] as? JSON,
           let enabled = entry["enabled"] as? Bool, !enabled {
            pluginDisabled = true
        }

        let statusLine: AgyStatusLineKind
        let settingsURL = settingsFile(home: home)
        do {
            if let settings = try readJSON(settingsURL) {
                statusLine = classifyStatusLine(settings)
            } else {
                statusLine = .none
            }
        } catch {
            statusLine = .invalid
            invalidFiles.append(settingsURL.path)
        }

        var cmuxHooks: [String] = []
        let globalHooksURL = globalHooksFile(home: home)
        do {
            if let hooks = try readJSON(globalHooksURL) {
                cmuxHooks = detectCmuxHooks(in: hooks)
            }
        } catch {
            invalidFiles.append(globalHooksURL.path)
        }

        if !invalidFiles.isEmpty {
            return AgyIntegrationStatus(
                health: .invalidConfig,
                pluginInstalled: pluginInstalled,
                pluginUpToDate: pluginUpToDate,
                pluginDisabled: pluginDisabled,
                statusLine: statusLine,
                cmuxHooks: cmuxHooks,
                invalidFiles: invalidFiles,
                summary: "Invalid JSON config",
                detail: "Fix JSON syntax in \(invalidFiles.joined(separator: ", ")) before running Geju setup."
            )
        }

        if pluginDisabled {
            return AgyIntegrationStatus(
                health: .disabled,
                pluginInstalled: pluginInstalled,
                pluginUpToDate: pluginUpToDate,
                pluginDisabled: true,
                statusLine: statusLine,
                cmuxHooks: cmuxHooks,
                invalidFiles: [],
                summary: "Plugin disabled",
                detail: "The geju plugin is disabled in ~/.gemini/config/config.json. Run `agy plugin enable geju` or click Enable."
            )
        }

        if statusLine == .cmux || !cmuxHooks.isEmpty {
            var reasons: [String] = []
            if statusLine == .cmux { reasons.append("settings.json still uses a cmux statusLine") }
            if !cmuxHooks.isEmpty { reasons.append("hooks.json still has legacy cmux hooks (\(cmuxHooks.joined(separator: ", ")))") }
            return AgyIntegrationStatus(
                health: .conflict,
                pluginInstalled: pluginInstalled,
                pluginUpToDate: pluginUpToDate,
                pluginDisabled: false,
                statusLine: statusLine,
                cmuxHooks: cmuxHooks,
                invalidFiles: [],
                summary: "Legacy cmux conflict",
                detail: reasons.joined(separator: "; ") + ". Install cleans these up with automatic .geju.bak backups."
            )
        }

        if !pluginInstalled && statusLine != .geju {
            return AgyIntegrationStatus(
                health: .notInstalled,
                pluginInstalled: false,
                pluginUpToDate: false,
                pluginDisabled: false,
                statusLine: statusLine,
                cmuxHooks: [],
                invalidFiles: [],
                summary: "Not installed",
                detail: "Install terminal hooks, the Geju skill and local MCP tools for Antigravity CLI."
            )
        }

        if !pluginInstalled || !pluginUpToDate || statusLine != .geju {
            var missing: [String] = []
            if !pluginInstalled { missing.append("plugin files missing") }
            else if !pluginUpToDate { missing.append("plugin update available") }
            if statusLine == .custom { missing.append("settings.json uses a custom statusLine") }
            else if statusLine != .geju { missing.append("settings.json statusLine not configured") }
            return AgyIntegrationStatus(
                health: .needsUpdate,
                pluginInstalled: pluginInstalled,
                pluginUpToDate: pluginUpToDate,
                pluginDisabled: false,
                statusLine: statusLine,
                cmuxHooks: [],
                invalidFiles: [],
                summary: "Update needed",
                detail: missing.joined(separator: "; ") + "."
            )
        }

        return AgyIntegrationStatus(
            health: .ready,
            pluginInstalled: true,
            pluginUpToDate: true,
            pluginDisabled: false,
            statusLine: .geju,
            cmuxHooks: [],
            invalidFiles: [],
            summary: "Ready",
            detail: "New Antigravity sessions have Geju status tracking, workspace memory and the Geju skill. Each workspace controls whether agents can share tasks."
        )
    }

    static func install(
        home: URL = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true),
        cleanCmux: Bool = true,
        fallbackBin: String,
        skillFile: URL
    ) throws -> AgySetupResult {
        var actions: [String] = []
        var backups: [String] = []

        // Validate existing JSON files before making any mutations.
        let settingsURL = settingsFile(home: home)
        var settings = try readJSON(settingsURL) ?? [:]

        let globalHooksURL = globalHooksFile(home: home)
        let globalHooks = try readJSON(globalHooksURL)

        let globalConfigURL = globalConfigFile(home: home)
        let globalConfig = try readJSON(globalConfigURL)

        // 1. Write the self-contained Antigravity plugin (~/.gemini/config/plugins/geju/).
        guard fallbackBin.hasPrefix("/"), FileManager.default.isExecutableFile(atPath: fallbackBin),
              let skill = try? Data(contentsOf: skillFile), !skill.isEmpty else {
            throw AgySetupError(message: "Geju needs its bundled CLI and skill to install the Antigravity plugin.")
        }
        let mcpData = try encodePrettyJSON(pluginMCPJSON(binary: fallbackBin))
        let mcpURL = pluginMCP(home: home)
        if let existing = try readJSON(mcpURL), managedBinary(existing) == nil {
            throw AgySetupError(message: "Custom MCP configuration found at \(mcpURL.path). Move it before updating the Geju plugin.")
        }
        let manifestData = try encodePrettyJSON(pluginManifestJSON())
        try writeAtomic(manifestData, to: pluginManifest(home: home), mode: 0o644)

        let hooksData = try encodePrettyJSON(pluginHooksJSON())
        try writeAtomic(hooksData, to: pluginHooks(home: home), mode: 0o644)
        try writeAtomic(skill, to: pluginSkill(home: home))
        try writeAtomic(mcpData, to: mcpURL)

        let scriptData = Data((statusLineScript(fallbackBin: fallbackBin) + "\n").utf8)
        try writeAtomic(scriptData, to: pluginStatusLine(home: home), mode: 0o755)
        actions.append("Installed plugin at \(pluginDir(home: home).path)")

        // 2. Re-enable plugin in ~/.gemini/config/config.json if previously disabled.
        if var cfg = globalConfig,
           var plugins = cfg["plugins"] as? JSON,
           var entry = plugins["geju"] as? JSON,
           entry["enabled"] as? Bool == false {
            if let bak = try backupIfNeeded(globalConfigURL) { backups.append(bak) }
            entry["enabled"] = true
            plugins["geju"] = entry
            cfg["plugins"] = plugins
            try writeAtomic(try encodePrettyJSON(cfg), to: globalConfigURL, mode: 0o644)
            actions.append("Re-enabled geju plugin in \(globalConfigURL.path)")
        }

        // 3. Configure statusLine in ~/.gemini/antigravity-cli/settings.json (preserving all other keys).
        let desiredStatusLine: JSON = [
            "type": "command",
            "command": statusLineCommand,
            "stack_with_default": false,
        ]
        let existingSL = settings["statusLine"] as? JSON
        let alreadyMatches = existingSL?["type"] as? String == "command"
            && existingSL?["command"] as? String == statusLineCommand
            && (existingSL?["stack_with_default"] as? Bool) == false
        if !alreadyMatches {
            if let bak = try backupIfNeeded(settingsURL) { backups.append(bak) }
            settings["statusLine"] = desiredStatusLine
            try writeAtomic(try encodePrettyJSON(settings), to: settingsURL, mode: 0o644)
            actions.append("Updated statusLine in \(settingsURL.path)")
        }

        // 4. Clean up legacy cmux hooks from ~/.gemini/config/hooks.json (preserving all other hooks).
        if cleanCmux, var hooks = globalHooks {
            let legacy = detectCmuxHooks(in: hooks)
            if !legacy.isEmpty {
                if let bak = try backupIfNeeded(globalHooksURL) { backups.append(bak) }
                for key in legacy { hooks.removeValue(forKey: key) }
                try writeAtomic(try encodePrettyJSON(hooks), to: globalHooksURL, mode: 0o644)
                actions.append("Removed legacy cmux hooks (\(legacy.joined(separator: ", "))) from \(globalHooksURL.path)")
            }
        }

        return AgySetupResult(actions: actions, backups: backups, status: inspect(home: home))
    }

    static func uninstall(home: URL = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)) throws -> AgySetupResult {
        let fm = FileManager.default
        var actions: [String] = []
        var backups: [String] = []

        let dir = pluginDir(home: home)
        if fm.fileExists(atPath: dir.path) {
            try fm.removeItem(at: dir)
            actions.append("Removed plugin \(dir.path)")
        }

        let settingsURL = settingsFile(home: home)
        if var settings = try readJSON(settingsURL), classifyStatusLine(settings) == .geju {
            if let bak = try backupIfNeeded(settingsURL) { backups.append(bak) }
            settings.removeValue(forKey: "statusLine")
            try writeAtomic(try encodePrettyJSON(settings), to: settingsURL, mode: 0o644)
            actions.append("Removed Geju statusLine from \(settingsURL.path)")
        }

        return AgySetupResult(actions: actions, backups: backups, status: inspect(home: home))
    }
}
