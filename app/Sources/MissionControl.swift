import AppKit
import QuartzCore

/// Native Dark Trench Mission Control palette (⌘K) rendered directly in StageView
/// so it floats crisply above GhosttyNSView terminals without hiding or detaching them.
final class MissionControlOverlay: NSView, NSTextFieldDelegate {
    private weak var desktop: Desktop?

    private let card = NSView()
    private let inputBar = NSView()
    private let searchIcon = NSImageView()
    private let modePill = NSView()
    private let modePillLabel = NSTextField(labelWithString: "")
    private let inputField = NSTextField()
    private let countLabel = NSTextField(labelWithString: "")
    private let escCap = NSView()
    private let escCapLabel = NSTextField(labelWithString: "ESC")
    private let inputDivider = NSView()

    private let bodyContainer = NSView()
    private let scrollView = NSScrollView()
    private let listDoc = FlippedListView()
    private let emptyLabel = NSTextField(labelWithString: "No matching items")

    private let inspectorDivider = NSView()
    private let inspector = NSView()
    private let inspectorDot = NSView()
    private let inspectorTitle = NSTextField(labelWithString: "")
    private let inspectorMeta = NSTextField(wrappingLabelWithString: "")
    private let inspectorTerminalBox = NSView()
    private let inspectorTerminalText = NSTextField(wrappingLabelWithString: "")

    private let footerDivider = NSView()
    private let footerBar = NSView()
    private let footerLeft = NSTextField(labelWithString: "")
    private let footerRight = NSTextField(labelWithString: "> cmd   ? chief   @ draft   # beacon")

    private var allItems: [MissionControlItem] = []
    private var displayedItems: [MissionControlItem] = []
    private var rowViews: [MissionControlRowView] = []
    private var selectedIndex: Int = 0
    private var submode: MissionControlSubmode?
    private var keyMonitor: Any?
    private var previewCache: [String: (seq: UInt64, text: String)] = [:]

    var isOpen: Bool { !isHidden }

    override var isFlipped: Bool { true }
    required init?(coder: NSCoder) { nil }

    init(desktop: Desktop) {
        self.desktop = desktop
        super.init(frame: .zero)
        wantsLayer = true
        isHidden = true
        autoresizingMask = [.width, .height]
        layer?.backgroundColor = NSColor(srgbRed: 10/255, green: 9/255, blue: 8/255, alpha: 0.50).cgColor

        setupCard()
        setupInputBar()
        setupBody()
        setupInspector()
        setupFooter()
    }

    deinit {
        removeKeyMonitor()
    }

    // MARK: - Setup

