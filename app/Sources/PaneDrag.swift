import AppKit

// WebKit decides what a drag means. Move the image at native event speed,
// even between drop zones and while a web process is catching up.
final class WorkspaceWindow:NSWindow {
    private(set) var dragPoint:NSPoint?
    private(set) var dragCursor:NSCursor?
    private(set) var petCursor:NSCursor?
    private(set) var suppressTerminalCursor=false
    var dragImage:PaneDragImage? {
        didSet { oldValue?.removeFromSuperview() }
    }
    var onMouseMoved:((NSPoint?) -> Void)?
    var onMouseDown:(() -> Void)?
    var onMouseUp:(() -> Void)?

    override func sendEvent(_ event:NSEvent) {
        // End play before the terminal handles the press, including the
        // first event in a selection drag or a click that changes focus.
        switch event.type {
        case .leftMouseDown, .rightMouseDown, .otherMouseDown: onMouseDown?()
        default: break
        }
        trackDrag(event)
        if isKeyWindow {
            if event.type == .mouseMoved { onMouseMoved?(event.locationInWindow) }
            else if event.type == .mouseExited { onMouseMoved?(nil) }
        }
        super.sendEvent(event)
        if event.type == .leftMouseDragged, let dragCursor { dragCursor.set() }
        else if isKeyWindow, dragCursor == nil, !suppressTerminalCursor, let petCursor,
                event.type == .mouseMoved || event.type == .cursorUpdate {
            if NSCursor.current !== petCursor { petCursor.set() }
        }
    }

    func setPetCursor(_ cursor: NSCursor?) {
        let changed = petCursor !== cursor
        petCursor = cursor
        guard isKeyWindow, !suppressTerminalCursor, dragCursor == nil else { return }
        if changed {
            if let stage = contentView as? StageView {
                invalidateCursorRects(for: stage)
                for subview in stage.subviews { invalidateCursorRects(for: subview) }
            } else if let view = contentView {
                invalidateCursorRects(for: view)
            }
        }
        if let cursor {
            if NSCursor.current !== cursor { cursor.set() }
        } else if changed {
            resetCursorRects()
            if let terminal = terminal(at: mouseLocationOutsideOfEventStream) {
                (terminal.petCursor ?? .iBeam).set()
            } else {
                NSCursor.arrow.set()
            }
        }
    }

    func setDragCursor(_ cursor:NSCursor?) {
        guard dragCursor !== cursor else { return }
        dragCursor=cursor
        if let cursor {
            if areCursorRectsEnabled { disableCursorRects() }
            cursor.set()
        } else if suppressTerminalCursor {
            NSCursor.arrow.set()
        } else {
            restoreCursorRects()
        }
    }

    func resetDragTracking() {
        dragPoint=nil
        if dragImage != nil { dragImage=nil }
        let restore = suppressTerminalCursor || dragCursor != nil
        suppressTerminalCursor=false
        dragCursor=nil
        if restore { restoreCursorRects() }
    }

    private func restoreCursorRects() {
        if !areCursorRectsEnabled { enableCursorRects() }
        if let view=contentView { invalidateCursorRects(for:view) }
        resetCursorRects()
        if let cursor = petCursor {
            cursor.set()
        } else if let terminal = terminal(at: mouseLocationOutsideOfEventStream) {
            (terminal.petCursor ?? .iBeam).set()
        } else {
            NSCursor.arrow.set()
        }
    }

    func terminal(at windowPoint: NSPoint) -> GhosttyNSView? {
        guard let view = contentView, let parent = view.superview else { return nil }
        return view.hitTest(parent.convert(windowPoint, from: nil)) as? GhosttyNSView
    }

    func trackDrag(_ event:NSEvent) {
        switch event.type {
        case .leftMouseDown:
            dragPoint=event.locationInWindow
            if dragImage != nil { dragImage=nil }
            let hit=contentView.flatMap { view in
                view.hitTest(view.superview?.convert(event.locationInWindow,from:nil) ?? event.locationInWindow)
            }
            suppressTerminalCursor = !(hit is GhosttyNSView)
            if suppressTerminalCursor && areCursorRectsEnabled { disableCursorRects() }
        case .leftMouseDragged:
            dragPoint=event.locationInWindow
            dragImage?.follow(event.locationInWindow)
            if let dragCursor { dragCursor.set() }
        case .leftMouseUp:
            resetDragTracking()
            onMouseUp?()
        default: break
        }
    }
}

// One small, layer-backed view per gesture. No live terminal snapshot,
// pasteboard item or input target is created.
final class PaneDragImage:NSView {
    let title:NSTextField
    let count:Int
    override func hitTest(_ point:NSPoint) -> NSView? { nil }
    required init?(coder:NSCoder) { fatalError() }

