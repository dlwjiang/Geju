import Foundation

struct Launch {
    static let common = ["SessionStart","UserPromptSubmit","Stop","PreToolUse","PostToolUse",
                         "PermissionRequest","SubagentStart","SubagentStop"]
    static let passThrough = Set(["--help","--version","-h","-V","-v","-p","--print","--headless","--non-interactive","--prompt"])
    static let commands = Set(["exec","e","review","login","logout","auth","doctor","app-server","mcp","mcp-server",
                               "completion","config","settings","models","update","upgrade","plugin","plugins","sandbox",
                               "debug","install","uninstall","features","hooks","serve","help","version","list","changelog"])
    static func interactive(_ args:[String]) -> Bool {
        if let first = args.first, commands.contains(first) { return false }
        return !args.contains(where:{passThrough.contains($0) || $0.hasPrefix("--prompt=")})
    }

    // MCP processes belong to one pane. A shared or remote AgY server can
    // outlive that pane and cannot safely inherit its conversation identity.
    static func localAgyTools(_ args: [String]) -> Bool {
        let shared = ["--server", "--remote-agent", "--remote-control", "--project", "--new-project", "--hub"]
        let commands = ["server", "acp", "agent", "agents", "agentview", "conversations", "usage", "remote-control", "mic-serve"]
        return interactive(args) && !commands.contains(args.first ?? "") &&
            !args.contains { flag in
                flag.hasPrefix("--no-server=") || shared.contains { flag == $0 || flag.hasPrefix($0 + "=") }
            }
    }

