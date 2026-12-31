import Foundation
import Darwin

// Automatic ChiefMem capture on completed agent turns (Stop / AfterAgent).
// Runs locally inside the hook CLI with zero extra LLM calls.
//
// Security/privacy contract:
// - Never writes raw replies into hook traces, event journals, or BriefCapture.
// - Transcript tail fallback only reads regular `.jsonl` files strictly under
//   `$HOME/.gemini/` (AgY) or `$CODEX_HOME/sessions/` (Codex) after symlink resolution.
// - Every captured leaf is stored as `tainted: true` (`origin: "agent"`) in ChiefMem.
enum MemoryCapture {
    struct Entry: Equatable {
        let text: String
        let dedupeKey: String
        let replyExcerpt: String
    }

    static let maxDigestChars = 236
    static let minDigestChars = 24
    static let maxReplyHeadChars = 2000
    static let maxReplyTailChars = 4000
    static let maxReplyExcerptChars = maxReplyHeadChars + maxReplyTailChars + 16
    static let maxPromptChars = 500
    static let maxRawPromptChars = 600
    static let maxTranscriptTailBytes = 256 * 1024

    private static let trivialPrompts: Set<String> = [
        "ok", "okay", "k", "kk", "yes", "yep", "yeah", "ye", "yea", "y",
        "no", "nope", "n", "go", "sure", "lgtm", "sgtm", "thanks", "thx", "ty",
        "bro", "wtf", "continue", "proceed", "do it", "looks good", "sounds good"
    ]

    static func isSubstantivePrompt(_ text: String) -> Bool {
        let low = collapseWhitespace(text)
            .lowercased()
            .trimmingCharacters(in: CharacterSet.punctuationCharacters.union(.whitespacesAndNewlines))
        return low.count >= 4 && !trivialPrompts.contains(low)
    }

    static func extractRawPrompt(
        _ raw: JSON,
        mode: String,
        agyMode: Bool = false,
        env: [String: String] = [:],
        home: URL? = nil
    ) -> (prompt: String, substantive: Bool)? {
        let norm = mode.lowercased().filter { !"_ -".contains($0) }
        guard ["userpromptsubmit", "promptsubmit", "beforeagent", "preinvocation", "turnstart"].contains(norm) else {
            return nil
        }
        var found: String?
        for key in ["prompt", "user_prompt", "userPrompt", "message", "input"] {
            if let s = raw[key] as? String {
                let cleaned = sanitizePromptLines(s, limit: maxRawPromptChars)
                if !cleaned.isEmpty {
                    found = cleaned
                    break
                }
            }
        }
        if found == nil {
            found = readTranscriptLatestUserPrompt(raw, agyMode: agyMode, env: env, home: home)
        }
        guard let prompt = found, !prompt.isEmpty else { return nil }
        return (prompt, isSubstantivePrompt(prompt))
    }

    static func readTranscriptLatestUserPrompt(
        _ raw: JSON,
        agyMode: Bool,
        env: [String: String] = [:],
        home: URL? = nil
    ) -> String? {
        if agyMode, let path = (raw["transcriptPath"] as? String) ?? (raw["transcript_path"] as? String) {
            let baseHome = home ?? URL(fileURLWithPath: env["HOME"] ?? NSHomeDirectory(), isDirectory: true)
            guard let text = readAgyLatestUserInput(path: path, home: baseHome) else { return nil }
            let cleaned = sanitizePromptLines(text, limit: maxRawPromptChars)
            return cleaned.isEmpty ? nil : cleaned
        }
        if !agyMode, let path = raw["transcript_path"] as? String {
            let codexHome = CodexTelemetry.codexHome(env: env, home: home)
            guard let url = CodexTelemetry.validatedCodexTranscriptURL(path, codexHome: codexHome) else { return nil }
            guard let text = readCodexLatestUserInput(url: url) else { return nil }
            let cleaned = sanitizePromptLines(text, limit: maxRawPromptChars)
            return cleaned.isEmpty ? nil : cleaned
        }
        return nil
    }

    static func unwrapUserRequestTags(_ raw: String) -> String {
        Session.unwrapUserRequestTags(raw)
    }

