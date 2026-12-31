import AppKit

/// Native Dark Trench NSPopover (searchable Turn Outline) and full-width
/// Frosted Native Glass Sheet (full-prompt drawer) so both float cleanly above
/// GhosttyNSView with zero terminal reflow and dismiss on off-click or Escape.
final class TurnPopover: NSObject, NSPopoverDelegate {
    private var popover: NSPopover?
    private var sheetPanel: PromptSheetPanel?
    private weak var sheetParent: NSWindow?
    private var sheetMonitor: Any?
    private var activeSheetKey: String?
    private var lastOutsideDismissKey: String?
    private var lastOutsideDismissAt: UInt64 = 0
    private var onDismiss: (() -> Void)?

    var isOpen: Bool { popover?.isShown == true || sheetPanel != nil }

    func ownsKeyWindow(_ keyWindow: NSWindow?) -> Bool {
        guard let keyWindow else { return false }
        if let sheetPanel, keyWindow === sheetPanel { return true }
        if let popWin = popover?.contentViewController?.view.window, keyWindow === popWin { return true }
        return false
    }

    deinit {
        if let monitor = sheetMonitor {
            NSEvent.removeMonitor(monitor)
        }
    }

    func dismiss() {
        var didDismiss = false
        if let pop = popover {
            popover = nil
            didDismiss = true
            if pop.isShown {
                pop.performClose(nil)
            }
        }
        if let monitor = sheetMonitor {
            NSEvent.removeMonitor(monitor)
            sheetMonitor = nil
        }
        if let panel = sheetPanel {
            sheetPanel = nil
            activeSheetKey = nil
            didDismiss = true
            sheetParent?.removeChildWindow(panel)
            sheetParent = nil
            panel.orderOut(nil)
        }
        guard didDismiss else { return }
        let cb = onDismiss
        onDismiss = nil
        cb?()
    }

    func showOutline(
        turns: [SessionTurn],
        focusedIndex: Int?,
        viewport: TurnViewport? = nil,
        locatedRows: [Int: Int] = [:],
        agentLabel: String,
        shortcuts: [String:String],
        anchorRect: NSRect,
        in view: NSView,
        onJump: @escaping (Int) -> Void,
        onDismiss: (() -> Void)? = nil
    ) {
        lastOutsideDismissKey = nil
        dismiss()
        guard !turns.isEmpty, view.window != nil else { return }

        let controller = TurnOutlineViewController(
            turns: turns,
            focusedIndex: focusedIndex,
            viewport: viewport,
            locatedRows: locatedRows,
            agentLabel: agentLabel,
            shortcuts: shortcuts,
            onSelect: { [weak self] idx in
                self?.dismiss()
                onJump(idx)
            },
            onCancel: { [weak self] in
                self?.dismiss()
            }
        )
        present(controller: controller, anchorRect: anchorRect, in: view, onDismiss: onDismiss)
        DispatchQueue.main.async { [weak controller] in
            controller?.focusSearch()
        }
    }

