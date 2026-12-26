import AppKit
import QuartzCore

struct PendingSplit {
    let parent:String
    let child:String
    let axis:String
    let fromTerminal:NSRect
    let parentHasCockpit:Bool
    let revision:UInt64
}

struct PreparedSplit {
    let parentKey:String
    let childKey:String
    let horizontal:Bool
    let revision:UInt64
    let fullLeaf:NSRect
    let fromTerminal:NSRect
    let parentTerminal:NSRect
    let childTerminal:NSRect
    let firstSpan:CGFloat
    let secondStart:CGFloat
    let parentFooterH:CGFloat
}

struct SplitPalette {
    let base:NSColor
    let rail:NSColor
    let seam = NSColor(srgbRed:0.043,green:0.035,blue:0.031,alpha:1) // #0b0908
    let terminal = NSColor(srgbRed:0.047,green:0.039,blue:0.031,alpha:1) // #0c0a08
    let hair = NSColor(srgbRed:1,green:1,blue:1,alpha:0.067) // #ffffff11
    let rim:NSColor?
    let border:CGFloat

    init(theme:String) {
        switch theme {
        case "stone":
            base=NSColor(srgbRed:0.075,green:0.082,blue:0.094,alpha:1)
            rail=NSColor(srgbRed:0.102,green:0.110,blue:0.125,alpha:1)
            rim=NSColor(srgbRed:0.486,green:0.439,blue:0.388,alpha:1)
            border=1
        case "sage":
            base=NSColor(srgbRed:0.071,green:0.086,blue:0.075,alpha:1)
            rail=NSColor(srgbRed:0.098,green:0.114,blue:0.102,alpha:1)
            rim=NSColor(srgbRed:0.365,green:0.471,blue:0.400,alpha:1)
            border=1
        default:
            base=NSColor(srgbRed:0.082,green:0.078,blue:0.071,alpha:1)
            rail=NSColor(srgbRed:0.098,green:0.094,blue:0.086,alpha:1)
            rim=nil
            border=0
        }
    }
}

struct SplitKinematics {
    let progress:CGFloat
    let total:CGFloat
    let firstSpan:CGFloat
    let secondStart:CGFloat
    let gap:CGFloat
    let aEnd:CGFloat
    let bStart:CGFloat
    let feather:CGFloat

    static func smoothstep(_ e0:CGFloat,_ e1:CGFloat,_ x:CGFloat) -> CGFloat {
        guard e1 > e0 else { return x >= e1 ? 1 : 0 }
        let u=min(1,max(0,(x-e0)/(e1-e0)))
        return u*u*(3-2*u)
    }

    // Critically damped 2nd-order response starting smoothly from rest (v(0) = 0, zero overshoot).
    static func criticallyDamped(_ t:CGFloat) -> CGFloat {
        if t <= 0 { return 0 }
        if t >= 1 { return 1 }
        let omega:CGFloat = 8.8
        func raw(_ x:CGFloat) -> CGFloat {
            1-(1+omega*x)*exp(-omega*x)
        }
        let norm=raw(1)
        return norm != 0 ? raw(t)/norm : t
    }

    init(progress raw:CGFloat,total:CGFloat,firstSpan:CGFloat,secondStart:CGFloat) {
        let t=min(1,max(0,raw))
        self.progress=t
        self.total=total
        self.firstSpan=firstSpan
        self.secondStart=secondStart
        let baseGap=max(2,secondStart-firstSpan)
        let s=Self.criticallyDamped(t)
        let g=baseGap*Self.smoothstep(0,0.28,t)
        self.gap=g
        let targetMid=firstSpan+baseGap*0.5
        let cleftMid=total+(targetMid-total)*s
        let endA=min(total,max(firstSpan,cleftMid-g*0.5))
        let startB=min(total,max(secondStart,max(endA,cleftMid+g*0.5)))
        self.aEnd=t >= 1 ? firstSpan : endA
        self.bStart=t >= 1 ? secondStart : startB
        // Soften the live parent clip edge while sweeping across text, then sharpen cleanly at rest.
        let envelope=Self.smoothstep(0,0.12,t)*(1-Self.smoothstep(0.58,0.96,t))
        self.feather=min(26,max(0,total-firstSpan)*0.09)*envelope
    }
}

