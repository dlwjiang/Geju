import Foundation

enum TerminalTarget: Equatable {
    case file(URL)
    case web(URL)
}

struct TerminalFileMatch: Equatable {
    let url: URL
    let displayPath: String
}

enum TerminalResolution: Equatable {
    case files([TerminalFileMatch])
    case web(URL)

    var primaryTarget: TerminalTarget {
        switch self {
        case let .files(matches): return .file(matches[0].url)
        case let .web(url): return .web(url)
        }
    }
}

enum TerminalPathResolver {
    private static let tokenStops: Set<Character> = [
        " ", "\t", "\n", "\r", "\"", "'", "`", "<", ">", "(", ")", "[", "]", "{", "}", "|", ";", "→"
    ]
    private static let trailingTrim: CharacterSet = CharacterSet(charactersIn: ".,;:!?)]}'\"`>")
    private static let leadingTrim: CharacterSet = CharacterSet(charactersIn: "([{'\"`<")
    private static let tuiBorderChars: Set<Character> = ["│", "┃", "║", "┆", "┊", "▏", "▎", ">"]
    private static let skippedDirs: Set<String> = [
        ".git", ".hg", ".svn", "node_modules", ".build", "build", "dist", "out", "target",
        ".next", ".nuxt", ".turbo", ".parcel-cache", ".cache", ".venv", "venv", "__pycache__",
        "DerivedData", "Pods", "coverage", ".gradle", ".idea", ".DS_Store"
    ]
    private static let knownExtensionlessFiles: Set<String> = [
        "makefile", "dockerfile", "podfile", "gemfile", "rakefile", "brewfile",
        "procfile", "justfile", "vagrantfile", "readme", "license", "changelog",
        "cmakelists.txt", "claude", "agents"
    ]
    private static let editorFileSchemes: Set<String> = [
        "vscode", "vscode-insiders", "cursor", "zed", "windsurf", "antigravity"
    ]

    /// Extracts candidate path/URL strings under `cursorIndex` within a multi-row terminal text window.
    static func extractCandidates(from text: String, at cursorIndex: Int) -> [String] {
        guard !text.isEmpty else { return [] }
        let chars = Array(text)
        let idx = max(0, min(cursorIndex, chars.count - 1))
        guard !chars[idx].isNewline else { return [] }

        var results: [String] = []
        func appendUnique(_ s: String) {
            let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty && !results.contains(trimmed) { results.append(trimmed) }
        }

        // 1. Markdown link `[label](target)` containing cursor on either label or target.
        if let md = extractMarkdownLink(chars: chars, at: idx) {
            appendUnique(md.target)
            appendUnique(md.label)
        }

        // 2. Matching quoted/backticked span on the same logical line (handles paths with spaces,
        // even when right-clicking directly on a space inside the quotes).
        for quote: Character in ["\"", "'", "`"] {
            var left = idx
            while left > 0 && !chars[left - 1].isNewline && chars[left - 1] != quote { left -= 1 }
            var right = idx
            while right + 1 < chars.count && !chars[right + 1].isNewline && chars[right + 1] != quote { right += 1 }
            if left > 0 && chars[left - 1] == quote && right + 1 < chars.count && chars[right + 1] == quote {
                appendUnique(String(chars[left...right]))
            }
        }

        // If cursor is on whitespace outside quotes/markdown links, stop here.
        if chars[idx].isWhitespace {
            return results
        }

        // 3. Stitched line-wrapped path across hard newlines + TUI indent/border gutters.
        for stitched in extractWrappedPathCandidates(chars: chars, at: idx) {
            appendUnique(stitched)
        }

        // 4. Whitespace-delimited span (also catches `a->b` renames before `>` stops delimiter scanning,
        // and paths with parentheses like `foo(1).png` or `foo.ts(42,5)`).
        var wStart = idx
        while wStart > 0 && !chars[wStart - 1].isWhitespace && !chars[wStart - 1].isNewline { wStart -= 1 }
        var wEnd = idx
        while wEnd + 1 < chars.count && !chars[wEnd + 1].isWhitespace && !chars[wEnd + 1].isNewline { wEnd += 1 }
        if let arrowSide = splitArrowToken(chars: chars, start: wStart, end: wEnd, cursor: idx) {
            appendUnique(arrowSide)
        }

        // 5. Standard non-whitespace token around cursor (stopping at common delimiters).
        var start = idx
        while start > 0 && !tokenStops.contains(chars[start - 1]) { start -= 1 }
        var end = idx
        while end + 1 < chars.count && !tokenStops.contains(chars[end + 1]) { end += 1 }
        appendUnique(String(chars[start...end]))
        appendUnique(String(chars[wStart...wEnd]))

        return results
    }

