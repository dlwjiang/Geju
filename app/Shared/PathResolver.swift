import Foundation

enum TerminalTarget: Equatable {
    case file(URL)
    case web(URL)
}

enum TerminalPathResolver {
    private static let tokenStops: Set<Character> = [
        " ", "\t", "\n", "\r", "\"", "'", "`", "<", ">", "(", ")", "[", "]", "{", "}", "|", ";"
    ]
    private static let trailingTrim: CharacterSet = CharacterSet(charactersIn: ".,;:!?)]}'\"`>")
    private static let leadingTrim: CharacterSet = CharacterSet(charactersIn: "([{'\"`<")

    /// Extracts candidate path/URL strings under `cursorIndex` within a multi-row terminal text window.
    static func extractCandidates(from text: String, at cursorIndex: Int) -> [String] {
        guard !text.isEmpty else { return [] }
        let chars = Array(text)
        let idx = max(0, min(cursorIndex, chars.count - 1))
        guard !chars[idx].isWhitespace, !chars[idx].isNewline else { return [] }

        var results: [String] = []
        func appendUnique(_ s: String) {
            let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty && !results.contains(trimmed) { results.append(trimmed) }
        }

        // 1. If cursor sits inside a matching quoted/backticked span on the same logical line,
        // include that span first so paths containing spaces resolve cleanly.
        for quote: Character in ["\"", "'", "`"] {
            var left = idx
            while left > 0 && !chars[left - 1].isNewline && chars[left - 1] != quote { left -= 1 }
            var right = idx
            while right + 1 < chars.count && !chars[right + 1].isNewline && chars[right + 1] != quote { right += 1 }
            if left > 0 && chars[left - 1] == quote && right + 1 < chars.count && chars[right + 1] == quote {
                appendUnique(String(chars[left...right]))
            }
        }

        // 2. Standard non-whitespace token around cursor (stopping at common delimiters).
        var start = idx
        while start > 0 && !tokenStops.contains(chars[start - 1]) { start -= 1 }
        var end = idx
        while end + 1 < chars.count && !tokenStops.contains(chars[end + 1]) { end += 1 }
        appendUnique(String(chars[start...end]))

        // 3. Broader whitespace-delimited token (catches paths with parentheses like `foo(1).png`).
        var wStart = idx
        while wStart > 0 && !chars[wStart - 1].isWhitespace && !chars[wStart - 1].isNewline { wStart -= 1 }
        var wEnd = idx
        while wEnd + 1 < chars.count && !chars[wEnd + 1].isWhitespace && !chars[wEnd + 1].isNewline { wEnd += 1 }
        appendUnique(String(chars[wStart...wEnd]))

        return results
    }

    static func resolve(
        hoveredLink: String?,
        selectedText: String?,
        cursorCandidates: [String],
        baseDirectories: [String],
        homeDirectory: String = NSHomeDirectory(),
        fileExists: (String) -> Bool = { FileManager.default.fileExists(atPath: $0) }
    ) -> TerminalTarget? {
        let roots = expandedRoots(from: baseDirectories, fileExists: fileExists)

        var ordered: [String] = []
        if let hovered = hoveredLink?.trimmingCharacters(in: .whitespacesAndNewlines), !hovered.isEmpty {
            ordered.append(hovered)
        }
        ordered.append(contentsOf: cursorCandidates)
        if let selected = selectedText?.trimmingCharacters(in: .whitespacesAndNewlines),
           !selected.isEmpty, selected.count <= 512, !selected.contains("\n"), !selected.contains("\r") {
            ordered.append(selected)
        }

        for raw in ordered {
            if let hit = resolveOne(raw, roots: roots, homeDirectory: homeDirectory, fileExists: fileExists) {
                return hit
            }
        }
        return nil
    }

    private static func resolveOne(
        _ raw: String,
        roots: [String],
        homeDirectory: String,
        fileExists: (String) -> Bool
    ) -> TerminalTarget? {
        var cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, cleaned.count <= 1024 else { return nil }

        // Direct web or file URLs (e.g. OSC-8 hyperlinks).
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
                // Some tools emit file://relative/path; fall through using its path component.
                if !path.isEmpty { cleaned = path }
            }
        }

        // Generate cleaned path variants (stripping wrapping punctuation, :line:col, #L123, etc.).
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

    private static func pathVariants(_ raw: String) -> [String] {
        var variants: [String] = []
        func add(_ s: String) {
            if !s.isEmpty && !variants.contains(s) { variants.append(s) }
        }

        var current = raw
        // Iteratively strip wrapping punctuation while keeping intermediate forms in case a filename ends with `.` or `)`.
        add(current)
        let unwrapped = current.trimmingCharacters(in: leadingTrim)
        add(unwrapped)
        current = unwrapped
        while let last = current.unicodeScalars.last, trailingTrim.contains(last) {
            current.unicodeScalars.removeLast()
            add(current)
        }

        // Strip common editor line/column anchors from each variant: `#L12`, `#L12-L34`, `:12`, `:12:5`, `(12,5)`
        let base = variants
        for item in base {
            if let hash = item.range(of: "#L", options: .caseInsensitive) {
                add(String(item[..<hash.lowerBound]))
            }
            if let stripped = stripLineColSuffix(item) {
                add(stripped)
            }
        }
        return variants
    }

    private static func stripLineColSuffix(_ s: String) -> String? {
        // Match trailing :123 or :123:45 or :123-456
        let chars = Array(s)
        var end = chars.count
        var strippedAny = false
        for _ in 0..<2 {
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

    private static func expandedRoots(from bases: [String], fileExists: (String) -> Bool) -> [String] {
        var roots: [String] = []
        func add(_ path: String) {
            let std = URL(fileURLWithPath: path).standardizedFileURL.path
            if !std.isEmpty && !roots.contains(std) { roots.append(std) }
        }
        for base in bases where !base.isEmpty {
            add(base)
            // Walk up to find a enclosing git repo root (bounded to 12 parents).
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