    static func config(_ object:JSON) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject:object,options:[.withoutEscapingSlashes,.sortedKeys])
        else { return "{}" }
        return String(decoding:data,as:UTF8.self)
    }

    static func hook(_ event:String) -> String { "\"$GEJU_BIN\" hook " + event }
    static func hooks(_ names:[String],timeout:Int) -> JSON {
        var map:JSON = [:]
        for name in names {
            map[name] = [["hooks":[["type":"command","command":hook(name),"timeout":timeout]]]]
        }
        return map
    }

    static func arguments(_ agent:Agent, _ args:[String], enabled:Bool, mcp:Bool = false) -> [String] {
        guard enabled, interactive(args) else { return args }
        var injected = [String]()
        switch agent {
        case .codex:
            if !args.contains(where:{$0.contains("hooks")}) {
                // A single CLI layer, without disabling Codex's hook trust prompt.
                for event in common + ["Interrupt","SessionEnd"] {
                    injected += ["-c","hooks.\(event)=[{hooks=[{type=\"command\",command='''\(hook(event))'''}]}]"]
                }
            }
            if mcp && !args.contains(where:{$0.contains("mcp_servers.geju")}) {
                injected += ["-c",#"mcp_servers.geju.command="geju""#,"-c",#"mcp_servers.geju.args=["mcp"]"#,
                             "-c",#"mcp_servers.geju.env_vars=["GEJU_SOCK","GEJU_SURFACE","GEJU_LAUNCH","GEJU_BIN","GEJU_CHIEF"]"#]
            }
        case .claude:
            if !args.contains(where:{$0.hasPrefix("--settings")}) {
                injected += ["--settings", config([
                    "hooks": hooks(common + ["PostToolUseFailure","SessionEnd"],timeout:55),
                    "statusLine": ["type":"command","command":"\"$GEJU_BIN\" statusline"]
                ])]
            }
            if mcp && !args.contains(where:{$0.hasPrefix("--mcp-config")}) {
                injected += ["--mcp-config",config(["mcpServers":["geju":["command":"geju","args":["mcp"]]]])]
            }
        case .agy:
            if !args.contains(where:{$0.hasPrefix("--settings")}) {
                injected += ["--settings",config(["statusLine":["type":"command","command":"\"$GEJU_BIN\" statusline",
                                                                  "stack_with_default":false]])]
            }
        case .gemini, .shell: break
        }
        return injected + args
    }

    static func executable(_ agent:Agent, path:String) -> String? {
        guard agent != .shell else { return nil }
        return executable(named: agent.rawValue, path: path)
    }

    static func executable(named binary:String, path:String) -> String? {
        guard !binary.isEmpty, !binary.contains("/"), !binary.utf8.contains(0) else {
            if binary.hasPrefix("/") && FileManager.default.isExecutableFile(atPath:binary) { return binary }
            return nil
        }
        for dir in path.split(separator:":") where dir.hasPrefix("/") {
            let file = URL(fileURLWithPath:String(dir)).appendingPathComponent(binary)
            let resolved = file.resolvingSymlinksInPath().path
            guard !resolved.contains("/cmux.app/"), !resolved.contains("/cmux DEV.app/"),
                  !resolved.contains("/.cmux/bin/"), !resolved.contains("/cmuxterm/bin/"),
                  !resolved.hasSuffix("/bin/geju"), FileManager.default.isExecutableFile(atPath:file.path) else { continue }
            return file.path
        }
        return nil
    }

    static func session(_ agent:Agent, args:[String]) -> String? {
        var prefix = ["--resume"]
        if agent == .agy { prefix = ["--conversation","--resume","-r"] }
        if agent == .codex { prefix = ["resume"] }
        for (i,key) in args.enumerated() where prefix.contains(key) && args.indices.contains(i+1) {
            let value = args[i+1]
            if validConversation(value) { return value }
        }
        return nil
    }
    static func validConversation(_ value:String) -> Bool {
        // CLI selectors may resolve to another session on the next launch.
        validSession(value) && !["latest","last","recent","previous","new","current"].contains(value.lowercased()) &&
            !value.utf8.allSatisfy { (48...57).contains($0) }
    }
    static func validSession(_ value:String) -> Bool {
        !value.isEmpty && value.utf8.count < 128 && value.first != "-" &&
            value.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }
    }

    // Keep identifiers lossless. Dropping a malformed turn, worker or request ID
    // would turn scoped callbacks into anonymous events against the current turn.
    private static let identifiers = [
        "conversationId","session_id","conversation_id","thread_id","rootConversationId","root_conversation_id",
        "parentConversationId","parent_conversation_id","agent_id","agentId","subagent_id","childId",
        "turnId","turn_id","turn_uuid","parent_turn_id","parentTurnId",
        "tool_use_id","toolUseId","toolCallId","request_id","event_id","eventId"
    ]
    private static let flags = ["fullyIdle","fully_idle","tool_confirmation_pending","toolConfirmationPending",
                                "run_in_background","runInBackground","is_background","isBackground","detached"]
    private static let counts = ["task_count","taskCount","subagent_count","subagentCount"]
    static func validLifecycle(_ payload:JSON) -> Bool {
        func validID(_ value:Any?) -> Bool {
            if value == nil || value is NSNull { return true }
            guard let s = value as? String else { return false }
            return s.unicodeScalars.count <= 160 && clean(s) == s
        }
        guard payload["invalidLifecycle"] == nil,
              identifiers.allSatisfy({validID(payload[$0])}),
              validID((payload["toolCall"] as? JSON)?["id"]) else { return false }
        for key in flags {
            if let v = payload[key], !(v is NSNull), StatusLine.boolValue(v) == nil { return false }
        }
        for key in counts {
            if let v = payload[key], !(v is NSNull) {
                guard let d = StatusLine.numDouble(v), let n = Int(exactly:d), n >= 0 else { return false }
            }
        }
        if let sub = payload["subagents"], !(sub is NSNull), !(sub is [Any]) {
            guard let d = StatusLine.numDouble(sub), let n = Int(exactly:d), n >= 0 else { return false }
        }
        return true
    }

    static func reduced(_ payload:JSON) -> JSON {
        var minimal:JSON = [:]
        if !validLifecycle(payload) { minimal["invalidLifecycle"] = true }
        for key in identifiers + ["hook_event_name","hookEventName","event","tool_name","terminationReason","termination_reason",
                                  "notificationType","notification_type","agent_state","agentState","conversation_title","session_title"] {
            if let s = payload[key] as? String { minimal[key] = clean(s) }
        }
        for key in flags + counts {
            if let n = payload[key] as? NSNumber { minimal[key] = n }
        }
        if minimal["subagent_count"] == nil && minimal["subagentCount"] == nil,
           let count = StatusLine.activeSubagentCount(payload["subagents"]) {
            minimal["subagent_count"] = count
        }
        if Observation.hasError(payload["error"]) { minimal["error"] = true }
        if let call = payload["toolCall"] as? JSON {
            minimal["toolCall"] = ["name":clean(call["name"] as? String ?? ""),"id":clean(call["id"] as? String ?? "")]
        }
        let telemetry = StatusLine.telemetry(payload)
        if !telemetry.model.isEmpty { minimal["model_name"] = telemetry.model }
        if !telemetry.effort.isEmpty { minimal["model_effort"] = telemetry.effort }
        if !telemetry.mode.isEmpty { minimal["cycle_mode"] = telemetry.mode }
        if let ctx = telemetry.contextPct { minimal["context_pct"] = ctx }
        if let over200k = telemetry.exceeds200k { minimal["exceeds_200k_tokens"] = over200k }
        if let quota = telemetry.quotaPct { minimal["quota_pct"] = quota }
        if let resetSec = telemetry.quotaResetSec { minimal["quota_reset_seconds"] = resetSec }
        if let sandbox = telemetry.sandbox { minimal["sandbox"] = sandbox }
        if let cost = telemetry.costUsd {
            minimal["cost_usd"] = cost
            if telemetry.costEstimated == true { minimal["cost_estimated"] = true }
        }
        return minimal
    }
}