    func showPrompt(
        paneKey: String,
        turn: SessionTurn,
        totalCount: Int,
        canJump: Bool,
        anchorRect: NSRect,
        in view: NSView,
        onJump: @escaping () -> Void,
        onCopy: @escaping () -> Void,
        onDismiss: (() -> Void)? = nil
    ) {
        let key = "\(paneKey):\(turn.index)"
        if activeSheetKey == key, sheetPanel != nil {
            dismiss()
            return
        }
        if lastOutsideDismissKey == key, mono() &- lastOutsideDismissAt < 250_000_000 {
            lastOutsideDismissKey = nil
            return
        }
        lastOutsideDismissKey = nil
        dismiss()
        guard let parentWindow = view.window else { return }

        let sheetW = min(max(260, view.bounds.width - 16), min(760, max(300, anchorRect.width - 32)))
        let headerH: CGFloat = 32
        let footerH: CGFloat = 38
        let maxAvailH = max(126, view.bounds.height - anchorRect.maxY - 20)
        let maxBodyH = min(220, max(56, maxAvailH - headerH - footerH))

        let para = NSMutableParagraphStyle()
        para.lineSpacing = 4
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12.5, weight: .regular),
            .paragraphStyle: para,
        ]
        let measured = (turn.displayPrompt as NSString).boundingRect(
            with: NSSize(width: sheetW - 28, height: 1200),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            attributes: attrs
        )
        let bodyH = min(maxBodyH, max(46, ceil(measured.height) + 18))
        let sheetH = headerH + bodyH + footerH

        let sheetX = min(max(8, anchorRect.minX + 8), max(8, view.bounds.width - sheetW - 8))
        let sheetY = min(anchorRect.maxY + 4, max(8, view.bounds.height - sheetH - 8))
        let stageRect = NSRect(x: sheetX, y: sheetY, width: sheetW, height: sheetH)
        let winRect = view.convert(stageRect, to: nil)
        let screenRect = parentWindow.convertToScreen(winRect)

        let panel = PromptSheetPanel(
            contentRect: screenRect,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovable = false
        panel.hidesOnDeactivate = true
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.collectionBehavior = [.transient, .ignoresCycle]
        panel.onEscape = { [weak self] in
            self?.dismiss()
        }
        panel.onResignKey = { [weak self] in
            self?.dismiss()
        }

        let content = TurnPromptSheetView(
            frame: NSRect(x: 0, y: 0, width: sheetW, height: sheetH),
            turn: turn,
            totalCount: totalCount,
            headerH: headerH,
            bodyH: bodyH,
            footerH: footerH,
            canJump: canJump,
            onJump: { [weak self] in
                self?.dismiss()
                onJump()
            },
            onCopy: onCopy,
            onClose: { [weak self] in
                self?.dismiss()
            }
        )
        panel.contentView = content

        self.sheetPanel = panel
        self.sheetParent = parentWindow
        self.activeSheetKey = key
        self.onDismiss = onDismiss

        parentWindow.addChildWindow(panel, ordered: .above)
        let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if reduceMotion {
            panel.alphaValue = 1
            panel.orderFront(nil)
        } else {
            panel.alphaValue = 0
            panel.orderFront(nil)
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.14
                ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
                panel.animator().alphaValue = 1
            }
        }
        panel.makeKey()

        sheetMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] event in
            guard let self, let panel = self.sheetPanel else { return event }
            if !panel.frame.contains(NSEvent.mouseLocation) {
                self.lastOutsideDismissKey = self.activeSheetKey
                self.lastOutsideDismissAt = mono()
                self.dismiss()
            }
            return event
        }
    }

    private func present(
        controller: NSViewController,
        anchorRect: NSRect,
        in view: NSView,
        onDismiss: (() -> Void)?
    ) {
        let pop = NSPopover()
        pop.behavior = .transient
        pop.animates = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        pop.appearance = NSAppearance(named: .darkAqua)
        pop.contentViewController = controller
        pop.delegate = self
        self.popover = pop
        self.onDismiss = onDismiss

        let clampedX = min(max(4, anchorRect.origin.x), max(4, view.bounds.width - 12))
        let clampedY = min(max(4, anchorRect.origin.y), max(4, view.bounds.height - 12))
        let safeRect = NSRect(
            x: clampedX,
            y: clampedY,
            width: max(8, min(anchorRect.width, view.bounds.width - clampedX)),
            height: max(8, min(anchorRect.height, view.bounds.height - clampedY))
        )
        // StageView is flipped, so .maxY is the bottom edge of anchorRect.
        pop.show(relativeTo: safeRect, of: view, preferredEdge: .maxY)
    }

    func popoverDidClose(_ notification: Notification) {
        guard let pop = notification.object as? NSPopover, pop === popover else { return }
        popover = nil
        let cb = onDismiss
        onDismiss = nil
        cb?()
    }
}

private final class FlippedView: NSView {
    override var isFlipped: Bool { true }
}

private func formatRelativeTime(_ ms: Int64) -> String {
    let deltaSec = max(0, (nowMs() - ms) / 1000)
    if deltaSec < 15 { return "just now" }
    if deltaSec < 60 { return "\(deltaSec)s ago" }
    if deltaSec < 3600 { return "\(deltaSec / 60)m ago" }
    let h = deltaSec / 3600
    if h >= 24 { return "\(h / 24)d ago" }
    let m = (deltaSec % 3600) / 60
    return m > 0 ? "\(h)h \(m)m ago" : "\(h)h ago"
}