    init(name:String,agent:Agent,whole:Bool,count:Int,accent:NSColor) {
        self.count=count
        title=NSTextField(labelWithString:name)
        title.font = .systemFont(ofSize:12,weight:.medium)
        title.textColor = .white
        title.lineBreakMode = .byTruncatingTail
        title.maximumNumberOfLines=1
        let width=min(180,max(38,ceil(title.fittingSize.width)))
        let tag=NSTextField(labelWithString:count>1 ? "\(count) tabs" : "Pane")
        tag.font = .systemFont(ofSize:10.5,weight:.semibold)
        tag.textColor=accent
        let extra=whole ? ceil(tag.fittingSize.width)+10 : 0
        super.init(frame:NSRect(x:0,y:0,width:width+extra+42,height:28))
        wantsLayer=true
        layer?.backgroundColor=NSColor(srgbRed:0.15,green:0.145,blue:0.14,alpha:0.88).cgColor
        layer?.borderColor=accent.withAlphaComponent(0.72).cgColor
        layer?.borderWidth=1
        layer?.cornerRadius=8
        layer?.shadowColor=NSColor.black.cgColor
        layer?.shadowOpacity=0.45
        layer?.shadowRadius=6
        layer?.shadowOffset=CGSize(width:0,height:-3)
        layer?.shadowPath=CGPath(roundedRect:bounds,cornerWidth:8,cornerHeight:8,transform:nil)
        let icon=NSImageView(frame:NSRect(x:10,y:6,width:15,height:16))
        let symbol=whole ? "square.on.square" : agent == .shell ? "terminal" : "cpu"
        icon.image=NSImage(systemSymbolName:symbol,accessibilityDescription:nil)
        icon.contentTintColor=accent
        addSubview(icon)
        title.frame=NSRect(x:30,y:6,width:width,height:16)
        addSubview(title)
        if whole {
            tag.frame=NSRect(x:width+40,y:7,width:extra-10,height:14)
            addSubview(tag)
        }
    }

    func follow(_ windowPoint:NSPoint) {
        guard let stage=superview else { return }
        let point=stage.convert(windowPoint,from:nil)
        let area=stage.bounds
        guard area.contains(point) else { isHidden=true;return }
        // Center the floating mini card directly under the pointer while keeping it inside the window.
        let minX=ceil(area.minX)
        let maxX=max(minX,floor(area.maxX-frame.width))
        let minY=ceil(area.minY)
        let maxY=max(minY,floor(area.maxY-frame.height))
        let x=min(max(minX,(point.x-frame.width*0.5).rounded()),maxX)
        let y=min(max(minY,(point.y-frame.height*0.5).rounded()),maxY)
        setFrameOrigin(NSPoint(x:x,y:y))
        if isHidden { isHidden=false }
    }
}

// Ghostty views are siblings above WebKit. The preview must be above them,
// ignore hits, and leave each live terminal in place until mouse-up.
final class PaneDropPreview:NSView {
    private(set) var zone:PaneMove.Zone?
    private(set) var blocked=false
    private var label=""
    var tint=NSColor.controlAccentColor
    override func hitTest(_ point:NSPoint) -> NSView? { nil }

    func dismiss() {
        isHidden=true
        zone=nil
        blocked=false
    }

    func show(_ move:PaneMove,over rect:NSRect,blocked:Bool) {
        var area=rect
        // StageView is flipped, so its minY edge is the top of the terminal.
        switch move.zone {
        case .left:   area=rect.divided(atDistance:rect.width/2,from:.minXEdge).slice
        case .right:  area=rect.divided(atDistance:rect.width/2,from:.maxXEdge).slice
        case .top:    area=rect.divided(atDistance:rect.height/2,from:.minYEdge).slice
        case .bottom: area=rect.divided(atDistance:rect.height/2,from:.maxYEdge).slice
        case .center: break
        case .tabs:   dismiss();return // WebKit draws the insertion line.
        }
        self.blocked=blocked
        if blocked {
            area=rect
            label="No room to split"
        } else {
            label=move.zone == .center ? (move.whole ? "Swap panes":"Add tab") : "Split "+move.zone.rawValue
        }
        zone=move.zone
        frame=area.insetBy(dx:4,dy:4)
        isHidden=false
        needsDisplay=true
    }

    override func draw(_ dirtyRect:NSRect) {
        let accent=blocked ? NSColor.systemOrange : tint
        let path=NSBezierPath(roundedRect:bounds.insetBy(dx:1,dy:1),xRadius:7,yRadius:7)
        accent.withAlphaComponent(0.20).setFill()
        path.fill()
        accent.withAlphaComponent(0.90).setStroke()
        path.lineWidth=1.5
        path.stroke()
        let text=NSAttributedString(string:label,attributes:[
            .font:NSFont.systemFont(ofSize:11,weight:.medium),.foregroundColor:NSColor.white
        ])
        let size=text.size()
        guard size.width+22<bounds.width && size.height+12<bounds.height else { return }
        let box=NSRect(x:bounds.midX-size.width/2,y:bounds.midY-size.height/2,width:size.width,height:size.height)
        NSColor.black.withAlphaComponent(0.8).setFill()
        NSBezierPath(roundedRect:box.insetBy(dx:-8,dy:-4),xRadius:7,yRadius:7).fill()
        text.draw(in:box)
    }
}

