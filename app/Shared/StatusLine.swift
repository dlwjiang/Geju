import CoreFoundation
import Darwin
import Foundation

struct AgentTelemetry: Equatable {
    var model = ""
    var effort = ""
    var mode = ""
    var contextPct: Int?
    var exceeds200k: Bool?
    var quotaPct: Int?
    var quotaResetSec: Int?
    var sandbox: Bool?
    var costUsd: Double?
    var costEstimated: Bool?

    var isEmpty: Bool {
        model.isEmpty && effort.isEmpty && mode.isEmpty && contextPct == nil &&
        exceeds200k == nil && quotaPct == nil && quotaResetSec == nil &&
        sandbox == nil && costUsd == nil
    }
}

enum StatusLine {
    private static let reset = "\u{1b}[0m"
    private static let bold = "\u{1b}[1m"

    private static func fg(_ r: Int, _ g: Int, _ b: Int) -> String { "\u{1b}[38;2;\(r);\(g);\(b)m" }
    private static func bg(_ r: Int, _ g: Int, _ b: Int) -> String { "\u{1b}[48;2;\(r);\(g);\(b)m" }

    private static let textCol = fg(238, 241, 246)
    private static let mutedCol = fg(134, 143, 158)
    private static let faintCol = fg(84, 92, 106)
    private static let okCol = fg(114, 180, 168)
    private static let warnCol = fg(228, 168, 86)
    private static let critCol = fg(232, 114, 122)
    private static let trackCol = fg(60, 66, 78)

    private enum Family {
        case geminiLight, neon, argon, carbon, openai, astra, claudeLight, claude, opus, defaultFamily, idle
        var colors: (fg: String, bg: String) {
            switch self {
            case .geminiLight: return (fg(118, 185, 232), bg(26, 39, 51))
            case .neon: return (fg(127, 157, 248), bg(30, 36, 56))
            case .argon: return (fg(159, 144, 246), bg(36, 33, 56))
            case .carbon: return (fg(184, 156, 248), bg(40, 34, 58))
            case .openai: return (fg(116, 191, 154), bg(27, 43, 36))
            case .astra: return (fg(76, 214, 183), bg(23, 46, 42))
            case .claudeLight: return (fg(200, 158, 132), bg(42, 34, 29))
            case .claude: return (fg(223, 143, 107), bg(47, 35, 29))
            case .opus: return (fg(236, 124, 88), bg(51, 33, 27))
            case .defaultFamily: return (fg(139, 162, 240), bg(34, 39, 51))
            case .idle: return (fg(114, 122, 136), bg(34, 38, 46))
            }
        }
    }

    private static let prismStops: [(Int, Int, Int)] = [
        (232, 156, 168),
        (230, 194, 134),
        (125, 209, 181),
        (132, 180, 245),
        (182, 158, 246)
    ]

    static func isOverdrive(_ effort: String) -> Bool {
        let e = effort.lowercased()
        return e == "xhigh" || e == "max" || e == "ultra" || e == "persistent"
    }

    private static func prismText(_ text: String, phase: Int) -> String {
        var out = ""
        for (i, ch) in text.enumerated() {
            let (r, g, b) = prismStops[(i + max(0, phase)) % prismStops.count]
            out += "\(bold)\(fg(r, g, b))\(ch)"
        }
        return out + reset
    }

    static let activeStates: Set<String> = [
        "thinking", "running", "tool_call", "tool_use", "calling_tools", "working", "streaming", "generating",
        "reviewing"
    ]
    static let startupStates: Set<String> = [
        "initializing", "starting"
    ]
    static let blockedStates: Set<String> = [
        "waiting", "permission", "blocked", "approval", "authenticating"
    ]
    static let idleStates: Set<String> = ["idle","ready","stopped","canceled","cancelled"]
    static let failureStates: Set<String> = ["error","failed","fatal"]
    private static let inactiveSubagentStates: Set<String> = [
        "completed", "done", "finished", "stopped", "canceled", "cancelled", "failed", "error", "killed", "idle"
    ]

