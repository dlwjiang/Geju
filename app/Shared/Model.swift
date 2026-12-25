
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
struct Request: Equatable {
    let key: String
    let owner: String
    let title: String
    let revision: UInt64
    let time: Int64
}

// The hook payload has already been scoped to this launch by the socket. Untrusted
// hook data can affect indicators, never the foreground process or input authority.
struct Observation {
    let event: String
    var conversation = ""
    var root = ""
    var child = ""
    var turn = ""
    var request = ""
    var title = ""
    var reason = ""
    var fullyIdle: Bool?
    var error = false
    var status = ""
    var taskCount = 0
    var confirmation: Bool?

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
        let normalized = name.lowercased().filter { $0.isLetter }
        let toolName = first(p["tool_name"], tool["name"])
        let isQuestion = ["ask_question","AskUserQuestion","ask_user","request_user_input"].contains(toolName)
        switch normalized {
        case "statusline":
            event = "status"
            status = first(p["agent_state"],p["agentState"]).lowercased()
            confirmation = (p["tool_confirmation_pending"] ?? p["toolConfirmationPending"]) as? Bool
            taskCount = max(0, min(64,(p["task_count"] ?? p["taskCount"]) as? Int ?? 0))
        case "sessionstart","start": event = "start"
        case "preinvocation","promptsubmit","userpromptsubmit","beforeagent","turnstart": event = "begin"
        case "subagentstart","childstart": event = "spawn"
        case "subagentstop","childstop": event = "finish"
        case "permissionrequest","preask","approve": event = "ask"
        case "pretooluse","beforetool": event = isQuestion ? "ask" : "activity"
        case "posttooluse","aftertool","postask","posttoolusefailure": event = "answer"
        case "notification":
            let kind = first(p["notificationType"], p["notification_type"])
            event = ["permission_prompt","elicitation_dialog"].contains(kind) ? "ask" : "notify"
        case "stop","afteragent","turncompletion","turnend": event = "stop"
        case "sessionend","end": event = "end"
        default: event = "ignore"
        }
        conversation = first(p["conversationId"],p["session_id"],p["conversation_id"],p["thread_id"])
        root = first(p["rootConversationId"],p["parentConversationId"])
        child = first(p["agent_id"],p["subagent_id"],p["childId"])
        if !root.isEmpty && root != conversation { child = conversation }
        turn = first(p["turnId"],p["turn_id"],p["turn_uuid"])
        request = first(tool["id"],p["tool_use_id"],p["toolCallId"],p["request_id"])
        title = first(p["conversation_title"],p["title"],toolName)
        reason = first(p["terminationReason"],p["termination_reason"])
        fullyIdle = p["fullyIdle"] as? Bool
        error = p["error"] != nil && !(p["error"] is NSNull) && (p["error"] as? Bool) != false
    }
}

struct SurfaceState {
    static let continuing: Set<String> = ["NO_TOOL_CALL","EARLY_CONTINUE","CHAINED","INJECTED_RESPONSE","TERMINAL_CUSTOM_HOOK","SwarmWait"]
    private(set) var incarnation: UInt64 = 1
    private(set) var adapter: Agent = .shell
    private(set) var launch = ""
    private(set) var conversation = ""
    private(set) var execution = Execution.unknown
    private(set) var activeTurn = ""
    private(set) var pending: [String: Request] = [:]
    private(set) var workers: [String: Int64] = [:]
    private(set) var attention: UInt64 = 0
    private(set) var acked: UInt64 = 0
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
    private(set) var lastEvidence: Int64 = 0
    private var seen: [String] = []
    private var lastStatusTime: UInt64 = 0
    private var previousConversations: Set<String> = []

    mutating func remember(_ eventID: String) -> Bool {
        guard !eventID.isEmpty else { return true }
        if seen.contains(eventID) { return false }
        seen.append(eventID)
        if seen.count > 256 { seen.removeFirst() }
        return true
    }

    mutating func markStale() {
        if !stale && adapter != .shell { stale = true; revision += 1 }
    }

