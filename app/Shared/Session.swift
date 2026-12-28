import Foundation

struct Origin {
    var pid: Int32
    var group: Int32
    var birth: UInt64
    func matches(_ other:Origin) -> Bool { pid == other.pid && group == other.group && birth == other.birth && birth != 0 }
}

// Only an exact ID, agent kind and original directory may cross a host
// restart. No launch token, permission, command, arguments or process state.
struct ResumePoint: Codable, Equatable {
    let agent:Agent
    let conversation:String
    let directory:String

    var valid:Bool {
        agent != .shell && Launch.validConversation(conversation) &&
          directory.hasPrefix("/") && directory.utf8.count < 4096 &&
          directory.unicodeScalars.allSatisfy { !CharacterSet.controlCharacters.contains($0) }
    }
}

struct Session {
    private(set) var state = SurfaceState()
    private(set) var owner: Origin?
    private(set) var title = ""
    // A per-launch drift signal. Retain no callback contents or arguments.
    private(set) var unsupportedCallbacks = 0
    private var previous:ResumePoint?
    private var launchDirectory = ""
    init(restoring point:ResumePoint? = nil, incarnation:UInt64 = 1) {
        self.state = SurfaceState(incarnation: incarnation)
        if point?.valid == true { previous = point }
    }
    var bookmark:ResumePoint? {
        if state.adapter == .shell { return previous }
        let point = ResumePoint(agent:state.adapter,conversation:state.conversation,directory:launchDirectory)
        return point.valid ? point : previous
    }
    private var retired: [String] = []
    var gate = DraftGate()

    mutating func begin(_ agent:Agent, token:String, from peer:Origin, resume:String = "", directory:String = "", at time:Int64) throws {
        guard agent != .shell, UUID(uuidString:token) != nil, peer.birth > 0, peer.group > 1,
              !retired.contains(token), state.launch != token else { throw LocalRejection("invalid_launch") }
        end(at:time)
        unsupportedCallbacks = 0
        previous = nil
        launchDirectory = directory
        owner = peer
        state.bind(agent,launch:token,at:time)
        if Launch.validConversation(resume) {
            _ = state.apply(Observation("start",conversation:resume),launch:token,at:time)
        }
    }

    mutating func clearBookmark() { previous = nil }

    mutating func end(at time:Int64) {
        if !state.launch.isEmpty {
            retired.append(state.launch)
            if retired.count > 64 { retired.removeFirst() }
        }
        previous = bookmark
        launchDirectory = ""
        state.reclaim(ownerAlive:false,at:time)
        title = ""
        owner = nil
        gate.cancel()
    }

    var pendingCompletionID: UInt64? { state.pendingCompletionID }
    @discardableResult
    mutating func settleCompletion(_ id:UInt64, at time:Int64) -> Bool {
        guard owner != nil, state.settleCompletion(id,at:time) else { return false }
        gate.cancel()
        return true
    }

