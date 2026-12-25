import Foundation
import AppKit
import GhosttyKit

struct RemotePermit {
    let nonce:String
    let snapshot:GuardStamp
    let expires:UInt64
}

private final class ResponseBox:@unchecked Sendable {
    private let wait = DispatchSemaphore(value:0)
    private var result:Result<JSON,Error>?
    func complete(_ value:Result<JSON,Error>) {
        result = value
        wait.signal()
    }
    func read() throws -> JSON {
        guard wait.wait(timeout:.now()+1.85) == .success, let result else { throw LocalRejection("outcome_unknown") }
        return try result.get()
    }
}

extension Desktop {
    // LocalListener owns all framing, deadline and peer-credential checks.
    // A worker waits for the main queue, never the other way around.
    func handleSocket(_ body:JSON,pid:pid_t) throws -> JSON {
        guard body["v"] as? Int == 1, let op = body["op"] as? String else { throw LocalRejection("protocol") }
        let response = ResponseBox(), started = mono()
        DispatchQueue.main.async { [weak self] in
            do {
                guard let self, !self.stopping, mono()-started < 1_200_000_000 else { throw LocalRejection("busy") }
                if body["role"] as? String == "core" {
                    try self.supervisor.accept(body,pid:pid)
                    response.complete(.success(try self.coreRequest(op,body)))
                } else if op == "bus" {
                    try self.agentRequest(body) { result in
                        if let error = result["error"] as? String { response.complete(.failure(LocalRejection(error))) }
                        else { response.complete(.success(result)) }
                    }
                } else { response.complete(.success(try self.shellRequest(op,body,pid:pid))) }
            } catch { response.complete(.failure(error)) }
        }
        return try response.read()
    }

    private func agentRequest(_ data:JSON,reply:@escaping (JSON)->Void) throws {
        guard let key = data["surface"] as? String, let p = panes[key], !p.closed,
              let workspace = layout.spaces.first(where:{$0.tree.all.contains(key)}),
              cooperate.contains(workspace.key), let name = data["method"] as? String,
              ["peers","inbox","send","claim","reply","cancel"].contains(name),
              p.activeOwner, !p.state.stale, !p.state.launch.isEmpty, data["launch"] as? String == p.state.launch,
              let args = data["args"] as? JSON else { throw LocalRejection("cooperation_disabled") }
        let incarnation = p.state.incarnation
        supervisor.call(["type":"agent","workspace":workspace.key,"actor":key,"incarnation":String(incarnation),
                         "method":name,"args":args,"cut":String(journal.seq)]) { [weak self] result in
            guard let self, let pane = self.panes[key], pane.state.incarnation == incarnation,
                  self.cooperate.contains(workspace.key), pane.activeOwner else { reply(["error":"revoked"]); return }
            reply(result)
        }
    }

    private func shellRequest(_ op:String,_ data:JSON,pid:pid_t) throws -> JSON {
        guard let key = data["surface"] as? String, let p = panes[key], !p.closed else { throw LocalRejection("unknown_surface") }
        if op == "hook" {return try hook(p,data,pid:pid)}
        if op == "decision" {return try collectDecision(p,data,pid:pid)}
        let shell = data["cap"] as? String == p.cap
        if op == "status", shell || (!p.state.launch.isEmpty && data["launch"] as? String == p.state.launch) {
            return p.projection(alias:layout.names[key],forCore:false)
        }
        let info = geju_peer(pid)
        guard shell, info.birth != 0, let name = p.view.tty, info.tty == geju_tty("/dev/"+name) else {
            throw LocalRejection("unauthorized")
        }
        switch op {
        case "launch":
            guard let agent = Agent(rawValue:data["agent"] as? String ?? ""), let token = data["token"] as? String,
                  info.group > 1, info.group == info.foreground, p.view.foreground == info.group else {
                throw LocalRejection("not_foreground")
            }
            let who = Origin(pid:pid,group:info.group,birth:info.birth)
            try p.session.begin(agent,token:token,from:who,resume:data["resume"] as? String ?? "",directory:p.directory,at:nowMs())
            p.remote = nil
            p.notice = ""
            changed("bind",key)
            let cooperateHere = layout.spaces.contains { cooperate.contains($0.key) && $0.tree.all.contains(key) }
            let reviewHere = layout.spaces.contains { toolGrants[$0.key] != nil && $0.tree.all.contains(key) }
            return ["cooperate":cooperateHere,"incarnation":String(p.state.incarnation),"review":reviewHere]
        case "prompt":
            guard let parent = data["parent"] as? Int32, parent == info.parent, parent > 1 else { throw LocalRejection("invalid_parent") }
            p.shell = parent
            if let owner = p.session.owner, !owner.matches(Probe.origin(owner.pid)) { reclaim(p) }
            if let path = data["directory"] as? String { directory(p,path) }
            return [:]
        default: throw LocalRejection("unsupported")
        }
    }

