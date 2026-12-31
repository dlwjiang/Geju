import AppKit
import GhosttyKit

/// Local to the native pane. No terminal text in the page, journal or controller.
final class PaneTurnMap {
    var epoch: UInt64 = 0
    var latest: Int?
    var viewport: TurnViewport?
    var rows: [Int: Int] = [:]
    var queued = false
    var scanning = false
    var scan: UInt64 = 0
}

extension GhosttyNSView {
    func turnViewport() -> TurnViewport? {
        guard let t = terminal else { return nil }
        var bar = ghostty_surface_scrollbar_s()
        guard ghostty_surface_scrollbar(t, &bar) else { return nil }
        return Self.viewport(bar)
    }

    private static func viewport(_ bar: ghostty_surface_scrollbar_s) -> TurnViewport? {
        guard bar.len > 0, bar.len <= bar.total, bar.total <= UInt32.max,
              bar.offset <= bar.total - bar.len else { return nil }
        return TurnViewport(total: Int(bar.total), offset: Int(bar.offset), length: Int(bar.len),
                            revision: bar.row_space_revision)
    }

    func scrollToRow(_ row: Int, in viewport: TurnViewport) -> TurnViewport? {
        guard let t = terminal else { return nil }
        var result = ghostty_surface_scrollbar_s()
        let target = UInt64(max(0, min(viewport.bottom, row)))
        guard ghostty_surface_scroll_to_row_if_revision(t, target, viewport.revision, &result) else { return nil }
        return Self.viewport(result)
    }

    /// A multi-row selection joins soft wraps. Only use it as a fast path
    /// when it contains exactly one line per physical screen row.
    func turnLines(_ range: Range<Int>) -> [String]? {
        guard let t = terminal, !range.isEmpty else { return nil }
        // The generic selection API clamps exact y-coordinates to the grid
        // height even with POINT_SCREEN. This reader accepts absolute rows
        // without changing either the user's selection or the clipboard.
        func read(_ a: Int, _ b: Int) -> String? {
            var text = ghostty_text_s()
            guard ghostty_surface_read_screen_clipboard_text(t, UInt32(a), UInt32(b), 256 * 1024, &text) else { return nil }
            defer { ghostty_surface_free_text(t, &text) }
            guard let p = text.text else { return "" }
            return String(decoding: UnsafeRawBufferPointer(start:p, count:Int(text.text_len)), as:UTF8.self)
        }
        if let block = read(range.lowerBound, range.upperBound - 1) {
            let lines = block.components(separatedBy: "\n")
            if lines.count == range.count { return lines }
        }
        return range.map { read($0, $0) ?? "" }
    }
}