    static func activeSubagentCount(_ any: Any?) -> Int? {
        if let n = numInt(any) { return max(0, min(64, n)) }
        guard let items = any as? [Any] else { return nil }
        var active = 0
        for item in items {
            if let dict = item as? JSON {
                let raw = clean((dict["status"] as? String) ?? (dict["state"] as? String) ?? "", limit: 32).lowercased()
                if raw.isEmpty || !inactiveSubagentStates.contains(raw) { active += 1 }
            } else {
                active += 1
            }
        }
        return min(64, active)
    }
    private static let effortAliases: [String: (label: String, level: Int)] = [
        "minimal": ("minimal", 1),
        "low": ("low", 1),
        "medium": ("med", 2),
        "med": ("med", 2),
        "high": ("high", 3),
        "xhigh": ("xhigh", 4),
        "extra high": ("xhigh", 4),
        "extra_high": ("xhigh", 4),
        "extra-high": ("xhigh", 4),
        "extra": ("xhigh", 4),
        "max": ("max", 5),
        "ultra": ("ultra", 5),
        "persistent": ("persistent", 5),
        "persist": ("persistent", 5),
    ]

    static func numDouble(_ any: Any?) -> Double? {
        guard let n = any as? NSNumber, CFGetTypeID(n as CFTypeRef) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    static func numInt(_ any: Any?) -> Int? {
        guard let d = numDouble(any) else { return nil }
        return Int(exactly: d.rounded())
    }

    static func boolValue(_ any: Any?) -> Bool? {
        guard let n = any as? NSNumber, CFGetTypeID(n as CFTypeRef) == CFBooleanGetTypeID() else { return nil }
        return n.boolValue
    }

    private static func words(_ s: String) -> Set<String> {
        var out = Set<String>()
        var cur = ""
        for scalar in s.lowercased().unicodeScalars {
            if CharacterSet.alphanumerics.contains(scalar) {
                cur.unicodeScalars.append(scalar)
            } else if !cur.isEmpty {
                out.insert(cur)
                cur = ""
            }
        }
        if !cur.isEmpty { out.insert(cur) }
        return out
    }

    private static func stripVendorVersionPrefix(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = trimmed.lowercased()
        func stripVersioned(_ vendor: String, stripBareVendor: Bool) -> String? {
            guard lower.hasPrefix(vendor) else { return nil }
            let afterVendor = trimmed[trimmed.index(trimmed.startIndex, offsetBy: vendor.count)...]
                .drop(while: { $0 == " " })
            var idx = afterVendor.startIndex
            var sawDigit = false
            while idx < afterVendor.endIndex && (afterVendor[idx].isNumber || afterVendor[idx] == ".") {
                if afterVendor[idx].isNumber { sawDigit = true }
                idx = afterVendor.index(after: idx)
            }
            if sawDigit && idx < afterVendor.endIndex && afterVendor[idx] == " " {
                let rest = afterVendor[idx...].drop(while: { $0 == " " })
                if !rest.isEmpty { return String(rest) }
            }
            if stripBareVendor && !afterVendor.isEmpty {
                return String(afterVendor)
            }
            return nil
        }
        if let g = stripVersioned("gemini ", stripBareVendor: false) { return g }
        if let c = stripVersioned("claude ", stripBareVendor: true) { return c }
        return trimmed
    }

    private struct ParsedModel {
        let shortName: String
        let effortLabel: String
        let effortLevel: Int
        let family: Family
        let isFast: Bool
        let tokens: Set<String>
    }

    private static func parseModel(_ payload: JSON) -> ParsedModel {
        var rawName = ""
        var modelID = ""
        var rawEffort = ""

        if let dict = payload["model"] as? JSON {
            rawName = clean((dict["display_name"] as? String) ?? (dict["id"] as? String) ?? "", limit: 80)
            modelID = clean(dict["id"] as? String ?? "", limit: 80)
            rawEffort = clean(dict["effort"] as? String ?? "", limit: 24).lowercased()
        } else if let s = payload["model"] as? String {
            rawName = clean(s, limit: 80)
            modelID = rawName
        } else if let s = payload["model_name"] as? String {
            rawName = clean(s, limit: 80)
            rawEffort = clean(payload["model_effort"] as? String ?? "", limit: 24).lowercased()
        }
        if rawEffort.isEmpty {
            for key in ["model_effort", "reasoning_effort", "thinking_level", "thinking", "effort_level", "effort"] {
                if let s = payload[key] as? String, !s.isEmpty {
                    rawEffort = clean(s, limit: 24).lowercased()
                    break
                }
            }
        }
        if rawName.isEmpty {
            for key in ["agent_name", "provider"] {
                if let s = payload[key] as? String, !s.isEmpty {
                    rawName = clean(s, limit: 80)
                    modelID = rawName
                    break
                }
            }
        }

        guard !rawName.isEmpty else {
            let (effortLabel, effortLevel) = effortAliases[rawEffort] ?? ("", 0)
            return ParsedModel(shortName: "", effortLabel: effortLabel, effortLevel: effortLevel,
                               family: .idle, isFast: false, tokens: [])
        }

        if rawName.hasSuffix(")"), let open = rawName.lastIndex(of: "(") {
            let inside = rawName[rawName.index(after: open)..<rawName.index(before: rawName.endIndex)]
                .trimmingCharacters(in: .whitespaces).lowercased()
            if effortAliases[inside] != nil {
                if rawEffort.isEmpty { rawEffort = inside }
                rawName = String(rawName[..<open]).trimmingCharacters(in: .whitespaces)
            }
        }

        let (effortLabel, effortLevel) = effortAliases[rawEffort] ?? ("", 0)
        let short = clean(stripVendorVersionPrefix(rawName), limit: 48)
        let finalName = short.isEmpty ? clean(rawName, limit: 48) : short

        let tokens = words("\(rawName) \(modelID)")
        let isFast = !tokens.isDisjoint(with: ["helium", "flash", "lite", "mini", "haiku", "nano"])
        let family: Family
        if tokens.contains("astra") {
            family = .astra
        } else if !tokens.isDisjoint(with: ["gpt", "codex", "sol", "o1", "o3", "o4"]) {
            family = .openai
        } else if tokens.contains("opus") {
            family = .opus
        } else if tokens.contains("haiku") {
            family = .claudeLight
        } else if !tokens.isDisjoint(with: ["claude", "sonnet"]) {
            family = .claude
        } else if !tokens.isDisjoint(with: ["carbon", "ultra", "orchestrator"]) {
            family = .carbon
        } else if tokens.contains("argon") {
            family = .argon
        } else if !tokens.isDisjoint(with: ["hydrogen", "helium", "flash", "lite"]) {
            family = .geminiLight
        } else if !tokens.isDisjoint(with: ["neon", "pro", "gemini"]) {
            family = .neon
        } else {
            family = .defaultFamily
        }

        return ParsedModel(shortName: finalName, effortLabel: effortLabel, effortLevel: effortLevel,
                           family: family, isFast: isFast, tokens: tokens)
    }

    static func normalizeMode(_ payload: JSON) -> String {
        for key in ["cycle_mode", "cycleMode", "permission_mode", "permissionMode", "mode"] {
            guard let raw = payload[key] as? String, !raw.isEmpty else { continue }
            switch raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            case "plan": return "plan"
            case "accept-edits", "acceptedits": return "accept-edits"
            case "auto", "bypasspermissions", "yolo": return "auto"
            default: continue
            }
        }
        return ""
    }

