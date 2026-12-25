import Foundation
import Darwin

func expect(_ value:@autoclosure ()->Bool,_ note:String="",line:UInt=#line) {
    if !value() { FileHandle.standardError.write(Data("FAILED line \(line) \(note)\n".utf8)); exit(1) }
}

struct Seed {
    var n:UInt64 = 0x01cecadb
    mutating func next(_ bound:Int)->Int {
        n=n &* 6364136223846793005 &+ 1442695040888963407
        return Int((n>>22)%UInt64(bound))
    }
}

enum Traces {
    static let owner = Origin(pid:733,group:733,birth:21)
    static func run(_ body:(_ session:inout Session, _ fields:JSON, _ time:Int64)throws->Bool) throws {
        let cases=try Case.all()
        var rows=Data()
        expect(cases.count==16)
        for fixture in cases {
            let conversation=id(), token=id()
            var model=Session()
            try model.begin(.agy,token:token,from:owner,at:0)
            for (i,pair) in fixture.messages(token,conversation:conversation).enumerated() {
                let (letter,fields)=pair
                _ = try body(&model,fields,Int64(i+1))
                let state=model.state
                let row:JSON=["name":fixture.name, "index":i, "event":String(letter), "pane":state.presentation()]
                rows.append(try JSONSerialization.data(withJSONObject:row,options:[.sortedKeys]))
                rows.append(10)
                switch letter {
                case "p","r","l": expect(state.execution == .running && !state.activeTurn.isEmpty,fixture.name)
                case "a": expect(state.strip == .approve)
                case "q": expect(state.pending.isEmpty)
                case "y": expect(state.execution == .waiting && !state.unread)
                case "s": expect(state.execution == .idle && state.activeTurn.isEmpty,fixture.name)
                default: break
                }
            }
            expect(model.state.pending.isEmpty && model.state.unread,fixture.name)
            expect(model.state.attention == fixture.settled+(fixture.name.contains("ask") ? 1 : 0),fixture.name)
        }
        try rows.write(to:URL(fileURLWithPath:".build/check/turns.native.jsonl"),options:.atomic)
        print("Passed 16 lifecycle traces")
    }
}

@main struct SharedTests {
    static func main() throws {
        try Traces.run { try $0.observe($1,at:$2) }
        try stateMachine()
        try resumePoints()
        try layout()
        try streams()
        try safety()
        try toolReview()
        try ProtocolExplorer.run()
        print("Shared host tests passed")
    }