private func formatTurnDuration(_ ms: Int64) -> String {
    let sec = max(1, ms / 1000)
    if sec < 60 { return "\(sec)s" }
    return "\(sec / 60)m \(sec % 60)s"
}

private enum TurnRowLocation {
    case live
    case here
    case inView
    case above
    case below
    case saved
    case none

    var isCurrent: Bool { self == .live || self == .here }
}

private final class TurnOutlineRowView: NSControl {
    override var isFlipped: Bool { true }
    let turn: SessionTurn
    private let location: TurnRowLocation
    private let onClick: () -> Void
    private var hovered = false { didSet { updateBackground() } }
    var isSelectedRow = false { didSet { updateBackground() } }
    private var tracking: NSTrackingArea?

    init(turn: SessionTurn, width: CGFloat, location: TurnRowLocation, onClick: @escaping () -> Void) {
        self.turn = turn
        self.location = location
        self.onClick = onClick
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: 54))
        wantsLayer = true
        layer?.cornerRadius = 6
        layer?.borderWidth = 1
        layer?.borderColor = NSColor.clear.cgColor

        let padX: CGFloat = 10
        let indexStr = "#\(turn.index)"
        let idxColor: NSColor
        if turn.running {
            idxColor = NSColor(srgbRed: 255/255, green: 152/255, blue: 56/255, alpha: 1)
        } else if turn.hasError {
            idxColor = NSColor(srgbRed: 255/255, green: 107/255, blue: 104/255, alpha: 1)
        } else if location.isCurrent {
            idxColor = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: 1)
        } else if location == .inView {
            idxColor = NSColor(srgbRed: 173/255, green: 197/255, blue: 221/255, alpha: 1)
        } else {
            idxColor = NSColor(srgbRed: 156/255, green: 151/255, blue: 144/255, alpha: 1)
        }

        let idxLabel = NSTextField(labelWithString: indexStr)
        idxLabel.font = .monospacedSystemFont(ofSize: 11, weight: .semibold)
        idxLabel.textColor = idxColor
        idxLabel.frame = NSRect(x: padX, y: 8, width: 32, height: 15)
        addSubview(idxLabel)

        var rightReserve: CGFloat = 0
        switch location {
        case .live, .here:
            let isLiveRunning = location == .live && turn.running
            let pillText = location == .live ? "● LIVE" : "● HERE"
            let pillW: CGFloat = 54
            let pill = NSView(frame: NSRect(x: width - padX - pillW, y: 7, width: pillW, height: 16))
            pill.wantsLayer = true
            pill.layer?.cornerRadius = 4
            pill.layer?.borderWidth = 1
            if isLiveRunning {
                pill.layer?.backgroundColor = NSColor(srgbRed: 255/255, green: 152/255, blue: 56/255, alpha: 0.16).cgColor
                pill.layer?.borderColor = NSColor(srgbRed: 255/255, green: 152/255, blue: 56/255, alpha: 0.36).cgColor
            } else {
                pill.layer?.backgroundColor = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: 0.16).cgColor
                pill.layer?.borderColor = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: 0.36).cgColor
            }
            let badge = NSTextField(labelWithString: pillText)
            badge.font = .systemFont(ofSize: 10, weight: .semibold)
            badge.alignment = .center
            badge.textColor = isLiveRunning
                ? NSColor(srgbRed: 255/255, green: 175/255, blue: 96/255, alpha: 1)
                : NSColor(srgbRed: 242/255, green: 207/255, blue: 158/255, alpha: 1)
            badge.frame = NSRect(x: 0, y: 1.5, width: pillW, height: 13)
            pill.addSubview(badge)
            addSubview(pill)
            rightReserve = pillW + 8
        case .inView:
            let pillW: CGFloat = 52
            let pill = NSView(frame: NSRect(x: width - padX - pillW, y: 7, width: pillW, height: 16))
            pill.wantsLayer = true
            pill.layer?.cornerRadius = 4
            pill.layer?.borderWidth = 1
            pill.layer?.backgroundColor = NSColor(srgbRed: 188/255, green: 212/255, blue: 237/255, alpha: 0.12).cgColor
            pill.layer?.borderColor = NSColor(srgbRed: 188/255, green: 212/255, blue: 237/255, alpha: 0.28).cgColor
            let badge = NSTextField(labelWithString: "IN VIEW")
            badge.font = .systemFont(ofSize: 10, weight: .semibold)
            badge.alignment = .center
            badge.textColor = NSColor(srgbRed: 188/255, green: 212/255, blue: 237/255, alpha: 0.92)
            badge.frame = NSRect(x: 0, y: 1.5, width: pillW, height: 13)
            pill.addSubview(badge)
            addSubview(pill)
            rightReserve = pillW + 8
        case .above, .below:
            let dir = NSTextField(labelWithString: location == .above ? "↑" : "↓")
            dir.font = .monospacedSystemFont(ofSize: 11, weight: .medium)
            dir.alignment = .right
            dir.textColor = NSColor(srgbRed: 122/255, green: 118/255, blue: 112/255, alpha: 0.85)
            dir.frame = NSRect(x: width - padX - 16, y: 8, width: 16, height: 14)
            addSubview(dir)
            rightReserve = 20
        case .saved, .none:
            break
        }

        let oneLine = turn.displayPrompt
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let promptLabel = NSTextField(labelWithString: oneLine)
        promptLabel.font = .systemFont(ofSize: 11.5, weight: location.isCurrent ? .semibold : .regular)
        promptLabel.textColor = NSColor(srgbRed: 240/255, green: 237/255, blue: 230/255, alpha: 1)
        promptLabel.lineBreakMode = .byTruncatingTail
        promptLabel.usesSingleLineMode = true
        promptLabel.frame = NSRect(
            x: padX + 34,
            y: 7.5,
            width: max(60, width - padX * 2 - 34 - rightReserve),
            height: 16
        )
        addSubview(promptLabel)

        var metaParts: [String] = []
        if location == .saved { metaParts.append("Saved prompt") }
        if turn.running {
            metaParts.append("running")
        } else if let dur = turn.durationMs {
            metaParts.append(formatTurnDuration(dur))
        }
        if turn.tools > 0 {
            metaParts.append(turn.tools == 1 ? "1 tool" : "\(turn.tools) tools")
        }
        if turn.edited { metaParts.append("edits") }
        if turn.hasError { metaParts.append("issue") }
        metaParts.append(formatRelativeTime(turn.startedAt))

        let metaLabel = NSTextField(labelWithString: metaParts.joined(separator: " · "))
        metaLabel.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        metaLabel.textColor = turn.hasError
            ? NSColor(srgbRed: 245/255, green: 138/255, blue: 134/255, alpha: 0.9)
            : (turn.running
                ? NSColor(srgbRed: 255/255, green: 175/255, blue: 96/255, alpha: 0.9)
                : NSColor(srgbRed: 140/255, green: 136/255, blue: 130/255, alpha: 1))
        metaLabel.lineBreakMode = .byTruncatingTail
        metaLabel.usesSingleLineMode = true
        metaLabel.frame = NSRect(x: padX + 34, y: 27, width: width - padX * 2 - 34, height: 14)
        addSubview(metaLabel)

        frame.size.height = 48
        updateBackground()
    }

    required init?(coder: NSCoder) { nil }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, alphaValue > 0 else { return nil }
        let local = convert(point, from: superview)
        return bounds.contains(local) ? self : nil
    }

    override func resetCursorRects() {
        addCursorRect(bounds, cursor: .pointingHand)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.activeAlways, .mouseEnteredAndExited, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        tracking = area
        addTrackingArea(area)
    }

    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }
    override func mouseDown(with event: NSEvent) { onClick() }

    private func updateBackground() {
        if isSelectedRow {
            layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.09).cgColor
            layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.16).cgColor
        } else if hovered {
            layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.06).cgColor
            layer?.borderColor = NSColor.clear.cgColor
        } else if location.isCurrent {
            layer?.backgroundColor = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: 0.08).cgColor
            layer?.borderColor = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: 0.18).cgColor
        } else {
            layer?.backgroundColor = NSColor.clear.cgColor
            layer?.borderColor = NSColor.clear.cgColor
        }
    }
}

