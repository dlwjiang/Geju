import AppKit
import QuartzCore

/// Floating Dark Trench inspection card rendered natively in StageView so it
/// sits cleanly above GhosttyNSView without stealing pointer or keyboard input.
final class StatusTooltipView: NSView {
    private final class FlippedCardView: NSView {
        override var isFlipped: Bool { true }
    }
    private let card = FlippedCardView()
    private let prismClip = CALayer()
    private let prismTrack = CAGradientLayer()
    private var showPrism = false
    private var anchorRect: NSRect = .zero
    private var eventMonitor: Any?

    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    required init?(coder: NSCoder) { nil }

    override init(frame: NSRect) {
        super.init(frame: frame)
        setAccessibilityElement(false)
        wantsLayer = true
        isHidden = true
        layer?.masksToBounds = false
        layer?.shadowColor = NSColor.black.cgColor
        layer?.shadowOpacity = 0.56
        layer?.shadowRadius = 14
        layer?.shadowOffset = CGSize(width: 0, height: -4)

        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(srgbRed: 27/255, green: 26/255, blue: 24/255, alpha: 0.97).cgColor
        card.layer?.cornerRadius = 9
        card.layer?.borderWidth = 1
        card.layer?.borderColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.12).cgColor
        card.layer?.masksToBounds = true
        addSubview(card)

