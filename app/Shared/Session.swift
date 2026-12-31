import Foundation

struct Origin {
    var pid: Int32
    var group: Int32
    var birth: UInt64
    func matches(_ other:Origin) -> Bool { pid == other.pid && group == other.group && birth == other.birth && birth != 0 }
}

// Only these fields authorize a resume. Display history cannot launch a CLI.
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

struct SessionTurn: Equatable, Codable {
    var index: Int
    let prompt: String
    let startedAt: Int64
    var endedAt: Int64?
    var tools: Int = 0
    var edited: Bool = false
    var hasError: Bool = false

    var restored = false
    var running: Bool { !restored && endedAt == nil }
    var durationMs: Int64? {
        guard let end = endedAt, end >= startedAt else { return nil }
        return end - startedAt
    }

    var displayPrompt: String {
        let stripped = Session.unwrapUserRequestTags(prompt)
        return stripped.isEmpty ? prompt : stripped
    }

    func projection() -> JSON {
        var out: JSON = [
            "i": index,
            "p": displayPrompt,
            "at": startedAt,
            "tools": tools,
            "run": running,
        ]
        if let dur = durationMs { out["dur"] = dur }
        if edited { out["edited"] = true }
        if hasError { out["err"] = true }
        if restored { out["restored"] = true }
        return out
    }
}

// Kept out of the workspace layout, resume commands and controller snapshots.
struct TurnHistory: Codable {
    let point: ResumePoint
    let turns: [SessionTurn]

    var valid: Bool {
        guard point.valid, (1...Session.maxTurns).contains(turns.count) else { return false }
        var previous = 0
        for turn in turns {
            guard (1...Int(Int32.max)).contains(turn.index),
                  previous == 0 || turn.index == previous + 1,
                  (0...253_402_300_799_999).contains(turn.startedAt),
                  (0...253_402_300_799_999).contains(turn.endedAt ?? turn.startedAt),
                  (0...999).contains(turn.tools), !turn.prompt.isEmpty,
                  Session.cleanMultilinePrompt(turn.prompt) == turn.prompt else { return false }
            previous = turn.index
        }
        return true
    }
}

struct Session {
    static let maxTurns = 48
    private(set) var state = SurfaceState()
    private(set) var owner: Origin?
    private(set) var title = ""
    private(set) var aiTitle = ""
    private(set) var latestSummary = ""
    private(set) var latestBrief = ""
    private(set) var lastPrompt = ""
    private(set) var turns: [SessionTurn] = []
    private var nextTurnIndex = 1
    private var checkedTurnHistory = false
    private(set) var conversationEpoch: UInt64 = 1
    private(set) var lastTurnStartStamp: UInt64 = 0
    private(set) var lastAcceptedTurnStamp: UInt64 = 0
    private(set) var notedThisTurn = false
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

