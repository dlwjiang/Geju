
import Foundation

typealias JSON = [String: Any]

func clean(_ s: String, limit: Int = 160) -> String {
    let safe = s.unicodeScalars.prefix(limit).filter {
        !CharacterSet.controlCharacters.contains($0)
            && !(0x202a...0x202e).contains($0.value) && !(0x2066...0x2069).contains($0.value)
    }
    return String(String.UnicodeScalarView(safe.prefix(limit))).trimmingCharacters(in: .whitespacesAndNewlines)
}

func id() -> String { UUID().uuidString.lowercased() }
func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
func mono() -> UInt64 { DispatchTime.now().uptimeNanoseconds }

enum Agent: String, Codable, CaseIterable {
    case shell, agy, codex, claude, gemini
    static func detect(_ executable: String) -> Agent {
        let name = (executable as NSString).lastPathComponent.lowercased()
        return allCases.first { name == $0.rawValue || name.hasPrefix($0.rawValue + "-") } ?? .shell
    }
}

enum Execution: String { case unknown, running, waiting, idle }
enum Strip: String { case approve, swarm, running, done, ready, unknown, serving, shell }
enum AttentionReason: String { case result, input, activity, manual }
struct Request: Equatable {
    let key: String
    let owner: String
    let title: String
    let toolName: String
    let revision: UInt64
    let time: Int64
    let alert: UInt64
}

// The hook payload has already been scoped to this launch by the socket. Untrusted
// hook data can affect indicators, never the foreground process or input authority.
struct Observation {
    var event: String
    var conversation = ""
    var root = ""
    var child = ""
    var turn = ""
    var parentTurn = ""
    var detached = false
    var submitted = false
    var toolFinished = false
    var permissionRequest = false
    var request = ""
    var title = ""
    var conversationTitle = ""
    var toolName = ""
    var reason = ""
    var fullyIdle: Bool?
    var error = false
    var status = ""
    var taskCount: Int?
    var subagentCount: Int?
    var confirmation: Bool?
    var telemetry = AgentTelemetry()
    var continuing: Bool {
        !error && (fullyIdle == false || (fullyIdle == nil && SurfaceState.continuing.contains(reason)))
    }
    var cancelled: Bool {
        ["canceled","cancelled","interrupted","user_interrupt","user_canceled","user_cancelled"].contains(reason.lowercased())
    }

    static func hasError(_ raw: Any?) -> Bool {
        guard let value = raw, !(value is NSNull) else { return false }
        if let b = StatusLine.boolValue(value) { return b }
        if let s = value as? String {
            let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
            return !trimmed.isEmpty && trimmed.lowercased() != "false" && trimmed != "0"
        }
        if let n = value as? NSNumber { return n.doubleValue != 0 }
        if let dict = value as? [String: Any] { return !dict.isEmpty }
        if let arr = value as? [Any] { return !arr.isEmpty }
        return true
    }

    init(_ event: String, conversation: String = "", turn: String = "", child: String = "",
         request: String = "", title: String = "", fullyIdle: Bool? = nil,
         reason: String = "", error: Bool = false) {
        self.event = event
        self.conversation = conversation
        self.turn = turn
        self.child = child
        self.request = request
        self.title = title
        self.fullyIdle = fullyIdle
        self.reason = reason
        self.error = error
    }

    init(payload p: JSON, mode: String) {
        let tool = p["toolCall"] as? JSON ?? [:]
        func first(_ values: Any?...) -> String {
            for case let v as String in values where !v.isEmpty { return clean(v) }
            return ""
        }
        let name = first(mode, p["hook_event_name"], p["hookEventName"], p["event"])
        let normalized = name.lowercased().filter { !"_ -".contains($0) }
        submitted = ["promptsubmit","userpromptsubmit","turnstart"].contains(normalized)
        toolFinished = ["posttooluse","posttoolusefailure","aftertool","postask"].contains(normalized)
        let toolName = first(p["tool_name"], tool["name"])
        let isQuestion = ["ask_question","AskUserQuestion","ask_user","request_user_input"].contains(toolName)
        switch normalized {
        case "statusline":
            event = "status"
            status = first(p["agent_state"],p["agentState"]).lowercased()
            confirmation = StatusLine.boolValue(p["tool_confirmation_pending"] ?? p["toolConfirmationPending"])
            if let count = StatusLine.numInt(p["task_count"] ?? p["taskCount"]) { taskCount = max(0,min(64,count)) }
            if let count = StatusLine.activeSubagentCount(p["subagent_count"] ?? p["subagentCount"] ?? p["subagents"]) {
                subagentCount = count
            }
        case "sessionstart","start": event = "start"
        case "preinvocation","promptsubmit","userpromptsubmit","beforeagent","turnstart": event = "begin"
        case "subagentstart","childstart": event = "spawn"
        case "subagentstop","childstop": event = "finish"
        case "permissionrequest":
            event = "ask"
            permissionRequest = true
        case "preask","approve": event = "ask"
        case "pretooluse","beforetool": event = isQuestion ? "ask" : "activity"
        case "posttooluse","aftertool","postask","posttoolusefailure": event = "answer"
        case "notification":
            let kind = first(p["notificationType"], p["notification_type"])
            event = ["permission_prompt","elicitation_dialog"].contains(kind) ? "ask" : "notify"
        case "stop","afteragent","turncompletion","turnend","interrupt": event = "stop"
        case "sessionend","end": event = "end"
        default: event = "ignore"
        }
        conversation = first(p["conversationId"],p["session_id"],p["conversation_id"],p["thread_id"])
        root = first(p["rootConversationId"],p["root_conversation_id"],p["parentConversationId"],p["parent_conversation_id"])
        child = first(p["agent_id"],p["agentId"],p["subagent_id"],p["childId"])
        if !root.isEmpty && !conversation.isEmpty && root != conversation { child = conversation }
        turn = first(p["turnId"],p["turn_id"],p["turn_uuid"])
        parentTurn = first(p["parent_turn_id"],p["parentTurnId"])
        detached = ["run_in_background","runInBackground","is_background","isBackground","detached"]
            .contains { StatusLine.boolValue(p[$0]) == true }
        request = first(tool["id"],p["tool_use_id"],p["toolUseId"],p["toolCallId"],p["request_id"])
        self.toolName = toolName
        conversationTitle = first(p["conversation_title"],p["session_title"],p["title"])
        title = conversationTitle.isEmpty ? toolName : conversationTitle
        reason = first(p["terminationReason"],p["termination_reason"])
        if normalized == "interrupt" && reason.isEmpty { reason = "interrupted" }
        fullyIdle = StatusLine.boolValue(p["fullyIdle"] ?? p["fully_idle"])
        error = Self.hasError(p["error"])
        if event == "stop" && ["error","failure","failed","fatal"].contains(reason.lowercased()) { error = true }
        telemetry = StatusLine.telemetry(p)
    }
}