        prismClip.masksToBounds = true
        prismClip.isHidden = true
        prismTrack.startPoint = CGPoint(x: 0, y: 0.5)
        prismTrack.endPoint = CGPoint(x: 1, y: 0.5)
        let opal: [NSColor] = [
            Self.color("#d49080"), Self.color("#e0c078"), Self.color("#6ed0ae"),
            Self.color("#7cb4f4"), Self.color("#b89cf8"), Self.color("#e098b8"),
            Self.color("#d49080"), Self.color("#e0c078"), Self.color("#6ed0ae"),
            Self.color("#7cb4f4"), Self.color("#b89cf8"), Self.color("#e098b8"),
            Self.color("#d49080")
        ]
        prismTrack.colors = opal.map(\.cgColor)
        prismClip.addSublayer(prismTrack)
        card.layer?.addSublayer(prismClip)

        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(motionChanged),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil
        )
    }

    deinit {
        if let m = eventMonitor { NSEvent.removeMonitor(m); eventMonitor = nil }
        NSWorkspace.shared.notificationCenter.removeObserver(self)
    }

    @objc private func motionChanged() {
        updatePrismAnimation()
    }

    private func installMonitor() {
        guard eventMonitor == nil else { return }
        eventMonitor = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDown, .rightMouseDown, .scrollWheel, .keyDown]) { [weak self] event in
            guard let self, !self.isHidden else { return event }
            if event.type != .mouseMoved {
                self.dismiss()
                return event
            }
            if let sv = self.superview, event.window === self.window {
                let pt = sv.convert(event.locationInWindow, from: nil)
                if !self.anchorRect.insetBy(dx: -3, dy: -3).contains(pt) {
                    self.dismiss()
                }
            }
            return event
        }
    }

    func dismiss() {
        if let m = eventMonitor { NSEvent.removeMonitor(m); eventMonitor = nil }
        guard !isHidden else { return }
        prismTrack.removeAllAnimations()
        showPrism = false
        anchorRect = .zero
        isHidden = true
    }

    func show(_ body: JSON, in bounds: NSRect) {
        guard let x = num(body["x"]), let y = num(body["y"]),
              let w = num(body["w"]), let h = num(body["h"]),
              bounds.width > 60, bounds.height > 60,
              let title = body["title"] as? String, !title.isEmpty else {
            dismiss()
            return
        }

        // Authoritative native pointer check: WebKit can miss mouseleave when the cursor
        // crosses directly into a sibling GhosttyNSView, causing stale telemetry ticks to
        // re-send tooltip payloads. Never display unless the real pointer is inside anchorRect.
        let candidateAnchor = NSRect(x: x, y: y, width: w, height: h)
        if let win = window, let sv = superview {
            guard NSApp.isActive, win.isKeyWindow else {
                dismiss()
                return
            }
            let mouseInStage = sv.convert(win.mouseLocationOutsideOfEventStream, from: nil)
            if !candidateAnchor.insetBy(dx: -4, dy: -4).contains(mouseInStage) {
                dismiss()
                return
            }
        }

        let glyph = cleanText(body["glyph"] as? String ?? "", limit: 4)
        let cleanTitle = cleanText(title, limit: 64)
        let badge = cleanText(body["badge"] as? String ?? "", limit: 32)
        let accent = (body["accent"] as? String).flatMap(Self.optionalColor)
            ?? NSColor(srgbRed: 226/255, green: 185/255, blue: 138/255, alpha: 1)
        let prism = body["prism"] as? Bool == true
        let bodyText = cleanText(body["body"] as? String ?? "", limit: 320)
        let bodyMono = body["bodyMono"] as? Bool == true
        let side = body["side"] as? String ?? ""
        let foot = cleanText(body["foot"] as? String ?? "", limit: 160)
        let barPct = (body["barPct"] as? NSNumber).flatMap { n -> Double? in
            if CFGetTypeID(n) == CFBooleanGetTypeID() { return nil }
            let v = n.doubleValue
            return v.isFinite ? min(100, max(0, v)) : nil
        }
        let barColor = (body["barColor"] as? String).flatMap(Self.optionalColor) ?? accent

        let rawRows = (body["rows"] as? [JSON] ?? []).prefix(10)
        let rows: [(String, String, NSColor)] = rawRows.compactMap { row in
            let l = cleanText(row["label"] as? String ?? "", limit: 40)
            let v = cleanText(row["value"] as? String ?? "", limit: 72)
            guard !l.isEmpty || !v.isEmpty else { return nil }
            let c = (row["color"] as? String).flatMap(Self.optionalColor)
                ?? NSColor(srgbRed: 230/255, green: 227/255, blue: 220/255, alpha: 1)
            return (l, v, c)
        }

        card.subviews.forEach { $0.removeFromSuperview() }

        let padX: CGFloat = 12
        let preferredMaxW: CGFloat = (!bodyMono && bodyText.count > 110) ? 316 : 286
        let cardW = min(max(244, min(preferredMaxW, bounds.width - 20)), max(180, bounds.width - 20))
        let innerW = cardW - padX * 2
        var curY: CGFloat = prism ? 12 : 10

        // Header row: optional glyph + title + right badge
        let headerH: CGFloat = 17
        var titleX = padX
        if !glyph.isEmpty {
            let gLabel = makeLabel(glyph, font: .systemFont(ofSize: 11.5, weight: .semibold), color: accent)
            gLabel.sizeToFit()
            gLabel.frame = NSRect(x: padX, y: curY + 0.5, width: ceil(gLabel.frame.width), height: headerH)
            card.addSubview(gLabel)
            titleX += ceil(gLabel.frame.width) + 5
        }

        var badgeW: CGFloat = 0
        if !badge.isEmpty {
            let badgeColor = prism ? Self.color("#e0c078") : accent
            let bLabel = makeLabel(badge, font: .monospacedDigitSystemFont(ofSize: 11, weight: .medium), color: badgeColor)
            bLabel.alignment = .right
            bLabel.sizeToFit()
            badgeW = min(ceil(bLabel.frame.width) + 10, innerW * 0.48)
            let bView = NSView(frame: NSRect(x: cardW - padX - badgeW, y: curY + 0.5, width: badgeW, height: 16))
            bView.wantsLayer = true
            bView.layer?.cornerRadius = 4
            bView.layer?.backgroundColor = badgeColor.withAlphaComponent(0.14).cgColor
            bLabel.frame = NSRect(x: 5, y: 1.5, width: badgeW - 10, height: 13)
            bView.addSubview(bLabel)
            card.addSubview(bView)
            badgeW += 6
        }

        let tLabel = makeLabel(
            cleanTitle,
            font: .systemFont(ofSize: 11.5, weight: .semibold),
            color: NSColor(srgbRed: 243/255, green: 241/255, blue: 235/255, alpha: 1)
        )
        tLabel.lineBreakMode = .byTruncatingTail
        tLabel.frame = NSRect(x: titleX, y: curY, width: max(40, cardW - padX - titleX - badgeW), height: headerH)
        card.addSubview(tLabel)
        curY += headerH + 8

        // Optional meter bar
        if let pct = barPct {
            let track = NSView(frame: NSRect(x: padX, y: curY, width: innerW, height: 3.5))
            track.wantsLayer = true
            track.layer?.cornerRadius = 1.75
            track.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.09).cgColor
            let fillW = max(pct > 0 ? 3 : 0, innerW * CGFloat(pct / 100.0))
            let fill = NSView(frame: NSRect(x: 0, y: 0, width: fillW, height: 3.5))
            fill.wantsLayer = true
            fill.layer?.cornerRadius = 1.75
            fill.layer?.backgroundColor = barColor.cgColor
            track.addSubview(fill)
            card.addSubview(track)
            curY += 10.5
        }

        // Optional body preview text (e.g., prompt snippet on scrub rail hover or full path)
        if !bodyText.isEmpty {
            let bLabel = NSTextField(wrappingLabelWithString: bodyText)
            bLabel.font = bodyMono ? .monospacedSystemFont(ofSize: 11, weight: .regular) : .systemFont(ofSize: 11, weight: .regular)
            bLabel.textColor = NSColor(srgbRed: 232/255, green: 229/255, blue: 222/255, alpha: 1)
            bLabel.backgroundColor = .clear
            bLabel.isBezeled = false
            bLabel.isEditable = false
            bLabel.isSelectable = false
            bLabel.maximumNumberOfLines = 6
            bLabel.lineBreakMode = bodyMono ? .byCharWrapping : .byWordWrapping
            let fit = bLabel.sizeThatFits(NSSize(width: innerW, height: 140))
            let bh = ceil(min(110, max(14, fit.height)))
            bLabel.frame = NSRect(x: padX, y: curY, width: innerW, height: bh)
            card.addSubview(bLabel)
            curY += bh + (rows.isEmpty ? 6 : 8)
        }

        // Key-value rows
        let labelColor = NSColor(srgbRed: 156/255, green: 151/255, blue: 144/255, alpha: 1)
        let labelFont = NSFont.systemFont(ofSize: 11, weight: .regular)
        let valFont = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        for (idx, row) in rows.enumerated() {
            let lField = makeLabel(row.0, font: labelFont, color: labelColor)
            lField.sizeToFit()
            let lw = min(ceil(lField.frame.width), innerW * 0.48)
            lField.frame = NSRect(x: padX, y: curY, width: lw, height: 15)

            let vField = makeLabel(row.1, font: valFont, color: row.2)
            vField.alignment = .right
            vField.lineBreakMode = .byTruncatingMiddle
            vField.frame = NSRect(x: padX + lw + 8, y: curY, width: max(30, innerW - lw - 8), height: 15)

            card.addSubview(lField)
            card.addSubview(vField)
            curY += idx == rows.count - 1 ? 17 : 18
        }

        // Optional footer note
        if !foot.isEmpty {
            curY += 3
            let sep = NSView(frame: NSRect(x: padX, y: curY, width: innerW, height: 1))
            sep.wantsLayer = true
            sep.layer?.backgroundColor = NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.07).cgColor
            card.addSubview(sep)
            curY += 7

            let fLabel = NSTextField(wrappingLabelWithString: foot)
            fLabel.font = .systemFont(ofSize: 11, weight: .regular)
            fLabel.textColor = NSColor(srgbRed: 139/255, green: 135/255, blue: 129/255, alpha: 1)
            fLabel.backgroundColor = .clear
            fLabel.isBezeled = false
            fLabel.isEditable = false
            fLabel.isSelectable = false
            fLabel.maximumNumberOfLines = 3
            let fit = fLabel.sizeThatFits(NSSize(width: innerW, height: 60))
            let fh = ceil(min(44, max(13, fit.height)))
            fLabel.frame = NSRect(x: padX, y: curY, width: innerW, height: fh)
            card.addSubview(fLabel)
            curY += fh + 9
        } else {
            curY += 4
        }

        let cardH = curY
        let margin: CGFloat = 10
        let clampedX: CGFloat
        let clampedY: CGFloat
        if side == "left" {
            let leftX = CGFloat(x) - cardW - 8
            if leftX >= margin {
                clampedX = leftX
            } else {
                clampedX = min(max(margin, CGFloat(x) + CGFloat(w) + 8), max(margin, bounds.width - cardW - margin))
            }
            let idealY = CGFloat(y) + CGFloat(h) / 2 - cardH / 2
            clampedY = min(max(margin, idealY), max(margin, bounds.height - cardH - margin))
        } else if side == "below" {
            let idealX = CGFloat(x) + CGFloat(w) / 2 - cardW / 2
            clampedX = min(max(margin, idealX), max(margin, bounds.width - cardW - margin))
            let belowY = CGFloat(y) + CGFloat(h) + 7
            clampedY = belowY + cardH + margin <= bounds.height ? belowY : max(margin, CGFloat(y) - cardH - 7)
        } else {
            let idealX = CGFloat(x) + CGFloat(w) / 2 - cardW / 2
            clampedX = min(max(margin, idealX), max(margin, bounds.width - cardW - margin))
            let aboveY = CGFloat(y) - cardH - 7
            clampedY = aboveY >= margin ? aboveY : min(bounds.height - cardH - margin, CGFloat(y) + CGFloat(h) + 7)
        }

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        frame = NSRect(x: floor(clampedX), y: floor(clampedY), width: ceil(cardW), height: ceil(cardH))
        card.frame = self.bounds
        showPrism = prism
        prismClip.isHidden = !prism
        prismClip.frame = CGRect(x: 0, y: 0, width: card.bounds.width, height: 2)
        prismTrack.frame = CGRect(x: 0, y: 0, width: card.bounds.width * 2, height: 2)
        card.layer?.borderColor = prism
            ? NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.16).cgColor
            : NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.12).cgColor
        // Ensure prismClip stays above card subviews' layers
        prismClip.zPosition = 10
        CATransaction.commit()

        let wasHidden = isHidden
        anchorRect = NSRect(x: x, y: y, width: w, height: h)
        isHidden = false
        installMonitor()
        updatePrismAnimation()
        if wasHidden && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            layer?.removeAnimation(forKey: "fadeIn")
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0.0
            fade.toValue = 1.0
            fade.duration = 0.11
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer?.add(fade, forKey: "fadeIn")
        }
    }

    private func updatePrismAnimation() {
        prismTrack.removeAnimation(forKey: "opalFlow")
        guard showPrism, !isHidden, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
        let w = card.bounds.width
        guard w > 0 else { return }
        let anim = CABasicAnimation(keyPath: "position.x")
        anim.fromValue = w
        anim.toValue = 0
        anim.duration = 5.5
        anim.repeatCount = .infinity
        anim.timingFunction = CAMediaTimingFunction(name: .linear)
        prismTrack.add(anim, forKey: "opalFlow")
    }

    private func makeLabel(_ text: String, font: NSFont, color: NSColor) -> NSTextField {
        let field = NSTextField(labelWithString: text)
        field.font = font
        field.textColor = color
        field.backgroundColor = .clear
        field.isBezeled = false
        field.isEditable = false
        field.isSelectable = false
        field.usesSingleLineMode = true
        return field
    }

    private func num(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    private func cleanText(_ value: String, limit: Int) -> String {
        let stripped = value.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        return stripped.count <= limit ? stripped : String(stripped.prefix(limit - 1)) + "…"
    }

    private static func optionalColor(_ hex: String) -> NSColor? {
        let s = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        guard s.count == 6, let rgb = UInt32(s, radix: 16) else { return nil }
        return NSColor(
            srgbRed: CGFloat((rgb >> 16) & 255) / 255,
            green: CGFloat((rgb >> 8) & 255) / 255,
            blue: CGFloat(rgb & 255) / 255,
            alpha: 1
        )
    }

    private static func color(_ hex: String) -> NSColor {
        optionalColor(hex) ?? .white
    }
}