// Quiet, architectural divider overlay above Ghostty views (below dropPreview) while
// a split divides. Keeps the parent terminal live at its pre-split size until landing.
final class PaneSplitOverlay:NSView {
    let horizontal:Bool
    let parentFooterH:CGFloat
    let fromTerminalMaxYLocal:CGFloat
    var palette:SplitPalette
    var kinematics:SplitKinematics

    override var isFlipped:Bool { true }
    override func hitTest(_ point:NSPoint) -> NSView? { nil }
    required init?(coder:NSCoder) { fatalError() }

    init(frame:NSRect,horizontal:Bool,parentFooterH:CGFloat,fromTerminalMaxYLocal:CGFloat,
         palette:SplitPalette,kinematics:SplitKinematics) {
        self.horizontal=horizontal
        self.parentFooterH=parentFooterH
        self.fromTerminalMaxYLocal=fromTerminalMaxYLocal
        self.palette=palette
        self.kinematics=kinematics
        super.init(frame:frame)
        wantsLayer=true
        layer?.isOpaque=false
        layer?.backgroundColor=NSColor.clear.cgColor
    }

    override func draw(_ dirtyRect:NSRect) {
        let W=bounds.width, H=bounds.height
        guard W > 8, H > 8 else { return }
        let L = horizontal ? W : H
        let t = kinematics.progress
        let L1 = kinematics.firstSpan
        let aEnd = kinematics.aEnd
        let bStart = kinematics.bStart
        let headerH:CGFloat = 30
        let border = palette.border
        let waistM = (aEnd+bStart)*0.5

        // 1. Keep the parent's chrome bars visually continuous while contracting toward L1.
        //    WebKit's real child tab-row is revealed untouched on the other side of the divider.
        if horizontal {
            let extStart = max(0,L1-border)
            if aEnd > extStart+0.25 {
                let extW = aEnd-extStart
                palette.rail.setFill()
                NSRect(x:extStart,y:border,width:extW,height:headerH).fill()
                palette.hair.setFill()
                NSRect(x:extStart,y:border+headerH-1,width:extW,height:1).fill()

                if parentFooterH > 0 {
                    let footY = max(border+headerH,H-border-parentFooterH)
                    palette.rail.setFill()
                    NSRect(x:extStart,y:footY,width:extW,height:parentFooterH).fill()
                    palette.hair.setFill()
                    NSRect(x:extStart,y:footY,width:extW,height:1).fill()
                }
            }
        } else {
            if parentFooterH > 0 && aEnd > fromTerminalMaxYLocal+0.25 {
                let y0 = max(border+headerH,fromTerminalMaxYLocal)
                let h = max(0,aEnd-y0)
                if h > 0.25 {
                    palette.rail.setFill()
                    NSRect(x:border,y:y0,width:max(0,W-border*2),height:h).fill()
                    palette.hair.setFill()
                    NSRect(x:border,y:y0,width:max(0,W-border*2),height:1).fill()
                }
            }
            // Slide a quiet rail strip ahead of the rising child terminal, dissolving cleanly
            // onto WebKit's real child tab-row as bStart settles into secondStart.
            let barAlpha = 1-SplitKinematics.smoothstep(0.72,0.96,t)
            let barH = min(headerH,max(0,H-bStart-border*2))
            if barAlpha > 0.01 && barH > 1 {
                let barRect = NSRect(x:border,y:bStart+border,width:max(0,W-border*2),height:barH)
                palette.rail.withAlphaComponent(barAlpha).setFill()
                barRect.fill()
                palette.hair.withAlphaComponent(0.067*barAlpha).setFill()
                NSRect(x:barRect.minX,y:barRect.maxY-1,width:barRect.width,height:1).fill()
            }
        }

        // 2. Draw the crisp rectangular divider gutter (--base) and centered 2pt --seam groove.
        if bStart > aEnd+0.25 {
            palette.base.setFill()
            if horizontal {
                NSRect(x:aEnd,y:0,width:bStart-aEnd,height:H).fill()
            } else {
                NSRect(x:0,y:aEnd,width:W,height:bStart-aEnd).fill()
            }

            let grooveAlpha = SplitKinematics.smoothstep(0.04,0.30,t)
            if grooveAlpha > 0.01 {
                palette.seam.withAlphaComponent(grooveAlpha).setFill()
                if horizontal {
                    NSRect(x:waistM-1,y:0,width:2,height:H).fill()
                } else {
                    NSRect(x:0,y:waistM-1,width:W,height:2).fill()
                }
            }
        }

        // 3. Whisper-quiet neutral leading-edge hairline on the incoming pane (never colored/flashing).
        let glint = 0.085*sin(CGFloat.pi*t)
        if glint > 0.005 && L-bStart > 1 {
            NSColor.white.withAlphaComponent(glint).setFill()
            if horizontal {
                NSRect(x:bStart,y:0,width:1,height:H).fill()
            } else {
                NSRect(x:0,y:bStart,width:W,height:1).fill()
            }
        }

        // 4. In bordered themes (stone / sage), carry the crisp 1pt active border onto the incoming pane.
        if let rim = palette.rim, L-bStart > 4 {
            let rimAlpha = SplitKinematics.smoothstep(0.35,0.80,t)*(1-SplitKinematics.smoothstep(0.88,0.99,t))
            if rimAlpha > 0.01 {
                let rect = horizontal
                    ? NSRect(x:bStart+0.5,y:0.5,width:max(1,W-bStart-1),height:H-1)
                    : NSRect(x:0.5,y:bStart+0.5,width:W-1,height:max(1,H-bStart-1))
                let borderPath = NSBezierPath(rect:rect)
                rim.withAlphaComponent(rimAlpha).setStroke()
                borderPath.lineWidth = 1
                borderPath.stroke()
            }
        }
    }
}

