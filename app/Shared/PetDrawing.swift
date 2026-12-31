#if os(WASI)
import WASILibc
#else
import CoreGraphics
import Foundation
#endif

// Only these three primitives depend on the platform. The simulation chooses
// the cel, stacking, clipping, anchors and effects for both drawing surfaces.
protocol PetCanvas {
    func sprite(_ breed: PetBreed, frame: Int, rect: CGRect, flipped: Bool, clip: CGRect?)
    func fill(_ rect: CGRect, color: PetColor, alpha: CGFloat)
    func sleepMark(large: Bool, x: CGFloat, y: CGFloat, alpha: CGFloat)
}

struct PetColor {
    let r, g, b: CGFloat
    init(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat) {
        self.r = r
        self.g = g
        self.b = b
    }
}

extension PetSimulation {
    func draw<Canvas: PetCanvas>(on canvas: Canvas, using manifest: PetSpriteManifest, still: Bool = false) {
        for v in vfx where !still {
            let alpha = max(0, min(1, 1 - v.t / max(0.01, v.dur)))
            switch v.kind {
            case .dust:
                canvas.fill(CGRect(x: round(v.x), y: round(v.y), width: v.size, height: v.size),
                            color: PetColor(0.784, 0.749, 0.710), alpha: alpha)
            case .crumb:
                canvas.fill(CGRect(x: round(v.x), y: round(v.y), width: v.size, height: v.size),
                            color: PetColor(1, 0.75, 0.36), alpha: alpha)
            case .sparkleCat:
                let sx = round(v.x), sy = round(v.y)
                canvas.fill(CGRect(x: sx - 1, y: sy - 1, width: v.size + 2, height: v.size + 2),
                            color: PetColor(0.141, 0.106, 0.161), alpha: alpha * 0.75)
                canvas.fill(CGRect(x: sx, y: sy, width: v.size, height: v.size),
                            color: v.t < v.dur * 0.45 ? PetColor(0.573, 1, 0.922) : PetColor(0.161, 0.800, 0.776),
                            alpha: alpha)
            case .sparkleDog:
                let sx = round(v.x), sy = round(v.y)
                canvas.fill(CGRect(x: sx - 1, y: sy - 1, width: v.size + 2, height: v.size + 2),
                            color: PetColor(0.141, 0.106, 0.161), alpha: alpha * 0.75)
                canvas.fill(CGRect(x: sx, y: sy, width: v.size, height: v.size),
                            color: v.t < v.dur * 0.45 ? PetColor(0.925, 1, 0.380) : PetColor(0.824, 0.965, 0.098),
                            alpha: alpha)
            case .zzz:
                canvas.sleepMark(large: v.t > 0.7, x: round(v.x), y: round(v.y) - 10, alpha: alpha)
            }
        }

        func rank(_ c: PetCritter) -> Int {
            c.inTransit || c.hopZ < -4 ? 2 : (c.state == .walk ? 1 : 0)
        }
        let order = (still ? restingCritters() : critters).sorted { a, b in
            let ra = rank(a), rb = rank(b)
            return ra == rb ? a.id < b.id : ra < rb
        }
        let cellW = CGFloat(manifest.cellWidth)
        let cellH = CGFloat(manifest.cellHeight)
        for c in order where !c.isOffstage {
            let frame = Self.frameName(for: c)
            guard let sheet = manifest.breeds[c.breed.rawValue],
                  let index = sheet.frames.firstIndex(of: frame) ?? sheet.frames.firstIndex(of: "idle") else { continue }

            let onShaft = c.state == .climb && (c.climb == nil || c.climb?.phase == .shaft)
            // A front-facing cat keeps its tail on the same side as the pointer passes.
            let facing: CGFloat = onShaft || frame.hasPrefix("window_") ? 1 : c.facing
            var drawW = round(cellW * (1 + c.squash * 0.12))
            let drawH = round(cellH * (1 - c.squash * 0.12))
            if c.turnTimer > 0 && c.turnDur > 0 {
                let turnP = 1 - c.turnTimer / c.turnDur
                drawW = max(8, round(drawW * (1 - 0.14 * sin(turnP * .pi))))
            }
            // Mirror the reach anchor along with the sprite to keep the planted paw fixed.
            let offset = CGFloat(sheet.offsetX?[frame] ?? 0)
            let dx = round(c.x - drawW * 0.5 + offset * facing)
            let grounded: Bool
            switch c.state {
            case .vault: grounded = false
            case .leap: grounded = c.leap?.phase == .coil || c.leap?.phase == .land
            case .climb: grounded = c.climb?.phase == .prep
            default: grounded = true
            }
            let overhang = grounded ? CGFloat(sheet.baselineOverhang[frame] ?? 0) : 0
            let wiggleY: CGFloat = c.state == .leap && c.leap?.phase == .coil && c.leap?.wiggle == true
                ? round(sin(c.animTime * 28) * 1.2) : 0
            let footY = c.y + c.hopZ
            let dy = round(footY - drawH + overhang + wiggleY)
            let shadow = grounded ? ledge(for: c.ledgeId) : findProjectedShadowLedge(x: c.x, footY: footY)
            if let shadow {
                let altitude = max(0, shadow.y - footY)
                if altitude < 240 {
                    let span = sheet.contactSpans[frame] ?? []
                    let left = span.count == 2 ? CGFloat(span[0]) : 16
                    let right = span.count == 2 ? CGFloat(span[1]) : cellW - 17
                    let leftPx = facing >= 0 ? left : cellW - 1 - right
                    let rightPx = facing >= 0 ? right : cellW - 1 - left
                    let airScale = max(0.34, min(1.0, 1 - altitude / 140))
                    let alpha = max(0.05, min(0.34, 0.34 * pow(airScale, 1.35)))
                    let spanW = (rightPx - leftPx + 1) * airScale
                    let spanMid = dx + ((leftPx + rightPx + 1) * 0.5) * (drawW / cellW)
                    canvas.fill(CGRect(x: round(spanMid - spanW * 0.5), y: round(shadow.y - 1),
                                       width: round(spanW), height: 1), color: PetColor(0, 0, 0), alpha: alpha)
                }
            }

            var spriteX = dx, spriteY = dy
            if c.breed == .corgi, c.state == .sit, let pair = c.encounter, pair.role == .pawReply {
                let lift = PetPawPlay.corgiSpring(pair)
                spriteX += facing * round(8 * lift)
                spriteY -= round(5 * lift)
            }
            canvas.sprite(c.breed, frame: index, rect: CGRect(x: spriteX, y: spriteY, width: drawW, height: drawH),
                          flipped: facing < 0, clip: nil)
            if let emote = c.emote {
                let floatY = -sin(min(1, emote.t / 0.25) * .pi * 0.5) * 6
                if emote.kind == .notice {
                    let lowPose = frame == "crouch" || frame == "loaf" || frame == "lie_down"
                    let offset: CGFloat = lowPose ? 16 : (c.cursorHop?.phase == .air ? 12 : 0)
                    drawEmote(on: canvas, x: c.x + facing * 12, y: dy + 4 + floatY + offset, kind: .notice,
                              alpha: min(1, (emote.dur - emote.t) / 0.16))
                } else {
                    drawEmote(on: canvas, x: c.x, y: dy + 4 + floatY, kind: emote.kind, alpha: 1)
                }
            }
        }
        if !still {
            for food in kibble where food.remaining > 0 {
                if let l = ledge(for: food.ledgeId) { drawKibble(food, on: l, canvas: canvas) }
            }
            if let swap = toySwap, swap.visible, let point = pointer,
               let target = critters.first(where: { $0.id == swap.targetId }) {
                drawToySwapRing(swap, at: point, incoming: target.kind, canvas: canvas)
            }
        }
    }

