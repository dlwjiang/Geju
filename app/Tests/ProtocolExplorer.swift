import Foundation

/// A finite, explicit-state search over two separate native actions. The
/// first machine has one idle pane with a staged draft. The second has a
/// waiting permission hook on a different pane. Both experience the same
/// external events. The model uses only irreversible invalidation bits,
/// independently of the production stamps and approval implementation.
enum ProtocolExplorer {
    private enum Event: Int, CaseIterable {
        case human, replace, foreground, expire, core, output, revoke, busy
        case deliver, deliverWithoutAck, allow, deny, deferToMac
        var mask:Int { self.rawValue < 8 ? 1 << rawValue : 0 }
    }
    private struct Key:Hashable {
        var events = 0
        var draft = 0 // 0 open, 1 refused, 2 accepted, 3 acknowledgement lost
        var tool = 0  // 0 waiting or the first choice
        func saw(_ event:Event) -> Bool { events & event.mask != 0 }
    }
    private struct State {
        var key = Key()
        var idle = SurfaceState()
        var waiting = SurfaceState()
        var gate = DraftGate()
        var review:ToolReview
        var id = ""
        var path:[Event] = []
        static let start:UInt64 = 2_000_000_000
        var now:UInt64 { Self.start + (key.saw(.expire) ? 65_000_000_000 : 2_000_000_000) }
        var group:Int32 { key.saw(.foreground) ? 99 : 33 }
        var policy:String { key.saw(.revoke) ? "new" : "initial" }
        var stamp:GuardStamp {
            GuardStamp(epoch:"host",surface:"editor",incarnation:idle.incarnation,revision:idle.revision,
                       input:idle.inputRev,foreground:group,agent:idle.adapter,controller:key.saw(.core) ? 2 : 1,
                       output:key.saw(.output) ? 9 : 8)
        }
        init() {
            idle.bind(.codex,launch:"first",at:1)
            idle.apply(Observation("start"),launch:"first",at:2)
            waiting.bind(.claude,launch:"first",at:1)
            waiting.apply(Observation("ask",request:"same",title:"Read"),launch:"first",at:2)
            review=ToolReview(pane:"tool",workspace:"space",policy:"initial",caller:Traces.owner,
                state:waiting,epoch:"host",foreground:33,title:"Read",arguments:#"{"file_path":"file.md"}"#,
                now:Self.start)!
            let original=stamp
            id=gate.stage("a single line",for:original,at:Self.start)!.nonce
        }

        mutating func apply(_ event:Event) throws {
            path.append(event)
            key.events |= event.mask
            switch event {
            case .human:
                // Enough time passes to satisfy the quiet period. An old
                // permit must still fail even after the typist goes idle.
                idle.humanInput(at:Self.start)
                waiting.humanInput(at:Self.start)
            case .replace:
                // The new processes have the same kinds and request name.
                idle.bind(.codex,launch:"new",at:3)
                idle.apply(Observation("start"),launch:"new",at:4)
                waiting.bind(.claude,launch:"new",at:3)
                waiting.apply(Observation("ask",request:"same",title:"Read"),launch:"new",at:4)
            case .foreground,.expire,.core,.output,.revoke,.busy: break
            case .deliver,.deliverWithoutAck:
                let success = gate.consume(id,stamp:stamp,state:idle,emptyDraft:!key.saw(.busy),at:now) != nil
                // Changing the tool-review policy has no bearing on a
                // separately confirmed desktop draft.
                let eligible = key.draft == 0 && (key.events & ~Event.revoke.mask) == 0
                if success != eligible { fail("wrong draft result") }
                if key.draft == 0 { key.draft = !success ? 1 : event == .deliver ? 2 : 3 }
                if gate.current != nil { fail("permit survived resolution") }
            case .allow,.deny,.deferToMac:
                let option = event == .allow ? 1 : event == .deny ? 2 : 3
                var fields = review.display(includeArguments:false)
                fields["choice"] = ["","allow","deny","local"][option]
                let blocked = [Event.human,.replace,.foreground,.expire,.revoke].contains { key.saw($0) }
                // The hook belongs to the host. A controller handover alone
                // must not lose it. Old controller authentication is checked
                // separately against the real supervisor in NativeSmoke.
                let eligible = key.tool == 0 && !blocked
                do {
                    try review.decide(fields,state:waiting,policy:policy,foreground:group,at:now)
                    if !eligible {fail("old or duplicate review succeeded")}
                    key.tool = option
                } catch let e as LocalRejection where e.code=="stale_approval" {
                    if eligible {fail("valid review refused")}
                }
            }
            if (key.draft==0) != (gate.current != nil) { fail("wrong permit state") }
            let choices:[String?]=[nil,"allow","deny","local"]
            if choices[key.tool] != review.decision {fail("review changed after resolution")}
        }
        func fail(_ reason:String) -> Never {
            fatalError("\(reason), shortest failing path \(path.map { String(describing:$0) }.joined(separator:" → "))")
        }
    }

    static func run() throws {
        let first=State()
        var queue=[first], seen:Set<Key>=[first.key]
        var index=0, checks=0
        while index<queue.count {
            let state=queue[index]
            index += 1
            for event in Event.allCases where event.mask==0 || !state.key.saw(event) {
                var next=state
                try next.apply(event)
                checks += 1
                if seen.insert(next.key).inserted {queue.append(next)}
            }
        }
        // All combinations of the environmental changes must be reachable.
        expect(Set(seen.map(\.events)).count==256)
        expect(seen.contains(where:{$0.draft==3 && $0.tool==1 && $0.events==255}))
        print("Passed bounded permit and review search across \(seen.count) states and \(checks) transitions")
    }
}