struct SurfaceState {
    static let continuing: Set<String> = ["NO_TOOL_CALL","EARLY_CONTINUE","CHAINED","INJECTED_RESPONSE","TERMINAL_CUSTOM_HOOK","SwarmWait"]
    static let tuiPromptKey = "tui"
    static func isCodexActionRequiredTitle(_ raw: String) -> Bool {
        let s = clean(raw)
        return s.hasPrefix("[ ! ] Action Required") || s.hasPrefix("[ . ] Action Required")
            || s.contains("| [ ! ] Action Required") || s.contains("| [ . ] Action Required")
    }
    static func isCodexApprovalNotification(_ raw: String) -> Bool {
        let s = clean(raw)
        return s.hasPrefix("Approval requested:") || s.hasPrefix("Approval requested by ")
            || s.hasPrefix("Codex wants to edit ") || s.hasPrefix("Plan mode prompt:")
            || s.hasPrefix("Question:")
    }
    private(set) var incarnation: UInt64 = 1
    init(incarnation: UInt64 = 1) {
        self.incarnation = max(1, incarnation)
    }
    private(set) var adapter: Agent = .shell
    private(set) var launch = ""
    private(set) var conversation = ""
    private(set) var execution = Execution.unknown
    private(set) var activeTurn = ""
    private(set) var pending: [String: Request] = [:]
    private(set) var workers: [String: Int64] = [:]
    private(set) var attention: UInt64 = 0
    private(set) var acked: UInt64 = 0
    private(set) var activity: UInt64 = 0
    private var activityAcked: UInt64 = 0
    private var primary: (id:UInt64, reason:AttentionReason)?
    private(set) var outcome = ""
    private(set) var revision: UInt64 = 0
    private(set) var inputRev: UInt64 = 0
    private(set) var lastHuman: UInt64 = 0
    private(set) var changedAt: Int64 = 0
    private(set) var stale = false
    private(set) var ports: [Int] = []
    private var endedTurns: [String] = []
    private var endedWorkers: Set<String> = []
    private var turnNumber: UInt64 = 0
    private(set) var backgroundTasks = 0
    private(set) var subagentCount = 0
    var activeWorkers: Int { max(workers.count, subagentCount) }
    private(set) var lastEvidence: Int64 = 0
    private var seen: [String] = []
    private(set) var lastRootTime: UInt64 = 0
    private var lastTelemetryTime: UInt64 = 0
    private var lastSettlement: UInt64 = 0
    private var agyIdleStop: UInt64?
    private var anonymousTurn = false
    // Nil means no pending result. An empty ID denotes an anonymous parent.
    private var deferredTurn: String?
    private var awaitingWorkers: Bool { deferredTurn != nil }
    // All workers remain visible. Only participants in this request delay its result.
    private var requestWorkers = Set<String>()
    private var taskBaseline = 0
    private var subagentBaseline = 0
    private var requestStart: UInt64 = 0
    private struct Completion {
        let id: UInt64
        let stop: Observation
        let stamp: UInt64
    }
    private var provisional: Completion?
    var pendingCompletionID: UInt64? { provisional?.id }
    // Native-only correlation. The same callback stamp survives provisional
    // settlement and the last child exiting, even after activeTurn is cleared.
    private var terminalStamp: UInt64?
    var completionSource: UInt64? {
        guard !stale else { return nil }
        if let candidate = provisional { return candidate.stamp }
        return execution == .idle && (awaitingWorkers || outcome == "result") ? terminalStamp : nil
    }
    func matchesNamedTurn(_ id:String) -> Bool {
        !id.isEmpty && !anonymousTurn && activeTurn == id
    }
    private var requestTimes: [String:UInt64] = [:]
    private var workerTimes: [String:UInt64] = [:]
    private var previousConversations: [String] = []
    private(set) var telemetry = AgentTelemetry()
    private(set) var overdriveSince: Int64?