final class SplitDisplayTarget:NSObject {
    weak var owner:Desktop?
    init(_ owner:Desktop) { self.owner=owner }
    @objc func tick(_ link:CADisplayLink) {
        guard let owner else { link.invalidate(); return }
        owner.tickSplitAnimation(now:CACurrentMediaTime())
    }
}

final class PaneSplitAnimation {
    static let duration:CFTimeInterval = 0.22

    let parentKey:String
    let childKey:String
    let horizontal:Bool
    let revision:UInt64
    let fullLeaf:NSRect
    let fromTerminal:NSRect
    let parentTerminal:NSRect
    let childTerminal:NSRect
    let firstSpan:CGFloat
    let secondStart:CGFloat
    let totalSpan:CGFloat
    let startTime:CFTimeInterval
    let overlay:PaneSplitOverlay
    let parentMaskLayer = CAGradientLayer()
    let childMaskLayer = CAShapeLayer()
    var displayLink:CADisplayLink?
    private(set) var progress:CGFloat = 0

    init(prepared:PreparedSplit,palette:SplitPalette,now:CFTimeInterval) {
        self.parentKey=prepared.parentKey
        self.childKey=prepared.childKey
        self.horizontal=prepared.horizontal
        self.revision=prepared.revision
        self.fullLeaf=prepared.fullLeaf
        self.fromTerminal=prepared.fromTerminal
        self.parentTerminal=prepared.parentTerminal
        self.childTerminal=prepared.childTerminal
        self.firstSpan=prepared.firstSpan
        self.secondStart=prepared.secondStart
        let total = prepared.horizontal ? prepared.fullLeaf.width : prepared.fullLeaf.height
        self.totalSpan=total
        self.startTime=now
        let initial=SplitKinematics(progress:0,total:total,firstSpan:prepared.firstSpan,secondStart:prepared.secondStart)
        let fromMaxYLocal = prepared.fromTerminal.maxY-prepared.fullLeaf.minY
        self.overlay=PaneSplitOverlay(frame:prepared.fullLeaf,horizontal:prepared.horizontal,
                                      parentFooterH:prepared.parentFooterH,
                                      fromTerminalMaxYLocal:fromMaxYLocal,
                                      palette:palette,kinematics:initial)
        let opaque = CGColor(srgbRed:1,green:1,blue:1,alpha:1)
        let clear = CGColor(srgbRed:1,green:1,blue:1,alpha:0)
        parentMaskLayer.colors = [opaque,opaque,clear,clear]
        childMaskLayer.fillColor = opaque
    }