    static func parseContextPct(_ payload: JSON) -> Int? {
        for key in ["context_pct", "context_percent", "context_window_used_pct", "context_used_pct"] {
            if let n = numInt(payload[key]) {
                return max(0, min(100, n))
            }
        }
        guard let ctx = payload["context_window"] as? JSON,
              let used = numDouble(ctx["used_percentage"] ?? ctx["used_pct"]) else { return nil }
        return Int(max(0, min(100, used)).rounded())
    }

    private enum QuotaPool { case gemini, thirdParty, generic }

    private static let specificModelQuotaTokens: Set<String> = [
        "neon", "carbon", "argon", "hydrogen", "helium", "flash", "lite", "pro",
        "opus", "sonnet", "haiku", "astra", "sol", "codex", "o1", "o3", "o4"
    ]
    private static let geminiQuotaTokens: Set<String> = [
        "gemini", "neon", "carbon", "argon", "hydrogen", "helium", "flash", "lite", "pro", "orchestrator", "1p", "google"
    ]
    private static let thirdPartyQuotaTokens: Set<String> = [
        "3p", "third", "thirdparty", "claude", "anthropic", "opus", "sonnet", "haiku",
        "gpt", "openai", "codex", "astra", "sol", "o1", "o3", "o4"
    ]

    private static func quotaPool(for family: Family) -> QuotaPool {
        switch family {
        case .geminiLight, .neon, .argon, .carbon: return .gemini
        case .openai, .astra, .claudeLight, .claude, .opus: return .thirdParty
        case .defaultFamily, .idle: return .generic
        }
    }