    static func stateMachine() throws {
        var s=SurfaceState()
        s.bind(.agy,launch:"A",at:0)
        func apply(_ event:Observation)->Bool { s.apply(event,launch:"A",at:10) }
        expect(apply(Observation("begin",conversation:"own",turn:"turn1")))
        expect(apply(Observation("spawn",child:"worker")))
        expect(s.strip == .swarm)
        expect(apply(Observation("ask",child:"worker",request:"A")))
        expect(!apply(Observation("ask",child:"worker",request:"A")))
        expect(!apply(Observation("stop")))
        expect(!apply(Observation("stop",fullyIdle:true)))
        expect(s.pending.count==1 && s.execution == .running)
        expect(apply(Observation("ask",request:"A")))
        let old=s.attention
        expect(apply(Observation("answer",request:"A")))
        expect(s.pending.count==1 && s.strip == .approve)
        s.notify()
        s.acknowledge(old)
        expect(s.unread)
        s.acknowledge(old-1)
        expect(s.acked==old)
        expect(apply(Observation("answer",child:"worker",request:"A")))
        expect(apply(Observation("finish",child:"worker")))
        expect(!apply(Observation("spawn",child:"worker")))
        expect(apply(Observation("stop",turn:"turn1")))
        expect(!apply(Observation("begin",turn:"turn1")))
        expect(!apply(Observation("begin",conversation:"other")))
        expect(apply(Observation("begin",turn:"turn2")))
        expect(!apply(Observation("stop",turn:"turn1")))
        expect(apply(Observation("stop",fullyIdle:false,reason:"SwarmWait")))
        expect(s.execution == .waiting)
        expect(apply(Observation("stop",fullyIdle:false,error:true)))
        expect(s.execution == .idle)
        expect(apply(Observation("begin",turn:"turn3")))
        expect(!apply(Observation("ask",child:"root",request:"oops")))
        expect(apply(Observation("spawn",child:"worker2")))
        expect(apply(Observation("ask",child:"worker2",request:"B")))
        expect(apply(Observation("finish",child:"worker2")))
        expect(s.pending.isEmpty)
        expect(!apply(Observation("ask",child:"worker2",request:"B")))
        expect(apply(Observation("ask",request:"local")))
        expect(apply(Observation("stop",fullyIdle:true)))
        expect(s.pending.isEmpty && s.execution == .idle)
        expect(s.recent(at:11) && !s.recent(at:120011) && !s.recent(at:9))
        s.setPorts([5173,80,80,-2,65536])
        expect(s.ports == [80,5173])
        let incarnation=s.incarnation
        s.reclaim(ownerAlive:true,at:15)
        expect(s.incarnation==incarnation)
        s.reclaim(ownerAlive:false,at:20)
        expect(s.incarnation>incarnation && s.strip == .serving && !s.unread)
        s.bind(.codex,launch:"B",at:21)
        expect(!apply(Observation("begin")))
        for kind in [Agent.claude,.codex,.gemini] {
            s.bind(kind,launch:"T",at:0)
            let turn = kind == .codex ? "turn-52" : ""
            expect(s.apply(Observation("begin",turn:turn),launch:"T",at:1))
            expect(s.apply(Observation("ask",request:"denied-on-mac"),launch:"T",at:2))
            expect(!s.apply(Observation("stop",turn:turn,fullyIdle:false),launch:"T",at:3))
            expect(s.strip == .approve)
            expect(s.apply(Observation("stop",turn:turn),launch:"T",at:4))
            expect(s.pending.isEmpty && s.execution == .idle && s.unread)
            expect(!s.apply(Observation("stop",turn:turn),launch:"T",at:5))
        }
        var session=Session()
        let launch=id()
        try session.begin(.agy,token:launch,from:Traces.owner,directory:"/tmp",at:0)
        func status(_ kind:String,_ seq:Int,_ cid:String="one",_ confirmation:Bool=false,_ tasks:Int=0)throws->Bool {
            try session.observe(["mode":"statusline","launch":launch,"stamp":String(seq),
                "event":["agent_state":kind,"session_id":cid,"tool_confirmation_pending":confirmation,"task_count":tasks]],at:Int64(seq))
        }
        _ = try status("idle",1)
        expect(session.state.strip == .ready)
        _ = try status("thinking",2)
        _ = try status("waiting",4,"one",true)
        _ = try status("ready",3)
        expect(session.state.strip == .approve)
        _ = try status("thinking",5,"one",false,3)
        expect(session.state.strip == .swarm)
        _ = try status("idle",6)
        expect(session.state.strip == .done)
        let rev=session.state.revision
        _ = try status("idle",7)
        expect(session.state.revision==rev)
        _ = try status("thinking",8,"two")
        _ = try status("idle",9,"one")
        expect(session.state.conversation=="two" && session.state.strip == .running)
        session.end(at:10)
        expect(session.bookmark?.conversation=="two")
        do { _ = try status("thinking",11);expect(false) } catch let error as LocalRejection { expect(error.code=="stale_launch") }
        var rng=Seed()
        for i in 0..<30000 {
            let previous=(s.attention,s.acked,s.incarnation,s.inputRev)
            switch rng.next(8) {
            case 0:s.acknowledge(UInt64(rng.next(Int(s.attention)+10)))
            case 1:s.notify()
            case 2:s.bind(.agy,launch:String(i),at:Int64(i))
            case 3:s.humanInput(at:UInt64(i))
            case 4:s.reclaim(ownerAlive:false,at:Int64(i))
            default:
                _ = s.apply(Observation(["start","stop","begin","ask","answer","notify"][rng.next(6)]),launch:s.launch,at:Int64(i))
            }
            expect(s.acked<=s.attention && s.unread==(s.attention>s.acked))
            expect(previous.0<=s.attention && previous.1<=s.acked && previous.2<=s.incarnation && previous.3<=s.inputRev)
            if !s.pending.isEmpty {expect(s.strip == .approve)}
        }
        print("Passed state transitions and 30,000 randomized events")
    }