private final class TurnOutlineViewController: NSViewController, NSTextFieldDelegate {
    private let allTurns: [SessionTurn]
    private let focusedIndex: Int?
    private let viewport: TurnViewport?
    private let locatedRows: [Int: Int]
    private let agentLabel: String
    private let shortcuts: [String:String]
    private let onSelect: (Int) -> Void
    private let onCancel: () -> Void

    private var filtered: [SessionTurn] = []
    private var selectedRow = 0
    private var rowViews: [TurnOutlineRowView] = []

    private let searchField = NSTextField()
    private let countLabel = NSTextField(labelWithString: "")
    private let scrollView = NSScrollView()
    private let listDoc = FlippedView()
    private let emptyLabel = NSTextField(labelWithString: "No matching turns")

    private let panelW: CGFloat = 384
    private let headerH: CGFloat = 42
    private let footerH: CGFloat = 26

    init(
        turns: [SessionTurn],
        focusedIndex: Int?,
        viewport: TurnViewport?,
        locatedRows: [Int: Int],
        agentLabel: String,
        shortcuts: [String:String],
        onSelect: @escaping (Int) -> Void,
        onCancel: @escaping () -> Void
    ) {
        self.allTurns = turns
        self.focusedIndex = focusedIndex
        self.viewport = viewport
        self.locatedRows = locatedRows
        self.agentLabel = agentLabel
        self.shortcuts = shortcuts
        self.onSelect = onSelect
        self.onCancel = onCancel
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    private func rowLocation(for turn: SessionTurn) -> TurnRowLocation {
        if turn.restored && locatedRows[turn.index] == nil { return .saved }
        let currentIndex = focusedIndex ?? allTurns.last?.index
        let isLiveBottom = viewport?.live ?? (focusedIndex == nil)
        if turn.index == currentIndex {
            return (isLiveBottom && turn.index == allTurns.last?.index) ? .live : .here
        }
        guard let viewport, let row = locatedRows[turn.index] else { return .none }
        if viewport.contains(row: row) { return .inView }
        if row < viewport.offset { return .above }
        return .below
    }

    override func loadView() {
        let listH = min(312, max(64, CGFloat(allTurns.count) * 50 + 8))
        let totalH = headerH + listH + footerH
        let root = FlippedView(frame: NSRect(x: 0, y: 0, width: panelW, height: totalH))
        root.wantsLayer = true
        root.layer?.backgroundColor = NSColor(srgbRed: 24/255, green: 23/255, blue: 21/255, alpha: 1).cgColor

        // Search bar row
        let searchBox = NSView(frame: NSRect(x: 10, y: 8, width: panelW - 20, height: 26))
        searchBox.wantsLayer = true
        searchBox.layer?.cornerRadius = 6
        searchBox.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.05).cgColor
        searchBox.layer?.borderWidth = 1
        searchBox.layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.09).cgColor
        root.addSubview(searchBox)