    private mutating func mergeTelemetry(_ incoming: AgentTelemetry, authoritativeModel: Bool, at time: Int64) -> Bool {
        guard !incoming.isEmpty else { return false }
        var next = telemetry
        if !incoming.model.isEmpty {
            let modelChanged = incoming.model != telemetry.model
            next.model = incoming.model
            if authoritativeModel || !incoming.effort.isEmpty || modelChanged {
                next.effort = incoming.effort
            }
            if modelChanged {
                next.quotaPct = nil
                next.quotaResetSec = nil
            }
        } else if !incoming.effort.isEmpty {
            next.effort = incoming.effort
        }
        if !incoming.mode.isEmpty { next.mode = incoming.mode }
        if let ctx = incoming.contextPct { next.contextPct = ctx }
        if let over200k = incoming.exceeds200k { next.exceeds200k = over200k }
        if let quota = incoming.quotaPct {
            next.quotaPct = quota
            next.quotaResetSec = incoming.quotaResetSec
        } else if let resetSec = incoming.quotaResetSec {
            next.quotaResetSec = resetSec
        }
        if let sandbox = incoming.sandbox { next.sandbox = sandbox }
        if let cost = incoming.costUsd {
            next.costUsd = cost
            next.costEstimated = incoming.costEstimated
        }
        let nextOverdrive: Int64? = StatusLine.isOverdrive(next.effort) ? (overdriveSince ?? time) : nil
        guard next != telemetry || nextOverdrive != overdriveSince else { return false }
        telemetry = next
        overdriveSince = nextOverdrive
        return true
    }

    mutating func remember(_ eventID: String) -> Bool {
        guard !eventID.isEmpty else { return true }
        if seen.contains(eventID) { return false }
        seen.append(eventID)
        if seen.count > 256 { seen.removeFirst() }
        return true
    }

    mutating func markStale() {
        provisional = nil
        terminalStamp = nil
        agyIdleStop = nil
        if !stale && adapter != .shell { stale = true; revision += 1 }
    }

    // Capture time comes from the CLI's monotonic clock before it reads stdin.
    // A pane-wide clock would drop an older child exit or permission answer
    // delivered after an unrelated root update. Keep those clocks independent.
    private static func advance(_ times: inout [String:UInt64], _ key:String, _ stamp:UInt64) -> Bool {
        guard stamp > (times[key] ?? 0) else { return false }
        if times.count >= 256, times[key] == nil, let oldest = times.min(by: { $0.value < $1.value }) {
            times.removeValue(forKey:oldest.key)
        }
        times[key] = stamp
        return true
    }

    private func acceptsTurn(_ turn:String, starting:Bool = false) -> Bool {
        turn.isEmpty || (!endedTurns.contains(turn) &&
            (starting || activeTurn.isEmpty || anonymousTurn || activeTurn == turn))
    }

    mutating func hook(_ o:Observation, launch token:String, sequence:UInt64, at time:Int64, deferCompletion:Bool = false) -> Bool {
        guard adapter != .shell, !token.isEmpty, launch == token, o.event != "ignore" else { return false }
        let child = !o.child.isEmpty
        let root = o.root.isEmpty ? (child ? "" : o.conversation) : o.root
        let switching = !child && !root.isEmpty && !conversation.isEmpty && root != conversation &&
            (o.event == "start" ||
             (o.submitted && o.root.isEmpty && execution == .idle && pending.isEmpty && activeWorkers == 0 && backgroundTasks == 0))
        guard switching || root.isEmpty || conversation.isEmpty || root == conversation else { return false }
        guard !child || (o.child != "root" && !o.child.contains("/")) else { return false }
        let permission = o.event == "ask" || o.event == "answer"
        if permission {
            // An answer may arrive before its corresponding request.
            guard child || acceptsTurn(o.turn) else { return false }
            let scope = (child ? o.child : "root") + "/" + o.request
            guard (child || sequence > max(lastSettlement,requestStart)),
                  Self.advance(&requestTimes,scope,sequence) else { return false }
        } else if child {
            guard workers[o.child] != nil || sequence > lastSettlement else { return false }
            guard Self.advance(&workerTimes,o.child,sequence) else { return false }
        } else if sequence <= lastRootTime { return false }

        // A terminal callback can win the race with its start. Never invent an
        // anonymous result from an idle pane, but fence delayed older activity.
        if !child, o.event == "stop", !o.continuing, activeTurn.isEmpty, pending.isEmpty,
           o.turn.isEmpty, (execution == .idle || execution == .unknown) {
            lastRootTime = sequence
            lastSettlement = sequence
            if adapter == .agy && o.fullyIdle == true { agyIdleStop = sequence }
            return false
        }
        guard apply(o,launch:token,at:time,sequence:sequence,deferCompletion:deferCompletion && o.turn.isEmpty) else { return false }
        if !child && o.event != "notify" {
            lastRootTime = max(lastRootTime,sequence)
            if o.event == "stop" && execution == .idle {
                lastSettlement = sequence
                if adapter == .agy && o.fullyIdle == true { agyIdleStop = sequence }
            }
        }
        return true
    }