struct PaneDrag {
    let source:String
    let incarnation:UInt64
    let whole:Bool
    let restoreFocus:Bool
}

extension Desktop {
    func endPaneDrag(restore:Bool=true) {
        let focus = paneDrag?.restoreFocus == true
        paneDrag=nil
        window.dragImage=nil
        window.setDragCursor(nil)
        dropPreview.dismiss()
        if restore && focus { focusNative() }
    }

    func handlePaneDrag(_ action:String,_ data:JSON) {
        if action == "cancelPaneDrag" { endPaneDrag();return }
        if action == "beginPaneDrag" {
            finishSplitAnimation()
            endPaneDrag()
            guard mode=="terminal", !zoomed, let key=data["target"] as? String,
                  let p=panes[key], let group=current.tree.group(containing:key),
                  data["incarnation"] as? String == String(p.state.incarnation),
                  data["fromLayout"] as? String == String(geometry) else {return}
            let whole=data["whole"] as? Bool == true
            let restore=window.firstResponder is GhosttyNSView
            paneDrag=PaneDrag(source:key,incarnation:p.state.incarnation,
                              whole:whole,restoreFocus:restore)
            window.setDragCursor(.closedHand)
            // Match the insertion line in the current WebKit palette.
            switch layout.theme {
            case "stone": dropPreview.tint=NSColor(srgbRed:0.675,green:0.796,blue:0.98,alpha:1)
            case "sage": dropPreview.tint=NSColor(srgbRed:0.753,green:0.863,blue:0.698,alpha:1)
            default: dropPreview.tint=NSColor(srgbRed:0.886,green:0.725,blue:0.541,alpha:1)
            }
            if let point=window.dragPoint {
                let name=clean(layout.names[key] ?? p.name)
                let image=PaneDragImage(name:name.isEmpty ? p.state.adapter.rawValue : name,
                                        agent:p.state.adapter,whole:whole,count:whole ? group.tabs.count : 1,
                                        accent:dropPreview.tint)
                window.dragImage=image
                stage.addSubview(image)
                image.follow(point)
            }
            // Escape during a drag belongs to WebKit, never the process in a PTY.
            if restore { window.makeFirstResponder(web) }
            return
        }
        let commit=action=="dropPane"
        guard let drag=paneDrag, mode=="terminal", !zoomed,
              panes[drag.source]?.state.incarnation==drag.incarnation else { endPaneDrag();return }
        guard let id=data["destination"] as? String, let target=panes[id], !target.view.isHidden,
              let zone=PaneMove.Zone(rawValue:data["zone"] as? String ?? "") else {
            if commit { endPaneDrag() } else { dropPreview.dismiss() }
            return
        }
        let sourceGroup = current.tree.group(containing: drag.source)
        let targetGroup = current.tree.group(containing: id)
        let sourceHasAgent = drag.whole
            ? (sourceGroup?.tabs.contains { panes[$0]?.state.adapter != .shell } ?? false)
            : (panes[drag.source]?.state.adapter != .shell)
        let targetHasAgent = targetGroup?.tabs.contains { panes[$0]?.state.adapter != .shell } ?? false
        let noTabStack = sourceHasAgent || targetHasAgent
        if noTabStack {
            if zone == .tabs || (zone == .center && !drag.whole && (sourceGroup?.tabs.count ?? 0) > 1) {
                if commit { endPaneDrag() } else { dropPreview.dismiss() }
                return
            }
        }
        let effectiveWhole = drag.whole || (noTabStack && zone == .center && sourceGroup?.tabs.count == 1)
        let move=PaneMove(source:drag.source,destination:id,zone:zone,whole:effectiveWhole,index:data["index"] as? Int)
        guard let next=current.moving(move) else {
            if commit { endPaneDrag() } else { dropPreview.dismiss() }
            return
        }
        let blocked=data["blocked"] as? Bool == true
        if commit {
            if blocked { endPaneDrag();return }
            endPaneDrag(restore:false)
            let beforeGroups = Set(current.tree.leafKeys)
            layout.spaces[layout.current]=next
            for gk in next.tree.leafKeys where !beforeGroups.contains(gk) {
                layout.assignDefaultBeacon(for:gk)
            }
            layout.pruneBeacons()
            markLayout()
        } else {
            dropPreview.show(move,over:target.view.frame,blocked:blocked)
        }
    }
}
