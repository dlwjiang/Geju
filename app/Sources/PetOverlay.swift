import AppKit
import CoreGraphics
import ImageIO

extension PetCursor {
    fileprivate static let pointers: [PetCursor: NSCursor] = Dictionary(uniqueKeysWithValues: allCases.map { toy in
        let size = NSSize(width: side, height: side)
        let image = NSImage(size: size, flipped: true) { _ in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            ctx.setShouldAntialias(false)
            toy.paint { x, y, rgb, alpha in
                ctx.setFillColor(NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                                         blue: CGFloat(rgb & 255) / 255, alpha: alpha).cgColor)
                ctx.fill(CGRect(x: x, y: y, width: 1, height: 1))
            }
            return true
        }
        return (toy, NSCursor(image: image, hotSpot: NSPoint(x: center, y: center)))
    })
}

/// Native transparent AppKit overlay that renders workspace pixel-art pets
/// above GhosttyNSView terminals without ever intercepting clicks or focus.
final class PetOverlay: NSView {
    private struct LoadedAssets {
        let manifest: PetSpriteManifest
        let frames: [PetBreed: [CGImage?]]
    }

    private let simulation = PetSimulation()
    private weak var hoveredTerminal: GhosttyNSView?
    private var pointerLocation: NSPoint?
    private let assets: LoadedAssets?
    private var timer: Timer?
    private var lastTick: CFTimeInterval = 0
    private var enabled = true
    private var suppressed = false
    private var occluded = false