    // The host schedules one check for this ID. Only explicitly observed terminal
    // evidence creates a candidate. Silence alone is never a completion signal.
    mutating func settleCompletion(_ id:UInt64, at time:Int64) -> Bool {
        guard let candidate = provisional, candidate.id == id, !stale else { return false }
        provisional = nil
        guard apply(candidate.stop,launch:launch,at:time,sequence:candidate.stamp) else { return false }
        lastSettlement = max(lastRootTime,candidate.stamp)
        return true
    }

    // Status updates can supply lifecycle and telemetry independently. Passive
    // telemetry never refreshes foreground evidence or cancels a human draft.
    mutating func observe(_ o: Observation, launch token:String, sequence:UInt64, at time:Int64, deferCompletion:Bool = false) -> (lifecycle: Bool, telemetry: Bool) {
        guard adapter != .shell, launch == token, !token.isEmpty, o.child.isEmpty,
              !previousConversations.contains(o.conversation) else { return (false, false) }
        let revisionAtStart = revision
        let stripAtStart = strip
        // AgY also uses "reviewing" while the user is reading a question.
        // A review with live workers or tasks still represents active work.
        let noJobs = workers.isEmpty && (o.taskCount ?? 0) == 0 && (o.subagentCount ?? 0) == 0
        let review = adapter == .agy && o.status == "reviewing" && noJobs
        let active = !review && StatusLine.activeStates.contains(o.status)
        let startingUp = StatusLine.startupStates.contains(o.status) ||
            (o.status == "authenticating" && o.confirmation != true && execution == .unknown)
        let idle = StatusLine.idleStates.contains(o.status)
        let failed = StatusLine.failureStates.contains(o.status)
        let blocked = !startingUp && (review || o.confirmation == true || StatusLine.blockedStates.contains(o.status))
        // A statusLine process can emit its old "working" snapshot just after
        // a fullyIdle Stop. Keep telemetry but leave the root clock available
        // for a real PreInvocation arriving out of order in the settle window.
        if let stop = agyIdleStop, sequence > stop, sequence - stop <= 750_000_000,
           lastHuman <= stop, o.conversation.isEmpty || o.conversation == conversation,
           o.turn.isEmpty, o.status == "working", !blocked, noJobs,
           execution == .idle, subagentCount == 0, backgroundTasks == 0 {
            return (false, updateTelemetry(o.telemetry,authoritative:true,sequence:sequence,at:time))
        }
        let hasState = blocked || active || startingUp || idle || failed
        // AgY statusLine payloads are full snapshots that omit task_count and
        // subagents when zero. Other providers mix hooks with partial status
        // updates, so keep omitted counts as nil outside AgY.
        let effectiveTaskCount = o.taskCount ?? (adapter == .agy && hasState ? 0 : nil)
        let effectiveSubagentCount = o.subagentCount ?? (adapter == .agy && hasState ? 0 : nil)
        let taskDrop = effectiveTaskCount.map { $0 < backgroundTasks } ?? false
        let subagentDrop = effectiveSubagentCount.map { $0 < subagentCount } ?? false
        let hasLifecycle = hasState || (effectiveTaskCount ?? 0) > 0 || (effectiveSubagentCount ?? 0) > 0 ||
            ((awaitingWorkers || backgroundTasks > 0) && taskDrop) ||
            ((awaitingWorkers || subagentCount > 0) && subagentDrop)
        guard hasLifecycle || !o.telemetry.isEmpty else { return (false, false) }
        if hasLifecycle && sequence > lastRootTime {
            let switching = !o.conversation.isEmpty && !conversation.isEmpty && o.conversation != conversation
            // The parent can Stop before the provider reports its final task or
            // subagent count. A return to the pre-request count settles that ended turn.
            if let parent = deferredTurn, !o.turn.isEmpty && !active && !switching {
                let taskSettled = effectiveTaskCount.map { $0 <= taskBaseline && backgroundTasks > taskBaseline } ?? false
                let subagentSettled = effectiveSubagentCount.map { $0 <= subagentBaseline && subagentCount > subagentBaseline } ?? false
                guard o.turn == parent, !blocked, idle || o.status.isEmpty,
                      taskSettled || subagentSettled else { return (false,false) }
            } else if !switching && !acceptsTurn(o.turn) { return (false,false) }
            if !o.conversation.isEmpty && o.conversation != conversation {
                if !conversation.isEmpty {
                    guard pending.isEmpty && activeWorkers == 0 && backgroundTasks == 0 else { return (false,false) }
                    var prior = previousConversations
                    prior.append(conversation)
                    if prior.count > 64 { prior.removeFirst() }
                    let agent = adapter
                    bind(.shell, launch:"", at:time)
                    bind(agent, launch:token, at:time)
                    previousConversations = prior
                }
                conversation = o.conversation
                revision += 1
            }
            lastRootTime = sequence
            lastEvidence = time
            if stale { stale = false; revision += 1 }
            let precedingTasks = backgroundTasks
            let precedingSubagents = subagentCount
            var countDropped = false
            if let count = effectiveTaskCount, backgroundTasks != count {
                backgroundTasks = count
                taskBaseline = o.detached ? count : min(taskBaseline,count)
                if count < precedingTasks { countDropped = true }
                revision += 1
            }
            if let count = effectiveSubagentCount, subagentCount != count {
                subagentCount = count
                subagentBaseline = o.detached ? count : min(subagentBaseline,count)
                if count < precedingSubagents { countDropped = true }
                revision += 1
            }
            if countDropped && requestWorkers.isEmpty && !awaitingWorkers && activeTurn.isEmpty {
                notify(.activity)
            }
            // This synthetic question cannot alias a real tool request ID.
            let prompt = "status"
            if blocked {
                provisional = nil
                if pending.isEmpty {
                    ask(prompt,owner:"root",title:"Needs your input",at:time)
                    revision += 1
                }
            } else {
                if (o.confirmation == false || active || startingUp || idle || failed), pending.removeValue(forKey:prompt) != nil {
                    reconcilePrompts()
                    revision += 1
                }
                if active {
                    let starting = activeTurn.isEmpty
                    if execution != .running || provisional != nil || (anonymousTurn && !o.turn.isEmpty) {
                        _ = apply(Observation("begin",turn:o.turn),launch:token,at:time,sequence:sequence)
                        if starting && !o.detached {
                            taskBaseline = min(precedingTasks,backgroundTasks)
                            subagentBaseline = min(precedingSubagents,subagentCount)
                        }
                    }
                } else if startingUp {
                    // Startup/boot states are not user turns and must not fire
                    // a synthetic completion ring once the CLI settles to idle.
                } else if (idle || failed) && pending.isEmpty {
                    if execution == .unknown && !failed { _ = apply(Observation("start"),launch:token,at:time) }
                    else if execution != .idle {
                        _ = apply(Observation("stop",turn:o.turn,fullyIdle:o.fullyIdle,
                                              reason:o.reason.isEmpty ? o.status : o.reason,error:failed || o.error),
                                  launch:token,at:time,sequence:sequence,deferCompletion:deferCompletion)
                    }
                    if execution == .idle { lastSettlement = sequence }
                }
                settleWorkers()
            }
        }
        let sameConversation = o.conversation.isEmpty || conversation.isEmpty || o.conversation == conversation
        let telemetryChanged = sameConversation && updateTelemetry(o.telemetry,authoritative:true,sequence:sequence,at:time)
        let lifecycleChanged = revision != revisionAtStart
        if lifecycleChanged && (strip != stripAtStart || changedAt == 0) { changedAt = time }
        return (lifecycleChanged, telemetryChanged)
    }