    static func resolve(
        hoveredLink: String?,
        selectedText: String?,
        cursorCandidates: [String],
        baseDirectories: [String],
        homeDirectory: String = NSHomeDirectory(),
        fileExists: (String) -> Bool = { FileManager.default.fileExists(atPath: $0) },
        findSuffixMatches: ((_ query: String, _ roots: [String], _ primaryCwd: String) -> [URL])? = nil
    ) -> TerminalTarget? {
        resolveMatches(
            hoveredLink: hoveredLink,
            selectedText: selectedText,
            cursorCandidates: cursorCandidates,
            baseDirectories: baseDirectories,
            homeDirectory: homeDirectory,
            fileExists: fileExists,
            findSuffixMatches: findSuffixMatches
        )?.primaryTarget
    }

    static func resolveMatches(
        hoveredLink: String?,
        selectedText: String?,
        cursorCandidates: [String],
        baseDirectories: [String],
        homeDirectory: String = NSHomeDirectory(),
        fileExists: (String) -> Bool = { FileManager.default.fileExists(atPath: $0) },
        findSuffixMatches: ((_ query: String, _ roots: [String], _ primaryCwd: String) -> [URL])? = nil
    ) -> TerminalResolution? {
        let roots = expandedRoots(from: baseDirectories, fileExists: fileExists)
        let primaryCwd = baseDirectories.first.map { URL(fileURLWithPath: $0).standardizedFileURL.path } ?? ""

        var ordered: [String] = []
        if let hovered = hoveredLink?.trimmingCharacters(in: .whitespacesAndNewlines), !hovered.isEmpty {
            ordered.append(hovered)
        }
        ordered.append(contentsOf: cursorCandidates)
        if let selected = selectedText?.trimmingCharacters(in: .whitespacesAndNewlines),
           !selected.isEmpty, selected.count <= 512, !selected.contains("\n"), !selected.contains("\r") {
            ordered.append(selected)
        }

        // Pass 1: Direct URLs and exact filesystem paths (fast, zero directory scanning).
        for raw in ordered {
            if let hit = resolveDirect(raw, roots: roots, homeDirectory: homeDirectory, fileExists: fileExists) {
                switch hit {
                case let .web(url): return .web(url)
                case let .file(url):
                    return .files([TerminalFileMatch(url: url, displayPath: displayPath(for: url, roots: roots, homeDirectory: homeDirectory))])
                }
            }
        }

        // Pass 2: Bounded suffix / partial-path / bare-filename inference against workspace/repo roots.
        guard !roots.isEmpty else { return nil }
        var queries: [String] = []
        var seenQueries = Set<String>()
        for raw in ordered {
            for variant in pathVariants(raw) {
                if let suffix = normalizedSuffixQuery(variant), seenQueries.insert(suffix).inserted {
                    queries.append(suffix)
                }
            }
        }
        // A single click can yield multiple plausible filenames. Share only
        // completed walks with identical rules for skipped directories.
        let names = Set(queries.compactMap { $0.split(separator: "/").last?.lowercased() })
        var walks: [Set<String>: [URL]] = [:]
        for suffix in queries {
            let rawHits = findSuffixMatches?(suffix, roots, primaryCwd)
                ?? defaultFindSuffixMatches(query: suffix, roots: roots, names: names, walks: &walks)
            let verified = dedupeAndVerify(rawHits, fileExists: fileExists)
            if !verified.isEmpty {
                let ranked = rankMatches(verified, query: suffix, primaryCwd: primaryCwd, roots: roots)
                let matches = ranked.prefix(8).map {
                    TerminalFileMatch(url: $0, displayPath: displayPath(for: $0, roots: roots, homeDirectory: homeDirectory))
                }
                return .files(Array(matches))
            }
        }
        return nil
    }

    // MARK: - Candidate Extraction Helpers