    // A status line is an observation of the root. It cannot settle a worker's
    // permission request, authorize input or overwrite a newer hook event.
    mutating func observe(_ o: Observation, launch token:String, sequence:UInt64, at time:Int64) -> Bool {
        guard adapter != .shell, launch == token, !token.isEmpty, sequence > lastStatusTime else { return false }
        lastStatusTime = sequence
        let revisionAtStart = revision
        let active = ["thinking","running","tool_call","tool_use","calling_tools","working","streaming","generating"]
        let idle = ["idle","ready","stopped","canceled","cancelled"]
        let blocked = o.confirmation == true || ["waiting","permission","blocked","approval"].contains(o.status)
        guard blocked || active.contains(o.status) || idle.contains(o.status) || o.taskCount > 0 else { return false }
        if !o.conversation.isEmpty && o.conversation != conversation {
            guard !previousConversations.contains(o.conversation) else { return false }
            if !conversation.isEmpty {
                var prior = previousConversations
                if prior.count < 64 { prior.insert(conversation) }
                let agent = adapter
                bind(.shell, launch:"", at:time)
                bind(agent, launch:token, at:time)
                previousConversations = prior
                lastStatusTime = sequence
            }
            conversation = o.conversation
            revision += 1
        }
        lastEvidence = time
        if stale { stale = false; revision += 1 }
        if backgroundTasks != o.taskCount { backgroundTasks = o.taskCount; revision += 1 }
        if blocked {
            if pending.isEmpty {
                _ = apply(Observation("ask", request:"status", title:"Needs your input"),launch:token,at:time)
            }
        } else {
            if pending["root/status"] != nil && (o.confirmation == false || active.contains(o.status) || idle.contains(o.status)) {
                _ = apply(Observation("answer",request:"status"),launch:token,at:time)
            }
            if active.contains(o.status) || o.taskCount > 0 {
                if execution != .running { _ = apply(Observation("begin"),launch:token,at:time) }
            } else if idle.contains(o.status) {
                if execution == .unknown { _ = apply(Observation("start"),launch:token,at:time) }
                else if execution != .idle { _ = apply(Observation("stop"),launch:token,at:time) }
            }
        }
        if revision != revisionAtStart { changedAt = time }
        return revision != revisionAtStart
    }

    func recent(at time:Int64) -> Bool {
        !stale && lastEvidence>0 && time>=lastEvidence && time-lastEvidence<=120_000
    }
    var unread: Bool { attention > acked }
    var strip: Strip {
        if !pending.isEmpty { return .approve }
        if !workers.isEmpty || backgroundTasks > 0 { return .swarm }
        if execution == .running || execution == .waiting { return .running }
        if unread { return .done }
        if adapter != .shell { return execution == .idle && !stale ? .ready : .unknown }
        return ports.isEmpty ? .shell : .serving
    }