    private func setupCard() {
        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(srgbRed: 27/255, green: 26/255, blue: 24/255, alpha: 0.985).cgColor
        card.layer?.cornerRadius = 12
        card.layer?.borderWidth = 1
        card.layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.13).cgColor
        card.layer?.masksToBounds = false
        card.layer?.shadowColor = NSColor.black.cgColor
        card.layer?.shadowOpacity = 0.62
        card.layer?.shadowRadius = 24
        card.layer?.shadowOffset = CGSize(width: 0, height: -8)
        addSubview(card)
    }

    private func setupInputBar() {
        inputBar.wantsLayer = true
        card.addSubview(inputBar)

        searchIcon.image = NSImage(systemSymbolName: "magnifyingglass", accessibilityDescription: "Search")
        searchIcon.contentTintColor = Self.mutedInk
        searchIcon.imageScaling = .scaleProportionallyDown
        inputBar.addSubview(searchIcon)

        modePill.wantsLayer = true
        modePill.layer?.cornerRadius = 5
        modePill.layer?.backgroundColor = Self.warmAccent.withAlphaComponent(0.14).cgColor
        modePill.isHidden = true
        modePillLabel.font = .systemFont(ofSize: 11, weight: .semibold)
        modePillLabel.textColor = Self.warmAccent
        modePillLabel.backgroundColor = .clear
        modePillLabel.isBezeled = false
        modePillLabel.isEditable = false
        modePillLabel.isSelectable = false
        modePill.addSubview(modePillLabel)
        inputBar.addSubview(modePill)

        inputField.isBordered = false
        inputField.isBezeled = false
        inputField.drawsBackground = false
        inputField.focusRingType = .none
        inputField.font = .systemFont(ofSize: 14.5, weight: .regular)
        inputField.textColor = Self.brightInk
        inputField.usesSingleLineMode = true
        inputField.lineBreakMode = .byTruncatingHead
        inputField.delegate = self
        inputBar.addSubview(inputField)

        countLabel.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        countLabel.textColor = Self.subtleInk
        countLabel.alignment = .right
        inputBar.addSubview(countLabel)

        escCap.wantsLayer = true
        escCap.layer?.cornerRadius = 4
        escCap.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.06).cgColor
        escCap.layer?.borderWidth = 0.5
        escCap.layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.12).cgColor
        escCapLabel.font = .monospacedSystemFont(ofSize: 10.5, weight: .medium)
        escCapLabel.textColor = Self.subtleInk
        escCapLabel.alignment = .center
        escCap.addSubview(escCapLabel)
        inputBar.addSubview(escCap)

        inputDivider.wantsLayer = true
        inputDivider.layer?.backgroundColor = Self.hairline.cgColor
        card.addSubview(inputDivider)
    }

    private func setupBody() {
        bodyContainer.wantsLayer = true
        card.addSubview(bodyContainer)

        scrollView.drawsBackground = false
        scrollView.borderType = .noBorder
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.scrollerStyle = .overlay
        scrollView.documentView = listDoc
        bodyContainer.addSubview(scrollView)

        emptyLabel.font = .systemFont(ofSize: 12.5, weight: .regular)
        emptyLabel.textColor = Self.subtleInk
        emptyLabel.alignment = .center
        emptyLabel.isHidden = true
        bodyContainer.addSubview(emptyLabel)
    }

    private func setupInspector() {
        inspectorDivider.wantsLayer = true
        inspectorDivider.layer?.backgroundColor = Self.hairline.cgColor
        inspectorDivider.isHidden = true
        bodyContainer.addSubview(inspectorDivider)

        inspector.wantsLayer = true
        inspector.isHidden = true
        bodyContainer.addSubview(inspector)

        inspectorDot.wantsLayer = true
        inspectorDot.layer?.cornerRadius = 4.25
        inspector.addSubview(inspectorDot)

        inspectorTitle.font = .systemFont(ofSize: 12.5, weight: .semibold)
        inspectorTitle.textColor = Self.brightInk
        inspectorTitle.lineBreakMode = .byTruncatingTail
        inspectorTitle.usesSingleLineMode = true
        inspector.addSubview(inspectorTitle)

        inspectorMeta.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        inspectorMeta.textColor = Self.mutedInk
        inspectorMeta.maximumNumberOfLines = 4
        inspectorMeta.lineBreakMode = .byTruncatingTail
        inspector.addSubview(inspectorMeta)

        inspectorTerminalBox.wantsLayer = true
        inspectorTerminalBox.layer?.cornerRadius = 7
        inspectorTerminalBox.layer?.backgroundColor = NSColor(srgbRed: 16/255, green: 15/255, blue: 14/255, alpha: 1).cgColor
        inspectorTerminalBox.layer?.borderWidth = 1
        inspectorTerminalBox.layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.07).cgColor
        inspectorTerminalBox.layer?.masksToBounds = true
        inspector.addSubview(inspectorTerminalBox)

        inspectorTerminalText.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        inspectorTerminalText.textColor = NSColor(srgbRed: 214/255, green: 210/255, blue: 202/255, alpha: 1)
        inspectorTerminalText.maximumNumberOfLines = 18
        inspectorTerminalText.lineBreakMode = .byWordWrapping
        inspectorTerminalBox.addSubview(inspectorTerminalText)
    }

    private func setupFooter() {
        footerDivider.wantsLayer = true
        footerDivider.layer?.backgroundColor = Self.hairline.cgColor
        card.addSubview(footerDivider)

        footerBar.wantsLayer = true
        card.addSubview(footerBar)

        footerLeft.font = .systemFont(ofSize: 11, weight: .regular)
        footerLeft.textColor = Self.mutedInk
        footerLeft.lineBreakMode = .byTruncatingTail
        footerLeft.usesSingleLineMode = true
        footerBar.addSubview(footerLeft)

        footerRight.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        footerRight.textColor = Self.subtleInk
        footerRight.alignment = .right
        footerRight.lineBreakMode = .byTruncatingHead
        footerRight.usesSingleLineMode = true
        footerBar.addSubview(footerRight)
    }

    // MARK: - Open / Dismiss

    func toggle(in stageBounds: NSRect) {
        if isOpen {
            dismiss(restoreFocus: true)
        } else {
            open(in: stageBounds)
        }
    }

    func open(in stageBounds: NSRect, initialQuery: String = "", initialSubmode: MissionControlSubmode? = nil) {
        guard let desktop else { return }
        desktop.statusTooltip.dismiss()
        desktop.endPaneDrag()

        frame = stageBounds
        submode = initialSubmode
        previewCache.removeAll(keepingCapacity: true)
        allItems = desktop.missionControlItems()
        inputField.stringValue = initialQuery
        selectedIndex = 0
        isHidden = false
        desktop.syncPets()

        if let sv = superview {
            sv.addSubview(self, positioned: .above, relativeTo: desktop.statusTooltip)
        }

        refreshResults(resetSelection: true)
        layoutOverlay()
        installKeyMonitor()
        focusInput(selectAll: !initialQuery.isEmpty)

        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            card.layer?.removeAnimation(forKey: "mcOpen")
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0.0
            fade.toValue = 1.0
            fade.duration = 0.10
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            card.layer?.add(fade, forKey: "mcOpen")
        }
    }

    func dismiss(restoreFocus: Bool) {
        removeKeyMonitor()
        guard !isHidden else { return }
        isHidden = true
        desktop?.syncPets()
        submode = nil
        allItems.removeAll(keepingCapacity: true)
        displayedItems.removeAll(keepingCapacity: true)
        previewCache.removeAll(keepingCapacity: true)
        if restoreFocus, let desktop {
            if let pane = desktop.activeTerminalPane, !pane.view.isHidden, !pane.closed {
                desktop.window.makeFirstResponder(pane.view)
            } else {
                desktop.window.makeFirstResponder(desktop.web)
            }
        }
    }

    func resize(to stageBounds: NSRect) {
        guard !isHidden else { return }
        frame = stageBounds
        layoutOverlay()
        rebuildListViews()
        updateInspector()
    }

    private func focusInput(selectAll: Bool = false) {
        guard let window else { return }
        window.makeFirstResponder(inputField)
        if let editor = inputField.currentEditor() as? NSTextView {
            editor.insertionPointColor = Self.warmAccent
            if selectAll {
                editor.selectAll(nil)
            } else {
                editor.setSelectedRange(NSRange(location: editor.string.utf16.count, length: 0))
            }
        }
    }

    // MARK: - Local Event Monitor

    private func installKeyMonitor() {
        guard keyMonitor == nil else { return }
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { [weak self] event in
            guard let self, self.isOpen, event.window === self.window else { return event }
            let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            let chars = event.charactersIgnoringModifiers?.lowercased() ?? ""

            // ⌘K toggles closed even while field editor owns focus
            if mods == [.command] && chars == "k" {
                self.dismiss(restoreFocus: true)
                return nil
            }
            // Escape pops submode or closes
            if event.keyCode == 53 {
                self.handleEscape()
                return nil
            }
            // ⌃N / ⌃P navigate list
            if mods == [.control] && chars == "n" {
                self.moveSelection(by: 1)
                return nil
            }
            if mods == [.control] && chars == "p" {
                self.moveSelection(by: -1)
                return nil
            }
            // ⌘↩ invokes secondary action (e.g., draft to pane)
            if mods == [.command] && (event.keyCode == 36 || event.keyCode == 76) {
                self.executeSelected(secondary: true)
                return nil
            }
            // ⌘1..⌘9 quick-pick visible result rows when in Mission Control
            if mods == [.command], let n = Int(chars), (1...9).contains(n), n - 1 < self.displayedItems.count {
                self.selectedIndex = n - 1
                self.executeSelected(secondary: false)
                return nil
            }
            return event
        }
    }

    private func removeKeyMonitor() {
        if let m = keyMonitor {
            NSEvent.removeMonitor(m)
            keyMonitor = nil
        }
    }

    // MARK: - Pointer Handling (Scrim & Swallowing)

    override func mouseDown(with event: NSEvent) {
        let pt = convert(event.locationInWindow, from: nil)
        if !card.frame.contains(pt) {
            dismiss(restoreFocus: true)
        }
    }

    override func rightMouseDown(with event: NSEvent) {
        let pt = convert(event.locationInWindow, from: nil)
        if !card.frame.contains(pt) { dismiss(restoreFocus: true) }
    }

    override func scrollWheel(with event: NSEvent) {
        let pt = convert(event.locationInWindow, from: nil)
        if card.frame.contains(pt) {
            super.scrollWheel(with: event)
        }
    }

    // MARK: - NSTextFieldDelegate

    func controlTextDidChange(_ obj: Notification) {
        refreshResults(resetSelection: true)
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        switch commandSelector {
        case #selector(NSResponder.moveDown(_:)):
            moveSelection(by: 1)
            return true
        case #selector(NSResponder.moveUp(_:)):
            moveSelection(by: -1)
            return true
        case #selector(NSResponder.insertNewline(_:)):
            executeSelected(secondary: false)
            return true
        case #selector(NSResponder.cancelOperation(_:)):
            handleEscape()
            return true
        case #selector(NSResponder.deleteBackward(_:)):
            if inputField.stringValue.isEmpty, submode != nil {
                exitSubmode()
                return true
            }
            return false
        case #selector(NSResponder.insertTab(_:)):
            handleTab()
            return true
        default:
            return false
        }
    }

    private func handleEscape() {
        if submode != nil {
            exitSubmode()
        } else {
            dismiss(restoreFocus: true)
        }
    }

    private func exitSubmode() {
        submode = nil
        inputField.stringValue = ""
        refreshResults(resetSelection: true)
        layoutOverlay()
        focusInput()
    }

    private func enterSubmode(_ next: MissionControlSubmode) {
        submode = next
        switch next {
        case let .setBeacon(_, _, currentLabel, _):
            inputField.stringValue = currentLabel
        case .launchAgent, .draftPane:
            inputField.stringValue = ""
        }
        refreshResults(resetSelection: true)
        if case let .setBeacon(_, _, _, currentHue) = next,
           !currentHue.isEmpty,
           let idx = displayedItems.firstIndex(where: { $0.beaconHue == currentHue }) {
            selectedIndex = idx
            updateSelectionHighlight(scrollToVisible: true)
        }
        layoutOverlay()
        focusInput(selectAll: !inputField.stringValue.isEmpty)
    }

    private func handleTab() {
        guard displayedItems.indices.contains(selectedIndex) else { return }
        let item = displayedItems[selectedIndex]
        switch item.kind {
        case let .pane(key, _, workspaceName, _, _, _, _, _, _, _):
            enterSubmode(.draftPane(paneKey: key, paneTitle: item.title, workspaceName: workspaceName))
        case let .enterSubmode(next):
            enterSubmode(next)
        case let .workspace(_, name, _, _, _, _, _):
            if !name.isEmpty {
                inputField.stringValue = name + " "
                refreshResults(resetSelection: true)
                focusInput()
            }
        default:
            break
        }
    }

    // MARK: - Results & Selection

    private func refreshResults(resetSelection: Bool) {
        let query = inputField.stringValue
        let prevID = displayedItems.indices.contains(selectedIndex) ? displayedItems[selectedIndex].id : nil
        displayedItems = MissionControlEngine.filter(query: query, submode: submode, items: allItems)

        if resetSelection {
            selectedIndex = 0
        } else if let prevID, let idx = displayedItems.firstIndex(where: { $0.id == prevID }) {
            selectedIndex = idx
        } else {
            selectedIndex = min(selectedIndex, max(0, displayedItems.count - 1))
        }

        updateInputChrome()
        layoutOverlay()
        rebuildListViews()
        updateInspector()
        updateFooter()
    }

    private func moveSelection(by delta: Int) {
        guard !displayedItems.isEmpty else { return }
        let count = displayedItems.count
        selectedIndex = (selectedIndex + delta + count) % count
        updateSelectionHighlight(scrollToVisible: true)
        updateInspector()
        updateFooter()
    }

    private func updateInputChrome() {
        let parsed = MissionControlQuery.parse(inputField.stringValue)
        let badge = submode?.badge ?? parsed.badge
        if let badge {
            modePill.isHidden = false
            modePillLabel.stringValue = badge
            searchIcon.contentTintColor = Self.warmAccent
        } else {
            modePill.isHidden = true
            searchIcon.contentTintColor = Self.mutedInk
        }

        let placeholder: String
        if let submode {
            placeholder = submode.placeholder
        } else {
            placeholder = "Jump to pane, run command, @draft, or ?ask Chief…"
        }
        inputField.placeholderAttributedString = NSAttributedString(
            string: placeholder,
            attributes: [
                .font: NSFont.systemFont(ofSize: 14, weight: .regular),
                .foregroundColor: Self.subtleInk
            ]
        )

        countLabel.stringValue = displayedItems.isEmpty ? "" : "\(displayedItems.count)"
        escCapLabel.stringValue = submode != nil ? "BACK" : "ESC"
    }

    private var showsInspector: Bool {
        guard card.bounds.width >= 580, displayedItems.indices.contains(selectedIndex) else { return false }
        let item = displayedItems[selectedIndex]
        if item.previewPaneKey != nil { return true }
        return false
    }

    private func layoutOverlay() {
        let b = bounds
        guard b.width > 120, b.height > 120 else { return }

        let cardW = min(710, max(420, b.width - 48))
        let cardH = min(504, max(280, b.height - 96))
        let cardX = floor((b.width - cardW) / 2)
        let cardY = floor(max(44, min(88, b.height * 0.10)))
        card.frame = NSRect(x: cardX, y: cardY, width: cardW, height: cardH)
        card.layer?.shadowPath = CGPath(roundedRect: card.bounds, cornerWidth: 12, cornerHeight: 12, transform: nil)

        let inputH: CGFloat = 46
        let footerH: CGFloat = 30
        inputBar.frame = NSRect(x: 0, y: 0, width: cardW, height: inputH)
        inputDivider.frame = NSRect(x: 0, y: inputH, width: cardW, height: 1)

        var leftX: CGFloat = 14
        searchIcon.frame = NSRect(x: leftX, y: 15, width: 16, height: 16)
        leftX += 24

        if !modePill.isHidden {
            modePillLabel.sizeToFit()
            let pw = min(130, ceil(modePillLabel.frame.width) + 14)
            modePill.frame = NSRect(x: leftX, y: 13, width: pw, height: 20)
            modePillLabel.frame = NSRect(x: 7, y: 3, width: pw - 14, height: 14)
            leftX += pw + 8
        }

        let capW: CGFloat = submode != nil ? 40 : 32
        escCap.frame = NSRect(x: cardW - 14 - capW, y: 14, width: capW, height: 18)
        escCapLabel.frame = NSRect(x: 0, y: 3, width: capW, height: 12)

        countLabel.frame = NSRect(x: escCap.frame.minX - 42, y: 16, width: 34, height: 14)
        let fieldRight = countLabel.frame.minX - 6
        inputField.frame = NSRect(x: leftX, y: 12, width: max(80, fieldRight - leftX), height: 22)

        let bodyY = inputH + 1
        let bodyH = max(80, cardH - bodyY - footerH - 1)
        bodyContainer.frame = NSRect(x: 0, y: bodyY, width: cardW, height: bodyH)

        let showInsp = showsInspector
        let inspW: CGFloat = showInsp ? 256 : 0
        let listW = showInsp ? (cardW - inspW - 1) : cardW

        scrollView.frame = NSRect(x: 0, y: 0, width: listW, height: bodyH)
        emptyLabel.frame = NSRect(x: 16, y: floor(bodyH / 2 - 10), width: listW - 32, height: 20)

        inspectorDivider.isHidden = !showInsp
        inspector.isHidden = !showInsp
        if showInsp {
            inspectorDivider.frame = NSRect(x: listW, y: 0, width: 1, height: bodyH)
            inspector.frame = NSRect(x: listW + 1, y: 0, width: inspW, height: bodyH)
            layoutInspectorContents()
        }

        footerDivider.frame = NSRect(x: 0, y: cardH - footerH - 1, width: cardW, height: 1)
        footerBar.frame = NSRect(x: 0, y: cardH - footerH, width: cardW, height: footerH)
        let rightW: CGFloat = min(255, cardW * 0.48)
        footerRight.frame = NSRect(x: cardW - 14 - rightW, y: 8, width: rightW, height: 14)
        footerLeft.frame = NSRect(x: 14, y: 8, width: max(80, footerRight.frame.minX - 24), height: 14)
    }

    private func layoutInspectorContents() {
        let w = inspector.bounds.width
        let h = inspector.bounds.height
        let pad: CGFloat = 12
        let innerW = max(60, w - pad * 2)

        inspectorDot.frame = NSRect(x: pad, y: 15, width: 8.5, height: 8.5)
        inspectorTitle.frame = NSRect(x: pad + 15, y: 11, width: max(40, innerW - 15), height: 17)

        let metaFit = inspectorMeta.sizeThatFits(NSSize(width: innerW, height: 64))
        let metaH = ceil(min(58, max(16, metaFit.height)))
        inspectorMeta.frame = NSRect(x: pad, y: 34, width: innerW, height: metaH)

        let boxY = inspectorMeta.frame.maxY + 10
        let boxH = max(44, h - boxY - pad)
        inspectorTerminalBox.frame = NSRect(x: pad, y: boxY, width: innerW, height: boxH)
        inspectorTerminalText.frame = NSRect(x: 8, y: 8, width: max(40, innerW - 16), height: max(20, boxH - 16))
    }

    private func rebuildListViews() {
        listDoc.subviews.forEach { $0.removeFromSuperview() }
        rowViews.removeAll(keepingCapacity: true)

        emptyLabel.isHidden = !displayedItems.isEmpty
        let width = max(120, scrollView.bounds.width)
        var curY: CGFloat = 6
        var lastSection: MissionControlSection?

        for (idx, item) in displayedItems.enumerated() {
            if item.section != lastSection {
                if lastSection != nil { curY += 6 }
                let header = NSTextField(labelWithString: item.section.title)
                header.font = .systemFont(ofSize: 11, weight: .semibold)
                header.textColor = Self.subtleInk
                header.backgroundColor = .clear
                header.isBezeled = false
                header.isEditable = false
                header.isSelectable = false
                header.frame = NSRect(x: 16, y: curY + 3, width: width - 32, height: 14)
                listDoc.addSubview(header)
                curY += 22
                lastSection = item.section
            }

            let row = MissionControlRowView(
                item: item,
                index: idx,
                width: width - 16,
                selected: idx == selectedIndex,
                onSelect: { [weak self] clickedIdx in
                    self?.selectedIndex = clickedIdx
                    self?.executeSelected(secondary: false)
                },
                onHover: { [weak self] hoveredIdx in
                    guard let self, self.selectedIndex != hoveredIdx else { return }
                    self.selectedIndex = hoveredIdx
                    self.updateSelectionHighlight(scrollToVisible: false)
                    self.updateInspector()
                    self.updateFooter()
                }
            )
            row.frame = NSRect(x: 8, y: curY, width: width - 16, height: 36)
            listDoc.addSubview(row)
            rowViews.append(row)
            curY += 37
        }

        curY += 6
        listDoc.frame = NSRect(x: 0, y: 0, width: width, height: max(curY, scrollView.bounds.height))
        scrollSelectedIntoView()
    }

    private func updateSelectionHighlight(scrollToVisible: Bool) {
        let wasShowingInspector = !inspector.isHidden
        let willShowInspector = showsInspector
        for (idx, row) in rowViews.enumerated() {
            row.setSelected(idx == selectedIndex)
        }
        if wasShowingInspector != willShowInspector {
            layoutOverlay()
            rebuildListViews()
        } else if scrollToVisible {
            scrollSelectedIntoView()
        }
    }

    private func scrollSelectedIntoView() {
        guard rowViews.indices.contains(selectedIndex) else { return }
        let rowFrame = rowViews[selectedIndex].frame
        let visible = scrollView.contentView.bounds
        if rowFrame.minY < visible.minY + 6 {
            scrollView.contentView.scroll(to: NSPoint(x: 0, y: max(0, rowFrame.minY - 24)))
            scrollView.reflectScrolledClipView(scrollView.contentView)
        } else if rowFrame.maxY > visible.maxY - 6 {
            let targetY = rowFrame.maxY - visible.height + 10
            scrollView.contentView.scroll(to: NSPoint(x: 0, y: max(0, targetY)))
            scrollView.reflectScrolledClipView(scrollView.contentView)
        }
    }

    private func updateInspector() {
        guard showsInspector, let desktop, displayedItems.indices.contains(selectedIndex) else {
            return
        }
        let item = displayedItems[selectedIndex]
        guard let paneKey = item.previewPaneKey else { return }

        let dotColor: NSColor
        if !item.beaconHue.isEmpty {
            dotColor = Self.beaconColor(item.beaconHue)
        } else {
            dotColor = Self.toneColor(item.badgeTone)
        }
        inspectorDot.layer?.backgroundColor = dotColor.cgColor
        inspectorDot.layer?.shadowColor = dotColor.cgColor
        inspectorDot.layer?.shadowOpacity = item.beaconHue.isEmpty ? 0.0 : 0.65
        inspectorDot.layer?.shadowRadius = 4
        inspectorDot.layer?.shadowOffset = .zero

        if case let .stagedDispatch(_, _, workspaceName, targetName, text, reason) = item.kind {
            inspectorTitle.stringValue = targetName
            var metaLines = ["Workspace: \(workspaceName)", "Staged Chief Dispatch"]
            if !reason.isEmpty { metaLines.append("Why: \(reason)") }
            inspectorMeta.stringValue = metaLines.joined(separator: "\n")
            inspectorTerminalText.stringValue = text
            layoutInspectorContents()
            return
        }

        guard let pane = desktop.panes[paneKey] else {
            inspectorTitle.stringValue = item.title
            inspectorMeta.stringValue = item.subtitle
            inspectorTerminalText.stringValue = "Terminal unavailable."
            layoutInspectorContents()
            return
        }

        let ws = desktop.layout.workspace(containing:paneKey)
        let wsName = ws.map { $0.name.isEmpty ? ($0.home as NSString).lastPathComponent : $0.name } ?? ""
        let beacon = desktop.layout.beacon(for: paneKey)
        let titleBase = desktop.layout.names[paneKey] ?? pane.name
        inspectorTitle.stringValue = (beacon?.label.isEmpty == false) ? "\(beacon!.label) · \(titleBase)" : titleBase

        var meta: [String] = []
        let model = pane.state.telemetry.model
        let agentStr = pane.state.adapter == .shell ? "shell" : (model.isEmpty ? pane.state.adapter.rawValue : "\(pane.state.adapter.rawValue) · \(model)")
        meta.append("\(wsName) · \(agentStr)")
        if !pane.branch.isEmpty { meta.append("branch: \(pane.branch)") }
        let shortCwd = pane.directory.replacingOccurrences(of: NSHomeDirectory(), with: "~")
        meta.append(shortCwd)
        if !pane.state.ports.isEmpty {
            meta.append("ports: " + pane.state.ports.prefix(4).map { ":\($0)" }.joined(separator: " "))
        }
        inspectorMeta.stringValue = meta.joined(separator: "\n")

        let tail = readPanePreview(pane)
        inspectorTerminalText.stringValue = tail.isEmpty ? "(No terminal output yet)" : tail
        layoutInspectorContents()
    }

    private func readPanePreview(_ pane: Pane) -> String {
        guard !pane.closed else { return "(Shell exited)" }
        guard let (bytes, seq) = pane.view.vtTail(rows: 22) else {
            return "(Terminal not yet attached — press ↩ to open)"
        }
        if let cached = previewCache[pane.key], cached.seq == seq {
            return cached.text
        }
        let raw = String(decoding: bytes, as: UTF8.self)
        let stripped = Desktop.stripAnsiForChief(raw, maxBytes: 4000)
        let lines = stripped
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "\r")) }
        let trimmedTrailing = lines.reversed().drop(while: { $0.trimmingCharacters(in: .whitespaces).isEmpty }).reversed()
        let tail = Array(trimmedTrailing.suffix(15)).joined(separator: "\n")
        previewCache[pane.key] = (seq: seq, text: tail)
        return tail
    }

    private func updateFooter() {
        guard displayedItems.indices.contains(selectedIndex) else {
            footerLeft.stringValue = submode != nil ? "⎋ Back" : "Type ?question to ask Chief"
            return
        }
        let item = displayedItems[selectedIndex]
        switch item.kind {
        case .pane:
            footerLeft.stringValue = "↩ Jump   ·   ⌘↩ Draft to pane   ·   ⇥ Compose"
        case .workspace:
            footerLeft.stringValue = "↩ Switch workspace   ·   ⇥ Filter panes"
        case .review:
            footerLeft.stringValue = "↩ Review tool request"
        case .stagedDispatch:
            footerLeft.stringValue = "↩ Open in Chief Command Deck to approve"
        case .askChief:
            footerLeft.stringValue = "↩ Stage prompt in Chief Command Deck"
        case .draftToPane(_, _, let text):
            footerLeft.stringValue = text.isEmpty ? "Type message then press ↩ to stage unsubmitted draft" : "↩ Stage unsubmitted draft (confirm before paste)"
        case .applyBeacon:
            footerLeft.stringValue = "↩ Apply beacon to pane group   ·   ⎋ Back"
        case .launchAgentChoice:
            footerLeft.stringValue = "↩ Launch in new tab   ·   ⎋ Back"
        case .enterSubmode:
            footerLeft.stringValue = "↩ Open picker"
        case .action:
            footerLeft.stringValue = "↩ Run command"
        }
    }

    // MARK: - Execution

    private func executeSelected(secondary: Bool) {
        guard let desktop, displayedItems.indices.contains(selectedIndex) else { return }
        let item = displayedItems[selectedIndex]

        // Secondary action (⌘↩) on a pane jumps directly into @Draft composition
        if secondary, case let .pane(key, _, workspaceName, _, _, _, _, _, _, _) = item.kind {
            enterSubmode(.draftPane(paneKey: key, paneTitle: item.title, workspaceName: workspaceName))
            return
        }

        switch item.kind {
        case let .enterSubmode(next):
            enterSubmode(next)

        case let .pane(key, _, _, _, _, _, _, _, _, _):
            dismiss(restoreFocus: false)
            desktop.reveal(key)

        case let .workspace(key, _, _, _, _, _, _):
            dismiss(restoreFocus: false)
            desktop.reveal(key, acknowledge: false)

        case let .review(workspace, paneKey, approval, _):
            dismiss(restoreFocus: false)
            let targetReview = desktop.reviews(workspace, includeArguments: false).first {
                ($0["approval"] as? String) == approval || ($0["target"] as? String) == paneKey
            }
            if let review = targetReview {
                desktop.perform("reviewTool", review)
            } else {
                desktop.reveal(paneKey)
            }

        case .stagedDispatch:
            dismiss(restoreFocus: false)
            desktop.perform("openChief")

        case let .askChief(prompt):
            dismiss(restoreFocus: false)
            desktop.perform("chiefAsk", ["text": prompt])

        case let .draftToPane(paneKey, _, text):
            guard !text.isEmpty else { return }
            dismiss(restoreFocus: false)
            desktop.stageDraft(paneKey, text: text)

        case let .applyBeacon(paneKey, hue, label):
            dismiss(restoreFocus: true)
            desktop.perform("setBeacon", ["target": paneKey, "hue": hue, "label": label])

        case let .launchAgentChoice(agent):
            dismiss(restoreFocus: false)
            desktop.perform("newAgent", ["text": agent])

        case let .action(command, target, payload):
            let restoresFocus = ["sidebar", "theme", "autoBeacons", "clear", "reload", "restart", "bigger", "smaller", "resetFont"].contains(command)
            dismiss(restoreFocus: restoresFocus)
            var data: JSON = [:]
            if !target.isEmpty { data["target"] = target }
            for (k, v) in payload { data[k] = v }
            desktop.perform(command, data)
        }
    }

    // MARK: - Dark Trench Palette

    static let brightInk = NSColor(srgbRed: 243/255, green: 241/255, blue: 235/255, alpha: 1)
    static let textInk = NSColor(srgbRed: 211/255, green: 209/255, blue: 204/255, alpha: 1)
    static let mutedInk = NSColor(srgbRed: 163/255, green: 159/255, blue: 152/255, alpha: 1)
    static let subtleInk = NSColor(srgbRed: 139/255, green: 135/255, blue: 129/255, alpha: 1)
    static let warmAccent = NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: 1)
    static let hairline = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.08)

    static func beaconColor(_ hue: String) -> NSColor {
        switch hue {
        case "gold":      return hex(0xe8b85a)
        case "cyan":      return hex(0x38bdf8)
        case "violet":    return hex(0xb18cff)
        case "emerald":   return hex(0x34d399)
        case "coral":     return hex(0xfb7185)
        case "sapphire":  return hex(0x60a5fa)
        case "tangerine": return hex(0xfb923c)
        case "teal":      return hex(0x2dd4bf)
        default:          return subtleInk
        }
    }

    static func beaconFgColor(_ hue: String) -> NSColor {
        switch hue {
        case "gold":      return hex(0xf4d38c)
        case "cyan":      return hex(0x7dd3fc)
        case "violet":    return hex(0xcdb4ff)
        case "emerald":   return hex(0x6ee7b7)
        case "coral":     return hex(0xfda4af)
        case "sapphire":  return hex(0x93c5fd)
        case "tangerine": return hex(0xfdba74)
        case "teal":      return hex(0x5eead4)
        default:          return mutedInk
        }
    }

    static func toneColor(_ tone: String) -> NSColor {
        switch tone {
        case "approve": return hex(0xff6b68)
        case "running": return hex(0xff9838)
        case "swarm":   return hex(0xfacc15)
        case "done":    return hex(0xf3f1eb)
        case "ready":   return hex(0x34d399)
        case "serving": return hex(0x5fd1c5)
        case "chief":   return warmAccent
        default:        return subtleInk
        }
    }

    private static func hex(_ rgb: UInt32) -> NSColor {
        NSColor(
            srgbRed: CGFloat((rgb >> 16) & 255) / 255,
            green: CGFloat((rgb >> 8) & 255) / 255,
            blue: CGFloat(rgb & 255) / 255,
            alpha: 1
        )
    }
}