    private static func extractMarkdownLink(chars: [Character], at idx: Int) -> (label: String, target: String)? {
        // Locate line bounds containing idx.
        var lineStart = idx
        while lineStart > 0 && !chars[lineStart - 1].isNewline { lineStart -= 1 }
        var lineEnd = idx
        while lineEnd + 1 < chars.count && !chars[lineEnd + 1].isNewline { lineEnd += 1 }

        var i = lineStart
        while i <= lineEnd {
            if chars[i] == "[" {
                var closeBracket = i + 1
                while closeBracket <= lineEnd && chars[closeBracket] != "]" && chars[closeBracket] != "[" {
                    closeBracket += 1
                }
                if closeBracket <= lineEnd, chars[closeBracket] == "]",
                   closeBracket + 1 <= lineEnd, chars[closeBracket + 1] == "(" {
                    var closeParen = closeBracket + 2
                    var depth = 1
                    while closeParen <= lineEnd && depth > 0 {
                        if chars[closeParen] == "(" { depth += 1 }
                        else if chars[closeParen] == ")" { depth -= 1 }
                        if depth > 0 { closeParen += 1 }
                    }
                    if closeParen <= lineEnd, chars[closeParen] == ")" {
                        if idx >= i && idx <= closeParen {
                            let label = closeBracket > i + 1 ? String(chars[(i + 1)..<closeBracket]) : ""
                            let target = closeParen > closeBracket + 2 ? String(chars[(closeBracket + 2)..<closeParen]) : ""
                            if !target.isEmpty { return (label, target) }
                        }
                        i = closeParen + 1
                        continue
                    }
                }
            }
            i += 1
        }
        return nil
    }

    private static func splitArrowToken(chars: [Character], start: Int, end: Int, cursor: Int) -> String? {
        guard end - start >= 3 else { return nil }
        for i in start..<(end) {
            if chars[i] == "-" && chars[i + 1] == ">" {
                if cursor < i {
                    return String(chars[start..<i])
                } else if cursor > i + 1 {
                    return String(chars[(i + 2)...end])
                }
            }
        }
        return nil
    }