    private static func quotaPool(forKeyTokens keyTokens: Set<String>) -> QuotaPool {
        let is3p = !keyTokens.isDisjoint(with: thirdPartyQuotaTokens)
        let isGemini = !keyTokens.isDisjoint(with: geminiQuotaTokens)
        if is3p && !isGemini { return .thirdParty }
        if isGemini && !is3p { return .gemini }
        return .generic
    }

    private static func parseQuota(_ payload: JSON, model: ParsedModel) -> (pct: Int, resetSeconds: Double?)? {
        if let n = numInt(payload["quota_pct"]) {
            let reset = numDouble(payload["quota_reset_seconds"]).flatMap { $0 > 0 ? $0 : nil }
            return (max(0, min(100, n)), reset)
        }
        guard let quota = payload["quota"] as? JSON, !quota.isEmpty else { return nil }
        struct Entry {
            let keyTokens: Set<String>
            let pool: QuotaPool
            let frac: Double
            let reset: Double?
        }
        var entries: [Entry] = []
        for (key, value) in quota {
            guard let bucket = value as? JSON else { continue }
            if boolValue(bucket["disabled"]) == true { continue }
            guard let frac = numDouble(bucket["remaining_fraction"]) else { continue }
            let keyTokens = words(key)
            let reset = numDouble(bucket["reset_in_seconds"]).flatMap { $0 > 0 ? $0 : nil }
            entries.append(Entry(keyTokens: keyTokens, pool: quotaPool(forKeyTokens: keyTokens), frac: frac, reset: reset))
        }
        guard !entries.isEmpty else { return nil }

        let activeSpecific = model.tokens.intersection(specificModelQuotaTokens)
        let exactMatches = activeSpecific.isEmpty ? [] : entries.filter { !$0.keyTokens.isDisjoint(with: activeSpecific) }
        let candidates: [Entry]
        if !exactMatches.isEmpty {
            candidates = exactMatches
        } else {
            let activePool = quotaPool(for: model.family)
            if activePool != .generic {
                let poolMatches = entries.filter { $0.pool == activePool }
                if !poolMatches.isEmpty {
                    candidates = poolMatches
                } else {
                    let genericMatches = entries.filter { $0.pool == .generic }
                    guard !genericMatches.isEmpty else { return nil }
                    candidates = genericMatches
                }
            } else {
                candidates = entries
            }
        }

        var best: Entry?
        for entry in candidates {
            guard let current = best else { best = entry; continue }
            if entry.frac < current.frac - 1e-9 {
                best = entry
            } else if abs(entry.frac - current.frac) <= 1e-9 {
                if let r = entry.reset, let cr = current.reset {
                    // When exhausted (0%), the longer reset governs when the user is unblocked;
                    // otherwise prefer the nearer window.
                    if (entry.frac <= 1e-4 && r > cr) || (entry.frac > 1e-4 && r < cr) {
                        best = entry
                    }
                } else if entry.reset != nil && current.reset == nil {
                    best = entry
                }
            }
        }
        guard let picked = best else { return nil }
        let pct = Int((max(0, min(1, picked.frac)) * 100.0).rounded())
        return (pct, picked.reset)
    }

    private static func parseSandbox(_ payload: JSON) -> Bool? {
        if let dict = payload["sandbox"] as? JSON, let enabled = boolValue(dict["enabled"]) {
            return enabled
        }
        return boolValue(payload["sandbox"])
    }

    private static func parseCost(_ payload: JSON) -> (usd: Double, estimated: Bool)? {
        if let usd = numDouble(payload["cost_usd"]), usd > 0, usd < 100_000 {
            return (usd, boolValue(payload["cost_estimated"]) == true)
        }
        guard let cost = payload["cost"] as? JSON,
              let total = numDouble(cost["total_usd"] ?? cost["total_cost_usd"]),
              total > 0, total < 100_000 else { return nil }
        return (total, boolValue(cost["estimated"]) == true)
    }