    private mutating func updateTelemetry(_ value:AgentTelemetry, authoritative:Bool, sequence:UInt64?, at time:Int64) -> Bool {
        guard !value.isEmpty else { return false }
        if let stamp = sequence {
            guard stamp > lastTelemetryTime else { return false }
            lastTelemetryTime = stamp
        }
        return mergeTelemetry(value,authoritativeModel:authoritative,at:time)
    }

    func recent(at time:Int64) -> Bool {
        !stale && lastEvidence>0 && time>=lastEvidence && time-lastEvidence<=120_000
    }
    var unread: Bool { attention > acked }
    var activityUnread: Bool { activity > activityAcked }
    var attentionReason: AttentionReason? {
        if unread {
            if pending.values.contains(where: { $0.alert > acked }) { return .input }
            if let primary, primary.id > acked { return primary.reason }
        }
        return activityUnread ? .activity : nil
    }
    var strip: Strip {
        if !pending.isEmpty { return .approve }
        // The caller can have a result while an independent task is still running.
        if unread && attentionReason == .result { return .done }
        if activeWorkers > 0 { return .swarm }
        if execution == .running || execution == .waiting || backgroundTasks > 0 { return .running }
        if unread { return .done }
        if adapter != .shell { return execution == .idle && !stale ? .ready : .unknown }
        return ports.isEmpty ? .shell : .serving
    }