    // 12 crisp clockwise pixel offsets around the cursor (radius ~15 px).
    private static let swapRingOffsets: [(CGFloat, CGFloat)] = [
        (0, -15), (8, -13), (13, -8), (15, 0),
        (13, 8), (8, 13), (0, 15), (-8, 13),
        (-13, 8), (-15, 0), (-13, -8), (-8, -13)
    ]

    private func drawToySwapRing<Canvas: PetCanvas>(_ swap: PetToySwap, at point: CGPoint,
                                                    incoming: PetBreed.Kind, canvas: Canvas) {
        let fadeIn = min(1, max(0, (swap.elapsed - PetToySwap.showDelay) / 0.10))
        let total = Self.swapRingOffsets.count
        let lit = min(total, Int(floor(swap.progress * CGFloat(total))) + (swap.progress > 0 ? 1 : 0))
        let ink = PetColor(0.141, 0.106, 0.161)
        let base = incoming == .cat ? PetColor(0.161, 0.800, 0.776) : PetColor(0.824, 0.965, 0.098)
        let bright = incoming == .cat ? PetColor(0.573, 1.0, 0.922) : PetColor(0.925, 1.0, 0.380)
        for (idx, offset) in Self.swapRingOffsets.enumerated() {
            let px = round(point.x + offset.0)
            let py = round(point.y + offset.1)
            if idx < lit {
                canvas.fill(CGRect(x: px - 2, y: py - 2, width: 4, height: 4),
                            color: ink, alpha: 0.90 * fadeIn)
                canvas.fill(CGRect(x: px - 1, y: py - 1, width: 2, height: 2),
                            color: idx == lit - 1 ? bright : base, alpha: fadeIn)
            } else {
                canvas.fill(CGRect(x: px - 1, y: py - 1, width: 2, height: 2),
                            color: ink, alpha: 0.42 * fadeIn)
            }
        }
    }