    static func resumePoints() throws {
        var l=Layout(home:"/tmp/project")
        let ids=[l.active,l.add("tab",directory:"/tmp/project")!]
        let token=id()
        for (i,key) in ids.enumerated() {
            var session=Session()
            try session.begin(.codex,token:token,from:Traces.owner,resume:"session-\(i)",directory:"/tmp/project",at:1)
            expect(l.remember(session.bookmark,for:key))
            expect(!l.remember(session.bookmark,for:key))
            if i==0 {
                session.end(at:2)
                expect(session.bookmark == l.bookmarks?[key])
            }
        }
        let bytes=try JSONEncoder().encode(l)
        expect(!String(decoding:bytes,as:UTF8.self).contains(token))
        var saved=try JSONDecoder().decode(Layout.self,from:bytes)
        expect(saved.bookmarks?.count==2)
        for (i,key) in ids.enumerated() {
            var restored=Session(restoring:saved.bookmarks?[key])
            expect(restored.state.adapter == .shell && restored.owner==nil && restored.state.launch.isEmpty)
            expect(restored.bookmark?.conversation=="session-\(i)")
            try restored.begin(.claude,token:id(),from:Traces.owner,directory:"/tmp/other",at:5)
            expect(restored.bookmark==nil)
            saved.close(key,fallback:"/")
        }
        expect(saved.bookmarks==nil && saved.valid())
        for bad in ["","latest","LAST","--help","1","42","cd /","a;b","x\ny"] {
            expect(!Launch.validConversation(bad))
            expect(Launch.session(.gemini,args:["--resume",bad])==nil)
        }
        print("Passed exact per-pane resume and cold restore without launch authority")
    }

    static func layout() throws {
        var l=Layout(home:"/tmp"), rng=Seed()
        for i in 0..<5000 {
            switch rng.next(7) {
            case 0,1,2:
                if l.all.count>24 {l.close(l.active,fallback:"/tmp")}
                else {_ = l.add(["x","y","tab","workspace"][rng.next(4)],directory:"/tmp")}
            case 3:l.close(l.all[rng.next(l.all.count)],fallback:"/tmp")
            case 4:l.select(l.all[rng.next(l.all.count)])
            case 5:l.reorder(l.spaces[rng.next(l.spaces.count)].key,to:rng.next(l.spaces.count))
            default:l.close(l.active,fallback:"/tmp")
            }
            expect(l.valid(),"layout step \(i)")
            if i%50==0 {
                let copy=try JSONDecoder().decode(Layout.self,from:JSONEncoder().encode(l))
                expect(copy==l)
            }
        }
        var nav=FocusHistory("a")
        nav.visit("b")
        nav.visit("b")
        nav.visit("c")
        expect(nav.step(back:true)=="b" && nav.canGoForward)
        expect(nav.step(back:true)=="a" && !nav.canGoBack)
        expect(nav.step(back:false)=="b")
        nav.visit("d")
        expect(!nav.canGoForward)
        nav.prune(["a","d"],active:"b")
        expect(!nav.canGoForward && !nav.canGoBack)
        nav.visit("a")
        nav.visit("b")
        nav.visit("c")
        nav.prune(["a"],active:"c")
        expect(nav.step(back:true)=="b" && !nav.canGoBack)
        var desks=Layout(home:"/tmp")
        let protected=desks.spaces[0].key
        desks.spaces[0].pinned=true
        desks.add("workspace",directory:"/tmp")
        let other=desks.spaces[1].key
        desks.add("workspace",directory:"/tmp")
        expect(desks.closable(protected,others:false).isEmpty)
        expect(desks.closable(desks.spaces[2].key,others:true).map(\.key)==[other])
        expect(desks.closable("missing",others:true).isEmpty)
        let path=URL(fileURLWithPath:".build/check/sidebar.json")
        desks.sidebar=268
        try JSONEncoder().encode(desks).write(to:path)
        expect(Layout.restore(from:path,home:"/").sidebar==448)
        desks.sidebarCustomized=true
        try JSONEncoder().encode(desks).write(to:path)
        expect(Layout.restore(from:path,home:"/").sidebar==268)
        var guardFrame=RevisionedFrame(generation:"g",revision:"5")
        let frame:JSON=["generation":"g","layout":"5","batch":1]
        expect(guardFrame.accept(frame));expect(!guardFrame.accept(frame))
        expect(!guardFrame.accept(["generation":"old","layout":"5","batch":2]))
        let area=CGRect(x:0,y:0,width:1200,height:700)
        let r:JSON=["key":"a","incarnation":"1","x":240,"y":90,"w":900,"h":600]
        func valid(_ rect:JSON)->Bool {
            PaneFrame.parse(["frames":[rect],"width":1200,"height":700],visible:["a":1],in:area,safeLeft:240) != nil
        }
        expect(valid(r))
        for bad:JSON in [["incarnation":"2"],["key":"b"],["x":120],["y":20],["h":Double.nan],["w":-4]] {
            expect(!valid(r.merging(bad){_,n in n}))
        }
        print("Passed 5,000 randomized layout operations and frame validation")
    }