    mutating func observe(_ body:JSON, at time:Int64, deferCompletion:Bool = false, reviewPermission:Bool = false) throws -> Bool {
        guard let token = body["launch"] as? String, !token.isEmpty, state.launch == token, owner != nil,
              let payload = body["event"] as? JSON else { throw LocalRejection("stale_launch") }
        guard Launch.validLifecycle(payload) else {
            unsupportedCallbacks += 1
            return false
        }
        var observation = Observation(payload:payload,mode:body["mode"] as? String ?? "")
        // Codex invokes PermissionRequest hooks before its own approvals_reviewer
        // (e.g. auto_review guardian) and only sends PostToolUse after execution.
        // Without an active Geju ToolReview holding the hook open, treat Codex
        // PermissionRequest as tool activity; real human prompts arrive via
        // Codex's Action Required TUI title/notification or PreToolUse(request_user_input).
        if state.adapter == .codex && observation.permissionRequest && !reviewPermission {
            observation.event = "activity"
        }
        if (observation.event == "spawn" || observation.event == "finish") && observation.child.isEmpty {
            unsupportedCallbacks += 1
            return false
        }
        if observation.event == "ignore" || (observation.event == "status" && !observation.status.isEmpty &&
           !StatusLine.activeStates.contains(observation.status) && !StatusLine.startupStates.contains(observation.status) &&
           !StatusLine.idleStates.contains(observation.status) &&
           !StatusLine.failureStates.contains(observation.status) &&
           !StatusLine.blockedStates.contains(observation.status)) {
            unsupportedCallbacks += 1
        }
        guard observation.event != "ignore",
              observation.root.isEmpty || !observation.child.isEmpty || observation.root == observation.conversation
        else { return false }
        let sequence: UInt64
        if let raw = body["stamp"] {
            guard let value = raw as? String, let stamp = UInt64(value), stamp > 0, stamp <= mono() else { return false }
            sequence = stamp
        } else {
            // Older callers may omit the timestamp. Never let an unsequenced
            // idle or anonymous Stop settle whatever happens to be active.
            guard observation.event != "status", observation.event != "end",
                  observation.event != "stop" || state.matchesNamedTurn(observation.turn)
            else { return false }
            sequence = mono()
        }
        if let eventID = (payload["event_id"] ?? payload["eventId"]) as? String, !eventID.isEmpty {
            let scoped = [observation.conversation,observation.child,eventID].joined(separator:"\u{0}")
            if !state.remember(scoped) { return false }
        }
        if observation.event == "end" && observation.child.isEmpty {
            guard sequence > state.lastRootTime,
                  observation.turn.isEmpty || state.activeTurn.isEmpty || state.matchesNamedTurn(observation.turn) else { return false }
            if !observation.conversation.isEmpty && !state.conversation.isEmpty && observation.conversation != state.conversation { return false }
            // SessionEnd ends the active conversation (e.g. /new, /clear, /resume,
            // thread switch, or pre-exit teardown) while the CLI process may still
            // be alive. Keep owner and launch token intact so subsequent threads
            // in the same process keep working; process exit still reclaims to
            // .shell via prompt/tick owner checks with the saved bookmark.
            previous = bookmark
            let ended = state.endConversation(launch: token, sequence: sequence, at: time)
            if ended {
                title = ""
                gate.cancel()
            }
            return ended
        }
        let lifecycleChanged: Bool
        let telemetryChanged: Bool
        if observation.event == "status" {
            let observed = state.observe(observation,launch:token,sequence:sequence,at:time,deferCompletion:deferCompletion)
            lifecycleChanged = observed.lifecycle
            telemetryChanged = observed.telemetry
            if (lifecycleChanged || telemetryChanged) && sequence >= state.lastRootTime && !observation.title.isEmpty { title = observation.title }
        } else {
            let previousConversation = state.conversation
            lifecycleChanged = state.hook(observation,launch:token,sequence:sequence,at:time,deferCompletion:deferCompletion)
            telemetryChanged = false
            if lifecycleChanged && sequence >= state.lastRootTime {
                if !observation.conversationTitle.isEmpty {
                    title = observation.conversationTitle
                } else if !previousConversation.isEmpty && state.conversation != previousConversation {
                    title = ""
                }
            }
        }
        if lifecycleChanged { gate.cancel() }
        return lifecycleChanged || telemetryChanged
    }

    mutating func human(at t:UInt64 = mono()) { state.humanInput(at:t); gate.cancel() }
    mutating func resolved(_ key:String, at t:Int64) {
        let request=String(key.dropFirst("root/".count))
        _ = state.hook(Observation("answer",request:request),launch:state.launch,sequence:mono(),at:t)
        gate.cancel()
    }
    @discardableResult
    mutating func setTuiPrompt(_ active:Bool, title:String = "Action required", at t:Int64) -> Bool {
        guard owner != nil, state.setTuiPrompt(active, title: title, at: t) else { return false }
        gate.cancel()
        return true
    }
    mutating func note(_ reason:AttentionReason? = nil) { state.notify(reason ?? (state.adapter == .shell ? .manual : .activity)) }
    mutating func ack(_ attention:UInt64) { state.acknowledge(attention) }
    mutating func ackActivity(_ activity:UInt64) { state.acknowledgeActivity(activity) }
    mutating func refresh(_ ports:[Int], at t:Int64) -> Bool {
        let old = state.ports, rev = state.revision
        state.setPorts(ports)
        state.expire(at:t)
        if let d = gate.current, d.expires < mono() { gate.cancel() }
        return old != state.ports || rev != state.revision
    }
    mutating func suspend() { state.markStale(); gate.cancel() }
}