    func apply(progress raw:CGFloat,in desktop:Desktop) {
        let t=min(1,max(0,raw))
        self.progress=t
        let palette=SplitPalette(theme:desktop.layout.theme)
        let k=SplitKinematics(progress:t,total:totalSpan,firstSpan:firstSpan,secondStart:secondStart)

        let targetParentAlpha:CGFloat = desktop.layout.active == parentKey ? 1.0 : 0.72
        let parentAlpha = 1.0+(targetParentAlpha-1.0)*SplitKinematics.smoothstep(0,0.72,t)

        CATransaction.begin()
        CATransaction.setDisableActions(true)

        // 1. Keep the live parent terminal at its full pre-split frame and mask its trailing edge
        //    with a soft GPU feather as the divider advances across text.
        if let parentView = desktop.panes[parentKey]?.view, !parentView.isHidden {
            parentView.alphaValue = parentAlpha
            if let parentLayer = parentView.layer {
                let extent = horizontal ? fromTerminal.width : fromTerminal.height
                let visibleSpan = horizontal
                    ? (fullLeaf.minX + k.aEnd - fromTerminal.minX)
                    : (fullLeaf.minY + k.aEnd - fromTerminal.minY)
                let cut = extent > 0.5 ? min(1,max(0,visibleSpan/extent)) : 1
                let featherFrac = extent > 0.5 ? min(cut,k.feather/extent) : 0
                if cut >= 1 && featherFrac <= 0.0001 {
                    if parentLayer.mask === parentMaskLayer { parentLayer.mask = nil }
                } else {
                    let solidEnd = max(0,cut-featherFrac)
                    parentMaskLayer.frame = parentLayer.bounds
                    if horizontal {
                        parentMaskLayer.startPoint = CGPoint(x:0,y:0.5)
                        parentMaskLayer.endPoint = CGPoint(x:1,y:0.5)
                    } else if parentLayer.isGeometryFlipped {
                        parentMaskLayer.startPoint = CGPoint(x:0.5,y:0)
                        parentMaskLayer.endPoint = CGPoint(x:0.5,y:1)
                    } else {
                        parentMaskLayer.startPoint = CGPoint(x:0.5,y:1)
                        parentMaskLayer.endPoint = CGPoint(x:0.5,y:0)
                    }
                    parentMaskLayer.locations = [
                        0 as NSNumber,
                        solidEnd as NSNumber,
                        cut as NSNumber,
                        1 as NSNumber
                    ]
                    if parentLayer.mask !== parentMaskLayer { parentLayer.mask = parentMaskLayer }
                }
            }
        }

        // 2. Slide and strictly clip the incoming child terminal right behind the divider.
        if let childPane = desktop.panes[childKey] {
            let childView = childPane.view
            if let childLayer = childView.layer {
                let shift = k.bStart - secondStart
                let shiftX:CGFloat = horizontal ? shift : 0
                let shiftY:CGFloat = horizontal ? 0 : shift
                let superFlipped = childLayer.superlayer?.isGeometryFlipped == true
                let ty = superFlipped ? shiftY : -shiftY

                childLayer.setAffineTransform(CGAffineTransform(translationX:shiftX,y:ty))

                let border = palette.border
                let headerH:CGFloat = 30
                let visibleStage:NSRect
                if horizontal {
                    let minX = fullLeaf.minX + k.bStart + border
                    let maxX = fullLeaf.maxX - border
                    visibleStage = NSRect(x:minX,y:childTerminal.minY,width:max(0,maxX-minX),height:childTerminal.height)
                } else {
                    let minY = fullLeaf.minY + k.bStart + border + headerH
                    let maxY = fullLeaf.maxY - border
                    visibleStage = NSRect(x:childTerminal.minX,y:minY,width:childTerminal.width,height:max(0,maxY-minY))
                }
                let translatedStage = childTerminal.offsetBy(dx:shiftX,dy:shiftY)
                let clipped = visibleStage.intersection(translatedStage)
                let localBounds = childLayer.bounds
                let localRect:CGRect
                if clipped.isNull || clipped.width <= 0.25 || clipped.height <= 0.25 {
                    localRect = .zero
                } else {
                    let relX = clipped.minX - translatedStage.minX
                    let relTop = clipped.minY - translatedStage.minY
                    let localY = childLayer.isGeometryFlipped
                        ? localBounds.minY + relTop
                        : localBounds.minY + (localBounds.height - relTop - clipped.height)
                    localRect = CGRect(x:localBounds.minX+relX,y:localY,width:clipped.width,height:clipped.height)
                }
                childMaskLayer.frame = localBounds
                childMaskLayer.path = CGPath(rect:localRect,transform:nil)
                if childLayer.mask !== childMaskLayer { childLayer.mask = childMaskLayer }
            }
        }

        CATransaction.commit()

        overlay.palette = palette
        overlay.kinematics = k
        overlay.needsDisplay = true
    }

