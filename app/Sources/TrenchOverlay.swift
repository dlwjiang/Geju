import AppKit

struct TrenchHandle: Equatable {
    let id: String
    let axis: String
    let seam: NSRect
    let hit: NSRect

    func distance(to point: NSPoint) -> CGFloat {
        axis == "y" ? abs(point.y - seam.midY) : abs(point.x - seam.midX)
    }
}

/// Renders a steady, non-flickering hover & drag indicator over 2px split trenches
/// and provides a disjoint 12px native resize cursor zone above GhosttyNSView panes.
final class TrenchOverlay: NSView {
    static let hitExpand: CGFloat = 5
    private(set) var handles: [TrenchHandle] = []
    var isSuppressed: () -> Bool = { false }

    private let highlight = CALayer()
    private var hoveredID = ""
    private var draggingID = ""
    private var draggingAxis = ""
    private var enterWork: DispatchWorkItem?
    private var exitWork: DispatchWorkItem?

    override var isFlipped: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        highlight.backgroundColor = NSColor(srgbRed: 0.91, green: 0.72, blue: 0.35, alpha: 1).cgColor
        highlight.shadowColor = NSColor(srgbRed: 0.91, green: 0.72, blue: 0.35, alpha: 0.9).cgColor
        highlight.shadowOffset = .zero
        highlight.shadowRadius = 4
        highlight.shadowOpacity = 0
        highlight.cornerRadius = 1
        highlight.opacity = 0
        layer?.addSublayer(highlight)
    }
    required init?(coder: NSCoder) { nil }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func resetCursorRects() {
        guard !isSuppressed(), (window as? WorkspaceWindow)?.petCursor == nil else { return }
        for h in handles {
            addCursorRect(h.hit, cursor: h.axis == "y" ? .resizeUpDown : .resizeLeftRight)
        }
    }

    @discardableResult
    func update(_ raw: [JSON], in bounds: NSRect) -> Bool {
        frame = bounds
        let next: [TrenchHandle] = raw.prefix(64).compactMap { item in
            guard let id = item["id"] as? String, !id.isEmpty,
                  let axis = item["axis"] as? String, axis == "x" || axis == "y",
                  let x = item["x"] as? Double, let y = item["y"] as? Double,
                  let w = item["w"] as? Double, let h = item["h"] as? Double,
                  x.isFinite, y.isFinite, w.isFinite, h.isFinite,
                  w > 0, h > 0, w <= 24 || axis == "y", h <= 24 || axis == "x" else { return nil }
            let seam = NSRect(x: x, y: y, width: w, height: h)
            let hit = axis == "y"
                ? NSRect(x: x, y: y - Self.hitExpand, width: w, height: h + Self.hitExpand * 2)
                : NSRect(x: x - Self.hitExpand, y: y, width: w + Self.hitExpand * 2, height: h)
            return TrenchHandle(id: id, axis: axis, seam: seam, hit: hit)
        }
        let changed = next != handles
        handles = next
        if !draggingID.isEmpty {
            if let active = handles.first(where: { $0.id == draggingID }) {
                applyHighlight(active, dragging: true, animated: false)
            }
        } else if !hoveredID.isEmpty {
            if let active = handles.first(where: { $0.id == hoveredID }) {
                applyHighlight(active, dragging: false, animated: false)
            } else {
                clearHover(immediate: true)
            }
        }
        if changed, draggingID.isEmpty {
            window?.invalidateCursorRects(for: self)
        }
        return changed
    }

    func handle(at localPoint: NSPoint) -> TrenchHandle? {
        guard !isSuppressed() else { return nil }
        var best: TrenchHandle?
        var bestDist = CGFloat.greatestFiniteMagnitude
        for h in handles where h.hit.contains(localPoint) {
            let d = h.distance(to: localPoint)
            if d < bestDist {
                bestDist = d
                best = h
            }
        }
        return best
    }

    /// Shrinks a GhosttyNSView's iBeam cursor rect away from any overlapping trench grab zone
    /// so iBeam and resize cursor rects are strictly disjoint (zero flickering).
    func trimTerminalCursorRect(_ rect: NSRect, in terminalView: NSView) -> NSRect {
        guard !handles.isEmpty, let stage = superview else { return rect }
        var r = rect
        for h in handles {
            let localHit = terminalView.convert(h.hit, from: stage)
            let overlap = r.intersection(localHit)
            guard !overlap.isNull && !overlap.isEmpty else { continue }
            if h.axis == "x" {
                let edgeMargin = Self.hitExpand + 4
                if overlap.minX <= r.minX + 1 && overlap.width <= edgeMargin {
                    let dx = overlap.maxX - r.minX
                    r.origin.x += dx
                    r.size.width = max(0, r.size.width - dx)
                } else if overlap.maxX >= r.maxX - 1 && overlap.width <= edgeMargin {
                    r.size.width = max(0, overlap.minX - r.minX)
                }
            } else {
                let edgeMargin = Self.hitExpand + 4
                if overlap.minY <= r.minY + 1 && overlap.height <= edgeMargin {
                    let dy = overlap.maxY - r.minY
                    r.origin.y += dy
                    r.size.height = max(0, r.size.height - dy)
                } else if overlap.maxY >= r.maxY - 1 && overlap.height <= edgeMargin {
                    r.size.height = max(0, overlap.minY - r.minY)
                }
            }
        }
        return r
    }

    func pointerMoved(windowPoint: NSPoint) {
        guard draggingID.isEmpty else { return }
        guard !isSuppressed() else { clearHover(immediate: true); return }
        let local = convert(windowPoint, from: nil)
        guard let target = handle(at: local) else {
            scheduleExit()
            return
        }
        exitWork?.cancel()
        exitWork = nil
        if hoveredID == target.id { return }
        enterWork?.cancel()
        if !hoveredID.isEmpty {
            // Already hovering a trench: switch immediately without flicker.
            hoveredID = target.id
            applyHighlight(target, dragging: false, animated: true)
            return
        }
        // Brief 25ms settle prevents flashes when zipping the pointer rapidly across panes.
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.draggingID.isEmpty, !self.isSuppressed() else { return }
            guard let current = self.handles.first(where: { $0.id == target.id }) else { return }
            self.hoveredID = current.id
            self.applyHighlight(current, dragging: false, animated: true)
        }
        enterWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.025, execute: work)
    }

    func pointerLeft() {
        guard draggingID.isEmpty else { return }
        scheduleExit()
    }

    func setDragging(id: String, axis: String) {
        if id.isEmpty && draggingID.isEmpty { return }
        enterWork?.cancel(); enterWork = nil
        exitWork?.cancel(); exitWork = nil
        draggingID = id
        draggingAxis = axis
        if !id.isEmpty, let active = handles.first(where: { $0.id == id }) {
            hoveredID = id
            applyHighlight(active, dragging: true, animated: true)
        } else if id.isEmpty {
            hoveredID = ""
            hideHighlight(animated: true)
            window?.invalidateCursorRects(for: self)
        }
    }

    func clearHover(immediate: Bool = false) {
        enterWork?.cancel(); enterWork = nil
        exitWork?.cancel(); exitWork = nil
        guard draggingID.isEmpty else { return }
        hoveredID = ""
        hideHighlight(animated: !immediate)
    }

    private func scheduleExit() {
        enterWork?.cancel()
        enterWork = nil
        guard !hoveredID.isEmpty, exitWork == nil else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.draggingID.isEmpty else { return }
            self.exitWork = nil
            self.hoveredID = ""
            self.hideHighlight(animated: true)
        }
        exitWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.055, execute: work)
    }

    private func applyHighlight(_ h: TrenchHandle, dragging: Bool, animated: Bool) {
        let thickness: CGFloat = dragging ? 2.5 : 2.0
        let rect: NSRect = h.axis == "y"
            ? NSRect(x: h.seam.minX, y: h.seam.midY - thickness / 2, width: h.seam.width, height: thickness)
            : NSRect(x: h.seam.midX - thickness / 2, y: h.seam.minY, width: thickness, height: h.seam.height)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        highlight.frame = rect
        CATransaction.commit()

        CATransaction.begin()
        CATransaction.setDisableActions(!animated)
        CATransaction.setAnimationDuration(dragging ? 0.08 : 0.11)
        CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(name: .easeOut))
        highlight.opacity = dragging ? 1.0 : 0.78
        highlight.shadowOpacity = dragging ? 0.65 : 0.38
        CATransaction.commit()
    }

    private func hideHighlight(animated: Bool) {
        CATransaction.begin()
        CATransaction.setDisableActions(!animated)
        CATransaction.setAnimationDuration(0.14)
        CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(name: .easeOut))
        highlight.opacity = 0
        highlight.shadowOpacity = 0
        CATransaction.commit()
    }
}