    private static func extractWrappedPathCandidates(chars: [Character], at idx: Int) -> [String] {
        // Find whitespace token on current line.
        var wStart = idx
        while wStart > 0 && !chars[wStart - 1].isWhitespace && !chars[wStart - 1].isNewline { wStart -= 1 }
        var wEnd = idx
        while wEnd + 1 < chars.count && !chars[wEnd + 1].isWhitespace && !chars[wEnd + 1].isNewline { wEnd += 1 }
        let cur = String(chars[wStart...wEnd])

        // Check line start/end bounds for current token.
        var lineStart = wStart
        while lineStart > 0 && !chars[lineStart - 1].isNewline { lineStart -= 1 }
        var lineEnd = wEnd
        while lineEnd + 1 < chars.count && !chars[lineEnd + 1].isNewline { lineEnd += 1 }

        func onlyBorderOrSpace(_ lo: Int, _ hi: Int) -> Bool {
            guard lo <= hi else { return true }
            for i in lo...hi {
                let c = chars[i]
                if !c.isWhitespace && !tuiBorderChars.contains(c) { return false }
            }
            return true
        }

        func firstTokenOnNextLine(after endOfLine: Int) -> (token: String, endIdx: Int, lineEnd: Int)? {
            var pos = endOfLine + 1
            while pos < chars.count && chars[pos].isNewline {
                // Only stitch immediately adjacent line (don't cross blank paragraph breaks).
                if pos > endOfLine + 1 { return nil }
                pos += 1
            }
            guard pos < chars.count else { return nil }
            var nlEnd = pos
            while nlEnd + 1 < chars.count && !chars[nlEnd + 1].isNewline { nlEnd += 1 }
            while pos <= nlEnd && (chars[pos].isWhitespace || tuiBorderChars.contains(chars[pos])) { pos += 1 }
            guard pos <= nlEnd else { return nil }
            let tStart = pos
            var tEnd = pos
            while tEnd + 1 <= nlEnd && !chars[tEnd + 1].isWhitespace && !tuiBorderChars.contains(chars[tEnd + 1]) {
                tEnd += 1
            }
            return (String(chars[tStart...tEnd]), tEnd, nlEnd)
        }

        func lastTokenOnPrevLine(before startOfLine: Int) -> (token: String, startIdx: Int, lineStart: Int)? {
            guard startOfLine > 0 else { return nil }
            var pos = startOfLine - 1
            // Skip single newline separator (\n or \r\n).
            if pos >= 0 && chars[pos] == "\n" { pos -= 1 }
            if pos >= 0 && chars[pos] == "\r" { pos -= 1 }
            guard pos >= 0, !chars[pos].isNewline else { return nil }
            var plStart = pos
            while plStart > 0 && !chars[plStart - 1].isNewline { plStart -= 1 }
            while pos >= plStart && (chars[pos].isWhitespace || tuiBorderChars.contains(chars[pos])) { pos -= 1 }
            guard pos >= plStart else { return nil }
            let tEnd = pos
            var tStart = pos
            while tStart > plStart && !chars[tStart - 1].isWhitespace && !tuiBorderChars.contains(chars[tStart - 1]) {
                tStart -= 1
            }
            return (String(chars[tStart...tEnd]), tStart, plStart)
        }

        var out: [String] = []
        let atLineStart = onlyBorderOrSpace(lineStart, wStart - 1)
        let atLineEnd = onlyBorderOrSpace(wEnd + 1, lineEnd)

        var combined = cur
        var stitched = false

        // Stitch backward up to 2 lines if current token starts a wrapped line.
        if atLineStart {
            var cursorLineStart = lineStart
            for _ in 0..<2 {
                guard let prev = lastTokenOnPrevLine(before: cursorLineStart) else { break }
                let looksPathy = prev.token.contains("/") || prev.token.contains("://") || prev.token.hasPrefix("~")
                guard looksPathy else { break }
                combined = prev.token + combined
                stitched = true
                if !onlyBorderOrSpace(prev.lineStart, prev.startIdx - 1) { break }
                cursorLineStart = prev.lineStart
            }
        }

        // Stitch forward up to 2 lines if current token reaches end of line.
        if atLineEnd {
            var cursorLineEnd = lineEnd
            for _ in 0..<2 {
                let looksPathy = combined.contains("/") || combined.contains("://") || combined.hasPrefix("~")
                guard looksPathy, let next = firstTokenOnNextLine(after: cursorLineEnd) else { break }
                combined += next.token
                stitched = true
                if !onlyBorderOrSpace(next.endIdx + 1, next.lineEnd) { break }
                cursorLineEnd = next.lineEnd
            }
        }

        if stitched {
            out.append(combined)
        }
        return out
    }

    // MARK: - Direct Resolution

    private static func resolveDirect(
        _ raw: String,
        roots: [String],
        homeDirectory: String,
        fileExists: (String) -> Bool
    ) -> TerminalTarget? {
        var cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, cleaned.count <= 1024 else { return nil }

        // Direct web, file, or editor deep-link URLs (e.g. OSC-8 hyperlinks, markdown targets).
        if let url = parseURL(cleaned) {
            let scheme = (url.scheme ?? "").lowercased()
            if scheme == "http" || scheme == "https" {
                return .web(url)
            }
            if scheme == "file" {
                let path = url.standardizedFileURL.path
                if !path.isEmpty && fileExists(path) {
                    return .file(URL(fileURLWithPath: path).standardizedFileURL)
                }
                if !path.isEmpty { cleaned = path }
            }
        } else if let unwrapped = unwrapRawFileOrEditorURL(cleaned) {
            cleaned = unwrapped
        }

        // Also unwrap editor schemes if URL(string:) parsed them (e.g. vscode://file/...).
        if let unwrapped = unwrapRawFileOrEditorURL(cleaned) {
            cleaned = unwrapped
        }

        // Generate cleaned path variants (stripping wrapping punctuation, key=value, :line:col, (line,col), #L12, etc.).
        for variant in pathVariants(cleaned) {
            if let url = probeFilesystem(variant, roots: roots, homeDirectory: homeDirectory, fileExists: fileExists) {
                return .file(url)
            }
        }
        return nil
    }

    private static func parseURL(_ raw: String) -> URL? {
        let stripped = raw.trimmingCharacters(in: leadingTrim).trimmingCharacters(in: trailingTrim)
        guard let url = URL(string: stripped), let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" || scheme == "file" else { return nil }
        if (scheme == "http" || scheme == "https"), (url.host ?? "").isEmpty { return nil }
        return url
    }

