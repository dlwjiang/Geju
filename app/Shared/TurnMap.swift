import Foundation

/// All coordinates are zero-based physical terminal rows, including scrollback.
/// The row-space identity changes on reflow or history eviction.
struct TurnViewport: Equatable {
    let total: Int
    let offset: Int
    let length: Int
    let revision: UInt64

    var bottom: Int { total - length }
    var live: Bool { offset == bottom }

    func contains(row: Int) -> Bool {
        row >= offset && row < offset + length
    }

    func turnAtTop(_ rows: [Int: Int]) -> Int? {
        guard !live else { return nil }
        return rows.filter { $0.value <= offset }.max { $0.value < $1.value }?.key
            ?? rows.filter { $0.value < offset + length }.min { $0.value < $1.value }?.key
    }

    var projection: JSON {
        ["total": total, "offset": offset, "length": length, "revision": String(revision)]
    }
}

/// Match the rendered echo, not an arbitrary occurrence in an answer. The
/// text never leaves the host. Only matched row numbers are kept by the pane.
enum TurnRows {
    private static let prompts = Set("›❯>❱»")
    private static let borders = Set("│┃┆┊╎▏▌")

    private static func compact(_ text: String) -> String {
        text.filter { !$0.isWhitespace && $0 != "\u{200b}" }.lowercased()
    }

    private struct Line {
        let text: String
        let marked: Bool
        init(_ line: String) {
            var body = compact(line).drop(while: { borders.contains($0) })
            marked = body.first.map { prompts.contains($0) } ?? false
            if marked { body = body.dropFirst() }
            if let last = body.last, borders.contains(last) { body = body.dropLast() }
            text = String(body)
        }
    }

    // A CLI may wrap a prompt with hard breaks, or truncate the preview.
    // Short prompts need a complete match ("go" must not land on "go test").
    private static func matches(_ key: String, _ lines: [Line], _ start: Int) -> Bool {
        var text = lines[start].text
        guard !text.isEmpty else { return false }
        for i in start..<min(start + 8, lines.count) {
            if i != start {
                if lines[i].marked { break }
                if lines[i].text.isEmpty {
                    if !lines[start].marked { break }
                    continue
                }
                text += lines[i].text
            }
            if text == key || (key.count >= 64 && text.hasPrefix(key)) { return true }
            if lines[start].marked {
                if let ellipsis = text.firstIndex(of: "…") {
                    let prefix = text[..<ellipsis]
                    if prefix.count >= 16 && key.hasPrefix(prefix) { return true }
                } else if let dots = text.range(of: "...") {
                    let prefix = text[..<dots.lowerBound]
                    if prefix.count >= 16 && key.hasPrefix(prefix) { return true }
                }
            }
            if !key.hasPrefix(text) { return false }
        }
        return lines[start].marked && text.count >= 16 && key.hasPrefix(text)
    }

    static func startsWith(_ turn: SessionTurn, lines: [String]) -> Bool {
        !lines.isEmpty && matches(String(compact(turn.displayPrompt).prefix(64)), lines.map(Line.init), 0)
    }

    /// Work newest first, with known anchors as boundaries. Repeated requests
    /// get distinct occurrences. Missing/cleared prompts get no invented mark.
    static func locate(_ turns: [SessionTurn], in raw: [String], first: Int,
                       known: [Int: Int] = [:]) -> [Int: Int] {
        let lines = raw.map(Line.init)
        var result = known
        var end = lines.count
        for turn in turns.reversed() {
            if let row = known[turn.index] {
                end = min(end, row - first)
                continue
            }
            guard end > 0 else { break }
            let lower = max(0, (known.filter { $0.key < turn.index }.values.max() ?? -1) + 1 - first)
            guard lower < end else { continue }
            let key = String(compact(turn.displayPrompt).prefix(64))
            guard let initial = key.first else { continue }
            var candidate: Int?
            for i in (lower..<end).reversed() where lines[i].text.first == initial {
                guard matches(key, lines, i) else { continue }
                if lines[i].marked { candidate = i; break }
                if candidate == nil { candidate = i }
            }
            if let i = candidate {
                result[turn.index] = first + i
                end = i
            }
        }
        return result
    }
}