private final class FlippedListView: NSView {
    override var isFlipped: Bool { true }
}

private final class MissionControlRowView: NSView {
    private let index: Int
    private let onSelect: (Int) -> Void
    private let onHover: (Int) -> Void
    private var isSelected: Bool
    private var tracking: NSTrackingArea?

    override var isFlipped: Bool { true }
    required init?(coder: NSCoder) { nil }

    init(
        item: MissionControlItem,
        index: Int,
        width: CGFloat,
        selected: Bool,
        onSelect: @escaping (Int) -> Void,
        onHover: @escaping (Int) -> Void
    ) {
        self.index = index
        self.isSelected = selected
        self.onSelect = onSelect
        self.onHover = onHover
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: 36))
        wantsLayer = true
        layer?.cornerRadius = 7
        applySelectionAppearance()
        buildContents(item: item, width: width)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeInKeyWindow], owner: self, userInfo: nil)
        tracking = area
        addTrackingArea(area)
    }

    override func mouseEntered(with event: NSEvent) {
        onHover(index)
    }

    override func mouseDown(with event: NSEvent) {
        onSelect(index)
    }

    func setSelected(_ selected: Bool) {
        guard isSelected != selected else { return }
        isSelected = selected
        applySelectionAppearance()
    }

    private func applySelectionAppearance() {
        layer?.backgroundColor = isSelected
            ? NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.09).cgColor
            : NSColor.clear.cgColor
    }

    private func buildContents(item: MissionControlItem, width: CGFloat) {
        var leftX: CGFloat = 10

        // Leading indicator: Luminous Beacon dot, status dot, or crisp SF symbol
        if !item.beaconHue.isEmpty {
            let dot = NSView(frame: NSRect(x: leftX + 2, y: 13.75, width: 8.5, height: 8.5))
            let color = MissionControlOverlay.beaconColor(item.beaconHue)
            dot.wantsLayer = true
            dot.layer?.cornerRadius = 4.25
            dot.layer?.backgroundColor = color.cgColor
            dot.layer?.shadowColor = color.cgColor
            dot.layer?.shadowOpacity = 0.65
            dot.layer?.shadowRadius = 4
            dot.layer?.shadowOffset = .zero
            addSubview(dot)
            leftX += 20
        } else if !item.icon.isEmpty {
            let iv = NSImageView(frame: NSRect(x: leftX, y: 11, width: 14, height: 14))
            iv.image = NSImage(systemSymbolName: item.icon, accessibilityDescription: nil)
            iv.contentTintColor = item.badgeTone == "neutral" ? MissionControlOverlay.mutedInk : MissionControlOverlay.toneColor(item.badgeTone)
            iv.imageScaling = .scaleProportionallyDown
            addSubview(iv)
            leftX += 22
        } else {
            let dot = NSView(frame: NSRect(x: leftX + 3, y: 14.5, width: 7, height: 7))
            dot.wantsLayer = true
            dot.layer?.cornerRadius = 3.5
            dot.layer?.backgroundColor = MissionControlOverlay.toneColor(item.badgeTone).cgColor
            addSubview(dot)
            leftX += 20
        }

        // Trailing elements (shortcut cap + optional status badge)
        var rightX = width - 10
        if !item.shortcut.isEmpty {
            let lbl = makeLabel(item.shortcut, font: .monospacedSystemFont(ofSize: 11, weight: .medium), color: MissionControlOverlay.subtleInk)
            lbl.alignment = .center
            lbl.sizeToFit()
            let capW = max(20, ceil(lbl.frame.width) + 10)
            let cap = NSView(frame: NSRect(x: rightX - capW, y: 9, width: capW, height: 18))
            cap.wantsLayer = true
            cap.layer?.cornerRadius = 4
            cap.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.055).cgColor
            cap.layer?.borderWidth = 0.5
            cap.layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.10).cgColor
            lbl.frame = NSRect(x: 0, y: 2.5, width: capW, height: 13)
            cap.addSubview(lbl)
            addSubview(cap)
            rightX -= capW + 6
        }

        if !item.badge.isEmpty {
            let tone = MissionControlOverlay.toneColor(item.badgeTone)
            let lbl = makeLabel(item.badge, font: .monospacedDigitSystemFont(ofSize: 11, weight: .medium), color: tone)
            lbl.alignment = .center
            lbl.sizeToFit()
            let bw = min(92, ceil(lbl.frame.width) + 12)
            let pill = NSView(frame: NSRect(x: rightX - bw, y: 9.5, width: bw, height: 17))
            pill.wantsLayer = true
            pill.layer?.cornerRadius = 4.5
            pill.layer?.backgroundColor = tone.withAlphaComponent(0.14).cgColor
            lbl.frame = NSRect(x: 5, y: 2, width: bw - 10, height: 13)
            pill.addSubview(lbl)
            addSubview(pill)
            rightX -= bw + 6
        }

        // Optional inline Beacon label pill next to title
        var titleX = leftX
        if !item.beaconLabel.isEmpty && !item.beaconHue.isEmpty && item.section != .beacons {
            let fg = MissionControlOverlay.beaconFgColor(item.beaconHue)
            let bg = MissionControlOverlay.beaconColor(item.beaconHue).withAlphaComponent(0.14)
            let lbl = makeLabel(item.beaconLabel, font: .systemFont(ofSize: 11, weight: .semibold), color: fg)
            lbl.lineBreakMode = .byTruncatingTail
            lbl.sizeToFit()
            let pw = min(96, ceil(lbl.frame.width) + 10)
            let pill = NSView(frame: NSRect(x: titleX, y: 9.5, width: pw, height: 17))
            pill.wantsLayer = true
            pill.layer?.cornerRadius = 4
            pill.layer?.backgroundColor = bg.cgColor
            lbl.frame = NSRect(x: 5, y: 1.5, width: pw - 10, height: 14)
            pill.addSubview(lbl)
            addSubview(pill)
            titleX += pw + 7
        }

        let availW = max(60, rightX - titleX - 4)
        if item.subtitle.isEmpty {
            let t = makeLabel(item.title, font: .systemFont(ofSize: 13, weight: .medium), color: MissionControlOverlay.brightInk)
            t.lineBreakMode = .byTruncatingTail
            t.frame = NSRect(x: titleX, y: 9.5, width: availW, height: 17)
            addSubview(t)
        } else {
            let t = makeLabel(item.title, font: .systemFont(ofSize: 12.5, weight: .medium), color: MissionControlOverlay.brightInk)
            t.lineBreakMode = .byTruncatingTail
            t.frame = NSRect(x: titleX, y: 4, width: availW, height: 15.5)
            addSubview(t)

            let s = makeLabel(item.subtitle, font: .systemFont(ofSize: 11, weight: .regular), color: MissionControlOverlay.subtleInk)
            s.lineBreakMode = .byTruncatingTail
            s.frame = NSRect(x: titleX, y: 19.5, width: availW, height: 13.5)
            addSubview(s)
        }
    }

    private func makeLabel(_ text: String, font: NSFont, color: NSColor) -> NSTextField {
        let f = NSTextField(labelWithString: text)
        f.font = font
        f.textColor = color
        f.backgroundColor = .clear
        f.isBezeled = false
        f.isEditable = false
        f.isSelectable = false
        f.usesSingleLineMode = true
        return f
    }
}