    static func streams() throws {
        let ring=OutputRing(capacity:127)
        var rng=Seed(), model=[UInt8]()
        ring.renew(at:0)
        for i in 1...12000 {
            let len=rng.next(310)
            let chunk=(0..<len).map{ UInt8(($0+i)&255) }
            chunk.withUnsafeBytes{ring.append($0,at:UInt64(i))}
            model+=chunk
            let distance=rng.next(min(model.count,215)+1)
            let start=model.count-distance, credit=rng.next(200)
            let reply=ring.read(after:UInt64(start),credit:credit)
            expect(reply.gap==(distance>127))
            if !reply.gap {expect(reply.bytes==Data(model[start..<min(start+credit,model.count)]))}
        }
        let n=ring.mark().offset
        expect(ring.read(after:n+1,credit:1).gap)
        ring.expire(at:11_000_000_000);ring.renew(at:11_000_000_001)
        expect(ring.read(after:n-1,credit:1).gap)
        var journal=Journal(capacity:16)
        for _ in 0..<47 {journal.record("change")}
        expect(journal.after(30,epoch:journal.epoch)==nil)
        expect(journal.after(31,epoch:journal.epoch)?.count==16)
        expect(journal.after(47,epoch:"wrong")==nil)
        var fd=[Int32](repeating:0,count:2)
        expect(socketpair(AF_UNIX,SOCK_STREAM,0,&fd)==0)
        defer{for n in fd {close(n)}}
        for side in fd {
            let peer = try Wire.peer(side)
            expect(peer == getpid())
        }
        try Wire.send(fd[0],object:["seq":String(UInt64.max)])
        let object=try Wire.read(fd[1])
        expect(object["seq"] as? String==String(UInt64.max))
        do{try Wire.send(fd[0],object:["bad":String(repeating:"z",count:Wire.limit)]);expect(false)}catch SocketFailure.tooLarge{}
        let large=String(repeating:"🧭",count:160)
        let items:[JSON]=(0..<Layout.limit).map { index in
            let sid=id()
            var p=SurfaceState().presentation()
            p["id"]=sid
            for name in ["conversation","turn","title","alias","notice","branch"] {p[name]=large}
            p["questions"]=[large,large,large]
            p["input"]=String(UInt64.max)
            p["foreground"]=true
            p["cols"]=120
            p["rows"]=33
            return ["id":id(),"active":sid,"home":index==0 ? "/work/"+large : "","name":large,
                    "tree":PaneTree(tabs:[sid]).asJSON,"cooperationId":id(),"cooperate":true,"panes":[p]]
        }
        let bytes=try Wire.replyBytes(["workspaces":items,"seq":"440"])
        expect(bytes.count<=Wire.limit+1)
        let frame=try JSONSerialization.jsonObject(with:bytes) as! JSON
        let rows=(frame["result"] as! JSON)["workspaces"] as! [JSON]
        expect(rows.count==Layout.limit && rows[0]["home"] as? String=="/work/"+large)
        expect((rows.last!["panes"] as! [JSON])[0]["conversation"] as? String==large)
        print("Passed ring credits, 12,000 wraparound reads, snapshot gaps, maximum layout and IPC framing")
    }

