import AppKit
import WebKit

// Send events only to the invisible fixture window. No CGEvent posting, global
// cursor movement, accessibility permissions or interaction with another app.
extension NativeSmoke {
    @MainActor static func waitForElement(_ d:Desktop,_ selector:String) async throws {
        let until=mono()+1_500_000_000
        while try await d.web.evaluateJavaScript("!!document.querySelector('\(selector)')") as? Bool != true {
            if mono()>until {
                let html=try await d.web.evaluateJavaScript("document.querySelector('.rail').innerText")
                throw HostError("Missing \(selector) in \(html as? String ?? "")")
            }
            try await Task.sleep(nanoseconds:10_000_000)
        }
    }

    @MainActor static func center(_ d: Desktop, _ selector: String) async throws -> NSPoint {
        let value = try await d.web.evaluateJavaScript("""
        (() => {
        const element = document.querySelector('\(selector)')
        if (!element) return null
        const r = element.getBoundingClientRect()
        return r.width && r.height ? [r.left+r.width/2,r.top+r.height/2] : null
        })()
        """)
        guard let xy = value as? [Double], xy.count == 2 else { throw HostError("No hit area for "+selector) }
        return NSPoint(x: xy[0], y: xy[1])
    }

    @MainActor static func mouse(_ d: Desktop, _ type: NSEvent.EventType, _ at: NSPoint, clicks: Int = 1, viaWindow:Bool=false) throws {
        let point = d.stage.convert(at, to: nil)
        guard let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
             timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: d.window.windowNumber,
             context: nil, eventNumber: 1, clickCount: clicks, pressure: type == .leftMouseUp ? 0 : 1) else {
            throw HostError("Could not create mouse event")
        }
        // The invisible, non-key fixture ignores normal NSWindow routing.
        // Feed its native pointer tracker and WebKit the same event.
        if viaWindow { d.window.sendEvent(event);return }
        d.window.trackDrag(event)
        switch type {
        case .mouseMoved: d.web.mouseMoved(with:event)
        case .leftMouseDown: d.web.mouseDown(with:event)
        case .leftMouseDragged: d.web.mouseDragged(with:event)
        case .leftMouseUp: d.web.mouseUp(with:event)
        default: throw HostError("Unsupported mouse event")
        }
    }

    @MainActor static func shortcut(_ d:Desktop, key:String, code:UInt16) async throws {
        let count = d.layout.spaces.count
        let before = d.layout.active
        let app = Application()
        app.desktop = d
        let old = NSApp.mainMenu
        defer { NSApp.mainMenu = old }
        app.menus(d.profile.name)
        guard let event = NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:[.command],
                  timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:d.window.windowNumber,
                  context:nil,characters:key,charactersIgnoringModifiers:key,isARepeat:false,keyCode:code),
              NSApp.mainMenu?.performKeyEquivalent(with:event) == true else {
            throw HostError("Unbound ⌘"+key)
        }
        try await wait("workspace and PTY via ⌘"+key) {
            d.layout.spaces.count == count+1 && d.layout.active != before &&
            d.frameGuard.lastBatch > 0 && d.focused?.view.isHidden == false && (d.focused?.view.foreground ?? 0)>1
        }
        guard d.current.tree.all.count == 1 && d.window.firstResponder === d.focused?.view else {
            throw HostError("New workspace did not focus a single live terminal")
        }
        d.removePane(d.layout.active)
        try await wait("return to original workspace") { d.layout.active == before && d.frameGuard.lastBatch > 0 }
    }

    @MainActor static func windowHit(_ d:Desktop,_ point:NSPoint) -> NSView? {
        // Start above the full-size content view so the window's own
        // traffic lights and title-bar views participate in the check.
        var root:NSView=d.stage
        while let parent=root.superview {root=parent}
        return root.hitTest(d.stage.convert(point,to:root.superview))
    }

    @MainActor static func checkHit(_ d:Desktop, _ selector:String, draggable:Bool) async throws {
        let point = try await center(d,selector)
        let hit = windowHit(d,point)
        guard draggable ? hit === d.drag : hit?.isDescendant(of:d.web) == true else {
            throw HostError("Incorrect native hit test at \(point) for \(selector), got \(String(describing:hit))")
        }
    }

    @MainActor static func click(_ d:Desktop, _ selector:String, clicks:Int = 1) async throws {
        try await checkHit(d,selector,draggable:false)
        let point=try await center(d,selector)
        try mouse(d,.leftMouseDown,point,clicks:clicks)
        try mouse(d,.leftMouseUp,point,clicks:clicks)
    }

    @MainActor static func railGestures(_ d:Desktop) async throws {
        let first=d.layout.active
        try await checkHit(d,".rail-tools > .grow",draggable:true)
        try await checkHit(d,".rail-tools .more",draggable:false)
        let newWorkspace = #".rail-tools [aria-label^="New workspace"]"#
        let plus=try await center(d,newWorkspace)
        // Check the actual dead spot from the report, including the last
        // point immediately before the button, rather than only the center.
        for y in [7.0,17.0,30.0] {
            for offset in [14.0,35.0,95.0,150.0] {
                let p=NSPoint(x:plus.x-offset,y:y)
                let hit=windowHit(d,p)
                guard hit === d.drag else {
                    throw HostError("Dead area before the workspace plus at \(p), got \(String(describing:hit))")
                }
            }
        }
        try await click(d,newWorkspace)
        try await wait("plus button creates a workspace") { d.layout.spaces.count==2 && d.frameGuard.lastBatch>0 }
        let second=d.layout.active
        let secondSpace=d.current.key
        try await click(d,".history button:first-child")
        try await wait("focus history back") {d.layout.active==first && d.frameGuard.lastBatch>0}
        try await click(d,".history button:last-child")
        try await wait("focus history forward") {d.layout.active==second && d.frameGuard.lastBatch>0}
        // Start from a row, not a dedicated drag handle, and keep the focused PTY.
        let start=try await center(d,".workspace:nth-of-type(2) .strip-name")
        let end=try await center(d,".workspace:first-of-type .project-name")
        try mouse(d,.leftMouseDown,start)
        try mouse(d,.leftMouseDragged,end)
        try await Task.sleep(nanoseconds:70_000_000)
        try mouse(d,.leftMouseUp,end)
        try await wait("drag a workspace by its session row") {d.layout.spaces.first?.key==secondSpace}
        guard d.layout.active==second else {throw HostError("Reorder changed focus")}
        try await Task.sleep(nanoseconds:90_000_000)
        try await click(d,".workspace:nth-of-type(2) .pill")
        try await wait("jump via status pill") {d.layout.active==first && d.frameGuard.lastBatch>0}
        _=try await d.web.evaluateJavaScript("""
          document.querySelector('.workspace:first-of-type').dispatchEvent(new MouseEvent('contextmenu',
            {clientX:80,clientY:80,bubbles:true,cancelable:true}))
          """)
        try await waitForElement(d,".rail-menu button:first-child")
        try await click(d,".rail-menu button:first-child")
        try await waitForElement(d,".workspace.editing input")
        let renamed=try await d.web.evaluateJavaScript("""
          (()=>{
            const input=document.querySelector('.workspace.editing input')
            if(!input)return false
            input.value='Renamed workspace'
            input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
            return true
          })()
          """)
        guard renamed as? Bool == true else {throw HostError("Missing inline rename")}
        try await wait("inline rename") { d.layout.spaces.first?.name=="Renamed workspace" }
        d.removePane(second)
        try await wait("remove temporary workspace") { d.layout.spaces.count==1 && d.frameGuard.lastBatch>0 }
        guard !d.history.canGoBack && !d.history.canGoForward else {throw HostError("Stale history")}
        let rail=try await center(d,".rail-handle")
        let before=d.layout.sidebar
        let left=NSPoint(x:rail.x-55,y:rail.y)
        let origin=d.focused!.view.frame.minX
        try mouse(d,.leftMouseDown,rail)
        try mouse(d,.leftMouseDragged,left)
        try await wait("resizing sidebar live") { d.focused?.view.frame.minX==origin-55 }
        try mouse(d,.leftMouseUp,left)
        try await wait("sidebar width saved") { d.layout.sidebar==before-55 && d.frameGuard.lastBatch>0 }
        try await click(d,".rail-handle",clicks:2)
        try await wait("reset sidebar via double-click") {d.layout.sidebar==before && d.frameGuard.lastBatch>0}
        print("Passed workspace creation, history, drag reorder, status pill focus, inline rename, sidebar drag and reset.")
    }

    @MainActor static func windowControls(_ d:Desktop) async throws {
        try await shortcut(d,key:"n",code:45)
        d.window.makeFirstResponder(d.web)
        try await shortcut(d,key:"t",code:17)
        for _ in 0..<2 {
            try await checkHit(d,".toolbar > .grow",draggable:true)
            try await checkHit(d,".crumbs",draggable:true)
            try await checkHit(d,".toolbar .layout-tools button",draggable:false)
            try await checkHit(d,".toolbar .toolbar-button",draggable:false)
            d.perform("sidebar")
            try await wait("sidebar toggle") { d.frameGuard.lastBatch>0 }
        }
        try await railGestures(d)
        try await paneGestures(d)
        print("Passed ⌘N, ⌘T, PTY focus, window drag regions with and without sidebar and clickable toolbar controls.")
    }

    @MainActor static func compactDrag(_ d:Desktop) async throws {
        // The tree needs 454 points. Growing the sidebar by 53 in a 940 pt
        // window crosses the compact threshold while the button is down.
        func settled(_ width:CGFloat) -> Bool {
            d.panes.values.allSatisfy { !$0.view.isHidden } && d.panes.values.map { $0.view.frame.maxX }.max()==width
        }
        d.window.setContentSize(NSSize(width:940,height:810))
        try await wait("prepare width boundary") { settled(940) }
        let before=d.layout.sidebar, active=d.layout.active, ratios=d.current.tree
        for (amount,count) in [(53,1),(-53,4)] {
            let start=try await center(d,".rail-handle")
            let end=NSPoint(x:start.x+CGFloat(amount),y:start.y)
            let original=d.layout.sidebar
            try mouse(d,.leftMouseDown,start)
            try mouse(d,.leftMouseDragged,end)
            try await wait("sidebar crosses compact boundary") {
                d.panes.values.filter { !$0.view.isHidden }.count==count
            }
            // Allow subsequent layout and ResizeObserver passes to settle.
            try await Task.sleep(nanoseconds:100_000_000)
            let held=try await center(d,".rail-handle")
            guard abs(held.x-end.x)<1, d.layout.sidebar==original,
                  d.panes.values.filter({ !$0.view.isHidden }).count==count else {
                throw HostError("Sidebar bounced while held at \(end.x), returned to \(held.x)")
            }
            try mouse(d,.leftMouseUp,end)
            try await wait("compact drag commit") { d.layout.sidebar==original+amount && d.frameGuard.lastBatch>0 }
        }
        guard d.layout.sidebar==before,d.layout.active==active,d.current.tree==ratios else {
            throw HostError("Crossing compact mode changed the active tab or split tree")
        }
        d.window.setContentSize(NSSize(width:1272,height:810))
        try await wait("restore standard window size") { settled(1272) }
        print("Passed live sidebar resize into and out of compact tabs without losing focus or split ratios.")
    }

    @MainActor static func petCursors(_ d: Desktop) async throws {
        let active = d.layout.active
        let panes = d.visible.compactMap { d.panes[$0] }
        let others = panes.filter { $0.key != active }
        guard others.count >= 2 else { throw HostError("Cursor fixture requires two background panes") }
        // Give the invisible fixture a fresh cat and dog in real terminal
        // frames. It is never key, so this cannot set the user's cursor.
        d.petOverlay.setOccluded(false)
        defer {
            d.petOverlay.pointerLeft()
            d.petOverlay.setOccluded(!d.window.occlusionState.contains(.visible))
            if d.layout.active != active { d.reveal(active) }
            d.syncPets()
            d.petOverlay.retainWorkspaces(Set(d.layout.spaces.map(\.key)))
        }
        let inputs = panes.map { PetPaneInput(id:$0.key,rect:$0.view.frame,active:$0.key == active,status:.shell) }
        d.petOverlay.updateLayout(workspaceKey:"cursor-fixture", in:d.stage.bounds, panes:inputs, dividers:[])
        var previous: NSCursor?
        for pet in others.prefix(2) {
            let view = pet.view
            let point = NSPoint(x:view.frame.midX, y:view.frame.maxY - 32)
            let location = d.stage.convert(point, to:nil)
            guard d.window.terminal(at:location) === view else { throw HostError("Pet intercepted terminal hit test") }
            // A continuous visit keeps the first toy across panes. Start a
            // fresh visit for each resident so both native images are tested.
            d.petOverlay.pointerLeft()
            d.window.onMouseMoved?(location)
            try await wait("pixel cursor over background terminal") { view.petCursor != nil }
            guard let cursor = view.petCursor, cursor !== previous, cursor.hotSpot == NSPoint(x:11,y:11),
                  cursor.image.size == NSSize(width:23,height:23),
                  panes.allSatisfy({ $0.key == pet.key || $0.view.petCursor == nil }) else {
                throw HostError("Unexpected toy, hotspot or cursor on another pane")
            }
            previous = cursor
        }
        let view = others[1].view
        let point = NSPoint(x:view.frame.midX,y:view.frame.maxY - 32)
        // With one diner, each shake must spend exactly one portion.
        d.petOverlay.updateLayout(workspaceKey:"feeding-fixture", in:d.stage.bounds,
                                  panes:inputs.filter { $0.id == others[1].key }, dividers:[])
        func stroke(_ dx: CGFloat) {
            let shake = NSPoint(x:point.x + dx, y:point.y)
            d.window.onMouseMoved?(d.stage.convert(shake,to:nil))
        }
        // Count the single gold highlight per piece on the actual NSCursor.
        // Sample one pixel per point even when AppKit supplies a Retina image.
        func checkJar(_ expected: Int) throws {
            guard let cursor = view.petCursor, cursor !== previous, d.layout.active == active,
                  cursor.hotSpot == NSPoint(x:11,y:11), cursor.image.size == NSSize(width:23,height:23),
                  let tiff = cursor.image.tiffRepresentation, let bitmap = NSBitmapImageRep(data:tiff),
                  bitmap.samplesPerPixel == 4, bitmap.bitsPerSample == 8 else {
                throw HostError("Missing or incorrect native treat jar")
            }
            // Sample raw RGBA so NSColor conversion cannot shift the sRGB highlight.
            var pixel = [Int](repeating: 0, count: 4)
            var count = 0
            for y in 0..<PetCursor.side {
                for x in 0..<PetCursor.side {
                    bitmap.getPixel(&pixel, atX: x * bitmap.pixelsWide / PetCursor.side,
                                    y: y * bitmap.pixelsHigh / PetCursor.side)
                    if pixel == [0xff, 0xd9, 0x85, 0xff] { count += 1 }
                }
            }
            guard count == expected else { throw HostError("Expected \(expected) pieces in the jar, saw \(count)") }
            previous = cursor
        }
        // All events can arrive in one render tick, before a pet takes a bite.
        for remaining in [6, 3, 0, 0] {
            stroke(-22); stroke(22); stroke(-22)
            if remaining == 6 { try checkJar(9) }
            stroke(22)
            try checkJar(remaining) // A separate empty rattle must still show zero.
        }
        try mouse(d,.leftMouseDown,point,viaWindow:true)
        guard view.petCursor == nil else { throw HostError("The press did not restore the work cursor") }
        try mouse(d,.leftMouseUp,point,viaWindow:true)
        d.reveal(others[1].key)
        d.window.onMouseMoved?(d.stage.convert(point,to:nil))
        try await Task.sleep(nanoseconds:120_000_000)
        guard view.petCursor == nil else { throw HostError("A focused terminal reattached a toy") }
        print("Passed native pet cursors, feeding gesture, click-through and immediate release on mouse-down.")
    }

    @MainActor static func completionSignals(_ d:Desktop,_ first:Pane) async throws {
        guard let other=d.panes.values.first(where:{ $0.key != first.key && !$0.view.isHidden }) else {
            throw HostError("Missing second visible terminal")
        }
        let frames=d.panes.mapValues { $0.view.frame }
        let motion = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        for p in [first,other] {
            p.session.note(.result)
            d.changed("attention",p.key)
            guard let ring=p.completionRing, ring.frame==p.view.frame, ring.superview===d.stage,
                  windowHit(d,NSPoint(x:ring.frame.midX,y:ring.frame.midY))===p.view,
                  windowHit(d,NSPoint(x:ring.frame.midX,y:ring.frame.minY+3))===p.view else {
                throw HostError("Completion signal moved or intercepted the terminal")
            }
        }
        let attention=first.state.attention
        func moving(_ p:Pane) -> Bool { (p.completionRing?.layer?.sublayers?.count ?? 0)>1 }
        guard moving(first)==motion else {throw HostError("Unexpected completion animation")}
        d.perform("openSettings",["text":"app"])
        try await waitForElement(d,".settings-swatch")
        guard try await d.web.evaluateJavaScript("""
            document.querySelector('[aria-label="Workspace pets"]')?.closest('.setting')?.textContent.includes('kibble')
            """) as? Bool == true else { throw HostError("Missing pet feeding hint in App settings") }
        _=try await d.web.evaluateJavaScript("document.querySelector('.settings-swatch').click(); true")
        try await waitForElement(d,".completion-swatches button[aria-pressed=true]")
        _=try await d.web.evaluateJavaScript("document.querySelector('.completion').scrollIntoView({block:'center'}); true")
        guard d.stage.subviews.allSatisfy({ !($0 is CompletionRing) }),
              d.layout.completion == .white, d.windowState(forCore:true)["completionColor"]==nil else {
            throw HostError("Completion signal leaked outside the terminal")
        }
        let hover=try await d.web.evaluateJavaScript("""
          (()=>{
            const swatches=document.querySelectorAll('.completion-swatches button')
            const lagoon=document.querySelector('.completion-swatches [aria-label=Lagoon]')
            lagoon.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}))
            return swatches.length===12 && document.querySelector('.completion [aria-pressed=true]').title==='White'
          })()
          """)
        try await Task.sleep(nanoseconds:80_000_000)
        guard hover as? Bool == true, d.layout.completion == .white,
              try await d.web.evaluateJavaScript("document.querySelector('.completion-picker b').textContent") as? String == "Lagoon"
        else {throw HostError("Swatch preview persisted or palette missing")}
        try await click(d,".completion-swatches [aria-label=Lagoon]")
        try await wait("color preference") {d.layout.completion.key=="tide"}
        d.perform("completionColor",["text":"#broken"])
        guard d.layout.completion.key=="tide" else {throw HostError("Invalid completion color")}
        if motion {
            try await click(d,".completion .replay")
            // This fixture's window is invisible. WebKit suspends animation
            // time in hidden documents, so sample the real tracks explicitly.
            let sampled=try await d.web.evaluateJavaScript("""
              (()=>{
                const list=document.querySelector('.arrival').getAnimations({subtree:true})
                if (!list.every(a=>a.effect.getTiming().duration===1200 && a.effect.getTiming().iterations===1)) return false
                for (const animation of list) { animation.pause(); animation.currentTime=240 }
                return list.some(a=>a.animationName==='comet-lap') && list.some(a=>a.animationName==='reveal-glow') &&
                    getComputedStyle(document.querySelector('.arrival svg')).opacity==='1'
              })()
              """)
            guard sampled as? Bool == true else {throw HostError("Missing one-shot comet preview")}
            try await snap(d,"completion-comet")
            _=try await d.web.evaluateJavaScript("document.querySelector('.arrival').getAnimations({subtree:true}).forEach(a=>a.finish())")
        }
        try await snap(d,"completion-glow")
        guard first.state.attention==attention, first.state.unread, other.state.unread,
              try await d.web.evaluateJavaScript("""
                document.querySelector('.arrival').getAnimations({subtree:true}).length===0 &&
                getComputedStyle(document.querySelector('.arrival-glow')).opacity==='1' &&
                getComputedStyle(document.querySelector('.arrival svg')).opacity==='0'
                """) as? Bool == true
        else {throw HostError("Preview changed attention or continued running")}
        d.perform("terminal")
        try await wait("restore unread after settings") {d.frameGuard.lastBatch>0 && first.completionRing != nil}
        guard let ring=first.completionRing, !moving(first), !moving(other),
              d.panes.mapValues({$0.view.frame})==frames else {throw HostError("Repeated or displaced completion signal")}
        first.session.note(.result)
        d.changed("attention",first.key)
        d.acknowledge(first,attention)
        guard first.completionRing===ring, moving(first)==motion else {throw HostError("Lost newer unread result")}
        try await wait("static glow after one lap") { !moving(first) }
        d.changed("metadata",first.key)
        guard first.completionRing===ring, !moving(first) else {throw HostError("Metadata replayed completion")}
        first.view.onHuman()
        guard first.completionRing==nil, ring.superview==nil, other.completionRing != nil else {
            throw HostError("Reading one pane cleared another")
        }
        d.acknowledge(other,other.state.attention)
        guard other.completionRing==nil else {throw HostError("Stale completion signal")}
        // Returning to a workspace whose active pane finished while hidden must
        // present the completion ring instead of silently acknowledging it, and
        // subsequent non-fresh observation ticks must not clear it either.
        d.perform("workspace")
        try await wait("switch to temporary workspace") { d.layout.spaces.count==2 && first.view.isHidden && d.frameGuard.lastBatch>0 }
        let tempPane = d.layout.active
        first.session.note(.result)
        d.changed("observation",first.key,freshAttention:true)
        guard first.state.unread, first.completionRing==nil else { throw HostError("Hidden result unexpectedly rendered or cleared") }
        d.perform("space-0")
        try await wait("return to workspace preserves completion ring") {
            !first.view.isHidden && d.frameGuard.lastBatch>0 && first.completionRing != nil
        }
        guard first.state.unread, first.completionRing != nil else { throw HostError("Workspace switch wiped unread completion ring") }
        d.changed("observation",first.key)
        guard first.state.unread, first.completionRing != nil else { throw HostError("Routine observation cleared prior unread completion") }
        first.view.onHuman()
        guard !first.state.unread, first.completionRing==nil else { throw HostError("Interaction failed to clear completion ring") }
        d.removePane(tempPane)
        try await wait("cleanup temporary workspace") { d.layout.spaces.count==1 && d.frameGuard.lastBatch>0 }
        print("Passed click-through native completion, per-result playback, settings preview and independent reads.")
    }

    @MainActor static func dividerGestures(_ d: Desktop, _ first: Pane) async throws {
        let vertical = ".canvas > .split > .handle.x"
        let horizontal = ".canvas > .split > .split > .handle.y"
        d.perform("markUnread",["target":first.key])
        guard let ring=first.completionRing else { throw HostError("Missing resize signal") }
        for (selector,dx,dy) in [(vertical,55.0,0.0),(horizontal,0.0,45.0)] {
            func neutral() async throws -> Bool {
                try await d.web.evaluateJavaScript("""
                  getComputedStyle(document.querySelector('\(selector)'), '::before').backgroundColor ===
                  getComputedStyle(document.querySelector('.canvas')).backgroundColor
                  """) as? Bool == true
            }
            let start = try await center(d,selector)
            guard let hit = d.stage.hitTest(d.stage.convert(start,to:d.stage.superview)), hit.isDescendant(of:d.web) else {
                throw HostError("Divider intercepted by a native view at \(start)")
            }
            // A diagonal pointer path must still move only the intended axis.
            let end = NSPoint(x:start.x+(dx==0 ? 37:dx),y:start.y+(dy==0 ? -26:dy))
            let old = first.view.frame
            let geometry = d.geometry
            try mouse(d,.mouseMoved,start)
            try await Task.sleep(nanoseconds:30_000_000)
            guard try await neutral() else { throw HostError("A passing pointer lit up a divider") }
            try mouse(d,.leftMouseDown,start)
            try mouse(d,.leftMouseDragged,end)
            try await wait("live native resize while the button is down") { first.view.frame != old }
            let preview = first.view.frame
            guard first.completionRing===ring, ring.frame==preview else { throw HostError("Completion ring detached during resize") }
            guard try await !neutral() else { throw HostError("Missing active resize highlight") }
            guard d.geometry==geometry else {throw HostError("Persisted a speculative drag") }
            try mouse(d,.leftMouseUp,end)
            try await wait("commit divider \(selector)") { d.geometry > geometry && d.frameGuard.lastBatch > 0 }
            guard try await neutral() else { throw HostError("Divider highlight survived release") }
            print("Drag \(selector) from \(old.size) to \(preview.size) then \(first.view.frame.size)")
            guard d.window.firstResponder === d.focused?.view else {throw HostError("Terminal input lost during resize")}
            guard abs(preview.width-old.width-dx)<1.1, abs(preview.height-old.height-dy)<1.1,
                  preview == first.view.frame else { throw HostError("Divider moved the wrong track or failed live resize") }
        }
        d.acknowledge(first,first.state.attention)
        try await compactDrag(d)
    }
}