        searchField.placeholderString = "Filter \(agentLabel) turns…"
        searchField.font = .systemFont(ofSize: 12)
        searchField.textColor = NSColor(srgbRed: 243/255, green: 241/255, blue: 235/255, alpha: 1)
        searchField.backgroundColor = .clear
        searchField.isBezeled = false
        searchField.focusRingType = .none
        searchField.delegate = self
        searchField.frame = NSRect(x: 9, y: 5, width: searchBox.bounds.width - 68, height: 17)
        searchBox.addSubview(searchField)

        countLabel.font = .monospacedDigitSystemFont(ofSize: 11, weight: .medium)
        countLabel.textColor = NSColor(srgbRed: 145/255, green: 140/255, blue: 132/255, alpha: 1)
        countLabel.alignment = .right
        countLabel.frame = NSRect(x: searchBox.bounds.width - 58, y: 6, width: 50, height: 14)
        searchBox.addSubview(countLabel)

        let topSep = NSView(frame: NSRect(x: 0, y: headerH - 1, width: panelW, height: 1))
        topSep.wantsLayer = true
        topSep.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.07).cgColor
        root.addSubview(topSep)

        scrollView.frame = NSRect(x: 0, y: headerH, width: panelW, height: listH)
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.scrollerStyle = .overlay
        scrollView.documentView = listDoc
        root.addSubview(scrollView)

        emptyLabel.font = .systemFont(ofSize: 11.5)
        emptyLabel.textColor = NSColor(srgbRed: 140/255, green: 136/255, blue: 130/255, alpha: 1)
        emptyLabel.alignment = .center
        emptyLabel.frame = NSRect(x: 16, y: headerH + 24, width: panelW - 32, height: 18)
        emptyLabel.isHidden = true
        root.addSubview(emptyLabel)

        let botSep = NSView(frame: NSRect(x: 0, y: headerH + listH, width: panelW, height: 1))
        botSep.wantsLayer = true
        botSep.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.07).cgColor
        root.addSubview(botSep)

        var hints = ["↑↓ select", "↵ open"]
        if let prev = shortcuts["prevTurn"], !prev.isEmpty, let next = shortcuts["nextTurn"], !next.isEmpty {
            hints.append("\(prev)/\(next) step")
        }
        hints.append("esc close")
        let hint = NSTextField(labelWithString: hints.joined(separator: "  ·  "))
        hint.font = .systemFont(ofSize: 10.5, weight: .regular)
        hint.textColor = NSColor(srgbRed: 128/255, green: 124/255, blue: 118/255, alpha: 1)
        hint.frame = NSRect(x: 12, y: headerH + listH + 6, width: panelW - 24, height: 14)
        root.addSubview(hint)

        self.view = root
        self.preferredContentSize = NSSize(width: panelW, height: totalH)
        rebuildList(query: "", selectInitial: true)
    }

    func focusSearch() {
        view.window?.makeFirstResponder(searchField)
    }

    private func rebuildList(query: String, selectInitial: Bool) {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if q.isEmpty {
            filtered = allTurns
        } else {
            filtered = allTurns.filter { t in
                t.displayPrompt.lowercased().contains(q) || "#\(t.index)".contains(q)
            }
        }
        let currentTurnIndex = focusedIndex ?? allTurns.last?.index
        if q.isEmpty, let currentTurnIndex, let lastIdx = allTurns.last?.index {
            countLabel.stringValue = "#\(currentTurnIndex)/\(lastIdx)"
        } else {
            countLabel.stringValue = q.isEmpty ? "\(allTurns.count)" : "\(filtered.count)/\(allTurns.count)"
        }

        if selectInitial {
            if let focusedIndex, let idx = filtered.firstIndex(where: { $0.index == focusedIndex }) {
                selectedRow = idx
            } else {
                selectedRow = max(0, filtered.count - 1)
            }
        } else {
            selectedRow = min(max(0, selectedRow), max(0, filtered.count - 1))
        }

        listDoc.subviews.forEach { $0.removeFromSuperview() }
        rowViews.removeAll()
        emptyLabel.isHidden = !filtered.isEmpty

        let padX: CGFloat = 6
        let rowW = panelW - padX * 2
        var curY: CGFloat = 4
        for (idx, turn) in filtered.enumerated() {
            let row = TurnOutlineRowView(turn: turn, width: rowW, location: rowLocation(for: turn)) { [weak self] in
                self?.onSelect(turn.index)
            }
            row.frame.origin = NSPoint(x: padX, y: curY)
            row.isSelectedRow = (idx == selectedRow)
            listDoc.addSubview(row)
            rowViews.append(row)
            curY += row.frame.height + 2
        }
        listDoc.frame = NSRect(x: 0, y: 0, width: panelW, height: max(scrollView.bounds.height, curY + 4))
        scrollSelectedIntoView()
    }

    private func scrollSelectedIntoView() {
        guard rowViews.indices.contains(selectedRow) else { return }
        listDoc.scrollToVisible(rowViews[selectedRow].frame.insetBy(dx: 0, dy: -6))
    }

    private func moveSelection(_ delta: Int) {
        guard !filtered.isEmpty else { return }
        let next = min(filtered.count - 1, max(0, selectedRow + delta))
        guard next != selectedRow else { return }
        if rowViews.indices.contains(selectedRow) { rowViews[selectedRow].isSelectedRow = false }
        selectedRow = next
        if rowViews.indices.contains(selectedRow) { rowViews[selectedRow].isSelectedRow = true }
        scrollSelectedIntoView()
    }

    func controlTextDidChange(_ obj: Notification) {
        rebuildList(query: searchField.stringValue, selectInitial: false)
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.moveUp(_:)) {
            moveSelection(-1)
            return true
        }
        if commandSelector == #selector(NSResponder.moveDown(_:)) {
            moveSelection(1)
            return true
        }
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            if filtered.indices.contains(selectedRow) {
                onSelect(filtered[selectedRow].index)
            }
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            onCancel()
            return true
        }
        return false
    }
}