    private func coreRequest(_ op:String,_ data:JSON) throws -> JSON {
        switch op {
        case "ready": return windowState(forCore:true)
        case "ping": return ["seq":String(journal.seq)]
        case "snapshot": return windowState(forCore:true)
        case "replay":
            guard let after = UInt64(data["after"] as? String ?? ""),
                  let entries = journal.after(after,epoch:data["epoch"] as? String ?? "") else { return ["gap":true] }
            return ["seq":String(journal.seq),"events":entries,"gap":false]
        case "project":
            guard let value = data["body"] as? JSON else { throw LocalRejection("bad_board") }
            board = value
            if supervisor.phase == .starting {
                // The first projection proves SQLite opened and accepted the cut.
                supervisor.ready()
                if data["seq"] as? String != String(journal.seq) { supervisor.invalidate() }
            }
            relayRunning = value["relayRunning"] as? Bool == true && !relayWorkspace.isEmpty
            schedule()
            return [:]
        case "reply": supervisor.reply(data); return [:]
        case "info":
            if let message = data["text"] as? String { inform(message) }
            return [:]
        case "sessions":
            guard !relayWorkspace.isEmpty, data["workspace"] as? String == relayWorkspace,
                  let rows=data["sessions"] as? [JSON],rows.count<=64 else { throw LocalRejection("not_shared") }
            supervisor.relay["sessions"]=rows
            return [:]
        case "reviews":
            guard relayControl, data["workspace"] as? String == relayWorkspace else { throw LocalRejection("not_shared") }
            return ["reviews":reviews(relayWorkspace,includeArguments:true)]
        case "review":
            guard relayControl else {throw LocalRejection("read_only")}
            let pane=try sharedPane(data)
            try respond(pane,data)
            return ["ok":true]
        case "screen","read","keys","text","ack":
            let p = try sharedPane(data)
            switch op {
            case "screen","read": return try readSurface(op,p,data)
            case "keys","text": return try operate(op,p,data)
            case "ack":
                guard relayControl, let seen = UInt64(data["attention"] as? String ?? "") else { throw LocalRejection("read_only") }
                acknowledge(p,seen); return [:]
            default: break
            }
        default: break
        }
        throw LocalRejection("unsupported")
    }

    private func sharedPane(_ data:JSON) throws -> Pane {
        guard !relayWorkspace.isEmpty, data["workspace"] as? String == relayWorkspace,
              let key = data["surface"] as? String, let p = panes[key],
              let w = layout.spaces.first(where:{$0.key == relayWorkspace}), w.tree.all.contains(key),
              data["incarnation"] as? String == String(p.state.incarnation) else { throw LocalRejection("not_shared") }
        return p
    }

    func stamp(_ p:Pane) -> GuardStamp {
        GuardStamp(epoch:journal.epoch,surface:p.key,incarnation:p.state.incarnation,revision:p.state.revision,
                   input:p.state.inputRev,foreground:p.view.foreground,agent:p.state.adapter,
                   controller:supervisor.generation,output:p.view.context.output.mark().offset)
    }