    mutating func humanInput(at stamp: UInt64) { inputRev &+= 1; lastHuman = stamp }
    mutating func setPorts(_ values: [Int]) {
        ports = Array(Set(values.filter { 1...65535 ~= $0 }).sorted().prefix(8))
    }
    mutating func acknowledge(_ target: UInt64) {
        acked = max(acked, min(attention, target))
        reconcilePrompts()
    }
    mutating func acknowledgeActivity(_ target: UInt64) {
        activityAcked = max(activityAcked,min(activity,target))
    }
    @discardableResult
    mutating func setTuiPrompt(_ active: Bool, title: String = "Action required", at time: Int64) -> Bool {
        guard adapter == .codex, !stale, execution != .unknown else { return false }
        if active {
            guard pending.isEmpty else { return false }
            provisional = nil
            ask(Self.tuiPromptKey, owner: "root", title: title.isEmpty ? "Action required" : title, at: time)
            revision += 1
            changedAt = time
            lastEvidence = time
            return true
        }
        guard pending.removeValue(forKey: Self.tuiPromptKey) != nil else { return false }
        reconcilePrompts()
        settleWorkers()
        revision += 1
        changedAt = time
        return true
    }
    // A disappearing question retires only its own alert. Other unread results,
    // manual marks and sibling prompts must survive it, even after a delayed read.
    private mutating func reconcilePrompts() {
        if (primary?.id ?? 0) <= acked && !pending.values.contains(where: { $0.alert > acked }) {
            acked = attention
        }
    }
    private mutating func ask(_ key:String, owner:String, title:String, toolName:String = "", at time:Int64) {
        attention &+= 1
        pending[key] = Request(key:key, owner:owner, title:clean(title), toolName:clean(toolName), revision:revision+1, time:time, alert:attention)
    }
    mutating func notify(_ reason: AttentionReason = .manual) {
        if reason == .activity { activity &+= 1; return }
        attention &+= 1
        primary = (attention,reason)
        if reason == .result { outcome = reason.rawValue }
    }
    mutating func bind(_ kind: Agent, launch token: String, at time: Int64) {
        guard token != launch || adapter != kind else { return }
        let next = incarnation + 1, rev = revision + 1, read = attention
        let priorPorts = ports, human = inputRev, last = lastHuman, priorActivity = activity
        self = SurfaceState()
        incarnation = next
        attention = read
        acked = read
        activity = priorActivity
        activityAcked = priorActivity
        inputRev = human
        lastHuman = last
        ports = priorPorts
        adapter = kind
        launch = token
        revision = rev
        changedAt = time
    }
    mutating func reclaim(ownerAlive: Bool, at time: Int64) {
        if !ownerAlive { bind(.shell, launch: "", at: time) }
    }
    mutating func expire(at time: Int64) {
        let old = workers.count
        workers = workers.filter { time - $0.value < 14_400_000 }
        if old != workers.count {
            pending=pending.filter { $0.value.owner=="root" || workers[$0.value.owner] != nil }
            reconcilePrompts()
            if !requestWorkers.isSubset(of:workers.keys) {
                requestWorkers.formIntersection(workers.keys)
                provisional = nil
                deferredTurn = nil
                stale = true
            }
            revision += 1
        }
    }

    @discardableResult
    mutating func endConversation(launch token: String, sequence: UInt64, at time: Int64) -> Bool {
        guard adapter != .shell, !token.isEmpty, launch == token, sequence > lastRootTime else { return false }
        let agent = adapter
        let priorTelemetryTime = lastTelemetryTime
        bind(.shell, launch: "", at: time)
        bind(agent, launch: token, at: time)
        lastRootTime = sequence
        lastSettlement = sequence
        lastTelemetryTime = max(priorTelemetryTime, sequence)
        execution = .idle
        lastEvidence = time
        return true
    }

    private mutating func resetForConversationSwitch(launch token: String, at time: Int64) {
        let agent = adapter
        let priorRootTime = lastRootTime
        let priorTelemetryTime = lastTelemetryTime
        let priorSettlement = lastSettlement
        bind(.shell, launch: "", at: time)
        bind(agent, launch: token, at: time)
        lastRootTime = priorRootTime
        lastTelemetryTime = priorTelemetryTime
        lastSettlement = priorSettlement
    }

    @discardableResult
    mutating func seedTelemetry(_ value: AgentTelemetry, at time: Int64) -> Bool {
        guard adapter != .shell, !value.isEmpty else { return false }
        return updateTelemetry(value, authoritative: false, sequence: nil, at: time)
    }

    @discardableResult
    mutating func observeHookTelemetry(_ o: Observation, launch token: String, sequence: UInt64, at time: Int64) -> Bool {
        guard adapter != .shell, !token.isEmpty, launch == token, o.child.isEmpty, !o.telemetry.isEmpty else { return false }
        let root = o.root.isEmpty ? o.conversation : o.root
        if !root.isEmpty && !conversation.isEmpty && conversation != root { return false }
        return updateTelemetry(o.telemetry, authoritative: false, sequence: sequence, at: time)
    }