private final class PromptSheetPanel: NSPanel {
    var onEscape: (() -> Void)?
    var onResignKey: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func resignKey() {
        super.resignKey()
        onResignKey?()
    }

    override func cancelOperation(_ sender: Any?) {
        onEscape?()
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 {
            onEscape?()
            return
        }
        super.keyDown(with: event)
    }
}

private final class GlassSheetButton: NSControl {
    private let label: NSTextField
    private let accent: Bool
    private let onClick: () -> Void
    private var hovered = false { didSet { updateStyle() } }
    private var tracking: NSTrackingArea?

    var title: String {
        get { label.stringValue }
        set { label.stringValue = newValue }
    }

    init(title: String, frame: NSRect, accent: Bool = false, onClick: @escaping () -> Void) {
        self.accent = accent
        self.onClick = onClick
        self.label = NSTextField(labelWithString: title)
        super.init(frame: frame)
        wantsLayer = true
        layer?.cornerRadius = 5
        layer?.borderWidth = 1

        label.font = .systemFont(ofSize: 11, weight: .medium)
        label.alignment = .center
        label.frame = NSRect(x: 0, y: floor((frame.height - 14) / 2), width: frame.width, height: 14)
        addSubview(label)
        updateStyle()
    }

    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, alphaValue > 0 else { return nil }
        let local = convert(point, from: superview)
        return bounds.contains(local) ? self : nil
    }

    override func resetCursorRects() {
        addCursorRect(bounds, cursor: .pointingHand)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.activeAlways, .mouseEnteredAndExited, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        tracking = area
        addTrackingArea(area)
    }

    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }
    override func mouseDown(with event: NSEvent) { onClick() }

    private func updateStyle() {
        if accent {
            layer?.backgroundColor = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: hovered ? 0.24 : 0.15).cgColor
            layer?.borderColor = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: hovered ? 0.48 : 0.34).cgColor
            label.textColor = NSColor(srgbRed: 244/255, green: 216/255, blue: 179/255, alpha: 1)
        } else {
            layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: hovered ? 0.12 : 0.05).cgColor
            layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: hovered ? 0.24 : 0.12).cgColor
            label.textColor = hovered
                ? NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
                : NSColor(srgbRed: 218/255, green: 216/255, blue: 209/255, alpha: 1)
        }
    }
}