extension NativeSmoke {
    @MainActor static func railFixture(_ d:Desktop) async throws {
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let control=config.userContentController
        control.add(d,name:"geju") // Desktop ignores all messages from this other view.
        control.addUserScript(WKUserScript(source:"window.gejuDocument='sample'",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        let web=WKWebView(frame:NSRect(x:0,y:0,width:1300,height:1070),configuration:config)
        d.stage.addSubview(web)
        defer {
            control.removeScriptMessageHandler(forName:"geju")
            web.stopLoading()
            web.removeFromSuperview()
        }
        web.loadFileURL(d.index,allowingReadAccessTo:d.index.deletingLastPathComponent())
        try await wait("Flight Strip fixture") { !web.isLoading && web.url != nil }
        let script=try String(contentsOfFile:"app/Tests/FlightStrips.fixture.js",encoding:.utf8)
        _=try await web.evaluateJavaScript(script)
        try await Task.sleep(nanoseconds:170_000_000)
        let ok=try await web.evaluateJavaScript("""
          (() => {
            const $=s=>document.querySelector(s)
            const all=s=>Array.from(document.querySelectorAll(s))
            const geo=s=>$(s).getBoundingClientRect()
            const count=$('.selected .project-name .badge.signal')
            const motion=matchMedia('(prefers-reduced-motion:no-preference)').matches
            const gestures={gemini:'mascot-flap',openai:'mascot-meter',claude:'mascot-pinch',shell:'mascot-return'}
            const signature=Object.entries(gestures).every(([provider,gesture])=>{
              const svg=$('.strip-body > .agent-sprite[data-state=running][data-provider='+provider+']')
              if (!svg || svg.querySelector('circle[stroke-dasharray]')) return false
              const animations=svg.getAnimations({subtree:true})
              return motion ? animations.some(a=>a.animationName===gesture) : animations.length===0
            })
            return all('.workspace').length===5 && all('.strip').length===28 &&
              all('.badge.signal').length===3 && count?.getAttribute('aria-label')==='1 unread result' &&
              count.offsetWidth===15 && count.offsetHeight===15 && count.querySelectorAll('svg path').length===1 &&
              count.getBoundingClientRect().left-geo('.selected .project-name b').right===7 &&
              getComputedStyle(count).backgroundImage==='none' &&
              $('.badge.signal[data-signal=input]') && $('.badge.signal[data-signal=manual]') &&
              geo('.workspace').top>=geo('.rail-sep').bottom && geo('.chief-pin').top===39 && geo('.workspace').left===13 &&
              Math.abs(geo('.workspace').height-183)<6 &&
              all('.strip-body').every(el=>el.offsetHeight===20 && el.scrollWidth<=el.offsetWidth) &&
              all('.strip-body > svg.agent-sprite').length===28 &&
              all('.strip-body > .agent-sprite').every(el=>{
                const rect=el.getBoundingClientRect()
                return rect.width===14 && rect.height===14 && el.getAttribute('aria-hidden')==='true'
              }) &&
              signature && $('.strip-body > .agent-sprite.is-stale[data-state=ready]') &&
              all('.strip-body > .agent-sprite[data-state=ready]').every(el=>!el.getAnimations({subtree:true}).length) &&
              $('.strip.approve .mascot-badge') && $('.strip.done .mascot-badge') &&
              $('.strip.current .agent-sprite[data-provider=openai][data-state=running]') &&
              $('.strip.serving .agent-sprite[data-provider=shell][data-state=running]') &&
              $('.tab .agent-sprite[data-provider=shell]') &&
              $('.selected .project-path').textContent==='~/GitHub/geju' &&
              $('.strip.current .strip-name').textContent==='Audit plan and summarize findings' &&
              $('.strip.current .pill').textContent==='running · 1m' &&
              $('.serving .pill').textContent===':5173' &&
              !$('.rail').textContent.includes(':51373') && !$('.rail').textContent.includes(':52143') &&
              all('.current .focus-mark').length===1 &&
              all('.tab-row').length===all('.leaf').length
          })()
          """)
        let snapshot=WKSnapshotConfiguration()
        snapshot.rect=NSRect(x:0,y:0,width:448,height:1070)
        try await capture(web,"flight-strips",configuration:snapshot)
        guard ok as? Bool == true else {throw HostError("Flight Strip geometry or status presentation")}
        // Simulate a UI hot reload onto the original host, whose native
        // title bar was hard-coded to x=76 through sidebar-56, height 41.
        _=try await web.evaluateJavaScript("""
          window.projectModern = window.gejuReceive
          window.gejuReceive = state => {
            delete state.navigation
            state.sidebar=268
            window.projectModern(state)
          }
          void 0
          """)
        _=try await web.evaluateJavaScript(script)
        try await Task.sleep(nanoseconds:100_000_000)
        let compatible=try await web.evaluateJavaScript("""
          (() => {
            const drag=document.querySelector('.rail-tools.legacy .grow').getBoundingClientRect()
            const plus=document.querySelector('.rail-tools [aria-label^="New workspace"]').getBoundingClientRect()
            return drag.left===76 && drag.right===212 && drag.bottom===41 && plus.left===drag.right
          })()
          """)
        guard compatible as? Bool == true else {throw HostError("Legacy drag span does not abut the plus")}
        print("Passed Flight Strip card bounds, mascot size, gestures and state, row density, focused title, ages and server ports.")
    }
}

extension NativeSmoke {
    // A WKWebView snapshot alone omits both AppKit overlays. Render their
    // actual layers over the WebKit fixture, leaving all terminal text out.
    @MainActor static func snapDrag(_ d:Desktop,_ name:String) async throws {
        try await Task.sleep(nanoseconds:50_000_000)
        let web=try await d.web.takeSnapshot(configuration:nil)
        guard let image=d.window.dragImage else {throw HostError("Drag ended before capture")}
        let size=d.stage.bounds.size
        let result=NSImage(size:size,flipped:false) { rect in
            web.draw(in:rect)
            guard let ctx=NSGraphicsContext.current?.cgContext else {return false}
            for view in [d.dropPreview,image] as [NSView] where !view.isHidden {
                ctx.saveGState()
                ctx.translateBy(x:view.frame.minX,y:size.height-view.frame.maxY)
                view.layer?.render(in:ctx)
                ctx.restoreGState()
            }
            return true
        }
        guard let tiff=result.tiffRepresentation,let bitmap=NSBitmapImageRep(data:tiff),
              let png=bitmap.representation(using:.png,properties:[:]) else {throw HostError("Drag capture failed")}
        try png.write(to:URL(fileURLWithPath:".build/screens/"+name+".png"))
    }

    @MainActor static func snapSplit(_ d:Desktop,_ name:String) async throws {
        let web=try await d.web.takeSnapshot(configuration:nil)
        guard let anim=d.splitAnimation else {throw HostError("Split animation ended before capture")}
        let overlay=anim.overlay
        let size=d.stage.bounds.size
        let result=NSImage(size:size,flipped:false) { rect in
            web.draw(in:rect)
            guard let ctx=NSGraphicsContext.current?.cgContext else {return false}
            let prev=NSGraphicsContext.current
            ctx.saveGState()
            ctx.translateBy(x:0,y:size.height)
            ctx.scaleBy(x:1,y:-1)
            NSGraphicsContext.current=NSGraphicsContext(cgContext:ctx,flipped:true)
            let pal=overlay.palette
            // Draw the two live Ghostty terminal surfaces at their current animated positions.
            let parentAlpha=d.panes[anim.parentKey]?.view.alphaValue ?? 1
            let parentVisible = anim.horizontal
                ? NSRect(x:anim.fromTerminal.minX,y:anim.fromTerminal.minY,
                         width:max(0,min(anim.fromTerminal.width,anim.fullLeaf.minX+overlay.kinematics.aEnd-anim.fromTerminal.minX)),
                         height:anim.fromTerminal.height)
                : NSRect(x:anim.fromTerminal.minX,y:anim.fromTerminal.minY,
                         width:anim.fromTerminal.width,
                         height:max(0,min(anim.fromTerminal.height,anim.fullLeaf.minY+overlay.kinematics.aEnd-anim.fromTerminal.minY)))
            pal.terminal.withAlphaComponent(parentAlpha).setFill()
            parentVisible.fill()
            let shift=overlay.kinematics.bStart-anim.secondStart
            let childStage = anim.horizontal
                ? NSRect(x:anim.fullLeaf.minX+overlay.kinematics.bStart+pal.border,y:anim.childTerminal.minY,
                         width:max(0,anim.fullLeaf.maxX-pal.border-(anim.fullLeaf.minX+overlay.kinematics.bStart+pal.border)),
                         height:anim.childTerminal.height)
                : NSRect(x:anim.childTerminal.minX,y:anim.fullLeaf.minY+overlay.kinematics.bStart+pal.border+30,
                         width:anim.childTerminal.width,
                         height:max(0,anim.fullLeaf.maxY-pal.border-(anim.fullLeaf.minY+overlay.kinematics.bStart+pal.border+30)))
            let visibleChild = childStage.intersection(anim.childTerminal.offsetBy(dx:anim.horizontal ? shift : 0,dy:anim.horizontal ? 0 : shift))
            if !visibleChild.isNull && visibleChild.width > 0 && visibleChild.height > 0 {
                pal.terminal.setFill()
                visibleChild.fill()
            }
            ctx.translateBy(x:overlay.frame.minX,y:overlay.frame.minY)
            overlay.bounds.clip()
            overlay.draw(overlay.bounds)
            NSGraphicsContext.current=prev
            ctx.restoreGState()
            return true
        }
        guard let tiff=result.tiffRepresentation,let bitmap=NSBitmapImageRep(data:tiff),
              let png=bitmap.representation(using:.png,properties:[:]) else {throw HostError("Split capture failed")}
        try png.write(to:URL(fileURLWithPath:".build/screens/"+name+".png"))
    }

    @MainActor static func paneGestures(_ d:Desktop) async throws {
        let original=d.layout.active
        func pointer(_ type:NSEvent.EventType,_ point:NSPoint) throws {
            try mouse(d,type,point)
        }
        func tab(_ key:String) -> String { ".tab[data-move=\"\(key)\"]" }
        func grip(_ key:String) -> String { ".pane-grip[data-move=\"\(key)\"]" }
        func point(_ key:String,_ x:Double=0.5,_ y:Double=0.5) -> NSPoint {
            let r=d.panes[key]!.view.frame
            return NSPoint(x:r.minX+r.width*x,y:r.minY+r.height*y)
        }
        func settled() -> Bool { d.frameGuard.lastBatch>0 && d.focused?.view.isHidden==false }
        func start(_ selector:String,_ target:NSPoint,_ zone:PaneMove.Zone) async throws {
            let start=try await center(d,selector)
            let ready=try await d.web.evaluateJavaScript("""
              (()=>{
                const element=document.querySelector('\(selector)')
                const hit=document.elementFromPoint(\(start.x),\(start.y))
                if(element.contains(hit))return 'ready'
                const strip=element.parentElement
                return JSON.stringify({left:element.getBoundingClientRect().left,
                    width:element.offsetWidth, strip:strip.clientWidth, scroll:strip.scrollLeft,
                    hit:hit?.closest('[data-move]')?.dataset.move})
              })()
              """)
            guard windowHit(d,start)?.isDescendant(of:d.web)==true, ready as? String=="ready" else {
                throw HostError("Unreachable drag handle \(selector) at \(start) \(String(describing:ready))")
            }
            try pointer(.leftMouseDown,start)
            try pointer(.leftMouseDragged,target)
            try await wait("visible drag image over WebKit and Ghostty") {
                d.window.dragImage?.isHidden == false
            }
            guard let image=d.window.dragImage, let drag=d.paneDrag,
                  d.stage.subviews.last === image, d.stage.bounds.contains(image.frame),
                  image.frame.contains(target), image.hitTest(image.frame.origin) == nil,
                  d.window.dragCursor == .closedHand, !d.window.areCursorRectsEnabled,
                  image.count == (drag.whole ? d.current.tree.group(containing:drag.source)?.tabs.count : 1),
                  image.title.stringValue == (d.layout.names[drag.source] ?? d.panes[drag.source]?.name),
                  image.frame.width<=285 else {
                throw HostError("Drag image missing its source, cursor, count or centered pointer placement")
            }
            try await waitForElement(d,drag.whole ? ".tab-row[data-drag-source]" : ".tab[data-drag-source]")
            if zone == .tabs {
                try await waitForElement(d,".tab[data-insert]")
            } else {
                try await wait("native \(zone) drop highlight from \(selector)") {
                    d.dropPreview.zone==zone && !d.dropPreview.isHidden
                }
                let views=d.stage.subviews
                guard d.dropPreview.frame.contains(target), let hit=windowHit(d,target) as? GhosttyNSView,
                      let terminal=views.firstIndex(of:hit), let preview=views.firstIndex(of:d.dropPreview),
                      terminal < preview, preview < views.count-1 else {
                    throw HostError("Drop zone \(zone) at \(d.dropPreview.frame) did not cover \(target) above the terminal, hit \(String(describing:windowHit(d,target)))")
                }
            }
        }
        func move(_ selector:String,_ target:NSPoint,_ zone:PaneMove.Zone) async throws {
            let layout=d.layout,rev=d.geometry
            try await start(selector,target,zone)
            if zone == .tabs && d.paneDrag?.whole==false { try await snapDrag(d,"tab-insertion") }
            if zone == .center && d.window.dragImage?.count==2 { try await snapDrag(d,"pane-swap") }
            if zone == .top { try await snapDrag(d,"tab-split") }
            guard d.layout==layout && d.geometry==rev && !d.dropPreview.blocked else {
                throw HostError("Speculative drag mutated the layout or rejected a legal move")
            }
            try pointer(.leftMouseUp,target)
            try await wait("drop \(zone)") {
                d.geometry>rev && settled() && d.dropPreview.isHidden && d.paneDrag==nil && d.window.dragImage==nil
            }
            guard d.layout.valid() && d.window.firstResponder === d.focused?.view &&
                  d.window.dragCursor == nil && d.window.areCursorRectsEnabled else {
                throw HostError("Pane move lost focus, leaked drag cursor or corrupted layout")
            }
        }
        d.perform("workspace")
        try await wait("first temporary pane") { settled() && d.layout.active != original }
        let a=d.layout.active
        try await waitForElement(d,".tab-row .tab:only-child")
        d.perform("x")
        try await wait("second temporary pane") { settled() && d.layout.visible.count==2 && d.panes[a]?.view.isHidden==false }
        let b=d.layout.active
        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            guard let anim=d.splitAnimation, anim.horizontal, anim.parentKey==a, anim.childKey==b,
                  anim.overlay.superview === d.stage, anim.overlay.hitTest(NSPoint(x:12,y:12)) == nil else {
                throw HostError("Missing horizontal split animation")
            }
            let k0=SplitKinematics(progress:0,total:anim.totalSpan,firstSpan:anim.firstSpan,secondStart:anim.secondStart)
            guard k0.aEnd==anim.totalSpan && k0.bStart==anim.totalSpan && k0.feather==0 else {
                throw HostError("Split animation did not start seamlessly from the parent pane")
            }
            guard d.stepSplitAnimationForTesting(progress:0.22),
                  let midK=d.splitAnimation?.overlay.kinematics,
                  midK.bStart>midK.aEnd, midK.aEnd>=anim.firstSpan, midK.bStart>=anim.secondStart,
                  midK.feather>0,
                  d.panes[a]?.view.frame==anim.fromTerminal,
                  d.panes[a]?.view.layer?.mask != nil else {
                throw HostError("Horizontal split did not defer parent reflow with feathered clip")
            }
            try await snapSplit(d,"split-x-mid")
            guard d.stepSplitAnimationForTesting(progress:0.70),
                  let settleK=d.splitAnimation?.overlay.kinematics,
                  settleK.aEnd>=anim.firstSpan, settleK.bStart>=anim.secondStart,
                  settleK.aEnd<=midK.aEnd, settleK.bStart<=midK.bStart else {
                throw HostError("Horizontal split overshot or failed to settle monotonically")
            }
            try await snapSplit(d,"split-x-settle")
            _=d.stepSplitAnimationForTesting(progress:1)
            guard d.splitAnimation == nil, anim.overlay.superview == nil,
                  d.panes[a]?.view.frame == anim.parentTerminal,
                  d.panes[a]?.view.layer?.mask == nil,
                  d.panes[b]?.view.layer?.mask == nil,
                  d.panes[b]?.view.layer?.affineTransform().isIdentity == true else {
                throw HostError("Horizontal split teardown left stale overlay, mask, or uncommitted parent frame")
            }

            d.perform("y")
            try await wait("temporary vertical split") { settled() && d.layout.visible.count==3 }
            let splitY=d.layout.active
            guard let animY=d.splitAnimation, !animY.horizontal, animY.parentKey==b, animY.childKey==splitY,
                  d.stepSplitAnimationForTesting(progress:0.24),
                  d.panes[b]?.view.frame == animY.fromTerminal,
                  d.panes[b]?.view.layer?.mask != nil else {
                throw HostError("Missing vertical split animation with deferred parent reflow")
            }
            try await snapSplit(d,"split-y-mid")
            _=d.stepSplitAnimationForTesting(progress:1)
            guard d.splitAnimation == nil,
                  d.panes[b]?.view.frame == animY.parentTerminal,
                  d.panes[b]?.view.layer?.mask == nil,
                  d.panes[splitY]?.view.layer?.mask == nil else {
                throw HostError("Vertical split teardown left stale mask or uncommitted parent frame")
            }
            d.removePane(splitY)
            d.reveal(b)
            try await wait("restore two-pane move fixture") { settled() && d.layout.visible.count==2 && d.layout.active==b }
        }
        try await wait("move fixture PTYs") { d.panes.values.allSatisfy { $0.view.foreground>1 && $0.view.tty != nil } }
        let running=d.panes.mapValues { $0.view.foreground }
        try await click(d,tab(a))
        try await wait("click on single tab") { d.layout.active==a && d.window.firstResponder === d.panes[a]?.view }
        try await click(d,tab(b))
        try await wait("return via second tab") { d.layout.active==b && d.window.firstResponder === d.panes[b]?.view }
        d.panes[a]!.view.typeText("drag-42")
        try await wait("scrollback in source pane") { d.panes[a]?.view.readText()?.contains("drag-42")==true }
        try await snap(d,"single-tab-panes")
        let old=d.layout
        let centerB=point(b)
        try await start(tab(a),centerB,.center)
        guard let card=d.window.dragImage else {throw HostError("Missing tab image")}
        let initialFrame=card.frame
        let nearby=point(b,0.55,0.55)
        try mouse(d,.leftMouseDragged,nearby,viaWindow:true)
        guard card.frame != initialFrame, card === d.window.dragImage,
              windowHit(d,NSPoint(x:card.frame.midX,y:card.frame.midY)) is GhosttyNSView else {
            throw HostError("Pointer movement inside a single zone lost or intercepted the drag")
        }
        try pointer(.leftMouseDragged,point(a))
        try await wait("drag image without a destination") { d.dropPreview.isHidden && !card.isHidden }
        try pointer(.leftMouseDragged,centerB)
        try await wait("restore drop hint") { d.dropPreview.zone == .center }
        guard !(d.window.firstResponder is GhosttyNSView),
              let escape=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:[],
                  timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:d.window.windowNumber,
                  context:nil,characters:"\u{1b}",charactersIgnoringModifiers:"\u{1b}",isARepeat:false,keyCode:53) else {
            throw HostError("Escape would reach the terminal during a drag")
        }
        d.web.keyDown(with:escape)
        try await wait("cancel drag") { d.paneDrag==nil && d.dropPreview.isHidden && d.window.dragImage==nil }
        try pointer(.leftMouseUp,centerB)
        try await Task.sleep(nanoseconds:60_000_000)
        guard d.layout==old,d.window.firstResponder === d.focused?.view,
              d.window.dragCursor == nil, d.window.areCursorRectsEnabled,
              try await d.web.evaluateJavaScript("!document.querySelector('[data-drag-source],[data-insert]')") as? Bool == true else {
            throw HostError("Escape moved a tab, leaked drag cursor or stole focus")
        }
        try await start(tab(a),centerB,.center)
        let outside=NSPoint(x:-10,y:centerB.y)
        try pointer(.leftMouseDragged,outside)
        try await wait("drop preview clears off window") { d.dropPreview.isHidden && d.window.dragImage?.isHidden==true }
        try pointer(.leftMouseDragged,NSPoint(x:d.stage.bounds.maxX-1,y:d.stage.bounds.maxY-1))
        guard let returned=d.window.dragImage, !returned.isHidden, d.stage.bounds.contains(returned.frame) else {
            throw HostError("Returning to the window edge lost or clipped the tab image")
        }
        try pointer(.leftMouseDragged,outside)
        try pointer(.leftMouseUp,outside)
        try await wait("off-window cancellation") { d.paneDrag==nil && d.window.dragImage==nil }
        guard d.layout==old else { throw HostError("Dragging off-window changed the layout") }

        try await move(tab(a),centerB,.center)
        guard d.current.tree.tabs==[b,a],d.layout.active==a,d.panes[b]!.view.isHidden else {
            throw HostError("Center drop failed to join the destination strip")
        }
        var beforeB=try await center(d,tab(b))
        beforeB.x-=7
        try await move(tab(a),beforeB,.tabs)
        guard d.current.tree.tabs==[a,b] else {throw HostError("Tab order")}
        try await move(tab(b),point(a,0.5,0.9),.bottom)
        guard d.layout.visible==[a,b],d.current.tree.axis=="y" else {throw HostError("Split a tab into the bottom pane")}
        try await move(grip(b),point(a),.center)
        guard d.layout.visible==[b,a] else {throw HostError("Pane swap")}
        try await move(tab(a),point(b,0.9,0.5),.right)
        guard d.layout.visible==[b,a],d.current.tree.axis=="x",d.layout.active==a else {
            throw HostError("Horizontal rearrangement")
        }
        try await click(d,tab(b))
        try await wait("focus the left pane") { d.layout.active==b }
        try await waitForElement(d,".leaf.active "+tab(b))
        try await click(d,".leaf:not(.active) .tab-row .tool")
        try await wait("add tab in the right pane") {settled() && d.layout.active != a && d.layout.active != b}
        let c=d.layout.active
        guard d.current.tree.group(containing:c)?.tabs==[a,c], d.layout.visible==[b,c] else {
            throw HostError("The plus opened a tab in the wrong pane")
        }
        // Long titles force the selected tab to be exactly as wide as
        // its scrollable strip at the narrow test width, regardless of TMPDIR.
        d.layout.names[a]="Check the sidebar and split positions on narrow windows"
        d.layout.names[c]="Review the workspace layout after a UI reload"
        try await move(grip(c),point(b),.center)
        guard d.current.tree.children[0].tabs==[a,c] && d.layout.visible==[c,b] else {
            throw HostError("Swapping split a multi-tab group")
        }
        try await snap(d,"moved-tabs")
        // Two columns fit but a third would collapse them into compact
        // tabs. Repeat the resize to exercise WebKit's tab scroll timing.
        let originalSize=d.stage.bounds.size, beforeNarrow=d.layout
        // At the default sidebar width, 448 + 2 + (3 × 146 + 2 × 2)
        // already fits three panes at 892 pt. Exercise right up to that edge.
        for width:CGFloat in [860,840,891,875,865,890,850,885] {
            d.window.setContentSize(NSSize(width:width,height:originalSize.height))
            try await wait("narrow two-column canvas") { d.panes[b]?.view.frame.maxX==width }
            // A native frame can arrive while the preceding WebKit resize
            // event is still dispatching. Send the drag on the next paint.
            var painted=false
            d.web.callAsyncJavaScript("""
              if (!document.hidden) await new Promise(resolve=>requestAnimationFrame(resolve))
              return true
              """,arguments:[:],in:nil,in:.page) { result in
                if case .success = result { painted=true }
            }
            try await wait("WebKit resize completed") { painted }
            try await checkHit(d,".rail-tools > .grow",draggable:true)
            let edge=point(b,0.9,0.5)
            try await start(tab(c),edge,.right)
            guard d.dropPreview.blocked else { throw HostError("Offered an impossible split") }
            try pointer(.leftMouseUp,edge)
            try await wait("no room to split") { d.paneDrag==nil && d.dropPreview.isHidden && d.window.dragImage==nil }
            guard d.layout==beforeNarrow && d.window.firstResponder === d.focused?.view else {
                throw HostError("An impossible split changed the layout")
            }
            d.window.setContentSize(originalSize)
            try await wait("restore wide canvas") { d.panes[b]?.view.frame.maxX==originalSize.width }
        }
        beforeB=try await center(d,tab(b))
        beforeB.x-=7
        try await move(grip(c),beforeB,.tabs)
        guard d.current.tree.tabs==[a,c,b], d.layout.active==c else {
            throw HostError("Inserting a group lost tab order or selection")
        }
        try await move(tab(b),point(c,0.9,0.5),.right)
        try await move(tab(c),point(b,0.5,0.1),.top)
        guard d.layout.visible==[a,c,b] else {throw HostError("Top drop")}
        try await move(tab(c),point(a,0.1,0.5),.left)
        guard d.layout.visible==[c,a,b] else {throw HostError("Left drop")}
        let saved=d.layout
        let gen=d.document
        try await start(tab(c),point(b),.center)
        d.loadUI("")
        try await wait("arrangement after remount during drag") {
            d.webApplied && d.document != gen && settled() && d.paneDrag==nil && d.dropPreview.isHidden && d.window.dragImage==nil
        }
        try pointer(.leftMouseUp,point(b))
        guard d.layout==saved, d.window.firstResponder === d.focused?.view,
              running.allSatisfy({ d.panes[$0.key]?.view.foreground==$0.value }),
              d.panes[a]!.view.readText()?.contains("drag-42")==true else {
            throw HostError("A tab move restarted a PTY or lost its output")
        }
        for key in [c,b,a] { d.removePane(key) }
        try await wait("resume original terminal after pane checks") { settled() && d.layout.active==original }
        print("Passed drag image tracking, source ghosts, Escape, tab merge and reorder, four edges, stack swap, PTY continuity and remount.")
    }
}
