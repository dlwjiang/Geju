// Isolated macOS WebKit checks. No browser profile, server, or network.
import AppKit
import WebKit

struct Failure: Error { let message:String }
@MainActor final class Offline:NSObject, WKNavigationDelegate {
    var remote=false
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        if ["file","about"].contains(action.request.url?.scheme ?? "about") { decisionHandler(.allow) }
        else { remote=true;decisionHandler(.cancel) }
    }
}
@main struct Check {
    @MainActor static func verify() async throws {
        let folder=URL(fileURLWithPath:"playground/05-manifold",isDirectory:true)
        let out=folder.appendingPathComponent(".local",isDirectory:true)
        let file=folder.appendingPathComponent("index.html")
        let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1440,height:945),styleMask:[.borderless],backing:.buffered,defer:false)
        let config=WKWebViewConfiguration()
        let offline=Offline()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addUserScript(WKUserScript(source:"""
        window.problems=[]
        addEventListener("error",e=>problems.push(e.message||'bad resource'))
        addEventListener("unhandledrejection",e=>problems.push('Promise '+String(e.reason)))
        addEventListener("securitypolicyviolation",e=>problems.push('CSP '+e.violatedDirective))
        """,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        let web=WKWebView(frame:window.contentView!.bounds,configuration:config)
        web.navigationDelegate=offline
        window.contentView=web
        window.ignoresMouseEvents=true
        window.alphaValue=0
        window.orderFront(nil)
        func pause(_ n:Int) async throws {try await Task.sleep(nanoseconds:UInt64(n)*1_000_000)}
        func run(_ js:String) async throws -> String {
            let v=try await web.callAsyncJavaScript(js,arguments:[:],in:nil,contentWorld:.page)
            return v as? String ?? String(describing:v)
        }
        func shot(_ name:String) async throws {
            try await pause(190)
            let c=WKSnapshotConfiguration()
            c.snapshotWidth=NSNumber(value:window.contentView!.bounds.width/window.backingScaleFactor)
            guard let tiff=try await web.takeSnapshot(configuration:c).tiffRepresentation,
                  let png=NSBitmapImageRep(data:tiff)?.representation(using:.png,properties:[:]) else {throw Failure(message:"snapshot")}
            try png.write(to:out.appendingPathComponent(name+".png"),options:.atomic)
        }
        func resize(_ width:Int,_ height:Int) async throws {
            window.setContentSize(NSSize(width:width,height:height));try await pause(130)
        }
        func check(_ code:String) async throws {
            let msg=try await run(code)
            guard msg=="ok" else{throw Failure(message:msg)}
        }
        web.loadFileURL(file,allowingReadAccessTo:file)
        try await pause(100)
        for _ in 0..<150 {
            if !web.isLoading {break}
            try await pause(30)
        }
        try await pause(120)
        try await check("return problems.join(' | ')||(document.querySelector('.briefing')?'ok':'missing view')")
        let util="""
        window.one=s=>document.querySelector(s)
        window.all=s=>Array.from(document.querySelectorAll(s))
        window.click=s=>{let e=one(s);if (!e) throw new Error('missing '+s);e.click()}
        window.tab=t=>click('[data-mode="'+t+'"]')
        window.key=(k,mod={})=>window.dispatchEvent(new KeyboardEvent('keydown',{key:k,...mod}))
        window.rest=(ms=45)=>new Promise(r=>setTimeout(r,ms))
        """
        _=try await run(util)
        print(try await run("return [all('.workspace').length,all('.strip').length,all('.chapter').length].join(' / ')+' workspaces, panes, briefs'"))
        let args=Array(CommandLine.arguments.dropFirst())
        if args.first=="--pointer" {
            // All events are dispatched to the invisible WebKit window only.
            func point(_ query:String,_ f:Double=0.5) async throws -> NSPoint {
                let s=try await run("""
                const b=one('\(query)').getBoundingClientRect()
                return [b.x+b.width*\(f),b.y+b.height*.5].join(',')
                """)
                let v=s.split(separator:",").compactMap{Double($0)}
                guard v.count==2 else{throw Failure(message:"position "+query)}
                return NSPoint(x:v[0],y:window.contentView!.bounds.height-v[1])
            }
            func emit(_ kind:NSEvent.EventType,_ p:NSPoint) async throws {
                guard let e=NSEvent.mouseEvent(with:kind,location:p,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:kind == .leftMouseUp ? 0:1) else{throw Failure(message:"event")}
                window.sendEvent(e)
                try await pause(88)
            }
            func drag(_ start:NSPoint,_ end:NSPoint) async throws {
                try await emit(.leftMouseDown,start)
                try await emit(.leftMouseDragged,NSPoint(x:(start.x+end.x)/2,y:(start.y+end.y)/2))
                try await emit(.leftMouseDragged,end)
                try await emit(.leftMouseUp,end)
            }
            let bar=try await point(".rail-handle")
            try await drag(bar,NSPoint(x:bar.x-76,y:bar.y))
            try await check("return Math.abs(one('.rail').getBoundingClientRect().width-\(bar.x-79.5))<2?'ok':'rail drag'")
            _=try await run("tab('Timeline');await rest(120)")
            let track=try await point(".window-range")
            try await drag(track,NSPoint(x:track.x-52,y:track.y))
            if try await run("return one('.latest').disabled?'true':'false'")=="true" {
                try await shot("range-failure")
                throw Failure(message:try await run("""
                const q=one('.window-range'),b=q.getBoundingClientRect()
                return JSON.stringify({failure:'shift',width:b.width,range:q.style.cssText,hit:document.elementFromPoint(b.x+b.width/2,b.y+b.height/2).className,problems})
                """))
            }
            _=try await run("click('.latest');await rest(100)")
            let start=try await point(".samples",0.54),end=try await point(".samples",0.88)
            try await drag(start,end)
            try await check("return one('.segments [aria-pressed=true]')?'failed to zoom':'ok'")
            _=try await run("click('[data-width=\"2\"]');await rest(100)")
            let clear=try await point(".samples",0.1)
            try await emit(.leftMouseDown,clear)
            try await emit(.leftMouseUp,clear)
            try await check("return one('.rewound')?'ok':'no time cursor'")
            let scrub=try await point(".rewind-panel input",0.87)
            try await emit(.leftMouseDown,scrub)
            try await emit(.leftMouseUp,scrub)
            try await check("const r=one('.rewind-panel input');return (+r.value-r.min)/(r.max-r.min)>.80?'ok':'time scrub'")
            try await shot("rewind")
            _=try await run("click('.rewind');await rest(100)")
            let dense=try await point(".samples .time-marks rect")
            try await emit(.leftMouseDown,dense)
            try await emit(.leftMouseUp,dense)
            try await check("return one('.cluster,.drawer')?'ok':'no exchange'")
            try await shot("density")
            _=try await run("if(one('.cluster'))click('.cluster-list button');await rest(120);tab('Panes');await rest(110)")
            for axis in ["x","y"] {
                let query=".saved-split > .handle."+axis
                if try await run("return one('\(query)')?'true':'false'")=="false" { continue }
                let pt=try await point(query)
                let delta=28.0
                let target=NSPoint(x:pt.x+(axis=="x" ? delta:0),y:pt.y+(axis=="y" ? delta:0))
                try await drag(pt,target)
                let actual=try await point(query)
                guard abs(target.x-actual.x)<2 && abs(target.y-actual.y)<2 else{throw Failure(message:"split \(axis) expected \(target) got \(actual)")}
            }
            print("PASS local pointer capture for sidebar, range, chart, time cursor, exchange selection and saved splits")
        } else if args.first=="--shots" {
            if args.count==3,let w=Int(args[1]),let h=Int(args[2]){try await resize(w,h)}
            try await shot("briefing")
            for (name,step) in [
                ("inspect","click('.highlight')"),
                ("timeline","key('Escape');await rest();tab('Timeline')"),
                ("memory","tab('Memory')"),
                ("wake","click('[data-memory=Wake]')"),
                ("panes","tab('Panes')"),
                ("workspace","tab('Briefing')"),
                ("find","key('/',{})")
            ] {
                _=try await run(step)
                try await shot(name)
            }
        } else {
            let code=try String(contentsOf:folder.appendingPathComponent("checks/ui.js"),encoding:.utf8)
            for width in [1440,1160,930,820,580,390,320] {
                try await resize(width,width>=930 ? 850:760)
                try await check(code)
                print("PASS",width,"px")
            }
        }
        try await check("return problems.join(' | ') || (performance.getEntriesByType('resource').length?'subresource':'ok')")
        guard !offline.remote else{throw Failure(message:"External navigation")}
        print("PASS offline, no resource requests or script errors")
    }
    static func main(){
        let app=NSApplication.shared
        app.setActivationPolicy(.prohibited)
        Task {@MainActor in
            do{try await verify();exit(0)}
            catch{print("FAIL",error);exit(1)}
        }
        app.run()
    }
}