    private static func unwrapRawFileOrEditorURL(_ raw: String) -> String? {
        let stripped = raw.trimmingCharacters(in: leadingTrim).trimmingCharacters(in: trailingTrim)
        let low = stripped.lowercased()

        // Raw `file://localhost/...` or `file:///path with spaces/...` that failed strict URL(string:).
        if low.hasPrefix("file://") {
            var rest = String(stripped.dropFirst("file://".count))
            if rest.lowercased().hasPrefix("localhost/") {
                rest = String(rest.dropFirst("localhost".count))
            }
            if let hash = rest.firstIndex(of: "#") { rest = String(rest[..<hash]) }
            if let query = rest.firstIndex(of: "?") { rest = String(rest[..<query]) }
            return rest.removingPercentEncoding ?? rest
        }

        // Editor deep links: vscode://file/Users/..., cursor://file/Users/..., zed://file/...
        for scheme in editorFileSchemes {
            let prefix = scheme + "://file"
            if low.hasPrefix(prefix) {
                var rest = String(stripped.dropFirst(prefix.count))
                if let hash = rest.firstIndex(of: "#") { rest = String(rest[..<hash]) }
                if let query = rest.firstIndex(of: "?") { rest = String(rest[..<query]) }
                let decoded = rest.removingPercentEncoding ?? rest
                if !decoded.isEmpty {
                    return decoded.hasPrefix("/") ? decoded : "/" + decoded
                }
            }
        }
        return nil
    }

    private static func pathVariants(_ raw: String) -> [String] {
        var variants: [String] = []
        func add(_ s: String) {
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty && !variants.contains(t) { variants.append(t) }
        }

        var current = raw
        add(current)
        let unwrapped = current.trimmingCharacters(in: leadingTrim)
        add(unwrapped)
        current = unwrapped
        while let last = current.unicodeScalars.last, trailingTrim.contains(last) {
            current.unicodeScalars.removeLast()
            add(current)
        }

        // Split key=value (e.g. `--file=apps/web/foo.ts`, `path="a/b.ts"`) and `label:path`.
        let initial = variants
        for item in initial {
            if let eq = item.firstIndex(of: "="), eq > item.startIndex {
                let rhs = String(item[item.index(after: eq)...])
                    .trimmingCharacters(in: leadingTrim)
                    .trimmingCharacters(in: trailingTrim)
                add(rhs)
            }
            if let colon = item.firstIndex(of: ":"), colon > item.startIndex, !item.contains("://") {
                let lhs = String(item[..<colon]).lowercased()
                let rhs = String(item[item.index(after: colon)...])
                if ["file", "path", "src", "at", "in"].contains(lhs) && !rhs.isEmpty {
                    add(rhs.trimmingCharacters(in: leadingTrim).trimmingCharacters(in: trailingTrim))
                }
            }
        }

        // Strip common editor line/column anchors and query strings from each variant:
        // `#L12`, `#L12-L34`, `#12`, `:12`, `:12:5`, `:12-34`, `(12)`, `(12,5)`, `?raw`
        let base = variants
        for item in base {
            if let unwrapped = unwrapRawFileOrEditorURL(item) {
                add(unwrapped)
            }
            if let q = item.firstIndex(of: "?"), q > item.startIndex {
                add(String(item[..<q]))
            }
            if let hash = item.range(of: "#L", options: .caseInsensitive) {
                add(String(item[..<hash.lowerBound]))
            } else if let hash = item.firstIndex(of: "#"), hash > item.startIndex {
                let after = item[item.index(after: hash)...]
                if after.first?.isNumber == true {
                    add(String(item[..<hash]))
                }
            }
            if let stripped = stripLineColSuffix(item) {
                add(stripped)
            }
            if let paren = stripParenLineColSuffix(item) {
                add(paren)
            }
        }
        return variants
    }