extension Desktop {
    // Native events can arrive much faster than a frame. Scrolling requires
    // only the scrollbar snapshot, never a new search or a core invalidation.
    func queueTurnViewport(_ pane: Pane) {
        let map = pane.turnMap
        guard !map.queued, !pane.session.turns.isEmpty, !pane.view.isHidden else { return }
        map.queued = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.016) { [weak self, weak pane] in
            guard let self, let pane else { return }
            pane.turnMap.queued = false
            guard !self.stopping, !pane.closed, !pane.view.isHidden, self.panes[pane.key] === pane else { return }
            self.refreshTurnViewport(pane)
        }
    }

    func refreshTurnViewport(_ pane: Pane) {
        let map = pane.turnMap
        let turns = pane.session.turns
        let previous = map.viewport
        let next = turns.isEmpty ? nil : pane.view.turnViewport()
        let reset = map.epoch != pane.session.conversationEpoch || next?.revision != previous?.revision ||
                    (next?.total ?? 0) < (previous?.total ?? 0)
        let newTurn = map.latest != turns.last?.index
        guard reset || newTurn || previous != next else { return }
        map.viewport = next
        map.epoch = pane.session.conversationEpoch
        map.latest = turns.last?.index
        if reset || newTurn {
            map.scan &+= 1
            map.scanning = false
            if reset { map.rows.removeAll() }
            else { map.rows = map.rows.filter { $0.key >= (turns.first?.index ?? Int.max) } }
            // The CLI may paint its echo after the hook. Let resizes settle,
            // then index a page at a time, yielding between pages.
            if next != nil { indexTurnRows(pane, delay: reset ? 0.09 : 0.025, retryLatest: turns.last?.restored == false, walkUp: true) }
        } else if let next, !map.scanning, next.total > (previous?.total ?? 0),
                  let latest = turns.last, !latest.restored, map.rows[latest.index] == nil {
            // New output arrived while the latest prompt still wasn't indexed.
            indexTurnRows(pane, delay: 0.04, retryLatest: false, walkUp: false)
        }
        pane.focusedTurn = next?.turnAtTop(map.rows)
        schedule(pane: pane.key)
    }

    private func indexTurnRows(
        _ pane: Pane,
        before: Int? = nil,
        delay: Double,
        retryLatest: Bool = true,
        walkUp: Bool = true
    ) {
        let scan = pane.turnMap.scan
        pane.turnMap.scanning = true
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self, weak pane] in
            guard let self, !self.stopping, let pane, !pane.closed, self.panes[pane.key] === pane,
                  pane.turnMap.scan == scan else { return }
            let map = pane.turnMap
            guard let viewport = pane.view.turnViewport() else { map.scanning = false; return }
            guard map.viewport?.revision == viewport.revision else {
                map.scanning = false
                self.refreshTurnViewport(pane)
                return
            }
            let turns = pane.session.turns
            let end = min(before ?? viewport.total, viewport.total)
            let start = max(0, end - 128)
            guard let lines = pane.view.turnLines(start..<min(viewport.total, end + 8)),
                  pane.view.turnViewport()?.revision == viewport.revision else {
                map.scanning = false
                self.refreshTurnViewport(pane)
                return
            }
            let rows = TurnRows.locate(turns, in: lines, first: start, known: map.rows)
            if rows != map.rows {
                map.rows = rows
                if pane.focusedTurn == nil { pane.focusedTurn = viewport.turnAtTop(rows) }
                self.schedule(pane: pane.key)
            }
            var continued = false
            if before == nil, retryLatest, let latest = map.latest, rows[latest] == nil {
                continued = true
                self.indexTurnRows(pane, delay: 0.45, retryLatest: false, walkUp: false)
            }
            // Known older anchors bound where a missing prompt can occur.
            // A saved prompt may never appear in this terminal. It can match
            // rows on any page we visit, but must not force repeated full scans.
            if start > 0, walkUp, let missing = turns.first(where: { !$0.restored && rows[$0.index] == nil }),
               !rows.contains(where: { $0.key < missing.index && $0.value >= start }) {
                continued = true
                self.indexTurnRows(pane, before: start, delay: 0.012, retryLatest: false, walkUp: true)
            }
            if !continued { map.scanning = false }
        }
    }

    private func locateTurnRow(_ pane: Pane, turn: SessionTurn, in viewport: TurnViewport) -> Int? {
        let map = pane.turnMap
        if let row = map.rows[turn.index], row >= 0, row < viewport.total,
           let lines = pane.view.turnLines(row..<min(row + 8, viewport.total)),
           TurnRows.startsWith(turn, lines: lines) {
            return row
        }
        map.rows[turn.index] = nil
        if turn.restored { return nil }
        let turns = pane.session.turns
        let previousRows = map.rows
        var rows = map.rows
        let pageSize = 256
        let maxPages = 64
        let upperBound = rows.filter { $0.key > turn.index && $0.value < viewport.total }.values.min()
        let lowerBound = rows.filter { $0.key < turn.index && $0.value >= 0 }.values.max()
        var end = min(viewport.total, (upperBound ?? viewport.total) + 8)
        let stopAt = max(0, (lowerBound ?? 0) - 8)
        var pages = 0
        while end > stopAt && pages < maxPages {
            let start = max(stopAt, end - pageSize)
            let readEnd = min(viewport.total, end + 8)
            guard start < readEnd,
                  let lines = pane.view.turnLines(start..<readEnd),
                  pane.view.turnViewport()?.revision == viewport.revision else { break }
            rows = TurnRows.locate(turns, in: lines, first: start, known: rows)
            if rows[turn.index] != nil { break }
            end = start
            pages += 1
        }
        // If anchor bounds were stale and hid the prompt, scan the remaining history once.
        if rows[turn.index] == nil && (upperBound != nil || lowerBound != nil) {
            end = viewport.total
            pages = 0
            while end > 0 && pages < maxPages {
                let start = max(0, end - pageSize)
                let readEnd = min(viewport.total, end + 8)
                guard start < readEnd,
                      let lines = pane.view.turnLines(start..<readEnd),
                      pane.view.turnViewport()?.revision == viewport.revision else { break }
                rows = TurnRows.locate(turns, in: lines, first: start, known: rows)
                if rows[turn.index] != nil { break }
                end = start
                pages += 1
            }
        }
        if rows != previousRows {
            map.rows = rows
            schedule(pane: pane.key)
        }
        return rows[turn.index]
    }

    private func land(_ pane: Pane, row: Int, viewport: TurnViewport, turn: Int? = nil) {
        guard let result = pane.view.scrollToRow(row, in: viewport) else {
            refreshTurnViewport(pane)
            return
        }
        pane.turnMap.viewport = result
        pane.focusedTurn = turn ?? result.turnAtTop(pane.turnMap.rows)
        if pane.key != layout.active && pane.key != chiefKey && visible.contains(pane.key) {
            layout.select(pane.key)
            markLayout(focus: true, structural: false)
        } else {
            focusNative()
            schedule(pane: pane.key)
        }
    }

    func jumpToTurn(_ pane: Pane, index: Int) {
        guard let turn = pane.session.turns.first(where: { $0.index == index }) else { return }
        refreshTurnViewport(pane)
        if let viewport = pane.turnMap.viewport, let row = locateTurnRow(pane, turn: turn, in: viewport) {
            let activeViewport = pane.view.turnViewport() ?? viewport
            if activeViewport.revision == viewport.revision {
                land(pane, row: row, viewport: activeViewport, turn: index)
            } else if let relocated = locateTurnRow(pane, turn: turn, in: activeViewport) {
                land(pane, row: relocated, viewport: activeViewport, turn: index)
            } else {
                refreshTurnViewport(pane)
            }
        } else if turn.restored {
            // Keep previous/next working even when the CLI did not repaint
            // this prompt. Reading it should never move or write to the PTY.
            pane.focusedTurn = index
            schedule(pane: pane.key)
            perform("expandPrompt", ["target": pane.key, "turn": index])
        } else {
            inform("Prompt #\(index) isn’t visible in terminal history. You can still read it in the turn outline.")
        }
    }

    func scrollToBottomOfPane(_ pane: Pane) {
        guard let viewport = pane.view.turnViewport() else { return }
        land(pane, row: viewport.bottom, viewport: viewport)
    }
}