    static func telemetry(_ payload: JSON) -> AgentTelemetry {
        let m = parseModel(payload)
        let q = parseQuota(payload, model: m)
        let resetSec = q?.resetSeconds.flatMap { s -> Int? in
            guard s > 0, s <= 2_592_000 else { return nil }
            return Int(s.rounded())
        }
        let cost = parseCost(payload)
        return AgentTelemetry(
            model: m.shortName,
            effort: m.effortLabel,
            mode: normalizeMode(payload),
            contextPct: parseContextPct(payload),
            exceeds200k: boolValue(payload["exceeds_200k_tokens"]),
            quotaPct: q?.pct,
            quotaResetSec: resetSec,
            sandbox: parseSandbox(payload),
            costUsd: cost?.usd,
            costEstimated: cost?.estimated
        )
    }

    static func terminalWidth(_ payload: JSON, env: [String: String]) -> Int? {
        for key in ["terminal_width", "width", "columns"] {
            if let cols = numInt(payload[key]), (20...1000).contains(cols) { return cols }
        }
        let fd = Darwin.open("/dev/tty", O_RDONLY | O_NOCTTY)
        if fd >= 0 {
            defer { Darwin.close(fd) }
            var ws = winsize()
            if Darwin.ioctl(fd, TIOCGWINSZ, &ws) == 0, (20...1000).contains(Int(ws.ws_col)) {
                return Int(ws.ws_col)
            }
        }
        if let raw = env["COLUMNS"], let cols = Int(raw), (20...1000).contains(cols) {
            return cols
        }
        return nil
    }

    static func visibleLength(_ s: String) -> Int {
        var stripped = ""
        var i = s.startIndex
        while i < s.endIndex {
            if s[i] == "\u{1b}" {
                let next = s.index(after: i)
                if next < s.endIndex && s[next] == "[" {
                    var j = s.index(after: next)
                    while j < s.endIndex && (s[j].isNumber || s[j] == ";") {
                        j = s.index(after: j)
                    }
                    if j < s.endIndex && s[j] == "m" {
                        i = s.index(after: j)
                        continue
                    }
                }
            }
            stripped.append(s[i])
            i = s.index(after: i)
        }
        return stripped.count
    }

    private static func readGitBranch(_ startDir: String?) -> String {
        guard let dir = startDir?.trimmingCharacters(in: .whitespacesAndNewlines), dir.hasPrefix("/") else { return "" }
        var cur = URL(fileURLWithPath: dir).standardizedFileURL.path
        let fm = FileManager.default
        for _ in 0..<12 {
            let dotGit = (cur as NSString).appendingPathComponent(".git")
            var isDir: ObjCBool = false
            var gitDir: String?
            if fm.fileExists(atPath: dotGit, isDirectory: &isDir) {
                if isDir.boolValue {
                    gitDir = dotGit
                } else if let data = try? Data(contentsOf: URL(fileURLWithPath: dotGit)), data.count <= 1024,
                          let text = String(data: data, encoding: .utf8) {
                    let first = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
                    if first.hasPrefix("gitdir:") {
                        let rel = first.dropFirst("gitdir:".count).trimmingCharacters(in: .whitespaces)
                        if rel.hasPrefix("/") {
                            gitDir = rel
                        } else {
                            gitDir = URL(fileURLWithPath: cur).appendingPathComponent(rel).standardizedFileURL.path
                        }
                    }
                }
            }
            if let resolved = gitDir {
                let headPath = (resolved as NSString).appendingPathComponent("HEAD")
                if let data = try? Data(contentsOf: URL(fileURLWithPath: headPath)), data.count <= 512,
                   let raw = String(data: data, encoding: .utf8) {
                    let head = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    if head.hasPrefix("ref: refs/heads/") {
                        return clean(String(head.dropFirst("ref: refs/heads/".count)), limit: 64)
                    }
                    if head.hasPrefix("ref: "), let last = head.split(separator: "/").last {
                        return clean(String(last), limit: 64)
                    }
                    if head.count >= 7 {
                        return clean(String(head.prefix(7)), limit: 16)
                    }
                }
                return ""
            }
            let parent = (cur as NSString).deletingLastPathComponent
            if parent.isEmpty || parent == cur { break }
            cur = parent
        }
        return ""
    }

    private static func formatDurationShort(_ seconds: Double?) -> String {
        guard let s = seconds, s > 0, let secs = Int(exactly:s.rounded(.down)) else { return "" }
        let days = secs / 86400
        let rem1 = secs % 86400
        let hours = rem1 / 3600
        let mins = (rem1 % 3600) / 60
        if days >= 1 {
            return hours > 0 ? "\(days)d\(hours)h" : "\(days)d"
        }
        if hours >= 1 {
            return (mins > 0 && hours < 6) ? "\(hours)h\(mins)m" : "\(hours)h"
        }
        return "\(max(1, mins))m"
    }