    private static func stripLineColSuffix(_ s: String) -> String? {
        // Match trailing :123 or :123:45 or :123-456 or :123:5-125:9
        let chars = Array(s)
        var end = chars.count
        var strippedAny = false
        for _ in 0..<3 {
            guard end > 1 else { break }
            var i = end - 1
            var digits = 0
            while i >= 0 && (chars[i].isNumber || chars[i] == "-") {
                if chars[i].isNumber { digits += 1 }
                i -= 1
            }
            if digits > 0 && i >= 1 && chars[i] == ":" {
                end = i
                strippedAny = true
            } else {
                break
            }
        }
        return strippedAny ? String(chars[0..<end]) : nil
    }

    private static func stripParenLineColSuffix(_ s: String) -> String? {
        // Match trailing `(42)` or `(42,5)` or `(42, 5)`
        guard s.hasSuffix(")"), let open = s.lastIndex(of: "("), open > s.startIndex else { return nil }
        let inner = s[s.index(after: open)..<s.index(before: s.endIndex)]
        guard !inner.isEmpty else { return nil }
        let valid = inner.allSatisfy { $0.isNumber || $0 == "," || $0 == " " || $0 == "-" }
        let hasDigit = inner.contains(where: { $0.isNumber })
        guard valid && hasDigit else { return nil }
        return String(s[..<open])
    }

    private static func probeFilesystem(
        _ candidate: String,
        roots: [String],
        homeDirectory: String,
        fileExists: (String) -> Bool
    ) -> URL? {
        guard !candidate.isEmpty,
              candidate != ".", candidate != "..", candidate != "/", candidate != "~",
              candidate.contains("/") || candidate.contains(".") || candidate.hasPrefix("~") else {
            return nil
        }

        var expanded = candidate
        if expanded == "~" || expanded.hasPrefix("~/") {
            expanded = homeDirectory + String(expanded.dropFirst())
        } else if expanded.hasPrefix("$HOME/") {
            expanded = homeDirectory + String(expanded.dropFirst("$HOME".count))
        }

        if expanded.hasPrefix("/") {
            let std = URL(fileURLWithPath: expanded).standardizedFileURL.path
            if fileExists(std) {
                return URL(fileURLWithPath: std)
            }
            // Fallback for repo-rooted paths written with a leading `/` (e.g. `/apps/web/src/App.tsx`).
            let rel = String(expanded.drop(while: { $0 == "/" }))
            if !rel.isEmpty {
                for root in roots {
                    let full = URL(fileURLWithPath: root).appendingPathComponent(rel).standardizedFileURL.path
                    if fileExists(full) { return URL(fileURLWithPath: full) }
                }
            }
            return nil
        }

        // Relative path: probe against cwd, git repo root(s), and workspace home(s).
        let relCandidates: [String] = {
            var list = [expanded]
            if expanded.hasPrefix("a/") || expanded.hasPrefix("b/") {
                list.append(String(expanded.dropFirst(2)))
            }
            return list
        }()

        for root in roots {
            let rootURL = URL(fileURLWithPath: root)
            for rel in relCandidates {
                let full = rootURL.appendingPathComponent(rel).standardizedFileURL.path
                if fileExists(full) { return URL(fileURLWithPath: full) }
            }
        }
        return nil
    }

    // MARK: - Suffix / Partial Path Inference

    static func normalizedSuffixQuery(_ candidate: String) -> String? {
        var s = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, s.count <= 240 else { return nil }
        guard !s.contains("://"), !s.contains("*"), !s.contains("?") else { return nil }

        // Handle ellipsized paths: `…/core/src/store.ts`, `.../a/b.ts`, `~/.../geju/foo.ts`, `app/.../bar.ts`
        if let range = s.range(of: "…/", options: .backwards) {
            s = String(s[range.upperBound...])
        } else if let range = s.range(of: ".../", options: .backwards) {
            s = String(s[range.upperBound...])
        }

        while s.hasPrefix("./") { s = String(s.dropFirst(2)) }
        while s.hasPrefix("/") { s = String(s.dropFirst()) }
        if s.hasPrefix("a/") || s.hasPrefix("b/") {
            s = String(s.dropFirst(2))
        }
        while s.hasSuffix("/") { s = String(s.dropLast()) }

        guard !s.isEmpty, s != ".", s != ".." else { return nil }
        let parts = s.split(separator: "/").map(String.init)
        guard !parts.isEmpty, !parts.contains(".."), !parts.contains("."), !parts.contains("..."), !parts.contains("…") else {
            return nil
        }

        let last = parts.last!
        if parts.count == 1 {
            // Bare filename gate: avoid scanning for ordinary prose words or version numbers (`v1.0`, `e.g.`, `127.0.0.1`).
            if knownExtensionlessFiles.contains(last.lowercased()) {
                return last
            }
            guard let dot = last.lastIndex(of: "."), dot > last.startIndex else { return nil }
            let stem = last[..<dot]
            let ext = last[last.index(after: dot)...]
            guard !stem.isEmpty, ext.count >= 1, ext.count <= 12 else { return nil }
            guard ext.unicodeScalars.allSatisfy({ CharacterSet.alphanumerics.contains($0) }) else { return nil }
            // Reject purely numeric extensions (e.g. `v1.0`, `3.14`, `0.179.0`, `127.0.0.1`).
            guard ext.contains(where: { !$0.isNumber }) else { return nil }
            // Reject abbreviations like `e.g` / `i.e` (1-char stem + 1-char ext) unless stem is valid code name.
            if stem.count == 1 && ext.count == 1 { return nil }
            return last
        }

        // Multi-segment subpath (e.g. `Shared/PathResolver.swift` or `core/src`).
        guard last.count >= 1 else { return nil }
        return parts.joined(separator: "/")
    }

