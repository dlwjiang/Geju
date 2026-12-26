// Optional macOS integration check. Run from the project root. No servers or browser profile.
import AppKit
import WebKit

struct Failure: Error { let message: String }
@MainActor final class Offline: NSObject, WKNavigationDelegate {
    var remote = false
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let scheme = action.request.url?.scheme ?? "about"
        if scheme == "file" || scheme == "about" { decisionHandler(.allow) }
        else { remote = true; decisionHandler(.cancel) }
    }
}
@main struct OperatorChecks {
    @MainActor static func verify() async throws {
        let folder = URL(fileURLWithPath:"playground/03-one-operator",isDirectory:true)
        let outputs = URL(fileURLWithPath:".build/screens",isDirectory:true)
        let fm = FileManager.default
        try fm.createDirectory(at:outputs,withIntermediateDirectories:true)
        let test = UUID().uuidString
        let file = URL(fileURLWithPath:".build/check",isDirectory:true).appendingPathComponent("operator-\(test).html")
        defer { try? fm.removeItem(at:file) }
        let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1360,height:934),styleMask:[.borderless],backing:.buffered,defer:false)
        let config=WKWebViewConfiguration()
        let offline=Offline()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addUserScript(WKUserScript(source:"""
        window.problems=[]
        addEventListener('error',event=>problems.push(event.message||'resource'))
        addEventListener('unhandledrejection',e=>problems.push('Promise '+String(e.reason)))
        const realMatch=window.matchMedia, pref=new EventTarget()
        pref.matches=false
        window.testMotion=pref
        window.matchMedia=q=>q.includes('prefers-reduced-motion')?pref:realMatch(q)
        """,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        let web=WKWebView(frame:NSRect(x:0,y:0,width:1360,height:934),configuration:config)
        web.navigationDelegate=offline
        window.contentView=web
        window.ignoresMouseEvents=true
        window.alphaValue=0
        window.orderFront(nil)
        func rest(_ ms:Int) async throws {try await Task.sleep(nanoseconds:UInt64(ms)*1_000_000)}
        func evaluate(_ js:String) async throws -> String {
            let out=try await web.evaluateJavaScript("(()=>{"+js+"})()")
            return out as? String ?? String(describing:out)
        }
        func check(_ js:String) async throws {
            let msg=try await evaluate(js)
            guard msg=="ok" else{throw Failure(message:msg)}
        }
        func load(_ path:String) async throws {
            let data=try Data(contentsOf:folder.appendingPathComponent(path))
            try data.write(to:file,options:.atomic)
            web.loadFileURL(file,allowingReadAccessTo:file)
            try await rest(45)
            for _ in 0..<150 {
                if !web.isLoading { break }
                try await rest(30)
            }
            try await rest(20)
            let msg=try await evaluate("return problems.join(' / ') || (document.querySelector('#app')?.children?.length>1?'ok':'load failure '+document.title)")
            guard msg=="ok" else {throw Failure(message:path+" · "+msg)}
        }
        func size(_ w:Int,_ h:Int) async throws {
            window.setContentSize(NSSize(width:w,height:h))
            try await rest(85)
            try await check("return innerWidth===\(w)?'ok':'width '+innerWidth")
        }
        func capture(_ name:String,scale:Double=1) async throws {
            try await rest(58)
            let conf=WKSnapshotConfiguration()
            conf.snapshotWidth=NSNumber(value:window.contentView!.bounds.width*scale/window.backingScaleFactor)
            guard let tiff=try await web.takeSnapshot(configuration:conf).tiffRepresentation,
                  let bitmap=NSBitmapImageRep(data:tiff),
                  let png=bitmap.representation(using:.png,properties:[:]) else {throw Failure(message:"Snapshot "+name)}
            try png.write(to:outputs.appendingPathComponent("operator-"+name+".png"))
        }
        func page(_ id:Int) async throws {
            try await check("if(modal.open)modal.close();mountStudy(one(\(id)));scrollTo(0,0);return problems.join(' / ')||'ok'")
        }
        try await load("index.html")
        print("Gallery", try await evaluate("return document.title+' · '+document.querySelectorAll('.catalogcard').length+' entries'"))
        try await check("return document.querySelectorAll('.catalogcard').length===42?'ok':'card count'")
        let args=Array(CommandLine.arguments.dropFirst())
        if args.first=="--pointer" {
            // Local event dispatch goes only to this transparent WebKit test window.
            // No system mouse moves, global events or Accessibility permissions.
            func pointOn(_ selector:String) async throws -> NSPoint {
                let raw=try await evaluate("""
                const e=document.querySelector('\(selector)'),b=e.getBoundingClientRect()
                return [b.x+b.width/2,b.y+b.height/2].join(',')
                """)
                let parts=raw.split(separator:",").compactMap{Double($0)}
                guard parts.count==2 else {throw Failure(message:"missing element "+selector)}
                return NSPoint(x:parts[0],y:window.contentView!.bounds.height-parts[1])
            }
            func mouse(_ type:NSEvent.EventType,_ point:NSPoint) async throws {
                guard let event=NSEvent.mouseEvent(with:type,location:point,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:type == .leftMouseUp ? 0 : 1) else {throw Failure(message:"event")}
                window.sendEvent(event)
                try await rest(75)
            }
            for side in ["left","right","top","bottom"] {
                try await page(31)
                let start=try await pointOn(".grip")
                try await mouse(.leftMouseDown,start)
                try await mouse(.leftMouseDragged,NSPoint(x:start.x+14,y:start.y-25))
                try await check("return document.querySelector('.lift')?'ok':'no lift '+problems.join(' / ')")
                let end=try await pointOn(".mag."+side)
                try await mouse(.leftMouseDragged,end)
                try await check("return document.querySelector('.mag.\(side).over')?'ok':'no target'")
                try await mouse(.leftMouseUp,end)
                try await check("return current.s.where==='\(side)'&&!document.querySelector('.lift')?'ok':'no committed split'")
            }
            print("PASS four local AppKit drags through WebKit with actual pointer capture")
            try await page(31)
            let tab=try await pointOn(".grip")
            try await mouse(.leftMouseDown,tab)
            try await mouse(.leftMouseDragged,NSPoint(x:tab.x+18,y:tab.y-50))
            try await mouse(.leftMouseDragged,try await pointOn(".splitmock .mockpane"))
            try await mouse(.leftMouseUp,try await pointOn(".splitmock .mockpane"))
            try await check("return !current.s.where&&!document.querySelector('.lift,.over,.lifting')?'ok':'invalid target changed layout'")
            try await page(20)
            for (index,lane) in [(0,1),(0,0),(1,1),(2,2)] {
                let start=try await pointOn(".grip[data-drag=\"\(index)\"]")
                let end=try await pointOn(".assignlane[data-drop=\"\(lane)\"]")
                try await mouse(.leftMouseDown,start)
                try await mouse(.leftMouseDragged,end)
                try await mouse(.leftMouseUp,end)
                let expected=index == 0 && lane == 1 ? -1 : lane
                try await check("return current.s.jobs[\(index)]===\(expected)?'ok':'incorrect assignment'")
            }
            print("PASS cancellation, denied lane and three accepted assignments")
            try await page(32)
            for (i,dx,dy) in [(0,0.0,100.0),(1,100.0,0.0),(2,0.0,-100.0)] {
                let start=try await pointOn(".hub")
                try await mouse(.leftMouseDown,start)
                if i==0 {
                    try await rest(340)
                    try await check("return document.querySelector('.wheel.open')?'ok':'hold did not reveal menu'")
                }
                let end=NSPoint(x:start.x+dx,y:start.y+dy)
                try await mouse(.leftMouseDragged,end)
                try await mouse(.leftMouseUp,end)
            }
            try await check("return current.s.progress===3&&current.s.log[0].includes('guided')&&current.s.log[2].includes('quick')&&!problems.length?'ok':'wheel '+JSON.stringify(current.s.log)")
            print("PASS visible menu and quick strokes use identical directions")
        } else if args.first=="--shots" {
            try await capture("home")
            try await check("document.querySelector('[data-nav=desk]').click();for(let i=0;i<6;i++)act('step');act('open',6);return 'ok'")
            try await rest(480)
            try await capture("desk")
            try await check("act('jump');return 'ok'")
            try await capture("desk-stale",scale:0.8)
            try await size(390,1030)
            try await capture("desk-mobile")
            try await check("document.querySelector('[data-nav=home]').click();return 'ok'")
            try await capture("mobile")
            try await size(1480,1060)
            try await check("document.querySelector('[data-nav=compare]').click();return 'ok'")
            try await rest(390)
            try await capture("pair",scale:0.8)
            try await check("document.querySelector('[data-nav=home]').click();return 'ok'")
            try await rest(140)
            try await size(1170,880)
            for (id,condition) in [(25,"move"),(26,"move"),(27,"move"),(28,"comet")] {
                try await page(id)
                try await check("""
                act('begin')
                current.s.condition='\(condition)'
                act('go')
                document.getAnimations().forEach(a=>{a.pause();a.currentTime=\(id==28 ? 310 : 130)})
                return document.getAnimations().length>0?'ok':'missing motion'
                """)
                try await capture("in-flight-\(id)",scale:0.78)
            }
            let width=Int(args.dropFirst().first ?? "1280") ?? 1280
            try await size(width,width<560 ? 1170 : 940)
            for arg in args.dropFirst(2) {
                guard let id=Int(arg),(1...42).contains(id) else { continue }
                try await page(id)
                let step=(25...30).contains(id) ? "act('begin');" : ""
                try await check(step+"return 'ok'")
                try await capture("page-\(width)-\(id)",scale:width<560 ? 1 : 0.72)
            }
            print("Saved snapshots at",outputs.path)
        } else {
            let paths=try String(contentsOf:folder.appendingPathComponent("checks/paths.json"),encoding:.utf8)
            let script=try String(contentsOf:folder.appendingPathComponent("checks/webkit.js"),encoding:.utf8).replacingOccurrences(of:"/*__PATHS__*/{}",with:paths)
            for width in [1350,1024,768,390,320] {
                try await size(width,970)
                let report=try await evaluate(script)
                guard report.hasPrefix("PASS") else { throw Failure(message:"width \(width) "+report) }
                print(report)
            }
            if args.first != "--fast" {
                let copies=try fm.contentsOfDirectory(atPath:folder.appendingPathComponent("studies").path).filter{$0.hasSuffix(".html")}.sorted()
                guard copies.count==42 else {throw Failure(message:"Standalone count")}
                for (i,f) in copies.enumerated(){
                    try await load("studies/"+f)
                    try await check("""
                    if(studies.length!==1||current.d.id!==\(i+1))return 'wrong study for '+document.title
                    document.querySelector('[data-nav=notes]').click()
                    if(!document.querySelector('#sheet').open)return 'field notes missing'
                    document.querySelector('[data-nav=close]').click()
                    document.querySelector('[data-nav=reset]').click()
                    return problems.join(' / ') || (performance.getEntriesByType('resource').length?'external dependency':'ok')
                    """)
                }
                print("PASS all 42 files opened individually, field notes and reset, zero subresources")
                try await load("desk.html")
                try await check("act('play');return current.s.tick===1&&current.s.play?'ok':'playback did not start'")
                try await rest(3450)
                try await check("act('play');return current.s.tick===2&&!current.s.play&&!problems.length?'ok':'timer or pause failure'")
                print("PASS standalone live desk, real play clock and pause")
            }
        }
        guard !offline.remote else {throw Failure(message:"External navigation attempted")}
    }
    static func main(){
        let app=NSApplication.shared
        app.setActivationPolicy(.prohibited)
        Task { @MainActor in
            do {try await verify();exit(0)}
            catch {print("FAIL",error);exit(1)}
        }
        app.run()
    }
}