private final class TurnPromptSheetView: NSVisualEffectView {
    private var copyButton: GlassSheetButton?

    init(
        frame: NSRect,
        turn: SessionTurn,
        totalCount: Int,
        headerH: CGFloat,
        bodyH: CGFloat,
        footerH: CGFloat,
        canJump: Bool,
        onJump: @escaping () -> Void,
        onCopy: @escaping () -> Void,
        onClose: @escaping () -> Void
    ) {
        super.init(frame: frame)
        material = .hudWindow
        blendingMode = .behindWindow
        state = .active
        appearance = NSAppearance(named: .darkAqua)
        wantsLayer = true
        layer?.cornerRadius = 10
        layer?.masksToBounds = true
        layer?.borderWidth = 1
        layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.17).cgColor

        let w = frame.width
        let h = frame.height

        let veil = FlippedView(frame: NSRect(x: 0, y: 0, width: w, height: h))
        veil.wantsLayer = true
        veil.layer?.backgroundColor = NSColor(srgbRed: 27/255, green: 29/255, blue: 36/255, alpha: 0.82).cgColor
        addSubview(veil)

        // Header row: TURN #N OF M · tools · edits  |  ESC TO CLOSE
        var headParts: [String] = ["TURN #\(turn.index) OF \(totalCount)"]
        if turn.restored { headParts.append("SAVED") }
        if turn.tools > 0 { headParts.append(turn.tools == 1 ? "1 TOOL" : "\(turn.tools) TOOLS") }
        if turn.edited { headParts.append("EDITS") }
        if turn.running { headParts.append("RUNNING") }
        else if turn.hasError { headParts.append("ISSUE") }