    private func drawKibble<Canvas: PetCanvas>(_ food: PetKibble, on l: PetLedge, canvas: Canvas) {
        let alpha = min(1, (food.expiresAt - food.age) / 0.6)
        let startY = min(l.y - 5, food.origin.y + 8)
        let lift = min(max(0, startY - l.surface.minY - 5), l.y - startY < 60 ? 24 : 6)
        let fall = food.fallTime
        let side: CGFloat = food.id.isMultiple(of: 2) ? 1 : -1

        func nuggetPosition(_ i: Int) -> (px: CGFloat, py: CGFloat, altitude: CGFloat)? {
            let t = food.age - CGFloat(i) * PetKibble.stagger
            guard t >= 0 else { return nil }
            // Seat the two base nuggets flush on the floor (py = l.y - 3 so bottom
            // touches l.y) and nestle the third on top of both; the top piece is
            // eaten first so no nugget ever hovers alone.
            let offset: CGFloat = food.initialPieces == 1 ? 0 : (i == 0 ? -3 * side : (i == 1 ? 3 * side : 0))
            let u = min(1, t / fall)
            let dx = food.landing.x + offset - food.origin.x
            let x = food.origin.x + dx * u + offset * 1.6 * sin(.pi * u)
            let endY: CGFloat = i < 2 ? l.y - 3 : l.y - 5
            var y = startY + (endY - startY) * u * u - lift * 4 * u * (1 - u)
            let bounce = t - fall
            if bounce >= 0 && bounce < 0.16 {
                y -= (5 + CGFloat(i)) * sin(.pi * bounce / 0.16)
            } else if bounce >= 0.16 && bounce < 0.23 {
                y -= 2 * sin(.pi * (bounce - 0.16) / 0.07)
            }
            if let start = food.bouncedAt {
                let bu = (food.age - start - CGFloat(i) * 0.035) / 0.23
                if bu >= 0 && bu < 1 { y -= 6 * sin(.pi * bu) }
            }
            let px = round(max(l.rawX0 + 4, min(l.rawX1 - 4, x)))
            let py = round(max(l.surface.minY + 4, min(l.y - 3, y)))
            let altitude = max(0, (l.y - 3) - py)
            return (px, py, altitude)
        }

        // Pass 1: grounded contact shadows on the floor before drawing nuggets.
        for i in 0..<food.remaining {
            guard let pos = nuggetPosition(i) else { continue }
            // Once settled on top of the two base pieces, piece 2 shares their footprint.
            if i == 2 && pos.altitude <= 2 { continue }
            let airScale = max(0.35, min(1.0, 1 - pos.altitude / 120))
            let shadowW = max(2, round(6 * airScale))
            let shadowAlpha = alpha * max(0.06, min(0.34, 0.34 * pow(airScale, 1.35)))
            canvas.fill(CGRect(x: round(pos.px - shadowW * 0.5), y: round(l.y - 1),
                               width: shadowW, height: 1), color: PetColor(0, 0, 0), alpha: shadowAlpha)
        }

        // Pass 2: draw base nuggets (0, 1) first, then top nugget (2) on top.
        for i in 0..<food.remaining {
            guard let pos = nuggetPosition(i) else { continue }
            let px = pos.px, py = pos.py
            func fill(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ color: PetColor) {
                canvas.fill(CGRect(x: px + x, y: py + y, width: w, height: h), color: color, alpha: alpha)
            }
            let ink = PetColor(0.25, 0.12, 0.09)
            let crust = i == 1 ? PetColor(0.82, 0.38, 0.13) : PetColor(0.96, 0.59, 0.22)
            fill(-2, -3, 4, 6, ink)
            fill(-3, -2, 6, 4, ink)
            fill(-2, -1, 4, 3, PetColor(0.61, 0.26, 0.10))
            fill(-2, -1, 4, 2, crust)
            fill(-1, -2, 2, 1, crust)
            fill(-2, -1, 2, 1, PetColor(1, 0.85, 0.52))
        }
    }