// MARK: - Desktop Mission Control Catalog

extension Desktop {
    func missionControlItems() -> [MissionControlItem] {
        var items: [MissionControlItem] = []

        // 1. Live tool reviews across all workspaces
        for w in layout.spaces {
            let wsName = workspaceDisplayName(w)
            for r in reviews(w.key, includeArguments: false) {
                let approval = r["approval"] as? String ?? id()
                let targetKey = r["target"] as? String ?? ""
                let toolTitle = clean(r["title"] as? String ?? r["tool"] as? String ?? "Tool review", limit: 64)
                let paneName = panes[targetKey].map { clean(layout.names[targetKey] ?? $0.name, limit: 42) } ?? "Pane"
                items.append(MissionControlItem(
                    id: "review-\(approval)",
                    section: .attention,
                    title: "Review: \(toolTitle)",
                    subtitle: "\(paneName) · \(wsName)",
                    keywords: "review approve tool permission \(paneName) \(wsName)",
                    badge: "Approve",
                    badgeTone: "approve",
                    shortcut: "↩",
                    icon: "exclamationmark.triangle",
                    priority: 0,
                    kind: .review(workspace: w.key, paneKey: targetKey, approval: approval, title: toolTitle)
                ))
            }
        }

        // 2. Staged Chief dispatches awaiting founder approval
        for (idx, staged) in chiefStaged.enumerated() {
            items.append(MissionControlItem(
                id: "staged-\(staged.id)",
                section: .attention,
                title: "Staged for \(staged.targetName)",
                subtitle: "“\(clean(staged.text, limit: 68))” · \(staged.workspaceName)",
                keywords: "chief staged dispatch approve \(staged.targetName) \(staged.workspaceName) \(staged.reason)",
                badge: "Chief",
                badgeTone: "chief",
                shortcut: "↩",
                icon: "sparkles",
                priority: 10 + idx,
                kind: .stagedDispatch(
                    id: staged.id,
                    paneKey: staged.target,
                    workspaceName: staged.workspaceName,
                    targetName: staged.targetName,
                    text: staged.text,
                    reason: staged.reason
                )
            ))
        }

        // 3. All live panes across all workspaces
        var attentionOrder = 20
        var paneOrder = 0
        for (wsIdx, w) in layout.spaces.enumerated() {
            let wsName = workspaceDisplayName(w)
            let isCurrentSpace = w.key == current.key
            for (key, beacon) in layout.panesWithBeacons(in:w) {
                guard let pane = panes[key], !pane.closed else { continue }
                let beaconLabel = beacon?.label ?? ""
                let beaconHue = beacon?.hue ?? ""
                let paneTitle = clean(layout.names[key] ?? pane.name, limit: 54)
                let isCurrentPane = key == layout.active && mode == "terminal"
                let strip = pane.state.strip
                let needsAttention = strip == .approve || pane.state.unread
                let statusText = paneStatusLabel(pane)
                let tone = paneTone(pane)
                let model = pane.state.telemetry.model
                let shortCwd = pane.directory.replacingOccurrences(of: NSHomeDirectory(), with: "~")
                let subParts = [
                    wsName,
                    pane.state.adapter == .shell ? nil : (model.isEmpty ? pane.state.adapter.rawValue : model),
                    pane.branch.isEmpty ? nil : pane.branch,
                    shortCwd
                ].compactMap { $0 }
                let subtitle = subParts.joined(separator: " · ")
                let keywords = [
                    wsName, pane.state.adapter.rawValue, model, pane.branch,
                    shortCwd, beaconLabel, beaconHue, statusText,
                    pane.state.ports.map { ":\($0)" }.joined(separator: " ")
                ].filter { !$0.isEmpty }.joined(separator: " ")

                let kind = MissionControlKind.pane(
                    key: key,
                    workspaceKey: w.key,
                    workspaceName: wsName,
                    agent: pane.state.adapter.rawValue,
                    status: strip.rawValue,
                    unread: pane.state.unread,
                    isCurrent: isCurrentPane,
                    cwd: pane.directory,
                    branch: pane.branch,
                    model: model
                )

                if needsAttention {
                    let prio = (strip == .approve ? 20 : 40) + attentionOrder
                    attentionOrder += 1
                    items.append(MissionControlItem(
                        id: "attn-pane-\(key)",
                        section: .attention,
                        title: paneTitle,
                        subtitle: subtitle,
                        keywords: keywords + " unread attention",
                        badge: statusText,
                        badgeTone: tone,
                        beaconLabel: beaconLabel,
                        beaconHue: beaconHue,
                        priority: prio,
                        kind: kind
                    ))
                } else {
                    let prio: Int
                    if isCurrentPane { prio = 5 }
                    else if isCurrentSpace { prio = 10 + paneOrder }
                    else { prio = 100 + wsIdx * 20 + paneOrder }
                    paneOrder += 1
                    items.append(MissionControlItem(
                        id: "pane-\(key)",
                        section: .panes,
                        title: paneTitle,
                        subtitle: subtitle,
                        keywords: keywords,
                        badge: isCurrentPane ? "Active" : statusText,
                        badgeTone: isCurrentPane ? "chief" : tone,
                        beaconLabel: beaconLabel,
                        beaconHue: beaconHue,
                        priority: prio,
                        kind: kind
                    ))
                }
            }
        }

        // 4. Workspaces
        for (idx, w) in layout.spaces.enumerated() {
            let wsName = workspaceDisplayName(w)
            let isCurrentSpace = w.key == current.key
            let unreadCount = w.tree.all.reduce(0) { acc, key in
                guard let p = panes[key] else { return acc }
                return acc + ((p.state.unread || p.state.strip == .approve) ? 1 : 0)
            }
            let shortHome = w.home.replacingOccurrences(of: NSHomeDirectory(), with: "~")
            let countText = w.tree.all.count == 1 ? "1 pane" : "\(w.tree.all.count) panes"
            items.append(MissionControlItem(
                id: "ws-\(w.key)",
                section: .workspaces,
                title: wsName,
                subtitle: "\(countText) · \(shortHome)",
                keywords: "workspace folder \(wsName) \(shortHome)",
                badge: unreadCount > 0 ? "\(unreadCount) unread" : (isCurrentSpace ? "Current" : ""),
                badgeTone: unreadCount > 0 ? "approve" : (isCurrentSpace ? "chief" : "neutral"),
                shortcut: idx < 9 ? "⌘\(idx + 1)" : "",
                icon: w.pinned ? "pin.fill" : "folder",
                priority: isCurrentSpace ? 0 : (unreadCount > 0 ? 1 : 10 + idx),
                kind: .workspace(
                    key: w.key,
                    name: wsName,
                    home: w.home,
                    index: idx,
                    paneCount: w.tree.all.count,
                    unreadCount: unreadCount,
                    isCurrent: isCurrentSpace
                )
            ))
        }

        // 5. Actions & Inline 2-Step Flows
        let activeKey = layout.active
        let activePaneName = focused.map { clean(layout.names[activeKey] ?? $0.name, limit: 36) } ?? "Active Pane"
        let activeBeacon = layout.beacon(for: activeKey)

        let actions: [MissionControlItem] = [
            // Priority < 100 appear in zero-query triage
            MissionControlItem(
                id: "act-chief",
                section: .actions,
                title: "Chief Command Deck",
                subtitle: "Open Global Chief CLI (~) & Fleet Manifold",
                keywords: "chief coo deck command global",
                badge: chiefStaged.isEmpty ? "" : "\(chiefStaged.count) staged",
                badgeTone: chiefStaged.isEmpty ? "neutral" : "chief",
                shortcut: shortcutLabels["openChief"] ?? "",
                icon: "sparkles",
                priority: 10,
                kind: .action(command: "openChief", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-launch-agent",
                section: .actions,
                title: "Launch Agent in New Tab…",
                subtitle: "Start Antigravity, Codex, Claude, or Gemini CLI",
                keywords: "new agent launch agy codex claude gemini start tab",
                shortcut: "↩",
                icon: "plus.app",
                priority: 15,
                kind: .enterSubmode(.launchAgent)
            ),
            MissionControlItem(
                id: "act-set-beacon",
                section: .actions,
                title: "Set Pane Beacon…",
                subtitle: "Color & short label for \(activePaneName) pane group",
                keywords: "beacon color label tag dot identity hue pane",
                beaconLabel: activeBeacon?.label ?? "",
                beaconHue: activeBeacon?.hue ?? "",
                icon: "circle.fill",
                priority: 20,
                kind: .enterSubmode(.setBeacon(
                    paneKey: activeKey,
                    paneTitle: activePaneName,
                    currentLabel: activeBeacon?.label ?? "",
                    currentHue: activeBeacon?.hue ?? ""
                ))
            ),
            MissionControlItem(
                id: "act-manifold",
                section: .actions,
                title: "Workspace Manifold",
                subtitle: "Toggle full-width Fleet Briefing, Timeline, Panes & Memory",
                keywords: "manifold board overview memory timeline briefing",
                shortcut: shortcutLabels["board"] ?? "",
                icon: "square.stack.3d.up",
                priority: 25,
                kind: .action(command: "board", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-split-x",
                section: .actions,
                title: "Split Right",
                subtitle: "Split the current pane horizontally",
                keywords: "split right vertical pane",
                shortcut: shortcutLabels["x"] ?? "",
                icon: "rectangle.split.2x1",
                priority: 30,
                kind: .action(command: "x", target: activeKey, payload: [:])
            ),
            MissionControlItem(
                id: "act-split-y",
                section: .actions,
                title: "Split Down",
                subtitle: "Split the current pane vertically",
                keywords: "split down horizontal pane",
                shortcut: shortcutLabels["y"] ?? "",
                icon: "rectangle.split.1x2",
                priority: 35,
                kind: .action(command: "y", target: activeKey, payload: [:])
            ),
            MissionControlItem(
                id: "act-new-workspace",
                section: .actions,
                title: "New Workspace",
                subtitle: "Create a new workspace",
                keywords: "new workspace window",
                shortcut: shortcutLabels["workspace"] ?? "",
                icon: "folder.badge.plus",
                priority: 40,
                kind: .action(command: "workspace", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-auto-beacons",
                section: .actions,
                title: "Auto-Color Pane Beacons",
                subtitle: "Assign distinct colors to split pane groups in \(workspaceDisplayName(current))",
                keywords: "auto color beacons palette hues assign",
                icon: "paintpalette",
                priority: 45,
                kind: .action(command: "autoBeacons", target: current.key, payload: [:])
            ),

            // Extended searchable actions (priority >= 100)
            MissionControlItem(
                id: "act-new-tab",
                section: .actions,
                title: "New Tab in Pane",
                subtitle: "Add a terminal tab to the active pane group",
                keywords: "tab new terminal pane",
                shortcut: shortcutLabels["tab"] ?? "",
                icon: "plus.rectangle.on.rectangle",
                priority: 105,
                kind: .action(command: "tab", target: activeKey, payload: [:])
            ),
            MissionControlItem(
                id: "act-next-unread",
                section: .actions,
                title: "Next Unread Terminal",
                subtitle: "Jump to the next pane needing input or with new output",
                keywords: "next unread attention alert jump",
                shortcut: shortcutLabels["nextAttention"] ?? "",
                icon: "bell.badge",
                priority: 110,
                kind: .action(command: "nextAttention", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-zoom",
                section: .actions,
                title: zoomed ? "Unzoom Pane" : "Zoom Pane",
                subtitle: "Focus the active split full-frame",
                keywords: "zoom focus maximize expand compress pane",
                shortcut: shortcutLabels["zoom"] ?? "",
                icon: zoomed ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
                priority: 115,
                kind: .action(command: "zoom", target: activeKey, payload: [:])
            ),
            MissionControlItem(
                id: "act-sidebar",
                section: .actions,
                title: sidebarVisible ? "Hide Sidebar" : "Show Sidebar",
                subtitle: "Toggle the left workspace rail",
                keywords: "sidebar rail toggle hide show",
                shortcut: shortcutLabels["sidebar"] ?? "",
                icon: "sidebar.left",
                priority: 120,
                kind: .action(command: "sidebar", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-find",
                section: .actions,
                title: "Find in Terminal",
                subtitle: "Search scrollback in the active terminal",
                keywords: "find search terminal scrollback",
                shortcut: shortcutLabels["find"] ?? "",
                icon: "text.magnifyingglass",
                priority: 125,
                kind: .action(command: "find", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-clear",
                section: .actions,
                title: "Clear Screen",
                subtitle: "Clear the active terminal viewport",
                keywords: "clear screen scrollback terminal",
                shortcut: shortcutLabels["clear"] ?? "",
                icon: "eraser",
                priority: 130,
                kind: .action(command: "clear", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-rename",
                section: .actions,
                title: "Rename Terminal…",
                subtitle: "Set a custom title for \(activePaneName)",
                keywords: "rename title terminal tab pane",
                shortcut: shortcutLabels["rename"] ?? "",
                icon: "pencil",
                priority: 135,
                kind: .action(command: "rename", target: activeKey, payload: [:])
            ),
            MissionControlItem(
                id: "act-rename-workspace",
                section: .actions,
                title: "Rename Workspace…",
                subtitle: "Rename “\(current.name.isEmpty ? "Workspace" : current.name)”",
                keywords: "rename workspace project group",
                shortcut: shortcutLabels["workspaceName"] ?? "",
                icon: "pencil",
                priority: 136,
                kind: .action(command: "workspaceName", target: current.key, payload: [:])
            ),
            MissionControlItem(
                id: "act-open-folder",
                section: .actions,
                title: "Open Folder…",
                subtitle: "Open a directory as a new workspace",
                keywords: "open folder directory project workspace",
                shortcut: shortcutLabels["open"] ?? "",
                icon: "folder",
                priority: 140,
                kind: .action(command: "open", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-restore",
                section: .actions,
                title: "Undo Close Terminal",
                subtitle: "Reopen the most recently closed terminal",
                keywords: "undo reopen restore closed terminal tab",
                shortcut: shortcutLabels["restore"] ?? "",
                icon: "arrow.uturn.backward",
                priority: 145,
                kind: .action(command: "restore", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-close",
                section: .actions,
                title: "Close Terminal",
                subtitle: "Close \(activePaneName)",
                keywords: "close terminal pane kill",
                shortcut: shortcutLabels["close"] ?? "",
                icon: "xmark",
                priority: 150,
                kind: .action(command: "close", target: activeKey, payload: [:])
            ),
            MissionControlItem(
                id: "act-chief-restart",
                section: .actions,
                title: "Restart Chief Session",
                subtitle: "Start a fresh \(layout.resolvedChiefCli) Chief CLI process in ~",
                keywords: "restart chief cli reset",
                icon: "arrow.clockwise",
                priority: 155,
                kind: .action(command: "chiefRestart", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-settings",
                section: .actions,
                title: "Settings",
                subtitle: "Configure theme, completion color, Relay & Chief",
                keywords: "settings preferences config",
                shortcut: shortcutLabels["settings"] ?? "",
                icon: "gearshape",
                priority: 160,
                kind: .action(command: "settings", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-theme-luminance",
                section: .actions,
                title: "Theme: Warm Luminance",
                subtitle: "Switch appearance to Warm Dark Trench",
                keywords: "theme warm luminance dark trench",
                badge: layout.theme == "luminance" ? "Active" : "",
                badgeTone: layout.theme == "luminance" ? "chief" : "neutral",
                icon: "paintbrush",
                priority: 170,
                kind: .action(command: "theme", target: "", payload: ["text": "luminance"])
            ),
            MissionControlItem(
                id: "act-theme-stone",
                section: .actions,
                title: "Theme: Stone",
                subtitle: "Switch appearance to cool slate Stone",
                keywords: "theme stone slate cool",
                badge: layout.theme == "stone" ? "Active" : "",
                badgeTone: layout.theme == "stone" ? "chief" : "neutral",
                icon: "paintbrush",
                priority: 171,
                kind: .action(command: "theme", target: "", payload: ["text": "stone"])
            ),
            MissionControlItem(
                id: "act-theme-sage",
                section: .actions,
                title: "Theme: Sage",
                subtitle: "Switch appearance to muted green Sage",
                keywords: "theme sage green",
                badge: layout.theme == "sage" ? "Active" : "",
                badgeTone: layout.theme == "sage" ? "chief" : "neutral",
                icon: "paintbrush",
                priority: 172,
                kind: .action(command: "theme", target: "", payload: ["text": "sage"])
            ),
            MissionControlItem(
                id: "act-reload-ui",
                section: .actions,
                title: "Reload Interface",
                subtitle: "Reload the WebKit chrome without ending terminals",
                keywords: "reload refresh ui webkit",
                shortcut: shortcutLabels["reload"] ?? "",
                icon: "arrow.triangle.2.circlepath",
                priority: 180,
                kind: .action(command: "reload", target: "", payload: [:])
            ),
            MissionControlItem(
                id: "act-restart-core",
                section: .actions,
                title: "Restart Controller",
                subtitle: "Restart the background memory & bus controller",
                keywords: "restart controller supervisor core",
                icon: "bolt.horizontal.circle",
                priority: 185,
                kind: .action(command: "restart", target: "", payload: [:])
            )
        ]

        items.append(contentsOf: actions)
        return items
    }

    private func workspaceDisplayName(_ w: Workspace) -> String {
        if !w.name.isEmpty { return clean(w.name, limit: 48) }
        let last = (w.home as NSString).lastPathComponent
        return last.isEmpty ? w.home : last
    }

    private func paneStatusLabel(_ pane: Pane) -> String {
        switch pane.state.strip {
        case .approve: return "Needs input"
        case .swarm:   return "Swarm"
        case .running: return "Working"
        case .done:    return "Done"
        case .ready:   return "Ready"
        case .serving: return "Serving"
        case .shell:   return "Shell"
        case .unknown: return ""
        }
    }

    private func paneTone(_ pane: Pane) -> String {
        return pane.state.strip.rawValue
    }
}