    @discardableResult
    mutating func apply(_ o: Observation, launch token: String, at time: Int64, sequence:UInt64? = nil,
                        deferCompletion:Bool = false) -> Bool {
        guard adapter != .shell, !token.isEmpty, launch == token, o.event != "ignore" else { return false }
        let sub = !o.child.isEmpty
        let root = o.root.isEmpty ? (sub ? "" : o.conversation) : o.root
        let switching = !sub && !root.isEmpty && !conversation.isEmpty && conversation != root &&
            (o.event == "start" ||
             (o.submitted && o.root.isEmpty && execution == .idle && pending.isEmpty && activeWorkers == 0 && backgroundTasks == 0))
        if !switching && !root.isEmpty && !conversation.isEmpty && conversation != root { return false }
        if sub && (execution == .unknown || o.child=="root" || o.child.contains("/")) { return false }
        if sub && ["ask","answer"].contains(o.event) && (workers[o.child]==nil || endedWorkers.contains(o.child)) { return false }
        let stripBefore = strip
        if switching { resetForConversationSwitch(launch: token, at: time) }
        guard sub || acceptsTurn(o.turn,starting:o.event == "begin") else { return false }
        let anonymous = anonymousTurn

        let owner = sub ? o.child : "root"
        let key = owner + "/" + o.request
        if sub && !["ask","answer"].contains(o.event) {
            switch o.event {
            case "spawn","begin","start","activity":
                guard !endedWorkers.contains(owner), workers.count < 64 || workers[owner] != nil else { return false }
                if o.event == "spawn" && workers[owner] != nil { return false }
                if workers[owner] == nil && !o.detached {
                    let parent = activeTurn.isEmpty ? deferredTurn : activeTurn
                    let matching = !o.parentTurn.isEmpty && o.parentTurn == parent
                    let duringRequest = !activeTurn.isEmpty && o.parentTurn.isEmpty &&
                        (sequence ?? UInt64.max) >= requestStart
                    if matching || duringRequest { requestWorkers.insert(owner) }
                }
                workers[owner] = time
            case "finish","end","stop":
                if o.continuing { return false }
                if endedWorkers.count < 256 { endedWorkers.insert(owner) }
                guard workers.removeValue(forKey: owner) != nil else { return false }
                pending=pending.filter { $0.value.owner != owner }
                reconcilePrompts()
                if requestWorkers.remove(owner) == nil { notify(.activity) }
                settleWorkers()
            default: return false
            }
        } else {
            switch o.event {
            case "start":
                if switching || execution == .unknown || (conversation.isEmpty && (!root.isEmpty || !o.telemetry.isEmpty)) {
                    execution = .idle
                } else {
                    return false
                }
            case "begin","activity":
                agyIdleStop = nil
                if adapter == .agy, o.event == "begin", pending.removeValue(forKey:"status") != nil {
                    reconcilePrompts()
                }
                let newID = !o.turn.isEmpty && !anonymous && o.turn != activeTurn
                let newSubmit = o.submitted && (o.turn.isEmpty || o.turn != activeTurn)
                let fresh = activeTurn.isEmpty || newID || newSubmit
                provisional = nil
                terminalStamp = nil
                deferredTurn = nil
                if fresh {
                    if newSubmit || newID {
                        pending = pending.filter { $0.value.owner != "root" }
                        reconcilePrompts()
                    }
                    if newSubmit && !activeTurn.isEmpty { finishTurn() }
                    requestStart = sequence ?? 0
                    requestWorkers.removeAll(keepingCapacity:true)
                    taskBaseline = backgroundTasks
                    subagentBaseline = subagentCount
                    outcome = ""
                }
                if !o.turn.isEmpty && (anonymous || activeTurn != o.turn) {
                    if !anonymous && !activeTurn.isEmpty { finishTurn() }
                    activeTurn = o.turn
                    anonymousTurn = false
                }
                if activeTurn.isEmpty { turnNumber += 1; activeTurn = "local-\(turnNumber)"; anonymousTurn = true }
                // A subsequent root PreToolUse well after an anonymous PermissionRequest
                // proves the agent moved on (e.g. local denial or auto-approval without a
                // matching PostToolUse). Keep the 1.5s grace window so synchronous parallel
                // tool dispatches never clear a live prompt in the same batch.
                if !sub, o.event == "activity", let anon = pending["root/"],
                   time >= anon.time + 1_500,
                   (sequence == nil || sequence! > (requestTimes["root/"] ?? 0)) {
                    pending.removeValue(forKey: "root/")
                    if let stamp = sequence {
                        requestTimes["root/"] = max(requestTimes["root/"] ?? 0, stamp)
                    }
                    reconcilePrompts()
                }
                if !sub, o.event == "activity", let tui = pending[Self.tuiPromptKey],
                   time >= tui.time + 1_500 {
                    pending.removeValue(forKey: Self.tuiPromptKey)
                    reconcilePrompts()
                }
                if fresh && pending.isEmpty { acknowledge(attention) }
                execution = .running
            case "ask":
                guard pending[key] == nil, pending.count < 64 else { return false }
                if !sub { pending["status"] = nil; pending[Self.tuiPromptKey] = nil; provisional = nil }
                ask(key,owner:owner,title:o.title,toolName:o.toolName,at:time)
            case "answer":
                if pending.removeValue(forKey:key) == nil {
                    // Codex and Claude PermissionRequest hooks omit tool_use_id
                    // (stored at "root/"), while PostToolUse carries tool_use_id
                    // ("root/<id>"). Clear "root/" when a root completion for the
                    // same tool arrives strictly after the prompt.
                    let anonKey = "root/"
                    if !sub, o.toolFinished, key != anonKey, let anon = pending[anonKey],
                       !o.toolName.isEmpty, !anon.toolName.isEmpty, o.toolName == anon.toolName,
                       (sequence == nil || sequence! > (requestTimes[anonKey] ?? 0)) {
                        pending.removeValue(forKey: anonKey)
                        if let stamp = sequence {
                            requestTimes[anonKey] = max(requestTimes[anonKey] ?? 0, stamp)
                        }
                        if let candidate = provisional, let stamp = sequence, stamp > candidate.stamp {
                            provisional = nil
                        }
                    } else if !sub, o.toolFinished, pending.removeValue(forKey: Self.tuiPromptKey) != nil {
                        if let candidate = provisional, let stamp = sequence, stamp > candidate.stamp {
                            provisional = nil
                        }
                    } else {
                        guard !sub, o.toolFinished, let candidate = provisional,
                              let stamp = sequence, stamp > candidate.stamp else { return false }
                        provisional = nil
                    }
                }
                reconcilePrompts()
                settleWorkers()
            case "notify":
                notify(.activity)
                return true
            case "stop":
                // Invocation callbacks within a single user turn never add depth.
                if deferCompletion, let stamp = sequence, !o.continuing, !o.cancelled, !o.error,
                   o.fullyIdle != true, !activeTurn.isEmpty, pending.isEmpty {
                    guard provisional == nil else { return false }
                    provisional = Completion(id:revision+1,stop:o,stamp:stamp)
                    revision += 1
                    return true
                }
                let wasBlocked = !pending.isEmpty
                // A final, explicit idle/error can follow a local denial without
                // PostToolUse. It has no authority over a child's questions.
                let waitingOnChild = sequence != nil && !o.continuing && !workers.isEmpty &&
                    pending.values.allSatisfy { $0.owner != "root" }
                if !pending.isEmpty && !waitingOnChild {
                    // Claude and Codex Stop and Gemini AfterAgent can be
                    // terminal without AgY's fullyIdle extension. An older
                    // turn, a continuation or a worker may never clear these.
                    let ended = [.claude,.codex,.gemini].contains(adapter) &&
                        o.fullyIdle == nil && o.reason.isEmpty && requestWorkers.isEmpty &&
                        !activeTurn.isEmpty && (o.turn == activeTurn || (o.turn.isEmpty && anonymous))
                    guard (o.fullyIdle == true || o.error || o.cancelled || ended),
                          pending.values.allSatisfy({$0.owner=="root"}) else { return false }
                    pending.removeAll()
                    reconcilePrompts()
                }
                provisional = nil
                if o.continuing {
                    execution = .waiting
                } else {
                    if execution == .idle && activeTurn.isEmpty && !wasBlocked && o.turn.isEmpty { return false }
                    if (anonymous || activeTurn.isEmpty) && !o.turn.isEmpty { activeTurn = o.turn; anonymousTurn = false }
                    deferredTurn = anonymousTurn ? "" : activeTurn
                    terminalStamp = o.error || o.cancelled ? nil : sequence
                    finishTurn()
                    execution = .idle
                    if o.error || o.cancelled {
                        deferredTurn = nil
                        notify(o.cancelled ? .activity : .result)
                    } else { settleWorkers() }
                }
            case "end":
                reclaim(ownerAlive:false, at:time)
                return true
            default: return false
            }
        }
        if !sub {
            if conversation.isEmpty && !root.isEmpty { conversation = root }
            _ = updateTelemetry(o.telemetry,authoritative:false,sequence:sequence,at:time)
        }
        revision += 1
        if strip != stripBefore || o.submitted || changedAt == 0 { changedAt = time }
        lastEvidence = time
        stale = false
        return true
    }

