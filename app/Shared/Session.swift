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
    private var previous:ResumePoint?
    private var launchDirectory = ""
    init(restoring point:ResumePoint? = nil) {
        if point?.valid == true { previous = point }
    }
    var bookmark:ResumePoint? {
        if state.adapter == .shell { return previous }
        let point = ResumePoint(agent:state.adapter,conversation:state.conversation,directory:launchDirectory)
        return point.valid ? point : nil
    }
    private var retired: [String] = []
    var gate = DraftGate()

    mutating func begin(_ agent:Agent, token:String, from peer:Origin, resume:String = "", directory:String = "", at time:Int64) throws {
        guard agent != .shell, UUID(uuidString:token) != nil, peer.birth > 0, peer.group > 1,
              !retired.contains(token), state.launch != token else { throw LocalRejection("invalid_launch") }
        end(at:time)
        previous = nil
        launchDirectory = directory
        owner = peer
        state.bind(agent,launch:token,at:time)
        if Launch.validConversation(resume) {
            _ = state.apply(Observation("start",conversation:resume),launch:token,at:time)
        }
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
        owner = nil
        gate.cancel()
    }

    mutating func observe(_ body:JSON, at time:Int64) throws -> Bool {
        guard let token = body["launch"] as? String, !token.isEmpty, state.launch == token, owner != nil,
              let payload = body["event"] as? JSON else { throw LocalRejection("stale_launch") }
        let eventID = clean((payload["event_id"] ?? payload["eventId"]) as? String ?? "",limit:128)
        if !state.remember(eventID) { return false }
        let observation = Observation(payload:payload,mode:body["mode"] as? String ?? "")
        if observation.event == "end" && observation.child.isEmpty {
            if !observation.conversation.isEmpty && !state.conversation.isEmpty && observation.conversation != state.conversation { return false }
            end(at:time)
            return true
        }
        let changed: Bool
        if observation.event == "status" {
            guard let sequence = UInt64(body["stamp"] as? String ?? ""), sequence <= mono() else { return false }
            changed = state.observe(observation,launch:token,sequence:sequence,at:time)
            if changed && !observation.title.isEmpty { title = observation.title }
        } else {
            changed = state.apply(observation,launch:token,at:time)
        }
        if changed { gate.cancel() }
        return changed
    }

    mutating func human(at t:UInt64 = mono()) { state.humanInput(at:t); gate.cancel() }
    mutating func resolved(_ key:String, at t:Int64) {
        let request=String(key.dropFirst("root/".count))
        state.apply(Observation("answer",request:request),launch:state.launch,at:t)
        gate.cancel()
    }
    mutating func note() { state.notify() }
    mutating func ack(_ attention:UInt64) { state.acknowledge(attention) }
    mutating func refresh(_ ports:[Int], at t:Int64) -> Bool {
        let old = state.ports, rev = state.revision
        state.setPorts(ports)
        state.expire(at:t)
        if let d = gate.current, d.expires < mono() { gate.cancel() }
        return old != state.ports || rev != state.revision
    }
    mutating func suspend() { state.markStale(); gate.cancel() }
}
