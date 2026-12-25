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

    @MainActor static func mouse(_ d: Desktop, _ type: NSEvent.EventType, _ at: NSPoint, clicks: Int = 1) throws {
        let point = d.stage.convert(at, to: nil)
        guard let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
             timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: d.window.windowNumber,
             context: nil, eventNumber: 1, clickCount: clicks, pressure: type == .leftMouseUp ? 0 : 1) else {
            throw HostError("Could not create mouse event")
        }
        switch type {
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

    @MainActor static func checkHit(_ d:Desktop, _ selector:String, draggable:Bool) async throws {
        let point = try await center(d,selector)
        let hit = d.stage.hitTest(d.stage.convert(point,to:d.stage.superview))
        guard draggable ? hit === d.drag : hit?.isDescendant(of:d.web) == true else {
            throw HostError("Incorrect native hit test at \(point) for \(selector)")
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
        try await click(d,".rail-tools button:nth-child(3)")
        try await wait("plus button creates a workspace") { d.layout.spaces.count==2 && d.frameGuard.lastBatch>0 }
        let second=d.layout.active
        let secondSpace=d.current.key
        try await click(d,".history button:first-child")
        try await wait("focus history back") {d.layout.active==first && d.frameGuard.lastBatch>0}
        try await click(d,".history button:last-child")
        try await wait("focus history forward") {d.layout.active==second && d.frameGuard.lastBatch>0}
        // Start from a row, not a dedicated drag handle, and keep the focused PTY.
        let start=try await center(d,".workspace:nth-child(2) .strip-name")
        let end=try await center(d,".workspace:first-child .project-name")
        try mouse(d,.leftMouseDown,start)
        try mouse(d,.leftMouseDragged,end)
        try await Task.sleep(nanoseconds:70_000_000)
        try mouse(d,.leftMouseUp,end)
        try await wait("drag a workspace by its session row") {d.layout.spaces.first?.key==secondSpace}
        guard d.layout.active==second else {throw HostError("Reorder changed focus")}
        try await Task.sleep(nanoseconds:90_000_000)
        try await click(d,".workspace:nth-child(2) .pill")
        try await wait("jump via status pill") {d.layout.active==first && d.frameGuard.lastBatch>0}
        _=try await d.web.evaluateJavaScript("""
          document.querySelector('.workspace:first-child').dispatchEvent(new MouseEvent('contextmenu',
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

    @MainActor static func dividerGestures(_ d: Desktop, _ first: Pane) async throws {
        let vertical = ".canvas > .split > .handle.x"
        let horizontal = ".canvas > .split > .split > .handle.y"
        for (selector,dx,dy) in [(vertical,55.0,0.0),(horizontal,0.0,45.0)] {
            let start = try await center(d,selector)
            guard let hit = d.stage.hitTest(d.stage.convert(start,to:d.stage.superview)), hit.isDescendant(of:d.web) else {
                throw HostError("Divider intercepted by a native view at \(start)")
            }
            // A diagonal pointer path must still move only the intended axis.
            let end = NSPoint(x:start.x+(dx==0 ? 37:dx),y:start.y+(dy==0 ? -26:dy))
            let old = first.view.frame
            let geometry = d.geometry
            try mouse(d,.leftMouseDown,start)
            try mouse(d,.leftMouseDragged,end)
            try await wait("live native resize while the button is down") { first.view.frame != old }
            let preview = first.view.frame
            guard d.geometry==geometry else {throw HostError("Persisted a speculative drag") }
            try mouse(d,.leftMouseUp,end)
            try await wait("commit divider \(selector)") { d.geometry > geometry && d.frameGuard.lastBatch > 0 }
            print("Drag \(selector) from \(old.size) to \(preview.size) then \(first.view.frame.size)")
            guard d.window.firstResponder === d.focused?.view else {throw HostError("Terminal input lost during resize")}
            guard abs(preview.width-old.width-dx)<1.1, abs(preview.height-old.height-dy)<1.1,
                  preview == first.view.frame else { throw HostError("Divider moved the wrong track or failed live resize") }
        }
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
            return all('.workspace').length===5 && all('.strip').length===28 &&
              geo('.workspace').top===39 && geo('.workspace').left===13 &&
              Math.abs(geo('.workspace').height-183)<6 &&
              all('.strip-body').every(el=>el.offsetHeight===20 && el.scrollWidth<=el.offsetWidth) &&
              $('.selected .project-path').textContent==='~/GitHub/geju' &&
              $('.strip.current .strip-name').textContent==='Audit plan and summarize findings' &&
              $('.strip.current .pill').textContent==='running · 1m' &&
              $('.serving .pill').textContent===':5173' &&
              !$('.rail').textContent.includes(':51373') && !$('.rail').textContent.includes(':52143') &&
              all('.current .focus-mark').length===1 &&
              !$('.tab-row:has(.tab:only-child)')
          })()
          """)
        let snapshot=WKSnapshotConfiguration()
        snapshot.rect=NSRect(x:0,y:0,width:448,height:1070)
        try await capture(web,"flight-strips",configuration:snapshot)
        guard ok as? Bool == true else {throw HostError("Flight Strip geometry or status presentation")}
        print("Passed Flight Strip card bounds, single-line row density, focused title, ages and server ports.")
    }
}