    func teardown(in desktop:Desktop,commitParentFrame:Bool = true) {
        displayLink?.invalidate()
        displayLink = nil
        overlay.removeFromSuperview()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if let childPane = desktop.panes[childKey] {
            if let childLayer = childPane.view.layer {
                childLayer.setAffineTransform(.identity)
                if childLayer.mask === childMaskLayer { childLayer.mask = nil }
            }
            if !childPane.view.isHidden && childPane.view.frame != childTerminal {
                childPane.view.frame = childTerminal
            }
            childPane.updateCompletion(desktop.layout.completion)
        }
        if let parentPane = desktop.panes[parentKey] {
            if let parentLayer = parentPane.view.layer, parentLayer.mask === parentMaskLayer {
                parentLayer.mask = nil
            }
            if commitParentFrame && parentPane.view.frame != parentTerminal {
                parentPane.view.frame = parentTerminal
            }
            if !parentPane.view.isHidden {
                parentPane.view.alphaValue = desktop.layout.active == parentKey ? 1.0 : 0.72
            }
            parentPane.updateCompletion(desktop.layout.completion)
        }
        CATransaction.commit()
    }
}

extension Desktop {
    func recordPendingSplit(type:String,parentKey:String,parentRect:NSRect?,childKey:String) {
        guard (type == "x" || type == "y"), let rect = parentRect,
              rect.width > 40, rect.height > 40 else {
            pendingSplit = nil
            return
        }
        let parentHasCockpit = panes[parentKey]?.state.adapter != .shell
        pendingSplit = PendingSplit(parent:parentKey,child:childKey,axis:type,
                                    fromTerminal:rect,parentHasCockpit:parentHasCockpit,revision:geometry)
    }

    func finishSplitAnimation(commitParentFrame:Bool = true) {
        pendingSplit = nil
        guard let active = splitAnimation else { return }
        splitAnimation = nil
        active.teardown(in:self,commitParentFrame:commitParentFrame)
    }

    func reconcileSplitAnimation(with frames:[PaneFrame]) {
        if let active = splitAnimation {
            let map = Dictionary(uniqueKeysWithValues:frames.map { ($0.key,$0.rect) })
            if active.revision != geometry || mode != "terminal" || zoomed ||
               map[active.parentKey] != active.parentTerminal ||
               map[active.childKey] != active.childTerminal {
                // Skip the intermediate resize when apply() is about to assign a newer rect for parentKey.
                finishSplitAnimation(commitParentFrame:map[active.parentKey] == nil)
            }
        }
    }

    func preparePendingSplit(with frames:[PaneFrame]) -> PreparedSplit? {
        guard splitAnimation == nil, let pending = pendingSplit else { return nil }
        if pending.revision != geometry {
            pendingSplit = nil
            return nil
        }
        pendingSplit = nil
        guard mode == "terminal", !zoomed, paneDrag == nil,
              !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return nil }