    private static func sanitizePromptLines(_ raw: String, limit: Int) -> String {
        let stripped = stripBidiAndControl(unwrapUserRequestTags(raw))
        let lines = stripped.components(separatedBy: .newlines)
            .map { collapseWhitespace($0).trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        guard !lines.isEmpty else { return "" }
        let joined = lines.joined(separator: "\n")
        return joined.count <= limit ? joined : clipWordBoundary(joined, limit: limit)
    }

    static func extractPrompt(_ raw: JSON, mode: String) -> String? {
        guard let extracted = extractRawPrompt(raw, mode: mode), extracted.substantive else {
            return nil
        }
        return clipWordBoundary(collapseWhitespace(extracted.prompt), limit: maxPromptChars)
    }

    static func extract(
        _ raw: JSON,
        mode: String,
        agyMode: Bool,
        env: [String: String],
        home: URL? = nil
    ) -> Entry? {
        guard mode == "Stop" || mode == "AfterAgent" else { return nil }
        guard Launch.validLifecycle(raw) else { return nil }
        if let declared = (raw["hook_event_name"] ?? raw["hookEventName"]) as? String,
           declared != mode { return nil }
        if ["cancelled", "canceled", "aborted", "interrupted", "is_error", "isError", "stop_hook_active"]
            .contains(where: { StatusLine.boolValue(raw[$0]) == true }) { return nil }
        if let status = raw["status"] as? String, rejectedReason(status) { return nil }

        let event = Observation(payload: raw, mode: mode)
        guard isCleanRootStop(event) else { return nil }

        var replyText: String?
        var stepMarker = ""

        if let direct = directReply(raw, mode: mode) {
            replyText = direct
        } else if agyMode, mode == "Stop", let path = raw["transcriptPath"] as? String {
            let baseHome = home ?? URL(fileURLWithPath: env["HOME"] ?? NSHomeDirectory(), isDirectory: true)
            if let extracted = readAgyTranscriptReply(path: path, home: baseHome) {
                replyText = extracted.reply
                if let idx = extracted.stepIndex { stepMarker = "step:\(idx)" }
            }
        } else if !agyMode, mode == "Stop", let path = raw["transcript_path"] as? String {
            let codexHome = CodexTelemetry.codexHome(env: env, home: home)
            if let url = CodexTelemetry.validatedCodexTranscriptURL(path, codexHome: codexHome) {
                replyText = readCodexTranscriptReply(url: url)
            }
        }

        guard let rawReply = replyText, let digest = condense(rawReply, limit: maxDigestChars) else {
            return nil
        }

        let conv = event.conversation.isEmpty ? "anon" : event.conversation
        let dedupe: String
        if !event.turn.isEmpty {
            dedupe = "\(conv):turn:\(event.turn)"
        } else if !stepMarker.isEmpty {
            dedupe = "\(conv):\(stepMarker)"
        } else {
            dedupe = "\(conv):h:\(fnv1a64Hex(digest.lowercased()))"
        }
        let excerpt = excerptHeadTail(rawReply)
        return Entry(text: digest, dedupeKey: dedupe, replyExcerpt: excerpt)
    }

    private static func directReply(_ raw: JSON, mode: String) -> String? {
        let fields: [String]
        switch mode {
        case "Stop": fields = ["last_assistant_message", "lastAssistantMessage"]
        case "AfterAgent": fields = ["prompt_response", "promptResponse"]
        default: return nil
        }
        for field in fields {
            if let s = raw[field] as? String, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return s
            }
        }
        return nil
    }

    private static func rejectedReason(_ value: String) -> Bool {
        let low = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !low.isEmpty else { return false }
        return [
            "aborted", "abort", "cancelled", "canceled", "interrupted",
            "failed", "failure", "error", "fatal",
            "user_abort", "user_cancelled", "user_canceled", "user_interrupt",
            "max_invocations", "max_forced_invocations", "max_token_budget_exceeded",
            "terminal_custom_hook"
        ].contains(low)
    }

    private static func isCleanRootStop(_ event: Observation) -> Bool {
        event.event == "stop" &&
            event.child.isEmpty &&
            event.parentTurn.isEmpty &&
            !event.detached &&
            !event.error &&
            !event.continuing &&
            !event.cancelled &&
            !rejectedReason(event.reason)
    }

    static func validatedAgyTranscriptURL(_ rawPath: String, home: URL) -> URL? {
        let trimmed = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.hasPrefix("/") else { return nil }
        let fileURL = URL(fileURLWithPath: trimmed).standardizedFileURL.resolvingSymlinksInPath()
        guard fileURL.pathExtension.lowercased() == "jsonl" else { return nil }
        let geminiRoot = home.appendingPathComponent(".gemini", isDirectory: true)
            .standardizedFileURL.resolvingSymlinksInPath()
        let rootPrefix = geminiRoot.path.hasSuffix("/") ? geminiRoot.path : geminiRoot.path + "/"
        guard fileURL.path.hasPrefix(rootPrefix) else { return nil }
        guard isRegularFile(fileURL.path) else { return nil }
        return fileURL
    }

