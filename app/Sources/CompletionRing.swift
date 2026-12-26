import AppKit
import QuartzCore

/// A transient pair of comets over a static, masked gradient. The terminal
/// stays the sole input target and there is no frame callback or idle timer.
final class CompletionRing: NSView {
    let color:CompletionColor
    private let glow = CAGradientLayer()
    private let rim = CAShapeLayer()
    private weak var trails: CALayer?
    private let inks: [NSColor]
    private static let duration: CFTimeInterval = 1.2
    override var isFlipped: Bool { true }
    override func hitTest(_ point:NSPoint) -> NSView? { nil }
    required init?(coder:NSCoder) { nil }

    init(frame:NSRect, color:CompletionColor) {
        self.color = color
        inks = [color.start, color.end].map(Self.ink)
        super.init(frame:frame)
        setAccessibilityElement(false)
        wantsLayer = true
        layer?.masksToBounds = true
        glow.colors = inks.map { $0.cgColor }
        glow.startPoint = .zero
        glow.endPoint = CGPoint(x:1,y:1)
        rim.strokeColor = NSColor.white.cgColor
        rim.fillColor = nil
        rim.lineWidth = 2
        rim.shadowColor = NSColor.white.cgColor
        rim.shadowRadius = 3.5
        rim.shadowOffset = .zero
        rim.shadowOpacity = 0.95
        glow.mask = rim
        layer?.addSublayer(glow)
        fit(frame)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector:#selector(motionChanged),
            name:NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object:nil)
    }

    deinit { NSWorkspace.shared.notificationCenter.removeObserver(self) }

    private static func ink(_ hex:String) -> NSColor {
        let rgb = UInt32(hex.dropFirst(), radix:16) ?? 0
        // A little white keeps the luminous edge visible on dark terminals,
        // even for a custom color that's nearly black. Match the preview.
        func component(_ shift:Int) -> CGFloat { 0.16 + 0.84 * CGFloat((rgb >> shift) & 255) / 255 }
        return NSColor(srgbRed:component(16),green:component(8),blue:component(0),alpha:1)
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        let scale = window?.backingScaleFactor ?? 2
        rim.contentsScale = scale
        trails?.sublayers?.forEach { $0.contentsScale = scale }
    }

    func fit(_ rect:NSRect) {
        if frame != rect { frame = rect }
        guard glow.frame != bounds else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        glow.frame = bounds
        rim.frame = bounds
        rim.contentsScale = window?.backingScaleFactor ?? 2
        // Start at the top-left tangent, like the rounded SVG rectangle in
        // Settings. Core Graphics' built-in rounded path starts mid-right.
        let r = bounds.insetBy(dx:3,dy:3)
        let radius = max(0,min(5,r.width/2,r.height/2))
        let corners = [CGPoint(x:r.maxX,y:r.minY), CGPoint(x:r.maxX,y:r.maxY),
                       CGPoint(x:r.minX,y:r.maxY), CGPoint(x:r.minX,y:r.minY)]
        let edge = CGMutablePath()
        edge.move(to:CGPoint(x:r.minX+radius,y:r.minY))
        for i in corners.indices {
            edge.addArc(tangent1End:corners[i],tangent2End:corners[(i+1)%4],radius:radius)
        }
        edge.closeSubpath()
        rim.path = edge
        rim.shadowPath = edge.copy(strokingWithWidth:3,lineCap:.round,lineJoin:.round,miterLimit:1)
        if let trails { position(trails, on:edge) }
    }

    // Two laps form one continuous track. Each head travels exactly half of
    // that track. Normalized stroke positions survive a live split resize.
    private func position(_ tracks:CALayer, on edge:CGPath) {
        let path = CGMutablePath()
        path.addPath(edge)
        path.addPath(edge)
        tracks.frame = bounds
        for case let segment as CAShapeLayer in tracks.sublayers ?? [] {
            segment.frame = bounds
            segment.path = path
        }
    }

    @objc private func motionChanged() {
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { settle() }
    }
    private func settle() {
        glow.removeAnimation(forKey:"reveal")
        trails?.removeFromSuperlayer()
    }

    func arrive() {
        settle()
        guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, let edge = rim.path else { return }
        let tracks = CALayer()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        CATransaction.setAnimationDuration(Self.duration)
        CATransaction.setCompletionBlock { [weak tracks] in tracks?.removeFromSuperlayer() }
        defer { CATransaction.commit() }
        layer?.addSublayer(tracks)
        trails = tracks

        // Match the Comet → Glow preview in ui/completion.tsx. Only opacity
        // and stroke positions animate. The final layer tree is just the rim.
        let fade = CAKeyframeAnimation(keyPath:"opacity")
        fade.duration = Self.duration
        fade.values = [0, 1, 1, 0]
        fade.keyTimes = [0, 0.06, 0.72, 1]
        tracks.opacity = 0
        tracks.add(fade,forKey:"fade")
        let reveal = CAKeyframeAnimation(keyPath:"opacity")
        reveal.duration = Self.duration
        reveal.values = [0.1, 0.2, 1]
        reveal.keyTimes = [0, 0.58, 1]
        glow.add(reveal,forKey:"reveal")

        let tail: [(length:Double, opacity:Float)] = [(0.26,0.16),(0.16,0.24),(0.09,0.4),(0.04,0.8),(0.01,1)]
        for (i,ink) in inks.enumerated() {
            let head = (0.28 + Double(i) * 0.5) / 2
            for (length,opacity) in tail {
                let segment = CAShapeLayer()
                segment.contentsScale = rim.contentsScale
                segment.fillColor = nil
                segment.strokeColor = (opacity == 1 ? NSColor.white : ink).cgColor
                segment.lineWidth = opacity == 1 ? 3.5 : 2
                segment.opacity = opacity
                tracks.addSublayer(segment)
                for (key,start) in [("strokeStart",head - length/2),("strokeEnd",head)] {
                    let lap = CABasicAnimation(keyPath:key)
                    lap.fromValue = start
                    lap.toValue = start + 0.5
                    lap.timingFunction = CAMediaTimingFunction(controlPoints:0.28,0.5,0.36,1)
                    lap.duration = Self.duration
                    segment.add(lap,forKey:key)
                }
            }
        }
        position(tracks,on:edge)
    }
}
