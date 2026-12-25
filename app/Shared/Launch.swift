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
                for event in common {
                    injected += ["-c","hooks.\(event)=[{hooks=[{type=\"command\",command='''\(hook(event))'''}]}]"]
                }
            }
            if mcp && !args.contains(where:{$0.contains("mcp_servers.geju")}) {
                injected += ["-c",#"mcp_servers.geju.command="geju""#,"-c",#"mcp_servers.geju.args=["mcp"]"#,
                             "-c",#"mcp_servers.geju.env_vars=["GEJU_SOCK","GEJU_SURFACE","GEJU_LAUNCH","GEJU_BIN"]"#]
            }
        case .claude:
            if !args.contains(where:{$0.hasPrefix("--settings")}) {
                injected += ["--settings", config(["hooks":hooks(common + ["PostToolUseFailure","SessionEnd"],timeout:55)])]
            }
            if mcp && !args.contains(where:{$0.hasPrefix("--mcp-config")}) {
                injected += ["--mcp-config",config(["mcpServers":["geju":["command":"geju","args":["mcp"]]]])]
            }
        case .agy:
            if !args.contains(where:{$0.hasPrefix("--settings")}) {
                injected += ["--settings",config(["statusLine":["type":"command","command":"\"$GEJU_BIN\" statusline",
                                                                  "stack_with_default":true]])]
            }
        case .gemini, .shell: break
        }
        return injected + args
    }

    static func executable(_ agent:Agent, path:String) -> String? {
        guard agent != .shell else { return nil }
        for dir in path.split(separator:":") where dir.hasPrefix("/") {
            let file = URL(fileURLWithPath:String(dir)).appendingPathComponent(agent.rawValue)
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
        if agent == .agy { prefix = ["--conversation"] }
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

    static func reduced(_ payload:JSON) -> JSON {
        var minimal:JSON = [:]
        for key in ["hook_event_name","hookEventName","event","tool_name","conversationId","session_id","conversation_id",
                    "thread_id","rootConversationId","parentConversationId","agent_id","subagent_id","childId","turnId",
                    "turn_id","turn_uuid","tool_use_id","toolCallId","request_id","terminationReason","termination_reason",
                    "notificationType","notification_type","agent_state","agentState","conversation_title","event_id","eventId"] {
            if let s = payload[key] as? String { minimal[key] = clean(s) }
        }
        for key in ["fullyIdle","task_count","taskCount","tool_confirmation_pending","toolConfirmationPending"] {
            if let n = payload[key] as? NSNumber { minimal[key] = n }
        }
        if let error = payload["error"], !(error is NSNull) { minimal["error"] = (error as? Bool) ?? true }
        if let call = payload["toolCall"] as? JSON {
            minimal["toolCall"] = ["name":clean(call["name"] as? String ?? ""),"id":clean(call["id"] as? String ?? "")]
        }
        return minimal
    }
}