    // Publish one result only once the root and all its participants have
    // settled. A read during a swarm cannot consume a future completion.
    private mutating func settleWorkers() {
        guard awaitingWorkers, execution == .idle, requestWorkers.isEmpty,
              backgroundTasks <= taskBaseline, subagentCount <= subagentBaseline,
              !pending.values.contains(where:{ $0.owner == "root" }) else { return }
        deferredTurn = nil
        notify(.result)
    }

    private mutating func finishTurn() {
        if !activeTurn.isEmpty && !anonymousTurn {
            endedTurns.append(activeTurn)
            if endedTurns.count > 128 { endedTurns.removeFirst() }
        }
        activeTurn = ""
        anonymousTurn = false
        endedWorkers.removeAll(keepingCapacity: true)
    }

    var questionTitles: [String] {
        pending.values.sorted { $0.key < $1.key }.prefix(3).map { $0.title.isEmpty ? "Needs your input" : $0.title }
    }

    func presentation() -> JSON {
        var out: JSON = [
            "agent":adapter.rawValue,"incarnation":String(incarnation),"status":strip.rawValue,
            "execution":execution.rawValue, "workers":activeWorkers,"ports":ports,"unread":unread,
            "attentionReason":attentionReason?.rawValue ?? "", "outcome":outcome,
            "activity":String(activity), "activityUnread":activityUnread,
            "attention":String(attention),"revision":String(revision),"changedAt":changedAt,"stale":stale,
            "questions":questionTitles
        ]
        if backgroundTasks > 0 { out["tasks"] = backgroundTasks }
        if !telemetry.model.isEmpty { out["model"] = telemetry.model }
        if !telemetry.effort.isEmpty { out["effort"] = telemetry.effort }
        if !telemetry.mode.isEmpty { out["mode"] = telemetry.mode }
        if let ctx = telemetry.contextPct { out["contextPct"] = ctx }
        if let over200k = telemetry.exceeds200k { out["exceeds200k"] = over200k }
        if let quota = telemetry.quotaPct { out["quotaPct"] = quota }
        if let resetSec = telemetry.quotaResetSec { out["quotaResetSec"] = resetSec }
        if let sandbox = telemetry.sandbox { out["sandbox"] = sandbox }
        if let cost = telemetry.costUsd { out["costUsd"] = cost }
        if telemetry.costEstimated == true { out["costEstimated"] = true }
        if let since = overdriveSince { out["overdriveSince"] = since }
        return out
    }
}