    // A provider can supply its exact ID at launch or in a later hook. Keep
    // the shell empty until that ID, provider and launch directory all match.
    mutating func syncTurnHistory(_ saved: TurnHistory?) -> TurnHistory? {
        guard state.adapter != .shell, let point = bookmark,
              point.agent == state.adapter, point.conversation == state.conversation,
              point.directory == launchDirectory else { return saved }
        if !checkedTurnHistory {
            checkedTurnHistory = true
            if let saved, saved.point == point, let last = saved.turns.last {
                var previous = saved.turns
                for i in previous.indices { previous[i].restored = true }
                // Preserve any prompts received before the ID became known.
                for i in turns.indices { turns[i].index += last.index }
                nextTurnIndex += last.index
                turns = Array((previous + turns).suffix(Self.maxTurns))
            }
        }
        return turns.isEmpty ? nil : TurnHistory(point: point, turns: turns)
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

    @discardableResult
    mutating func seedTelemetry(_ payload: JSON, at time: Int64) -> Bool {
        guard owner != nil else { return false }
        return state.seedTelemetry(StatusLine.telemetry(payload), at: time)
    }

    mutating func end(at time:Int64) {
        if !state.launch.isEmpty {
            retired.append(state.launch)
            if retired.count > 64 { retired.removeFirst() }
        }
        previous = bookmark
        launchDirectory = ""
        state.reclaim(ownerAlive:false,at:time)
        title = ""
        aiTitle = ""
        latestSummary = ""
        latestBrief = ""
        lastPrompt = ""
        resetConversationTurns()
        owner = nil
        gate.cancel()
    }

    private mutating func resetConversationTurns() {
        turns.removeAll()
        nextTurnIndex = 1
        checkedTurnHistory = false
        notedThisTurn = false
        conversationEpoch &+= 1
        lastTurnStartStamp = 0
        lastAcceptedTurnStamp = 0
    }

    var pendingCompletionID: UInt64? { state.pendingCompletionID }
    @discardableResult
    mutating func settleCompletion(_ id:UInt64, at time:Int64) -> Bool {
        guard owner != nil, state.settleCompletion(id,at:time) else { return false }
        if state.execution == .idle && turns.last?.running == true {
            turns[turns.count - 1].endedAt = time
            if state.outcome == "failure" { turns[turns.count - 1].hasError = true }
        }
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
                aiTitle = ""
                latestSummary = ""
                latestBrief = ""
                lastPrompt = ""
                resetConversationTurns()
                gate.cancel()
            }
            return ended
        }
        let lifecycleChanged: Bool
        let telemetryChanged: Bool
        if observation.event == "status" {
            let previousConversation = state.conversation
            let previousExecution = state.execution
            let observed = state.observe(observation,launch:token,sequence:sequence,at:time,deferCompletion:deferCompletion)
            lifecycleChanged = observed.lifecycle
            telemetryChanged = observed.telemetry
            if lifecycleChanged && sequence >= state.lastRootTime {
                if !previousConversation.isEmpty && state.conversation != previousConversation {
                    aiTitle = ""
                    latestSummary = ""
                    latestBrief = ""
                    lastPrompt = ""
                    resetConversationTurns()
                }
                if (previousExecution == .idle || previousExecution == .unknown) && state.execution == .running {
                    notedThisTurn = false
                    lastTurnStartStamp = max(lastTurnStartStamp, sequence)
                }
                if previousExecution == .running && state.execution == .idle && turns.last?.running == true {
                    turns[turns.count - 1].endedAt = time
                }
            }
            if (lifecycleChanged || telemetryChanged) && sequence >= state.lastRootTime && !observation.title.isEmpty { title = observation.title }
        } else {
            let previousConversation = state.conversation
            let previousExecution = state.execution
            lifecycleChanged = state.hook(observation,launch:token,sequence:sequence,at:time,deferCompletion:deferCompletion)
            telemetryChanged = !lifecycleChanged && state.observeHookTelemetry(observation,launch:token,sequence:sequence,at:time)
            if lifecycleChanged && sequence >= state.lastRootTime {
                if !previousConversation.isEmpty && state.conversation != previousConversation {
                    aiTitle = ""
                    latestSummary = ""
                    latestBrief = ""
                    lastPrompt = ""
                    resetConversationTurns()
                }
                if observation.child.isEmpty &&
                    (observation.event == "begin" || ((previousExecution == .idle || previousExecution == .unknown) && state.execution == .running)) {
                    notedThisTurn = false
                    lastTurnStartStamp = max(lastTurnStartStamp, sequence)
                }
                if observation.child.isEmpty && (observation.event == "begin" || observation.event == "stop") {
                    lastAcceptedTurnStamp = sequence
                }
                if !observation.conversationTitle.isEmpty {
                    title = observation.conversationTitle
                } else if !previousConversation.isEmpty && state.conversation != previousConversation {
                    title = ""
                }
                if observation.child.isEmpty && turns.last?.restored == false {
                    let idx = turns.count - 1
                    if observation.event == "activity" || observation.event == "ask" {
                        turns[idx].tools = min(999, turns[idx].tools + 1)
                        if Self.isEditTool(observation.toolName) {
                            turns[idx].edited = true
                        }
                    } else if observation.event == "answer" && observation.error {
                        turns[idx].hasError = true
                    } else if observation.event == "stop" {
                        if observation.error {
                            turns[idx].hasError = true
                        }
                        if state.execution == .idle && turns[idx].endedAt == nil {
                            turns[idx].endedAt = time
                        }
                    }
                }
            }
        }
        if lifecycleChanged { gate.cancel() }
        return lifecycleChanged || telemetryChanged
    }

    private static func isEditTool(_ name: String) -> Bool {
        let low = name.lowercased()
        guard !low.isEmpty else { return false }
        return ["edit", "write", "patch", "replace", "notebook", "create_file", "delete_file"].contains { low.contains($0) }
    }

    private static let metadataBlockTags = [
        "ADDITIONAL_METADATA",
        "CONTEXT_SUMMARY",
        "system-reminder",
        "ide_opened_file",
        "ide_selection",
        "ENVIRONMENT_CONTEXT",
    ]

    private static func stripBlockTag(_ input: String, named name: String) -> String {
        var text = input
        let openTag = "<\(name)>"
        let closeTag = "</\(name)>"
        while let openRange = text.range(of: openTag, options: .caseInsensitive) {
            if let closeRange = text.range(of: closeTag, options: .caseInsensitive, range: openRange.upperBound..<text.endIndex) {
                text.removeSubrange(openRange.lowerBound..<closeRange.upperBound)
            } else {
                // Truncated/unclosed trailing metadata block: drop from opening tag to end.
                text.removeSubrange(openRange.lowerBound..<text.endIndex)
                break
            }
        }
        return text.replacingOccurrences(of: closeTag, with: "", options: .caseInsensitive)
    }

    static func unwrapUserRequestTags(_ raw: String) -> String {
        var text = raw
        // AgY / Claude / Codex transcripts can wrap user prompts in
        // <USER_REQUEST>...</USER_REQUEST> and attach <ADDITIONAL_METADATA>,
        // <CONTEXT_SUMMARY>, or IDE/system reminder blocks. Extract only the
        // human prompt body.
        if let openRange = text.range(of: "<USER_REQUEST>", options: .caseInsensitive) {
            let afterOpen = text[openRange.upperBound...]
            if let closeRange = afterOpen.range(of: "</USER_REQUEST>", options: [.caseInsensitive, .backwards]) {
                text = String(afterOpen[..<closeRange.lowerBound])
            } else {
                text = String(afterOpen)
            }
        } else {
            text = text
                .replacingOccurrences(of: "</USER_REQUEST>", with: "", options: .caseInsensitive)
                .replacingOccurrences(of: "<USER_REQUEST>", with: "", options: .caseInsensitive)
        }
        for tag in metadataBlockTags {
            text = stripBlockTag(text, named: tag)
        }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    fileprivate static func cleanMultilinePrompt(_ value: String, limit: Int = 600) -> String {
        let unwrapped = Self.unwrapUserRequestTags(value)
        var out = String.UnicodeScalarView()
        out.reserveCapacity(min(unwrapped.unicodeScalars.count, limit))
        var count = 0
        var prevNewline = false
        for s in unwrapped.unicodeScalars {
            if count >= limit { break }
            if (0x202a...0x202e).contains(s.value) || (0x2066...0x2069).contains(s.value) { continue }
            if s.value == 0x0A || s.value == 0x0D {
                if !prevNewline && count > 0 {
                    out.append(UnicodeScalar(0x0A))
                    count += 1
                    prevNewline = true
                }
                continue
            }
            if CharacterSet.controlCharacters.contains(s) {
                if s.value == 0x09 {
                    out.append(UnicodeScalar(0x20))
                    count += 1
                    prevNewline = false
                }
                continue
            }
            out.append(s)
            count += 1
            prevNewline = false
        }
        return String(out).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    mutating func recordPrompt(_ value: String, substantive: Bool = true, at time: Int64 = nowMs()) {
        notedThisTurn = false
        if substantive {
            let cleaned = clean(Self.unwrapUserRequestTags(value), limit: 500)
            if !cleaned.isEmpty { lastPrompt = cleaned }
        }
        let prompt = Self.cleanMultilinePrompt(value, limit: 600)
        guard !prompt.isEmpty else { return }
        if let last = turns.last, !last.restored, last.prompt == prompt,
           last.running || (time - last.startedAt) < 2_000 {
            return
        }
        if turns.last?.running == true {
            turns[turns.count - 1].endedAt = time
        }
        turns.append(SessionTurn(index: nextTurnIndex, prompt: prompt, startedAt: time))
        nextTurnIndex += 1
        if turns.count > Self.maxTurns {
            turns.removeFirst(turns.count - Self.maxTurns)
        }
    }

    mutating func backfillPromptIfMissing(_ value: String, substantive: Bool = true, at time: Int64 = nowMs()) {
        let prompt = Self.cleanMultilinePrompt(value, limit: 600)
        guard !prompt.isEmpty else { return }
        if substantive && lastPrompt.isEmpty {
            let cleaned = clean(Self.unwrapUserRequestTags(value), limit: 500)
            if !cleaned.isEmpty { lastPrompt = cleaned }
        }
        let settledIdle = state.execution == .idle && pendingCompletionID == nil
        if let last = turns.last, last.prompt == prompt {
            if settledIdle && last.running { turns[turns.count - 1].endedAt = time }
            return
        }
        if turns.last?.running == true {
            turns[turns.count - 1].endedAt = time
        }
        turns.append(SessionTurn(
            index: nextTurnIndex,
            prompt: prompt,
            startedAt: time,
            endedAt: settledIdle ? time : nil
        ))
        nextTurnIndex += 1
        if turns.count > Self.maxTurns {
            turns.removeFirst(turns.count - Self.maxTurns)
        }
    }

    mutating func setPrompt(_ value: String) {
        recordPrompt(value, substantive: true)
    }
    mutating func markNotedThisTurn() {
        notedThisTurn = true
    }
    mutating func applyFallbackSummary(_ value: String) {
        let cleaned = clean(value, limit: 180)
        if !cleaned.isEmpty { latestSummary = cleaned }
        if latestBrief.isEmpty {
            let briefFallback = clean(value, limit: 280)
            if !briefFallback.isEmpty { latestBrief = briefFallback }
        }
    }
    mutating func applyAISummary(title nextTitle: String, topicShifted: Bool, summary nextSummary: String, brief nextBrief: String = "") {
        let cleanSummary = clean(nextSummary, limit: 120)
        if !cleanSummary.isEmpty { latestSummary = cleanSummary }
        let cleanBrief = clean(nextBrief, limit: 280)
        if !cleanBrief.isEmpty {
            latestBrief = cleanBrief
        } else if !cleanSummary.isEmpty && latestBrief.isEmpty {
            latestBrief = cleanSummary
        }
        let cleanTitle = clean(nextTitle, limit: 72)
        if !cleanTitle.isEmpty && (topicShifted || (aiTitle.isEmpty && title.isEmpty)) {
            aiTitle = cleanTitle
        }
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
