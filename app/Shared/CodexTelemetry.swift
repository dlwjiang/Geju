import Foundation

// Passive, bounded telemetry extractor for OpenAI Codex CLI hooks.
// Codex lifecycle hooks omit reasoning effort, context %, and rate limits from
// their stdin JSON, but write them to the local rollout JSONL (`transcript_path`)
// and default them in `$CODEX_HOME/config.toml`.
//
// Security/privacy contract:
// - Only reads files strictly contained inside `$CODEX_HOME/sessions/` (`.jsonl`)
//   or `$CODEX_HOME/config.toml` after symlink resolution.
// - Never reads or forwards prompts, messages, tool inputs, or raw paths —
//   only extracts scalar telemetry fields (model, effort, context %, quota %,
//   sandbox, mode).
struct CodexTelemetry {
    struct Snapshot: Equatable {
        var model = ""
        var effort = ""
        var mode = ""
        var sandbox: Bool?
        var contextPct: Int?
        var quotaPct: Int?
        var quotaResetSec: Int?
    }

    static let chunkSize = 256 * 1024
    static let maxScanBytes = 2 * 1024 * 1024
    static let maxConfigBytes = 64 * 1024

    static func codexHome(env: [String: String], home: URL? = nil) -> URL {
        let baseHome = home ?? URL(fileURLWithPath: env["HOME"] ?? NSHomeDirectory(), isDirectory: true)
        if let raw = env["CODEX_HOME"]?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
            if raw == "~" { return baseHome }
            if raw.hasPrefix("~/") {
                return baseHome.appendingPathComponent(String(raw.dropFirst(2)), isDirectory: true)
            }
            if raw.hasPrefix("/") {
                return URL(fileURLWithPath: raw, isDirectory: true)
            }
        }
        return baseHome.appendingPathComponent(".codex", isDirectory: true)
    }

    static func cliFlags(_ args: [String]) -> (effort: String?, profile: String?) {
        var effort: String?
        var profile: String?
        var i = 0
        while i < args.count {
            let arg = args[i]
            if arg == "--" { break }
            if (arg == "-c" || arg == "--config"), i + 1 < args.count {
                if let parsed = parseConfigOverrideEffort(args[i + 1]) { effort = parsed }
                i += 2
                continue
            }
            if arg.hasPrefix("--config=") {
                if let parsed = parseConfigOverrideEffort(String(arg.dropFirst("--config=".count))) {
                    effort = parsed
                }
            } else if (arg == "-p" || arg == "--profile"), i + 1 < args.count {
                let p = clean(args[i + 1], limit: 64)
                if !p.isEmpty { profile = p }
                i += 2
                continue
            } else if arg.hasPrefix("--profile=") {
                let p = clean(String(arg.dropFirst("--profile=".count)), limit: 64)
                if !p.isEmpty { profile = p }
            }
            i += 1
        }
        return (effort, profile)
    }

    private static func parseConfigOverrideEffort(_ expr: String) -> String? {
        guard let eq = expr.firstIndex(of: "=") else { return nil }
        let key = expr[..<eq].trimmingCharacters(in: .whitespacesAndNewlines)
        guard key == "model_reasoning_effort" || key == "reasoning_effort" else { return nil }
        let val = unquote(String(expr[expr.index(after: eq)...]))
        let cleaned = clean(val, limit: 24).lowercased()
        return cleaned.isEmpty ? nil : cleaned
    }

    static func validatedCodexTranscriptURL(_ rawPath: String, codexHome: URL) -> URL? {
        let trimmed = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.hasPrefix("/") else { return nil }
        let fileURL = URL(fileURLWithPath: trimmed).standardizedFileURL.resolvingSymlinksInPath()
        guard fileURL.pathExtension.lowercased() == "jsonl" else { return nil }
        let sessionsRoot = codexHome.appendingPathComponent("sessions", isDirectory: true)
            .standardizedFileURL.resolvingSymlinksInPath()
        let rootPrefix = sessionsRoot.path.hasSuffix("/") ? sessionsRoot.path : sessionsRoot.path + "/"
        guard fileURL.path.hasPrefix(rootPrefix) else { return nil }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: fileURL.path, isDirectory: &isDir), !isDir.boolValue else { return nil }
        return fileURL
    }

    static func isCodexTranscriptPath(_ rawPath: String, codexHome: URL) -> Bool {
        validatedCodexTranscriptURL(rawPath, codexHome: codexHome) != nil
    }

    static func enrich(_ payload: inout JSON, env: [String: String], home: URL? = nil,
                       nowSec: Double = Date().timeIntervalSince1970) {
        let root = codexHome(env: env, home: home)
        let rawTranscript = (payload["transcript_path"] as? String) ?? ""
        let validatedTranscript = validatedCodexTranscriptURL(rawTranscript, codexHome: root)
        let isCodex = env["GEJU_AGENT"] == "codex" || validatedTranscript != nil
        guard isCodex else { return }

        var snap = Snapshot()
        if let fileURL = validatedTranscript {
            snap = parseRolloutTail(url: fileURL, nowSec: nowSec)
        } else if let sid = (payload["session_id"] as? String) ?? (payload["thread_id"] as? String),
                  Launch.validConversation(sid),
                  let located = findRolloutBySessionID(sid, codexHome: root) {
            snap = parseRolloutTail(url: located, nowSec: nowSec)
        }

        // Before the first turn writes `turn_context`, fall back to CLI flags and config.toml.
        if snap.effort.isEmpty {
            if let cliEffort = env["GEJU_CODEX_EFFORT"].map({ clean($0, limit: 24).lowercased() }), !cliEffort.isEmpty {
                snap.effort = cliEffort
            }
        }
        if snap.model.isEmpty || snap.effort.isEmpty || snap.sandbox == nil || snap.mode.isEmpty {
            let cfgURL = root.appendingPathComponent("config.toml")
            let profile = env["GEJU_CODEX_PROFILE"].map { clean($0, limit: 64) }
            let cfg = parseConfig(url: cfgURL, profile: profile?.isEmpty == true ? nil : profile)
            if snap.model.isEmpty { snap.model = cfg.model }
            if snap.effort.isEmpty { snap.effort = cfg.effort }
            if snap.sandbox == nil { snap.sandbox = cfg.sandbox }
            if snap.mode.isEmpty { snap.mode = cfg.mode }
        }

        if snap.mode.isEmpty {
            let pm = clean(payload["permission_mode"] as? String ?? "", limit: 32).lowercased()
            if pm == "never" { snap.mode = "auto" }
        }

        // Hook payload's own fields always take precedence if Codex ever adds them directly.
        let existing = StatusLine.telemetry(payload)
        if existing.model.isEmpty && !snap.model.isEmpty {
            payload.removeValue(forKey: "model")
            payload["model_name"] = snap.model
        }
        if existing.effort.isEmpty && !snap.effort.isEmpty {
            payload["model_effort"] = snap.effort
        }
        if existing.mode.isEmpty && !snap.mode.isEmpty {
            payload["cycle_mode"] = snap.mode
        }
        if existing.sandbox == nil, let sbx = snap.sandbox {
            payload["sandbox"] = sbx
        }
        if existing.contextPct == nil, let ctx = snap.contextPct {
            payload["context_pct"] = ctx
        }
        if existing.quotaPct == nil, let q = snap.quotaPct {
            payload["quota_pct"] = q
            if let reset = snap.quotaResetSec {
                payload["quota_reset_seconds"] = reset
            }
        }
    }

    static func seed(resume: String, flags: [String], env: [String: String], home: URL? = nil,
                     nowSec: Double = Date().timeIntervalSince1970) -> JSON {
        var seedEnv = env
        seedEnv["GEJU_AGENT"] = "codex"
        let parsed = cliFlags(flags)
        if let eff = parsed.effort { seedEnv["GEJU_CODEX_EFFORT"] = eff }
        if let prof = parsed.profile { seedEnv["GEJU_CODEX_PROFILE"] = prof }
        var payload: JSON = [:]
        if Launch.validConversation(resume) { payload["session_id"] = resume }
        enrich(&payload, env: seedEnv, home: home, nowSec: nowSec)
        return Launch.reduced(payload)
    }

    private static let footerEffortWords: Set<String> = [
        "minimal", "low", "medium", "med", "high", "xhigh", "max", "ultra", "persistent", "persist"
    ]
    private static let footerModelHints: [String] = [
        "gpt", "astra", "sol", "codex", "o1", "o3", "o4", "oss"
    ]

    // Parse Codex CLI's live bottom status line (e.g. "GPT-6.3-Astra xhigh · ~/path",
    // "GPT-6.3-Astra persistent · ~/path", "GPT-6.3-Astra high · 82% left · ~/path")
    // so interactive `/model` switches update the cockpit bar immediately even before
    // the next turn fires a hook.
    static func parseFooter(_ screenText: String) -> JSON? {
        // Runs on the UI thread. Walk only as far back as the eighth nonblank
        // line, preserving the same newline and whitespace rules as split().
        var remaining = screenText[...]
        var budget = 8
        while budget > 0 && !remaining.isEmpty {
            let raw: Substring
            if let end = remaining.lastIndex(where: \.isNewline) {
                raw = remaining[remaining.index(after: end)...]
                remaining = remaining[..<end]
            } else {
                raw = remaining
                remaining = ""
            }
            let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty else { continue }
            budget -= 1
            guard line.contains(" · ") else { continue }
            let parts = line.components(separatedBy: " · ")
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            guard parts.count >= 2 else { continue }

            var hasFooterAnchor = false
            var contextPct: Int?
            for seg in parts.dropFirst() {
                if seg.hasPrefix("~/") || seg == "~" || seg.hasPrefix("/") || seg.hasPrefix("./") || seg.hasPrefix("…/") {
                    hasFooterAnchor = true
                }
                if let pct = parseFooterContextPct(seg) {
                    contextPct = pct
                    hasFooterAnchor = true
                }
            }
            guard hasFooterAnchor else { continue }

            let head = parts[0]
            var tokens = head.split(whereSeparator: \.isWhitespace).map(String.init)
            guard !tokens.isEmpty, tokens.count <= 5 else { continue }

            // Strip optional trailing "fast" badge after effort.
            if tokens.count >= 2 && tokens.last?.lowercased() == "fast" {
                tokens.removeLast()
            }

            var effort = ""
            if tokens.count >= 3,
               tokens[tokens.count - 2].lowercased() == "extra",
               tokens[tokens.count - 1].lowercased() == "high" {
                effort = "xhigh"
                tokens.removeLast(2)
            } else if tokens.count >= 2 {
                let rawLast = tokens.last!.trimmingCharacters(in: CharacterSet(charactersIn: "()")).lowercased()
                if footerEffortWords.contains(rawLast) {
                    effort = rawLast
                    tokens.removeLast()
                }
            }

            guard !tokens.isEmpty, tokens.count <= 2 else { continue }
            let rawModel = clean(tokens.joined(separator: " "), limit: 64)
            let lowerModel = rawModel.lowercased()
            guard !lowerModel.isEmpty,
                  footerModelHints.contains(where: { lowerModel.contains($0) }) else { continue }
            // Reject ordinary prose phrases; require a real model identifier or effort pairing.
            guard !effort.isEmpty || lowerModel.contains("-") || lowerModel.rangeOfCharacter(from: .decimalDigits) != nil else {
                continue
            }

            var payload: JSON = ["model_name": lowerModel]
            if !effort.isEmpty { payload["model_effort"] = effort }
            if let ctx = contextPct { payload["context_pct"] = ctx }
            return Launch.reduced(payload)
        }
        return nil
    }

    private static func parseFooterContextPct(_ segment: String) -> Int? {
        let lower = segment.lowercased()
        guard let pctIdx = lower.firstIndex(of: "%") else { return nil }
        let before = lower[..<pctIdx].trimmingCharacters(in: .whitespaces)
        let digits = before.reversed().prefix(while: \.isNumber).reversed()
        guard !digits.isEmpty, let n = Int(String(digits)), (0...100).contains(n) else { return nil }
        let after = lower[lower.index(after: pctIdx)...].trimmingCharacters(in: .whitespaces)
        if after.hasPrefix("left") || after.hasPrefix("remaining") {
            return max(0, min(100, 100 - n))
        }
        if after.hasPrefix("used") || after.hasPrefix("context") {
            return max(0, min(100, n))
        }
        return nil
    }

    // Seek the newest matching records in each complete chunk. A marker is
    // only a prefilter. The caller still checks the decoded event and payload.
    private static let turnTag = Data(#""turn_context""#.utf8)
    private static let usageTag = Data(#""token_count""#.utf8)
    private static let newline = Data([0x0A])

    private static func scanRecords(in data: Data, from start: Int, matching marker: Data,
                                    consume: (JSON) -> Bool) {
        var end = data.endIndex
        while end > start, let match = data.range(of: marker, options: .backwards, in: start..<end) {
            let lo = data.range(of: newline, options: .backwards, in: start..<match.lowerBound)?.upperBound ?? start
            let hi = data.range(of: newline, in: match.upperBound..<end)?.lowerBound ?? end
            end = lo
            let line = data[lo..<hi]
            guard String(data: line, encoding: .utf8) != nil,
                  let record = try? JSONSerialization.jsonObject(with: line) as? JSON else { continue }
            if consume(record) { break }
        }
    }

    static func parseRolloutTail(url: URL, nowSec: Double = Date().timeIntervalSince1970) -> Snapshot {
        guard let fh = try? FileHandle(forReadingFrom: url) else { return Snapshot() }
        defer { try? fh.close() }
        let fileSize = (try? fh.seekToEnd()) ?? 0
        guard fileSize > 0 else { return Snapshot() }

        var snap = Snapshot()
        var foundTurn = false
        var foundContext = false
        var foundQuota = false

        var cursor = fileSize
        var scanned: UInt64 = 0
        var trailingCarry = Data()

        while cursor > 0 && scanned < UInt64(maxScanBytes) && !(foundTurn && foundContext && foundQuota) {
            let remainingBudget = UInt64(maxScanBytes) - scanned
            let toRead = min(UInt64(chunkSize), min(cursor, remainingBudget))
            let start = cursor - toRead
            guard (try? fh.seek(toOffset: start)) != nil,
                  let chunk = try? fh.read(upToCount: Int(toRead)), !chunk.isEmpty else { break }
            cursor = start
            scanned += UInt64(chunk.count)

            var combined = chunk
            if !trailingCarry.isEmpty { combined.append(trailingCarry) }
            trailingCarry.removeAll(keepingCapacity: true)

            // Split on newline (0x0A). When start > 0, keep the leading fragment
            // as carry for the next earlier chunk so lines split across chunk
            // boundaries are still parsed completely.
            let firstNewline: Int?
            if start > 0 {
                firstNewline = chunk.range(of: newline)?.lowerBound
                if let nl = firstNewline {
                    trailingCarry = combined.subdata(in: 0..<nl)
                } else {
                    trailingCarry = combined
                    continue
                }
            } else {
                firstNewline = nil
            }
            let minIndex = (firstNewline ?? -1) + 1

            // Turn configuration and usage update disjoint fields. Each walk
            // stops independently as soon as its newest valid values are known.
            if !foundTurn {
                scanRecords(in: combined, from: minIndex, matching: turnTag) { obj in
                    guard obj["type"] as? String == "turn_context", let p = obj["payload"] as? JSON else { return false }
                    applyTurnContext(p, into: &snap)
                    foundTurn = !snap.effort.isEmpty || !snap.model.isEmpty || snap.sandbox != nil || !snap.mode.isEmpty
                    return foundTurn
                }
            }
            if !foundContext || !foundQuota {
                scanRecords(in: combined, from: minIndex, matching: usageTag) { obj in
                    guard obj["type"] as? String == "event_msg", let p = obj["payload"] as? JSON,
                          p["type"] as? String == "token_count" else { return false }
                    applyTokenCount(p, nowSec: nowSec, into: &snap, foundContext: &foundContext, foundQuota: &foundQuota)
                    return foundContext && foundQuota
                }
            }
        }
        return snap
    }

    private static func applyTurnContext(_ p: JSON, into snap: inout Snapshot) {
        let collab = p["collaboration_mode"] as? JSON
        let settings = collab?["settings"] as? JSON

        if snap.model.isEmpty {
            let m = (p["model"] as? String) ?? (settings?["model"] as? String) ?? ""
            let cleaned = clean(m, limit: 80)
            if !cleaned.isEmpty { snap.model = cleaned }
        }
        if snap.effort.isEmpty {
            let reasoning = p["reasoning"] as? JSON
            let raw = (p["effort"] as? String)
                ?? (p["reasoning_effort"] as? String)
                ?? (p["model_reasoning_effort"] as? String)
                ?? (reasoning?["effort"] as? String)
                ?? (settings?["reasoning_effort"] as? String)
                ?? (settings?["effort"] as? String)
                ?? ""
            let cleaned = clean(raw, limit: 24).lowercased()
            if !cleaned.isEmpty { snap.effort = cleaned }
        }
        if snap.sandbox == nil {
            snap.sandbox = parseSandboxPolicy(p["sandbox_policy"])
        }
        if snap.mode.isEmpty {
            let collabMode = clean(collab?["mode"] as? String ?? "", limit: 24).lowercased()
            if collabMode == "plan" {
                snap.mode = "plan"
            } else {
                let approval = clean(p["approval_policy"] as? String ?? "", limit: 32).lowercased()
                if approval == "never" { snap.mode = "auto" }
            }
        }
    }

    private static func parseSandboxPolicy(_ raw: Any?) -> Bool? {
        let kind: String
        if let s = raw as? String {
            kind = clean(s, limit: 40).lowercased()
        } else if let dict = raw as? JSON {
            kind = clean((dict["type"] as? String) ?? (dict["mode"] as? String) ?? "", limit: 40).lowercased()
        } else {
            return nil
        }
        switch kind {
        case "danger-full-access", "dangerfullaccess", "none", "off":
            return false
        case "read-only", "readonly", "workspace-write", "workspacewrite", "external-sandbox":
            return true
        default:
            return nil
        }
    }

    private static func applyTokenCount(_ p: JSON, nowSec: Double, into snap: inout Snapshot,
                                        foundContext: inout Bool, foundQuota: inout Bool) {
        let info = (p["info"] as? JSON) ?? p
        if !foundContext {
            if let window = StatusLine.numDouble(info["model_context_window"]), window > 0,
               let usage = info["last_token_usage"] as? JSON {
                let used: Double?
                if let total = StatusLine.numDouble(usage["total_tokens"]), total >= 0 {
                    used = total
                } else if let inp = StatusLine.numDouble(usage["input_tokens"]), inp >= 0 {
                    let out = max(0, StatusLine.numDouble(usage["output_tokens"]) ?? 0)
                    used = inp + out
                } else {
                    used = nil
                }
                if let used {
                    let pct = Int(max(0.0, min(100.0, (used / window) * 100.0)).rounded())
                    snap.contextPct = pct
                    foundContext = true
                }
            }
        }
        if !foundQuota, let limits = (p["rate_limits"] as? JSON) ?? (info["rate_limits"] as? JSON) {
            var bestRemaining: Double?
            var bestReset: Int?
            for key in ["primary", "secondary"] {
                guard let bucket = limits[key] as? JSON,
                      let usedPct = StatusLine.numDouble(bucket["used_percent"]) else { continue }
                let remaining = max(0.0, min(100.0, 100.0 - usedPct))
                let resetSec: Int?
                if let resetsAt = StatusLine.numDouble(bucket["resets_at"]) {
                    let delta = resetsAt - nowSec
                    resetSec = (delta > 0 && delta <= 2_592_000) ? Int(delta.rounded()) : nil
                } else if let resetsIn = StatusLine.numDouble(bucket["resets_in_seconds"]),
                          resetsIn > 0, resetsIn <= 2_592_000 {
                    resetSec = Int(resetsIn.rounded())
                } else {
                    resetSec = nil
                }
                if let cur = bestRemaining {
                    if remaining < cur - 1e-6 {
                        bestRemaining = remaining
                        bestReset = resetSec
                    } else if abs(remaining - cur) <= 1e-6, let r = resetSec, let cr = bestReset {
                        if (remaining <= 1e-4 && r > cr) || (remaining > 1e-4 && r < cr) {
                            bestReset = resetSec
                        }
                    } else if abs(remaining - cur) <= 1e-6 && resetSec != nil && bestReset == nil {
                        bestReset = resetSec
                    }
                } else {
                    bestRemaining = remaining
                    bestReset = resetSec
                }
            }
            if let rem = bestRemaining {
                snap.quotaPct = Int(rem.rounded())
                snap.quotaResetSec = bestReset
                foundQuota = true
            }
        }
    }

    static func parseConfig(url: URL, profile explicitProfile: String? = nil) -> Snapshot {
        guard let fh = try? FileHandle(forReadingFrom: url) else { return Snapshot() }
        defer { try? fh.close() }
        guard let data = try? fh.read(upToCount: maxConfigBytes),
              let text = String(data: data, encoding: .utf8) else { return Snapshot() }

        var top: [String: String] = [:]
        var profiles: [String: [String: String]] = [:]
        var currentSection = ""

        for rawLine in text.split(whereSeparator: \.isNewline) {
            let line = stripTomlComment(String(rawLine)).trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            if line.hasPrefix("[") && line.hasSuffix("]") {
                currentSection = String(line.dropFirst().dropLast()).trimmingCharacters(in: .whitespaces)
                continue
            }
            guard let eq = line.firstIndex(of: "=") else { continue }
            let key = line[..<eq].trimmingCharacters(in: .whitespaces)
            let val = unquote(String(line[line.index(after: eq)...]))
            guard !key.isEmpty, !val.isEmpty else { continue }
            if currentSection.isEmpty {
                top[key] = val
            } else if currentSection.hasPrefix("profiles.") {
                let profName = unquote(String(currentSection.dropFirst("profiles.".count)))
                if !profName.isEmpty {
                    profiles[profName, default: [:]][key] = val
                }
            }
        }

        let activeProfile = explicitProfile ?? top["profile"]
        let profMap = activeProfile.flatMap { profiles[$0] } ?? [:]
        func lookup(_ key: String) -> String { profMap[key] ?? top[key] ?? "" }

        var snap = Snapshot()
        let model = clean(lookup("model"), limit: 80)
        if !model.isEmpty { snap.model = model }
        let effort = clean(lookup("model_reasoning_effort"), limit: 24).lowercased()
        if !effort.isEmpty { snap.effort = effort }
        let sbx = lookup("sandbox_mode")
        if !sbx.isEmpty { snap.sandbox = parseSandboxPolicy(sbx) }
        let approval = clean(lookup("approval_policy"), limit: 32).lowercased()
        if approval == "never" { snap.mode = "auto" }
        return snap
    }

    // Bounded reverse-chronological lookup for `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*-<id>.jsonl`
    // when a resumed `SessionStart` omits `transcript_path`.
    static func findRolloutBySessionID(_ sessionID: String, codexHome: URL) -> URL? {
        let fm = FileManager.default
        let sessionsRoot = codexHome.appendingPathComponent("sessions", isDirectory: true)
            .standardizedFileURL.resolvingSymlinksInPath()
        guard let years = try? fm.contentsOfDirectory(atPath: sessionsRoot.path) else { return nil }
        let suffix = "-\(sessionID).jsonl"
        let exact = "\(sessionID).jsonl"
        var checkedDays = 0
        for year in years.sorted(by: >) where year.count == 4 && year.allSatisfy(\.isNumber) {
            let yearDir = sessionsRoot.appendingPathComponent(year, isDirectory: true)
            guard let months = try? fm.contentsOfDirectory(atPath: yearDir.path) else { continue }
            for month in months.sorted(by: >) where month.count == 2 && month.allSatisfy(\.isNumber) {
                let monthDir = yearDir.appendingPathComponent(month, isDirectory: true)
                guard let days = try? fm.contentsOfDirectory(atPath: monthDir.path) else { continue }
                for day in days.sorted(by: >) where day.count == 2 && day.allSatisfy(\.isNumber) {
                    checkedDays += 1
                    if checkedDays > 64 { return nil }
                    let dayDir = monthDir.appendingPathComponent(day, isDirectory: true)
                    guard let files = try? fm.contentsOfDirectory(atPath: dayDir.path) else { continue }
                    for name in files where name.hasSuffix(suffix) || name == exact {
                        let candidate = dayDir.appendingPathComponent(name)
                        if isCodexTranscriptPath(candidate.path, codexHome: codexHome) {
                            return candidate.standardizedFileURL.resolvingSymlinksInPath()
                        }
                    }
                }
            }
        }
        return nil
    }

    private static func stripTomlComment(_ line: String) -> String {
        var inDouble = false
        var inSingle = false
        var escaped = false
        for (idx, ch) in line.enumerated() {
            if escaped { escaped = false; continue }
            if ch == "\\" && inDouble { escaped = true; continue }
            if ch == "\"" && !inSingle { inDouble.toggle(); continue }
            if ch == "'" && !inDouble { inSingle.toggle(); continue }
            if ch == "#" && !inDouble && !inSingle {
                return String(line.prefix(idx))
            }
        }
        return line
    }

    private static func unquote(_ raw: String) -> String {
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.count >= 2 && ((t.hasPrefix("\"") && t.hasSuffix("\"")) || (t.hasPrefix("'") && t.hasSuffix("'"))) {
            return String(t.dropFirst().dropLast())
        }
        return t
    }
}