        let headLeft = NSTextField(labelWithString: headParts.joined(separator: " · "))
        headLeft.font = .monospacedDigitSystemFont(ofSize: 11, weight: .semibold)
        headLeft.textColor = NSColor(srgbRed: 162/255, green: 168/255, blue: 184/255, alpha: 1)
        headLeft.lineBreakMode = .byTruncatingTail
        headLeft.usesSingleLineMode = true
        headLeft.frame = NSRect(x: 14, y: 10, width: max(80, w - 118), height: 14)
        veil.addSubview(headLeft)

        let headRight = NSTextField(labelWithString: "ESC TO CLOSE")
        headRight.font = .systemFont(ofSize: 10.5, weight: .medium)
        headRight.textColor = NSColor(srgbRed: 126/255, green: 132/255, blue: 148/255, alpha: 1)
        headRight.alignment = .right
        headRight.frame = NSRect(x: w - 104, y: 10, width: 90, height: 14)
        veil.addSubview(headRight)

        // Scrollable full prompt body
        let scroll = NSScrollView(frame: NSRect(x: 0, y: headerH, width: w, height: bodyH))
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay

        let textView = NSTextView(frame: NSRect(x: 0, y: 0, width: w, height: bodyH))
        textView.isEditable = false
        textView.isSelectable = true
        textView.drawsBackground = false
        textView.textContainerInset = NSSize(width: 14, height: 4)
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.textContainer?.widthTracksTextView = true

        let para = NSMutableParagraphStyle()
        para.lineSpacing = 4
        let styled = NSAttributedString(string: turn.displayPrompt, attributes: [
            .font: NSFont.systemFont(ofSize: 12.5, weight: .regular),
            .foregroundColor: NSColor(srgbRed: 244/255, green: 245/255, blue: 248/255, alpha: 1),
            .paragraphStyle: para,
        ])
        textView.textStorage?.setAttributedString(styled)
        scroll.documentView = textView
        veil.addSubview(scroll)

        // Footer divider
        let botSep = NSView(frame: NSRect(x: 12, y: headerH + bodyH, width: w - 24, height: 1))
        botSep.wantsLayer = true
        botSep.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.08).cgColor
        veil.addSubview(botSep)

        // Footer metadata + buttons
        var footParts: [String] = [formatRelativeTime(turn.startedAt)]
        if !turn.running, let dur = turn.durationMs {
            footParts.append(formatTurnDuration(dur))
        }
        let footMeta = NSTextField(labelWithString: footParts.joined(separator: " · "))
        footMeta.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        footMeta.textColor = NSColor(srgbRed: 126/255, green: 132/255, blue: 148/255, alpha: 1)
        footMeta.lineBreakMode = .byTruncatingTail
        footMeta.usesSingleLineMode = true
        let copyX = w - (canJump ? 196 : 126)
        footMeta.frame = NSRect(x: 14, y: headerH + bodyH + 12, width: max(60, copyX - 20), height: 14)
        veil.addSubview(footMeta)

        let btnY = headerH + bodyH + 8
        let doneBtn = GlassSheetButton(
            title: "Done",
            frame: NSRect(x: w - 64, y: btnY, width: 50, height: 22),
            accent: false,
            onClick: onClose
        )
        veil.addSubview(doneBtn)

        if canJump {
            let jumpBtn = GlassSheetButton(
                title: "↑ Jump",
                frame: NSRect(x: w - 134, y: btnY, width: 64, height: 22),
                accent: true,
                onClick: onJump
            )
            veil.addSubview(jumpBtn)
        }

        let copyBtn = GlassSheetButton(
            title: "Copy",
            frame: NSRect(x: copyX, y: btnY, width: 56, height: 22),
            accent: false
        ) { [weak self] in
            onCopy()
            self?.copyButton?.title = "Copied"
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                self?.copyButton?.title = "Copy"
            }
        }
        veil.addSubview(copyBtn)
        self.copyButton = copyBtn
    }

    required init?(coder: NSCoder) { nil }
}