    private func drawEmote<Canvas: PetCanvas>(on canvas: Canvas, x: CGFloat, y: CGFloat,
                                             kind: PetEmoteKind, alpha: CGFloat) {
        let bx = round(x), by = round(y)
        var color = PetColor(0, 0, 0)
        func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ scale: CGFloat = 1) {
            canvas.fill(CGRect(x: bx + x * scale, y: by + y * scale, width: w * scale, height: h * scale),
                        color: color, alpha: alpha)
        }
        switch kind {
        case .notice:
            color = PetColor(0.17, 0.11, 0.09)
            box(-3, -14, 6, 10)
            box(-2, -4, 4, 4)
            color = PetColor(1, 0.79, 0.30)
            box(-2, -13, 4, 5)
            box(-1, -8, 2, 3)
            box(-1, -3, 2, 2)
            for side: CGFloat in [-1, 1] {
                box(side * 7 - 1, -11, 2, 2)
                box(side * 5 - 1, -9, 2, 2)
            }
            color = PetColor(1, 0.96, 0.75)
            box(-2, -13, 2, 3)
        case .bang:
            color = PetColor(0.094, 0.078, 0.071)
            box(-2, -7, 4, 7, 1.5)
            color = PetColor(1, 0.420, 0.420)
            box(-1, -6, 2, 3, 1.5)
            box(-1, -2, 2, 1, 1.5)
        case .question:
            color = PetColor(0.961, 0.761, 0.259)
            box(-1, -6, 3, 1, 1.5)
            box(1, -5, 1, 1, 1.5)
            box(0, -4, 1, 1, 1.5)
            box(0, -2, 1, 1, 1.5)
        case .heart:
            color = PetColor(1, 0.482, 0.612)
            box(-1, -5, 1, 1, 1.5)
            box(1, -5, 1, 1, 1.5)
            box(-2, -4, 5, 2, 1.5)
            box(-1, -2, 3, 1, 1.5)
            box(0, -1, 1, 1, 1.5)
        case .note:
            color = PetColor(0.953, 0.757, 0.510)
            box(0, -6, 1, 5, 1.5)
            box(1, -6, 2, 1, 1.5)
            box(-1, -2, 2, 2, 1.5)
        }
    }
}