    private static func chip(_ text: String, fg fgCol: String, bg bgCol: String) -> String {
        "\(bgCol) \(fgCol)\(text) \(reset)"
    }

    static func render(_ payload: JSON, width: Int? = nil) -> String {
        let model = parseModel(payload)
        let hasSignal = !model.shortName.isEmpty || payload["context_window"] != nil ||
            payload["quota"] != nil || payload["agent_state"] != nil || payload["agentState"] != nil
        guard hasSignal else { return "" }

        let displayModel = model.shortName.isEmpty ? "Agent" : model.shortName
        let (accent, surf) = model.family.colors
        let rawState = clean((payload["agent_state"] as? String) ?? (payload["agentState"] as? String) ?? "", limit: 32).lowercased()
        let confirmPending = boolValue(payload["tool_confirmation_pending"]) == true ||
            boolValue(payload["toolConfirmationPending"]) == true

        let dot: String
        if confirmPending || blockedStates.contains(rawState) {
            dot = "\(bold)\(warnCol)◉\(reset)"
        } else if activeStates.contains(rawState) {
            dot = "\(bold)\(accent)◈\(reset)"
        } else if model.isFast || model.family == .idle {
            dot = "\(accent)○"
        } else {
            dot = "\(accent)●"
        }

        let overdrive = isOverdrive(model.effortLabel)
        let pips: String
        if overdrive {
            let phase = Int(Date().timeIntervalSince1970 / 2) % prismStops.count
            pips = prismText(model.effortLabel.uppercased(), phase: phase)
        } else if model.effortLevel > 0 {
            let filled = String(repeating: "▪", count: min(model.effortLevel, 4))
            let empty = String(repeating: "▫", count: max(0, 4 - model.effortLevel))
            pips = "\(accent)\(filled)\(faintCol)\(empty)"
        } else {
            pips = ""
        }

        var leftChunks: [(priority: Int, text: String)] = []
        var inner = "\(dot)\(surf) \(bold)\(overdrive ? accent : textCol)\(displayModel)\(reset)\(surf)"
        if !pips.isEmpty {
            inner += "  \(pips)\(surf)"
        } else if !model.effortLabel.isEmpty {
            inner += " \(mutedCol)· \(model.effortLabel)"
        }
        leftChunks.append((0, "\(surf) \(inner) \(reset)"))

        let mode = normalizeMode(payload)
        switch mode {
        case "plan": leftChunks.append((1, chip("plan", fg: fg(128, 180, 242), bg: bg(29, 40, 55))))
        case "accept-edits": leftChunks.append((1, chip("accept-edits", fg: fg(116, 198, 152), bg: bg(28, 44, 37))))
        case "auto": leftChunks.append((1, chip("auto", fg: fg(238, 132, 136), bg: bg(53, 32, 36))))
        default: break
        }

        if let tasks = numInt(payload["task_count"] ?? payload["taskCount"]), tasks > 0 {
            let label = tasks == 1 ? "1 task" : "\(tasks) tasks"
            leftChunks.append((2, chip(label, fg: fg(112, 198, 200), bg: bg(28, 44, 47))))
        }

        let sandboxOn = ((payload["sandbox"] as? JSON).flatMap { boolValue($0["enabled"]) } == true) ||
            (boolValue(payload["sandbox"]) == true)
        if sandboxOn {
            leftChunks.append((3, chip("sandbox", fg: fg(122, 176, 146), bg: bg(30, 41, 36))))
        }

        var rightItems: [(priority: Int, text: String)] = []

        var branch = ""
        var dirty = false
        if let vcs = payload["vcs"] as? JSON {
            branch = clean(vcs["branch"] as? String ?? "", limit: 64)
            dirty = boolValue(vcs["dirty"]) == true
        }
        if branch.isEmpty {
            let cwd = ((payload["workspace"] as? JSON)?["current_dir"] as? String) ?? (payload["cwd"] as? String)
            branch = readGitBranch(cwd)
        }
        if !branch.isEmpty {
            if branch.count > 22 {
                branch = String(branch.prefix(21)) + "…"
            }
            let star = dirty ? "\(warnCol)*\(reset)" : ""
            // Priority 4 so narrow splits shed branch first (geju's window footer already shows branch).
            rightItems.append((4, "\(mutedCol)\(branch)\(star)\(reset)"))
        }

        if let pct = parseContextPct(payload) {
            let barWidth = (width != nil && width! < 85) ? 5 : 8
            let barCol = pct >= 80 ? critCol : (pct >= 55 ? warnCol : okCol)
            var filled = Int(((Double(pct) / 100.0) * Double(barWidth)).rounded())
            if pct > 0 && filled == 0 { filled = 1 }
            let empty = max(0, barWidth - filled)
            let bar = "\(barCol)\(String(repeating: "━", count: filled))\(trackCol)\(String(repeating: "─", count: empty))\(reset)"
            let pctCol = pct >= 55 ? barCol : mutedCol
            var ctx = "\(bar) \(pctCol)\(pct)%\(reset)"
            if boolValue(payload["exceeds_200k_tokens"]) == true {
                ctx += " \(warnCol)200k+\(reset)"
            }
            rightItems.append((1, ctx))
        }

        if let q = parseQuota(payload, model: model) {
            let col: String
            let glyph: String
            if q.pct <= 15 { col = critCol; glyph = "◔" }
            else if q.pct <= 35 { col = warnCol; glyph = "◑" }
            else if q.pct <= 70 { col = mutedCol; glyph = "◕" }
            else { col = okCol; glyph = "●" }
            var label = "\(col)\(glyph) \(q.pct)%\(reset)"
            if q.pct <= 35 {
                let dur = formatDurationShort(q.resetSeconds)
                if !dur.isEmpty {
                    label += "\(faintCol)·\(dur)\(reset)"
                }
            }
            rightItems.append((2, label))
        }

        if let cost = payload["cost"] as? JSON,
           let total = numDouble(cost["total_usd"] ?? cost["total_cost_usd"]), total > 0 {
            let col = total >= 2.0 ? warnCol : mutedCol
            let prefix = boolValue(cost["estimated"]) == true ? "~" : ""
            let formatted = total < 0.01 ? String(format: "%.3f", total) : String(format: "%.2f", total)
            rightItems.append((3, "\(col)\(prefix)$\(formatted)\(reset)"))
        }

        return composeLine(left: leftChunks, right: rightItems, width: width)
    }