    private let zzzAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: 10, weight: .bold),
        .foregroundColor: NSColor(srgbRed: 0.788, green: 0.843, blue: 0.937, alpha: 1)
    ]

    override var isFlipped: Bool { true }
    override var isOpaque: Bool { false }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    init(resources: URL) {
        assets = Self.loadAssets(in: resources)
        super.init(frame: .zero)
        setAccessibilityElement(false)
        wantsLayer = true
        layer?.masksToBounds = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        // Child views have their own tracking areas. Crossing one of those
        // boundaries inside a terminal should not end the pet's visit.
        addTrackingArea(NSTrackingArea(rect: .zero, options: [
            .inVisibleRect, .activeInKeyWindow, .mouseEnteredAndExited, .enabledDuringMouseDrag
        ], owner: self, userInfo: nil))
    }

    required init?(coder: NSCoder) { nil }

    deinit {
        stopTimer()
    }

    // MARK: - Public Controls

    func setEnabled(_ on: Bool) {
        guard enabled != on else { return }
        enabled = on
        syncVisibilityAndTimer()
    }

    func setSuppressed(_ hide: Bool) {
        guard suppressed != hide else { return }
        suppressed = hide
        syncVisibilityAndTimer()
    }

    func setOccluded(_ isOccluded: Bool) {
        guard occluded != isOccluded else { return }
        occluded = isOccluded
        syncVisibilityAndTimer()
    }

    func retainWorkspaces(_ keys: Set<String>) {
        simulation.retainWorkspaces(keys)
    }

    override func resetCursorRects() {
        guard let cursor = (window as? WorkspaceWindow)?.petCursor else { return }
        addCursorRect(bounds, cursor: cursor)
    }

    func pointerMoved(windowPoint: NSPoint) {
        guard enabled, !suppressed, !occluded, !isHidden else { return }
        guard NSEvent.pressedMouseButtons == 0 else {
            pointerLeft()
            return
        }
        let point = convert(windowPoint, from: nil)
        if let terminal = (window as? WorkspaceWindow)?.terminal(at: windowPoint) {
            let previous = hoveredTerminal
            if terminal !== previous {
                hoveredTerminal = terminal
            }
            pointerLocation = windowPoint
            simulation.pointerMoved(to: point)
            syncCursor()
            if previous !== terminal { previous?.petCursor = nil }
        } else if simulation.isInPaneGap(point) {
            let previous = hoveredTerminal
            hoveredTerminal = nil
            pointerLocation = windowPoint
            simulation.pointerMoved(to: point)
            syncCursor()
            previous?.petCursor = nil
        } else {
            pointerLeft()
        }
    }

    func pointerLeft() {
        pointerLocation = nil
        let previous = hoveredTerminal
        hoveredTerminal = nil
        simulation.pointerLeft()
        previous?.petCursor = nil
        (window as? WorkspaceWindow)?.setPetCursor(nil)
    }

    private func syncCursor() {
        let cursor = simulation.playCursor.flatMap { PetCursor.pointers[$0] }
        (window as? WorkspaceWindow)?.setPetCursor(cursor)
        hoveredTerminal?.petCursor = cursor
    }

    override func mouseEntered(with event: NSEvent) {
        pointerMoved(windowPoint: event.locationInWindow)
    }

    override func mouseExited(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        if !bounds.contains(point) { pointerLeft() }
    }

    func updateLayout(
        workspaceKey: String,
        in bounds: NSRect,
        panes: [PetPaneInput],
        dividers: [PetDividerInput]
    ) {
        if workspaceKey != simulation.currentWorkspaceKey { pointerLeft() }
        if frame != bounds { frame = bounds }
        simulation.updateLayout(
            workspaceKey: workspaceKey,
            stageSize: bounds.size,
            panes: panes,
            dividers: dividers,
            now: CGFloat(CACurrentMediaTime())
        )
        syncVisibilityAndTimer()
        if let pointerLocation { pointerMoved(windowPoint: pointerLocation) }
        if !isHidden { needsDisplay = true }
    }

    func shutdown() {
        pointerLeft()
        stopTimer()
    }

    // MARK: - Timer & Visibility

    private var shouldRender: Bool {
        enabled && !suppressed && !occluded && assets != nil && simulation.needsFrames
    }

    private func syncVisibilityAndTimer() {
        let active = shouldRender
        isHidden = !active
        if active {
            startTimer()
            needsDisplay = true
        } else {
            pointerLeft()
            stopTimer()
        }
    }

    private func startTimer() {
        guard timer == nil else { return }
        lastTick = CACurrentMediaTime()
        let t = Timer(timeInterval: PetSimulation.tickInterval, repeats: true) { [weak self] _ in
            self?.tick()
        }
        t.tolerance = 0.004
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    private func stopTimer() {
        timer?.invalidate()
        timer = nil
    }

    private func tick() {
        guard shouldRender else {
            syncVisibilityAndTimer()
            return
        }
        let now = CACurrentMediaTime()
        let dt = CGFloat(min(0.05, max(0.001, now - lastTick)))
        lastTick = now
        simulation.step(dt: dt)
        syncCursor()
        needsDisplay = true
    }

    // MARK: - Drawing

    override func draw(_ dirtyRect: NSRect) {
        guard shouldRender, let assets, let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.saveGState()
        ctx.interpolationQuality = .none
        ctx.setShouldAntialias(false)

        simulation.draw(on: OverlayCanvas(context: ctx, assets: assets, zzzAttrs: zzzAttrs), using: assets.manifest)
        ctx.restoreGState()
    }

    private struct OverlayCanvas: PetCanvas {
        let context: CGContext
        let assets: LoadedAssets
        let zzzAttrs: [NSAttributedString.Key: Any]

        func fill(_ rect: CGRect, color: PetColor, alpha: CGFloat) {
            context.setFillColor(NSColor(srgbRed: color.r, green: color.g, blue: color.b, alpha: alpha).cgColor)
            context.fill(rect)
        }

        func sleepMark(large: Bool, x: CGFloat, y: CGFloat, alpha: CGFloat) {
            context.saveGState()
            context.setAlpha(alpha)
            NSAttributedString(string: large ? "Z" : "z", attributes: zzzAttrs).draw(at: NSPoint(x: x, y: y))
            context.restoreGState()
        }

        func sprite(_ breed: PetBreed, frame: Int, rect: CGRect, flipped: Bool, clip: CGRect?) {
            guard let sheet = assets.frames[breed], let image = sheet[frame] else { return }
            context.saveGState()
            if let clip { context.clip(to: clip) }
            // The overlay's flipped NSView requires an extra vertical flip for CGImage.
            context.translateBy(x: flipped ? rect.maxX : rect.minX, y: rect.maxY)
            context.scaleBy(x: flipped ? -1 : 1, y: -1)
            context.draw(image, in: CGRect(origin: .zero, size: rect.size))
            context.restoreGState()
        }
    }

    // MARK: - Asset Loading

    private static func petsDirectory(in resources: URL) -> URL? {
        let bundled = resources.appendingPathComponent("pets", isDirectory: true)
        if FileManager.default.fileExists(atPath: bundled.appendingPathComponent("manifest.json").path) {
            return bundled
        }
        if let devPath = Bundle.main.object(forInfoDictionaryKey: "GejuDevelopmentPath") as? String {
            let fallback = URL(fileURLWithPath: devPath).appendingPathComponent("app/Resources/pets", isDirectory: true)
            if FileManager.default.fileExists(atPath: fallback.appendingPathComponent("manifest.json").path) {
                return fallback
            }
        }
        return nil
    }

    private static func loadAssets(in resources: URL) -> LoadedAssets? {
        guard let dir = petsDirectory(in: resources),
              let data = try? Data(contentsOf: dir.appendingPathComponent("manifest.json")),
              let manifest = try? JSONDecoder().decode(PetSpriteManifest.self, from: data),
              manifest.cellWidth > 0, manifest.cellHeight > 0 else {
            return nil
        }

        let cw = manifest.cellWidth
        let ch = manifest.cellHeight
        var framesByBreed: [PetBreed: [CGImage?]] = [:]
        for breed in PetBreed.allCases {
            guard let entry = manifest.breeds[breed.rawValue] else { continue }
            let pngURL = dir.appendingPathComponent(entry.file)
            guard let src = CGImageSourceCreateWithURL(pngURL as CFURL, nil),
                  let fullCG = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
                continue
            }

            framesByBreed[breed] = entry.frames.indices.map { idx in
                fullCG.cropping(to: CGRect(x: idx * cw, y: 0, width: cw, height: ch))
            }
        }

        guard !framesByBreed.isEmpty else { return nil }
        return LoadedAssets(manifest: manifest, frames: framesByBreed)
    }
}