    static func toolReview() throws {
        var s=SurfaceState()
        s.bind(.claude,launch:"session",at:0)
        s.apply(Observation("ask",request:"example",title:"Read"),launch:"session",at:1)
        let options=ToolReview.preview(["file_path":"short-note.md"])!
        expect(ToolReview.preview(["token":"sk-abcdeabcdeabcde"])==nil)
        expect(ToolReview.preview(["tool":String(repeating:"a",count:3100)])==nil)
        let review=ToolReview(pane:"pane",workspace:"w",policy:"p1",caller:Traces.owner,state:s,epoch:"epoch",
                              foreground:33,title:"Read",arguments:options,now:0)!
        var fields=review.display(includeArguments:false)
        expect(fields["arguments"]==nil)
        fields["choice"]="allow"
        var trial=review
        try trial.decide(fields,state:s,policy:"p1",foreground:33,at:1)
        expect(trial.decision=="allow")
        for _ in 0..<100 {
            do{try trial.decide(fields,state:s,policy:"p1",foreground:33,at:2);expect(false)}
            catch let e as LocalRejection {expect(e.code=="stale_approval")}
        }
        for mismatch:JSON in [["choice":"other"],["revision":"5"],["digest":"forged"],["incarnation":"0"],["review":"other"]] {
            var other=review
            do{try other.decide(fields.merging(mismatch){_,n in n},state:s,policy:"p1",foreground:33,at:1);expect(false)}
            catch let e as LocalRejection {expect(e.code=="stale_approval")}
        }
        expect(!review.valid(s,policy:"p2",foreground:33,at:1))
        expect(!review.valid(s,policy:"p1",foreground:34,at:1))
        expect(!review.valid(s,policy:"p1",foreground:33,at:45_000_000_000))
        s.humanInput(at:1)
        expect(!review.valid(s,policy:"p1",foreground:33,at:2))
        print("Passed 100 duplicate tool decisions, scope, time and human preemption")
    }

    static func safety() throws {
        for unsafe in ["\n","go\t","hello\u{1b}[201~","hi\u{202e}","hi\u{200b}",String(repeating:"z",count:8193)] {
            expect(!DraftGate.safe(unsafe))
        }
        expect(DraftGate.safe("测试输入"))
        var s=SurfaceState()
        s.bind(.agy,launch:"A",at:0)
        s.apply(Observation("start"),launch:"A",at:100)
        func stamp(_ gen:UInt64=2) -> GuardStamp {
            GuardStamp(epoch:"a",surface:"s",incarnation:s.incarnation,revision:s.revision,input:s.inputRev,
                       foreground:23,agent:.agy,controller:gen,output:10)
        }
        let t:UInt64=2_000_000_000
        for variant in 0..<5 {
            var gate=DraftGate()
            let original=stamp()
            let d=gate.stage("safe",for:original,at:t)!
            if variant==4 {s.humanInput(at:t)}
            let result=gate.consume(d.nonce,stamp:variant==1 ? stamp(3) : original,state:s,emptyDraft:variant != 2,at:variant==3 ? t+61_000_000_000 : t+1)
            expect((result=="safe")==((variant==0)))
            expect(gate.consume(d.nonce,stamp:original,state:s,emptyDraft:true,at:t+2)==nil)
        }
        expect(Launch.arguments(.codex,["exec","ignored"],enabled:true)==["exec","ignored"])
        let flags=Launch.arguments(.codex,[],enabled:true)
        expect(!flags.joined().contains("bypass"))
        let normalized=Launch.reduced(["tool_input":"sensitive","answer":"sensitive","tool_name":"AskUserQuestion"])
        expect(normalized.count==1)
        expect(!Disclosure.sanitize("API_KEY=private123").contains("private123"))
        let fake=Data(#"{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]}"#.utf8)
        expect(Disclosure.message(fake)=="ok")
        print("Passed single-use input, evidence, hook minimization and disclosure checks")
    }
}