    private func readSurface(_ op:String,_ p:Pane,_ data:JSON) throws -> JSON {
        let ring = p.view.context.output
        ring.renew()
        if op == "read" {
            guard let cursor = UInt64(data["cursor"] as? String ?? "") else { throw LocalRejection("bad_cursor") }
            let chunk = ring.read(after:cursor,credit:data["credit"] as? Int ?? 0)
            let grid = p.view.grid
            return ["gap":chunk.gap,"cursor":String(chunk.next),"head":String(chunk.head),
                    "cols":grid.0,"rows":grid.1,"_binary":chunk.bytes]
        }
        let time = mono()
        // Bound the cost of libghostty's atomic screen and sequence capture.
        guard time >= p.lastRemote+40_000_000 else { throw LocalRejection("slow_down") }
        p.lastRemote = time
        guard let (text,cut) = p.view.vtTail(rows:data["rows"] as? Int ?? 250) else { throw LocalRejection("no_snapshot") }
        let (cols,rows) = p.view.grid
        var answer:JSON = ["cursor":String(cut),"cols":cols,"rows":rows,"_binary":text]
        if relayControl, p.activeOwner, p.state.recent(at:nowMs()), p.state.pending.isEmpty, p.state.execution != .unknown {
            let snapshot = stamp(p)
            if snapshot.output == cut {
                if p.remote?.snapshot != snapshot || (p.remote?.expires ?? 0) <= time+10_000_000_000 {
                    p.remote = RemotePermit(nonce:id(),snapshot:snapshot,expires:time+20_000_000_000)
                }
                answer["permit"] = p.remote?.nonce
            }
        }
        return answer
    }
    private func operate(_ op:String,_ p:Pane,_ body:JSON) throws -> JSON {
        guard relayControl, let ticket = p.remote, body["permit"] as? String == ticket.nonce else { throw LocalRejection("read_only_or_stale") }
        p.remote = nil
        let t = mono()
        guard p.activeOwner, t < ticket.expires, p.state.pending.isEmpty, p.state.recent(at:nowMs()),
              p.state.execution != .unknown, t >= p.state.lastHuman+1_500_000_000,
              !p.view.hasMarkedText(), ticket.snapshot == stamp(p) else { throw LocalRejection("stale_snapshot") }
        if op == "text" {
            guard p.state.workers.isEmpty, p.state.backgroundTasks==0, p.state.execution == .idle,
                  let value = body["text"] as? String, DraftGate.safe(value), p.view.hasEmptyPrompt,
                  !body.keys.contains("submit") else { throw LocalRejection("draft_unverified") }
            p.session.human()
            p.view.pasteText(value)
        } else {
            let allowed:[String:UInt16] = ["left":123,"right":124,"down":125,"up":126,"escape":53,"esc":53,"ctrl+c":8,"tab":48]
            let key = (body["key"] as? String ?? "").lowercased()
            guard let code = allowed[key], (p.state.execution == .idle || ["escape","esc","ctrl+c"].contains(key)) else {
                throw LocalRejection("local_key_required")
            }
            p.session.human()
            let modifiers:NSEvent.ModifierFlags = key=="ctrl+c" ? [.control] : []
            let base:UInt32 = key=="ctrl+c" ? 99 : 0
            p.view.sendKey(code:code,flags:modifiers,unshifted:base)
            p.view.sendKey(code:code,action:GHOSTTY_ACTION_RELEASE,flags:modifiers,unshifted:base)
        }
        changed("input",p.key)
        return ["accepted":true]
    }

    func stageDraft(_ key:String,text:String) {
        guard let p = panes[key], p.activeOwner, p.state.recent(at:nowMs()), p.state.execution == .idle, p.state.pending.isEmpty,
              let draft = p.session.gate.stage(text,for:stamp(p),at:mono()) else {
            inform("This agent isn’t ready for a draft. Copy the text or open its pane."); return
        }
        let choice = confirm("Paste this draft into “\(clean(p.name,limit:48))”?","\(draft.text)\n\nThe text will stay unsubmitted. You’ll review it in the terminal.","Paste Draft")
        guard choice else { p.session.gate.cancel(); return }
        guard panes[key] === p, p.activeOwner, p.state.recent(at:nowMs()),
              let value = p.session.gate.consume(draft.nonce,stamp:stamp(p),state:p.state,emptyDraft:p.view.hasEmptyPrompt,at:mono())
        else { inform("Couldn’t verify an empty prompt. Copy the draft for manual paste."); return }
        p.session.human()
        p.view.pasteText(value)
        reveal(key)
    }
}