    private static func composeLine(
        left: [(priority: Int, text: String)],
        right: [(priority: Int, text: String)],
        width: Int?
    ) -> String {
        let sepL = " "
        let sepR = " \(faintCol)·\(reset) "
        var activeLeft = left.filter { !$0.text.isEmpty }
        var activeRight = right.filter { !$0.text.isEmpty }

        guard let w = width else {
            let ls = activeLeft.map(\.text).joined(separator: sepL)
            let rs = activeRight.map(\.text).joined(separator: sepR)
            return rs.isEmpty ? ls : "\(ls)    \(rs)"
        }

        let usable = max(w - 2, 36)
        while true {
            let ls = activeLeft.map(\.text).joined(separator: sepL)
            let rs = activeRight.map(\.text).joined(separator: sepR)
            let needed = visibleLength(ls) + (rs.isEmpty ? 0 : 2 + visibleLength(rs))
            if needed <= usable { break }

            var bestSide = ""
            var bestIdx = -1
            var bestPrio = 0
            for (idx, item) in activeLeft.enumerated() where item.priority > bestPrio {
                bestPrio = item.priority; bestSide = "L"; bestIdx = idx
            }
            for (idx, item) in activeRight.enumerated() where item.priority > bestPrio {
                bestPrio = item.priority; bestSide = "R"; bestIdx = idx
            }
            if bestPrio == 0 || bestIdx < 0 { break }
            if bestSide == "L" { activeLeft.remove(at: bestIdx) }
            else { activeRight.remove(at: bestIdx) }
        }

        let ls = activeLeft.map(\.text).joined(separator: sepL)
        let rs = activeRight.map(\.text).joined(separator: sepR)
        if rs.isEmpty { return ls }
        let gap = usable - visibleLength(ls) - visibleLength(rs)
        if gap >= 2 {
            return "\(ls)\(String(repeating: " ", count: gap))\(rs)"
        }
        return "\(ls)  \(rs)"
    }
}