    private static func defaultFindSuffixMatches(
        query: String,
        roots: [String],
        names: Set<String>,
        walks: inout [Set<String>: [URL]],
        maxEntries: Int = 8_000,
        maxDepth: Int = 10,
        timeBudgetNs: UInt64 = 30_000_000
    ) -> [URL] {
        let queryParts = query.split(separator: "/").map(String.init)
        guard let targetName = queryParts.last, !targetName.isEmpty else { return [] }
        let targetNameLower = targetName.lowercased()
        let queryPartsLower = queryParts.map { $0.lowercased() }
        let queryAllowsSkipped = Set(queryParts.filter { skippedDirs.contains($0) })

        let fm = FileManager.default
        let deadline = mono() &+ timeBudgetNs
        var visitedDirs = Set<String>()
        var exactMatches: [URL] = []
        var ciMatches: [URL] = []
        var scanned = 0
        let maxMatches = 16

        func matchesSuffix(_ url: URL) -> (exact: Bool, ci: Bool) {
            let name = url.lastPathComponent
            let nameExact = name == targetName
            let nameCI = nameExact || name.lowercased() == targetNameLower
            guard nameCI else { return (false, false) }
            if queryParts.count == 1 { return (nameExact, true) }
            let comps = url.pathComponents
            guard comps.count >= queryParts.count else { return (false, false) }
            let tail = Array(comps.suffix(queryParts.count))
            if tail == queryParts { return (true, true) }
            if tail.map({ $0.lowercased() }) == queryPartsLower { return (false, true) }
            return (false, false)
        }

        func consider(_ child: URL) {
            let hit = matchesSuffix(child)
            if hit.exact {
                exactMatches.append(child.standardizedFileURL)
            } else if hit.ci && ciMatches.count < maxMatches {
                ciMatches.append(child.standardizedFileURL)
            }
        }
        if let hits = walks[queryAllowsSkipped] {
            for url in hits {
                consider(url)
                if exactMatches.count == maxMatches { break }
            }
            return exactMatches.isEmpty ? ciMatches : exactMatches
        }
        var candidates: [URL] = []

        // Breadth-first traversal per root so shallower matches are always discovered first within the time budget.
        for root in roots {
            let rootURL = URL(fileURLWithPath: root).standardizedFileURL
            var queue: [(url: URL, depth: Int)] = [(rootURL, 0)]
            var qIdx = 0

            while qIdx < queue.count {
                if scanned >= maxEntries || exactMatches.count >= maxMatches || mono() >= deadline {
                    break
                }
                let (dirURL, depth) = queue[qIdx]
                qIdx += 1
                let dirPath = dirURL.path
                guard visitedDirs.insert(dirPath).inserted else { continue }
                guard depth < maxDepth else { continue }

                guard let children = try? fm.contentsOfDirectory(
                    at: dirURL,
                    includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
                    options: []
                ) else { continue }

                for child in children {
                    scanned += 1
                    if scanned >= maxEntries { break }
                    let name = child.lastPathComponent
                    let res = try? child.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                    let isSym = res?.isSymbolicLink == true
                    let isDir = res?.isDirectory == true

                    if names.contains(name.lowercased()) {
                        candidates.append(child)
                        consider(child)
                        if exactMatches.count >= maxMatches { break }
                    }

                    if isDir && !isSym {
                        if skippedDirs.contains(name) && !queryAllowsSkipped.contains(name) {
                            continue
                        }
                        queue.append((child, depth + 1))
                    }
                }
            }
            if scanned >= maxEntries || exactMatches.count >= maxMatches || mono() >= deadline {
                break
            }
        }

        if mono() < deadline && exactMatches.count < maxMatches {
            walks[queryAllowsSkipped] = candidates
        }
        return exactMatches.isEmpty ? ciMatches : exactMatches
    }

