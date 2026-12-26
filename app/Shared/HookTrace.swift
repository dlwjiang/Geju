import Darwin
import Foundation

// Sanitized local wire-recorder for live CLI hook and statusline diagnostics.
// Captures ONLY structural metadata (event mode, top-level payload key names,
// safe reduced identifiers/telemetry, and state transitions) — never prompts,
// tool arguments, transcripts, or secrets.
final class HookTracer {
    static let maxBytes = 256 * 1024
    private static let allowedReducedKeys = [
        "hook_event_name", "hookEventName", "event", "tool_name",
        "terminationReason", "termination_reason", "fullyIdle", "fully_idle",
        "agent_state", "agentState", "tool_confirmation_pending", "toolConfirmationPending",
        "task_count", "taskCount", "subagent_count", "subagentCount",
        "notificationType", "notification_type", "error",
        "model_name", "model_effort", "cycle_mode", "context_pct", "quota_pct",
        "quota_reset_seconds", "sandbox", "exceeds_200k_tokens", "cost_usd"
    ]

    private let file: URL
    private let flagFile: URL
    private let alwaysOn: Bool
    private let queue = DispatchQueue(label: "geju.hook-trace", qos: .utility)

    init(root: URL, alwaysOn: Bool = false) {
        self.file = root.appendingPathComponent("hook-trace.jsonl")
        self.flagFile = root.appendingPathComponent("trace.enabled")
        self.alwaysOn = alwaysOn
    }

    var enabled: Bool {
        if alwaysOn { return true }
        if ProcessInfo.processInfo.environment["GEJU_TRACE_HOOKS"] == "1" { return true }
        return FileManager.default.fileExists(atPath: flagFile.path)
    }

    static func rawKeyNames(_ payload: JSON) -> [String] {
        payload.keys.map { clean($0, limit: 48) }.filter { !$0.isEmpty }.sorted().prefix(32).map { $0 }
    }

    static func sanitizedFields(_ reduced: JSON) -> JSON {
        var out: JSON = [:]
        for key in allowedReducedKeys {
            if let value = reduced[key] { out[key] = value }
        }
        // Record presence/shape of IDs as short prefixes (never raw paths/titles).
        for key in ["conversationId", "session_id", "conversation_id", "thread_id",
                    "rootConversationId", "parentConversationId", "agent_id", "subagent_id",
                    "turnId", "turn_id", "tool_use_id", "toolCallId", "request_id"] {
            if let s = reduced[key] as? String, !s.isEmpty {
                out[key] = String(s.prefix(12))
            }
        }
        if let tc = reduced["toolCall"] as? JSON {
            var summary: JSON = [:]
            if let name = tc["name"] as? String, !name.isEmpty { summary["name"] = clean(name, limit: 48) }
            if let tid = tc["id"] as? String, !tid.isEmpty { summary["id"] = String(tid.prefix(12)) }
            if !summary.isEmpty { out["toolCall"] = summary }
        }
        if reduced["invalidLifecycle"] != nil { out["invalidLifecycle"] = true }
        return out
    }

    static func entry(
        timestamp: Int64,
        surface: String,
        agent: Agent,
        mode: String,
        rawKeys: [String],
        reduced: JSON,
        beforeStrip: Strip,
        beforeExec: Execution,
        beforePending: [String],
        afterStrip: Strip,
        afterExec: Execution,
        afterPending: [String],
        modified: Bool,
        error: String = ""
    ) -> JSON {
        var rec: JSON = [
            "ts": timestamp,
            "surf": String(clean(surface, limit: 16).prefix(8)),
            "agent": agent.rawValue,
            "mode": clean(mode, limit: 48),
            "before": "\(beforeStrip.rawValue)/\(beforeExec.rawValue)",
            "after": "\(afterStrip.rawValue)/\(afterExec.rawValue)",
            "pendingBefore": beforePending.sorted().prefix(8).map { clean($0, limit: 32) },
            "pendingAfter": afterPending.sorted().prefix(8).map { clean($0, limit: 32) },
            "modified": modified,
            "fields": sanitizedFields(reduced)
        ]
        if !rawKeys.isEmpty {
            rec["keys"] = rawKeys.prefix(32).map { clean($0, limit: 48) }
        }
        if !error.isEmpty {
            rec["error"] = clean(error, limit: 64)
        }
        return rec
    }

    func record(_ record: JSON) {
        guard enabled else { return }
        let line = Launch.config(record) + "\n"
        guard let data = line.data(using: .utf8), data.count <= 8192 else { return }
        queue.async { [file] in
            Self.append(data, to: file)
        }
    }

    func flush() {
        queue.sync {}
    }

    private static func append(_ data: Data, to file: URL) {
        let fm = FileManager.default
        if let attrs = try? fm.attributesOfItem(atPath: file.path),
           let size = attrs[.size] as? NSNumber, size.intValue >= maxBytes {
            let backup = URL(fileURLWithPath: file.path + ".1")
            _ = try? fm.removeItem(at: backup)
            _ = try? fm.moveItem(at: file, to: backup)
        }
        let fd = open(file.path, O_CREAT | O_WRONLY | O_APPEND, 0o600)
        guard fd >= 0 else { return }
        defer { close(fd) }
        data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            _ = Darwin.write(fd, base, raw.count)
        }
    }

    static func tail(file: URL, lines limit: Int = 50) -> [String] {
        let count = max(1, min(500, limit))
        guard let data = try? Data(contentsOf: file), !data.isEmpty else { return [] }
        let text = String(decoding: data, as: UTF8.self)
        let rows = text.split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
        if rows.count <= count { return rows }
        return Array(rows.suffix(count))
    }
}