    mutating func humanInput(at stamp: UInt64) { inputRev &+= 1; lastHuman = stamp }
    mutating func setPorts(_ values: [Int]) {
        ports = Array(Set(values.filter { 1...65535 ~= $0 }).sorted().prefix(8))
    }
    mutating func acknowledge(_ target: UInt64) { acked = max(acked, min(attention, target)) }
    mutating func notify() { attention &+= 1 }
    mutating func bind(_ kind: Agent, launch token: String, at time: Int64) {
        guard token != launch || adapter != kind else { return }
        let next = incarnation + 1, rev = revision + 1, read = attention
        let priorPorts = ports, human = inputRev, last = lastHuman
        self = SurfaceState()
        incarnation = next
        attention = read
        acked = read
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
            stale = true
            revision += 1
        }
    }

    @discardableResult
    mutating func apply(_ o: Observation, launch token: String, at time: Int64) -> Bool {
        guard adapter != .shell, !token.isEmpty, launch == token, o.event != "ignore" else { return false }
        let sub = !o.child.isEmpty
        let root = o.root.isEmpty ? (sub ? "" : o.conversation) : o.root
        if !root.isEmpty && !conversation.isEmpty && conversation != root { return false }
        if sub && (execution == .unknown || o.child=="root" || o.child.contains("/")) { return false }
        if sub && ["ask","answer"].contains(o.event) && (workers[o.child]==nil || endedWorkers.contains(o.child)) { return false }
        if !o.turn.isEmpty && !sub && endedTurns.contains(o.turn) { return false }
        let anonymous = activeTurn.hasPrefix("local-")
        if !sub && !o.turn.isEmpty && !activeTurn.isEmpty && o.turn != activeTurn &&
            o.event != "begin" && !anonymous { return false }

        let owner = sub ? o.child : "root"
        let key = owner + "/" + (o.request.isEmpty ? "prompt" : o.request)
        if sub && !["ask","answer"].contains(o.event) {
            switch o.event {
            case "spawn","begin","start","activity":
                guard !endedWorkers.contains(owner), workers.count < 64 || workers[owner] != nil else { return false }
                workers[owner] = time
            case "finish","end","stop":
                if o.fullyIdle == false && !o.error && Self.continuing.contains(o.reason) { return false }
                if endedWorkers.count < 256 { endedWorkers.insert(owner) }
                guard workers.removeValue(forKey: owner) != nil else { return false }
                pending=pending.filter { $0.value.owner != owner }
            default: return false
            }
        } else {
            if conversation.isEmpty && !root.isEmpty { conversation = root }
            switch o.event {
            case "start":
                if execution != .unknown { return false }
                execution = .idle
            case "begin","activity":
                if !o.turn.isEmpty && activeTurn != o.turn { if !anonymous { finishTurn() }; activeTurn = o.turn }
                if activeTurn.isEmpty { turnNumber += 1; activeTurn = "local-\(turnNumber)" }
                if pending.isEmpty { acknowledge(attention) }
                execution = .running
            case "ask":
                guard pending[key] == nil, pending.count < 64 else { return false }
                pending[key] = Request(key: key, owner: owner, title: clean(o.title), revision: revision+1, time: time)
                notify()
            case "answer":
                if pending.removeValue(forKey:key) == nil {
                    guard !o.request.isEmpty && pending.removeValue(forKey:owner+"/prompt") != nil else { return false }
                }
                if pending.isEmpty { acknowledge(attention) }
            case "notify": notify()
            case "stop":
                // Invocation callbacks within a single user turn never add depth.
                let wasBlocked = !pending.isEmpty
                // A final, explicit idle/error can follow a local denial without
                // PostToolUse. It has no authority over a child's questions.
                if !pending.isEmpty {
                    // Claude and Codex Stop and Gemini AfterAgent can be
                    // terminal without AgY's fullyIdle extension. An older
                    // turn, a continuation or a worker may never clear these.
                    let ended = [.claude,.codex,.gemini].contains(adapter) &&
                        o.fullyIdle == nil && o.reason.isEmpty && workers.isEmpty &&
                        !activeTurn.isEmpty && (o.turn == activeTurn || (o.turn.isEmpty && anonymous))
                    guard (o.fullyIdle == true || o.error || ended),
                          pending.values.allSatisfy({$0.owner=="root"}) else { return false }
                    pending.removeAll()
                }
                if o.fullyIdle == false && !o.error {
                    execution = .waiting
                } else {
                    if execution == .idle && activeTurn.isEmpty && !wasBlocked { return false }
                    if anonymous && !o.turn.isEmpty { activeTurn = o.turn }
                    finishTurn()
                    execution = .idle
                    notify()
                }
            case "end":
                reclaim(ownerAlive:false, at:time)
                return true
            default: return false
            }
        }
        revision += 1
        changedAt = time
        lastEvidence = time
        stale = false
        return true
    }

    private mutating func finishTurn() {
        if !activeTurn.isEmpty {
            endedTurns.append(activeTurn)
            if endedTurns.count > 128 { endedTurns.removeFirst() }
        }
        activeTurn = ""
        endedWorkers.removeAll(keepingCapacity: true)
    }

    func presentation() -> JSON {
        ["agent":adapter.rawValue,"incarnation":String(incarnation),"status":strip.rawValue,
         "execution":execution.rawValue, "workers":max(workers.count,backgroundTasks),"ports":ports,"unread":unread,
         "attention":String(attention),"revision":String(revision),"changedAt":changedAt,"stale":stale,
         "questions":pending.values.sorted{$0.key < $1.key}.prefix(3).map { $0.title.isEmpty ? "Needs your input" : $0.title }]
    }
}