    private static func dedupeAndVerify(_ urls: [URL], fileExists: (String) -> Bool) -> [URL] {
        var seen = Set<String>()
        var out: [URL] = []
        for u in urls {
            let std = u.standardizedFileURL
            if seen.insert(std.path).inserted && fileExists(std.path) {
                out.append(std)
            }
        }
        return out
    }

    private static func rankMatches(_ urls: [URL], query: String, primaryCwd: String, roots: [String]) -> [URL] {
        let queryParts = query.split(separator: "/").map(String.init)
        let cwdParts = primaryCwd.isEmpty ? [] : URL(fileURLWithPath: primaryCwd).standardizedFileURL.pathComponents

        func score(_ url: URL) -> (Int, Int, Int, Int, String) {
            let comps = url.pathComponents
            let exactCase = comps.count >= queryParts.count && Array(comps.suffix(queryParts.count)) == queryParts ? 0 : 1
            let insideCwd: Int = {
                guard !primaryCwd.isEmpty else { return 1 }
                let prefix = primaryCwd.hasSuffix("/") ? primaryCwd : primaryCwd + "/"
                return url.path.hasPrefix(prefix) ? 0 : 1
            }()
            let distance: Int = {
                guard !cwdParts.isEmpty else { return comps.count }
                var common = 0
                while common < cwdParts.count && common < comps.count && cwdParts[common] == comps[common] {
                    common += 1
                }
                return (cwdParts.count - common) + (comps.count - common)
            }()
            let rootIdx = roots.firstIndex(where: { r in
                let p = r.hasSuffix("/") ? r : r + "/"
                return url.path.hasPrefix(p)
            }) ?? roots.count
            return (exactCase, insideCwd, distance, rootIdx * 100 + comps.count, url.path)
        }

        return urls.sorted { score($0) < score($1) }
    }

    static func displayPath(for url: URL, roots: [String], homeDirectory: String) -> String {
        let path = url.standardizedFileURL.path
        // Prefer shortest clean relative path against workspace/repo roots (e.g. `core/src/index.ts`).
        var bestRel: String?
        for root in roots {
            let prefix = root.hasSuffix("/") ? root : root + "/"
            if path.hasPrefix(prefix) {
                let rel = String(path.dropFirst(prefix.count))
                if !rel.isEmpty && (bestRel == nil || rel.count < bestRel!.count) {
                    bestRel = rel
                }
            }
        }
        if let bestRel { return bestRel }
        let homePrefix = homeDirectory.hasSuffix("/") ? homeDirectory : homeDirectory + "/"
        if path.hasPrefix(homePrefix) {
            return "~/" + String(path.dropFirst(homePrefix.count))
        }
        return path
    }

    private static func expandedRoots(from bases: [String], fileExists: (String) -> Bool) -> [String] {
        var roots: [String] = []
        func add(_ path: String) {
            let std = URL(fileURLWithPath: path).standardizedFileURL.path
            if !std.isEmpty && !roots.contains(std) { roots.append(std) }
        }
        for base in bases where !base.isEmpty {
            add(base)
            // Walk up to find an enclosing git repo root (bounded to 12 parents).
            var dir = URL(fileURLWithPath: base).standardizedFileURL
            for _ in 0..<12 {
                let gitMarker = dir.appendingPathComponent(".git").path
                if fileExists(gitMarker) {
                    add(dir.path)
                    break
                }
                let parent = dir.deletingLastPathComponent()
                if parent.path == dir.path { break }
                dir = parent
            }
        }
        return roots
    }
}