        let map = Dictionary(uniqueKeysWithValues:frames.map { ($0.key,$0.rect) })
        guard let parentTerm = map[pending.parent], let childTerm = map[pending.child],
              let parentPane = panes[pending.parent], let childPane = panes[pending.child],
              parentPane.view.frame == pending.fromTerminal else { return nil }

        let palette = SplitPalette(theme:layout.theme)
        let border = palette.border
        let headerH:CGFloat = 30
        let preFooterH:CGFloat = pending.parentHasCockpit ? 26 : 0
        let parentFooterH:CGFloat = parentPane.state.adapter != .shell ? 26 : 0
        let childFooterH:CGFloat = childPane.state.adapter != .shell ? 26 : 0
        func leafRect(_ term:NSRect,footerH:CGFloat) -> NSRect {
            NSRect(x:term.minX-border,y:term.minY-headerH-border,
                   width:term.width+border*2,height:term.height+headerH+footerH+border*2)
        }
        let preLeaf = leafRect(pending.fromTerminal,footerH:preFooterH)
        let parentLeaf = leafRect(parentTerm,footerH:parentFooterH)
        let childLeaf = leafRect(childTerm,footerH:childFooterH)
        let unionLeaf = parentLeaf.union(childLeaf)

        // Only animate clean in-place splits whose union matches the pre-split parent leaf.
        guard abs(unionLeaf.minX-preLeaf.minX) <= 3, abs(unionLeaf.minY-preLeaf.minY) <= 3,
              abs(unionLeaf.maxX-preLeaf.maxX) <= 3, abs(unionLeaf.maxY-preLeaf.maxY) <= 3 else { return nil }

        let horizontal = pending.axis == "x"
        let firstSpan = horizontal ? parentLeaf.width : parentLeaf.height
        let secondStart = horizontal ? (childLeaf.minX-unionLeaf.minX) : (childLeaf.minY-unionLeaf.minY)
        guard secondStart >= firstSpan, (horizontal ? unionLeaf.width : unionLeaf.height) > secondStart+20 else { return nil }

        return PreparedSplit(
            parentKey:pending.parent,
            childKey:pending.child,
            horizontal:horizontal,
            revision:geometry,
            fullLeaf:unionLeaf,
            fromTerminal:pending.fromTerminal,
            parentTerminal:parentTerm,
            childTerminal:childTerm,
            firstSpan:firstSpan,
            secondStart:secondStart,
            parentFooterH:parentFooterH
        )
    }

    func startSplitAnimation(_ prepared:PreparedSplit?) {
        if let active = splitAnimation {
            active.apply(progress:active.progress,in:self)
            return
        }
        guard let prepared else { return }
        let palette = SplitPalette(theme:layout.theme)
        let anim = PaneSplitAnimation(prepared:prepared,palette:palette,now:CACurrentMediaTime())
        if dropPreview.superview === stage {
            stage.addSubview(anim.overlay,positioned:.below,relativeTo:dropPreview)
        } else {
            stage.addSubview(anim.overlay)
        }
        splitAnimation = anim
        anim.apply(progress:0,in:self)

        let target = SplitDisplayTarget(self)
        let link = stage.displayLink(target:target,selector:#selector(SplitDisplayTarget.tick(_:)))
        link.add(to:.main,forMode:.common)
        anim.displayLink = link
    }

    func tickSplitAnimation(now:CFTimeInterval) {
        guard let anim = splitAnimation else { return }
        let elapsed = max(0,now-anim.startTime)
        let t = CGFloat(elapsed/PaneSplitAnimation.duration)
        if t >= 1 {
            finishSplitAnimation()
        } else {
            anim.apply(progress:t,in:self)
        }
    }

    @discardableResult
    func stepSplitAnimationForTesting(progress:CGFloat) -> Bool {
        guard let anim = splitAnimation else { return false }
        anim.displayLink?.invalidate()
        anim.displayLink = nil
        if progress >= 1 {
            finishSplitAnimation()
        } else {
            anim.apply(progress:progress,in:self)
            anim.overlay.displayIfNeeded()
        }
        return true
    }
}