    static func isAgyTranscriptPath(_ rawPath: String, home: URL) -> Bool {
        validatedAgyTranscriptURL(rawPath, home: home) != nil
    }

    private static func isRegularFile(_ path: String) -> Bool {
        var st = stat()
        guard stat(path, &st) == 0 else { return false }
        return (st.st_mode & S_IFMT) == S_IFREG
    }

    private static func readTailLines(url: URL, maxBytes: Int = maxTranscriptTailBytes) -> [String]? {
        guard isRegularFile(url.path), let fh = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? fh.close() }
        guard let fileSize = try? fh.seekToEnd(), fileSize > 0 else { return nil }
        let readLen = min(fileSize, UInt64(maxBytes))
        let offset = fileSize - readLen
        do { try fh.seek(toOffset: offset) } catch { return nil }
        guard let data = try? fh.read(upToCount: Int(readLen)), !data.isEmpty else { return nil }
        let text = String(decoding: data, as: UTF8.self)
        var lines = text.split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
        // Drop the leading fragment when we started mid-line.
        if offset > 0 && !lines.isEmpty {
            lines.removeFirst()
        }
        return lines
    }

    static func readAgyTranscriptReply(path: String, home: URL) -> (reply: String, stepIndex: Int?)? {
        guard let url = validatedAgyTranscriptURL(path, home: home) else { return nil }
        guard let lines = readTailLines(url: url) else { return nil }

        for line in lines.reversed() {
            if line.contains("USER_INPUT") {
                if let obj = parseJSONLine(line), (obj["type"] as? String) == "USER_INPUT" {
                    return nil
                }
            }
            guard line.contains("PLANNER_RESPONSE"), line.contains("\"content\"") else { continue }
            guard let obj = parseJSONLine(line),
                  (obj["type"] as? String) == "PLANNER_RESPONSE",
                  let content = obj["content"] as? String else { continue }
            let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let stepIdx: Int?
            if let n = obj["step_index"] as? Int { stepIdx = n }
            else if let n = obj["step_index"] as? NSNumber { stepIdx = n.intValue }
            else { stepIdx = nil }
            return (trimmed, stepIdx)
        }
        return nil
    }

    static func readAgyLatestUserInput(path: String, home: URL) -> String? {
        guard let url = validatedAgyTranscriptURL(path, home: home) else { return nil }
        guard let lines = readTailLines(url: url) else { return nil }
        for line in lines.reversed() {
            guard line.contains("USER_INPUT") else { continue }
            guard let obj = parseJSONLine(line),
                  (obj["type"] as? String) == "USER_INPUT" else { continue }
            if let content = obj["content"] as? String {
                let cleaned = unwrapUserRequestTags(content)
                if !cleaned.isEmpty { return cleaned }
            }
            if let text = (obj["text"] ?? obj["message"]) as? String {
                let cleaned = unwrapUserRequestTags(text)
                if !cleaned.isEmpty { return cleaned }
            }
            if let parts = obj["content"] as? [JSON] {
                let joined = parts.compactMap { $0["text"] as? String }
                    .joined(separator: "\n")
                let cleaned = unwrapUserRequestTags(joined)
                if !cleaned.isEmpty { return cleaned }
            }
        }
        return nil
    }

    static func readCodexLatestUserInput(url: URL) -> String? {
        guard let lines = readTailLines(url: url) else { return nil }
        for line in lines.reversed() {
            if line.contains("\"user_message\"") {
                if let obj = parseJSONLine(line),
                   (obj["type"] as? String) == "event_msg",
                   let payload = obj["payload"] as? JSON,
                   (payload["type"] as? String) == "user_message",
                   let msg = payload["message"] as? String {
                    let trimmed = msg.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty { return trimmed }
                }
            }
            if line.contains("\"response_item\"") && line.contains("\"user\"") {
                if let obj = parseJSONLine(line),
                   (obj["type"] as? String) == "response_item",
                   let payload = obj["payload"] as? JSON,
                   (payload["type"] as? String) == "message",
                   (payload["role"] as? String) == "user",
                   let parts = payload["content"] as? [JSON] {
                    let joined = parts.compactMap { part -> String? in
                        let kind = part["type"] as? String ?? ""
                        guard kind == "input_text" || kind == "text" else { return nil }
                        return part["text"] as? String
                    }.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                    if !joined.isEmpty { return joined }
                }
            }
        }
        return nil
    }

    static func readCodexTranscriptReply(url: URL) -> String? {
        guard let lines = readTailLines(url: url) else { return nil }
        for line in lines.reversed() {
            if line.contains("\"user_message\"") {
                if let obj = parseJSONLine(line),
                   (obj["type"] as? String) == "event_msg",
                   let payload = obj["payload"] as? JSON,
                   (payload["type"] as? String) == "user_message" {
                    return nil
                }
            }
            if line.contains("\"agent_message\"") {
                if let obj = parseJSONLine(line),
                   (obj["type"] as? String) == "event_msg",
                   let payload = obj["payload"] as? JSON,
                   (payload["type"] as? String) == "agent_message",
                   let msg = payload["message"] as? String,
                   !msg.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    return msg
                }
            }
            if line.contains("\"response_item\"") && line.contains("\"assistant\"") {
                if let obj = parseJSONLine(line),
                   (obj["type"] as? String) == "response_item",
                   let payload = obj["payload"] as? JSON,
                   (payload["type"] as? String) == "message",
                   (payload["role"] as? String) == "assistant",
                   let parts = payload["content"] as? [JSON] {
                    let joined = parts.compactMap { part -> String? in
                        let kind = part["type"] as? String ?? ""
                        guard kind == "output_text" || kind == "text" else { return nil }
                        return part["text"] as? String
                    }.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                    if !joined.isEmpty { return joined }
                }
            }
        }
        return nil
    }

    private static func parseJSONLine(_ line: String) -> JSON? {
        guard let data = line.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? JSON else { return nil }
        return obj
    }

    // Condense a markdown/plain-text model reply into a readable 1-line ChiefMem leaf.
    static func condense(_ raw: String, limit: Int = maxDigestChars) -> String? {
        let stripped = stripBidiAndControl(raw)
        let lines = stripped.components(separatedBy: .newlines)
        var clauses: [String] = []
        var inFence = false

        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                inFence.toggle()
                continue
            }
            if inFence || trimmed.isEmpty { continue }
            // Skip pure markdown horizontal rules or table divider rows.
            if isDividerLine(trimmed) { continue }

            var text = stripMarkdownPrefix(trimmed)
            text = replaceMarkdownLinks(text)
            text = stripInlineMarkdown(text)
            text = collapseWhitespace(text)
            guard !text.isEmpty else { continue }
            clauses.append(text)
            // Stop scanning once we have plenty of text to clip from.
            if clauses.count >= 6 { break }
        }

        guard !clauses.isEmpty else { return nil }
        let joined = joinClauses(clauses)
        guard joined.count >= minDigestChars else { return nil }
        return clipWordBoundary(joined, limit: limit)
    }

    private static func stripBidiAndControl(_ value: String) -> String {
        var out = ""
        out.reserveCapacity(min(value.count, 4096))
        for scalar in value.unicodeScalars {
            if scalar == "\n" || scalar == "\t" {
                out.unicodeScalars.append(scalar)
                continue
            }
            if CharacterSet.controlCharacters.contains(scalar) { continue }
            if (0x202a...0x202e).contains(scalar.value) || (0x2066...0x2069).contains(scalar.value) { continue }
            out.unicodeScalars.append(scalar)
            if out.count >= 12_000 { break }
        }
        return out
    }

    private static func isDividerLine(_ line: String) -> Bool {
        let nonSpace = line.filter { !$0.isWhitespace }
        guard nonSpace.count >= 3 else { return false }
        return nonSpace.allSatisfy { $0 == "-" || $0 == "=" || $0 == "_" || $0 == "*" || $0 == "|" || $0 == ":" }
    }

    private static func stripMarkdownPrefix(_ line: String) -> String {
        var s = line
        // Strip blockquote prefixes
        while s.hasPrefix(">") {
            s = String(s.dropFirst()).trimmingCharacters(in: .whitespaces)
        }
        // Strip ATX heading prefixes (#, ##, ### ...)
        if s.hasPrefix("#") {
            let dropped = s.drop(while: { $0 == "#" })
            if dropped.first == " " || dropped.isEmpty {
                s = String(dropped).trimmingCharacters(in: .whitespaces)
            }
        }
        // Strip bullet prefixes (-, *, •, checkbox)
        for prefix in ["- [x] ", "- [X] ", "- [ ] ", "- ", "* ", "• "] {
            if s.hasPrefix(prefix) {
                s = String(s.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
                break
            }
        }
        // Strip numbered list prefix (e.g. "1. ", "12) ")
        if let first = s.first, first.isNumber {
            let digits = s.prefix(while: { $0.isNumber })
            let rest = s.dropFirst(digits.count)
            if rest.hasPrefix(". ") || rest.hasPrefix(") ") {
                s = String(rest.dropFirst(2)).trimmingCharacters(in: .whitespaces)
            }
        }
        return s
    }

    // Replace `[label](target)` with `label` so file:// URLs don't consume the digest budget.
    private static func replaceMarkdownLinks(_ input: String) -> String {
        var out = ""
        out.reserveCapacity(input.count)
        var i = input.startIndex
        while i < input.endIndex {
            if input[i] == "[" {
                let afterOpen = input.index(after: i)
                if let closeBracket = input[afterOpen...].firstIndex(of: "]") {
                    let afterBracket = input.index(after: closeBracket)
                    if afterBracket < input.endIndex && input[afterBracket] == "(" {
                        let afterParen = input.index(after: afterBracket)
                        if let closeParen = input[afterParen...].firstIndex(of: ")") {
                            let label = String(input[afterOpen..<closeBracket])
                            let target = String(input[afterParen..<closeParen])
                            if !label.isEmpty && !target.contains("\n") {
                                out.append(label)
                                i = input.index(after: closeParen)
                                continue
                            }
                        }
                    }
                }
            }
            out.append(input[i])
            i = input.index(after: i)
        }
        return out
    }

    private static func stripInlineMarkdown(_ input: String) -> String {
        var s = input
        s = s.replacingOccurrences(of: "**", with: "")
        s = s.replacingOccurrences(of: "__", with: "")
        s = s.replacingOccurrences(of: "~~", with: "")
        s = s.replacingOccurrences(of: "`", with: "")
        return s
    }

    private static func collapseWhitespace(_ input: String) -> String {
        input.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    private static func joinClauses(_ clauses: [String]) -> String {
        var out = ""
        for clause in clauses {
            if out.isEmpty {
                out = clause
            } else {
                let last = out.last
                if last == "." || last == "!" || last == "?" || last == ":" || last == ";" {
                    out += " " + clause
                } else {
                    out += " — " + clause
                }
            }
        }
        return out
    }

    static func excerptHeadTail(
        _ raw: String,
        headLimit: Int = maxReplyHeadChars,
        tailLimit: Int = maxReplyTailChars
    ) -> String {
        let cleaned = collapseWhitespace(stripBidiAndControl(raw))
        let chars = Array(cleaned)
        guard chars.count > headLimit + tailLimit else { return cleaned }

        let rawHead = String(chars[0..<headLimit])
        let head: String
        if let space = rawHead.lastIndex(of: " "),
           rawHead.distance(from: rawHead.startIndex, to: space) >= (headLimit * 6) / 10 {
            head = String(rawHead[..<space]).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            head = rawHead.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        let rawTail = String(chars[(chars.count - tailLimit)...])
        let tail: String
        if let space = rawTail.firstIndex(of: " "),
           rawTail.distance(from: rawTail.startIndex, to: space) <= (tailLimit * 4) / 10 {
            tail = String(rawTail[rawTail.index(after: space)...]).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            tail = rawTail.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        return "\(head) […] \(tail)"
    }

    private static func clipWordBoundary(_ text: String, limit: Int) -> String {
        guard limit > 1 else { return String(text.prefix(max(0, limit))) }
        let chars = Array(text)
        guard chars.count > limit else { return text }
        let prefix = String(chars[0..<(limit - 1)])
        if let space = prefix.lastIndex(of: " "),
           prefix.distance(from: prefix.startIndex, to: space) >= (limit * 6) / 10 {
            let trimmed = String(prefix[..<space]).trimmingCharacters(in: CharacterSet(charactersIn: " ,;:-—"))
            if !trimmed.isEmpty { return trimmed + "…" }
        }
        return prefix.trimmingCharacters(in: .whitespacesAndNewlines) + "…"
    }

    private static func fnv1a64Hex(_ text: String) -> String {
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in text.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x100000001b3
        }
        return String(format: "%016llx", hash)
    }
}
