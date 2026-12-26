import Foundation

// The state journal may coalesce snapshots. This independent bounded stream
// carries just the transitions needed to reconstruct a pane's activity.
struct ActivityBuffer {
    struct Mark: Equatable {
        var workspace, surface, incarnation, agent, status, title, note, turn, attention: String
        var attentionReason = ""
        var outcome = ""
        var activityUnread = false
    }
    private var previous: [String:Mark] = [:]
    private var entries: [JSON?]
    private(set) var head: UInt64 = 0
    init(capacity:Int = 1024) {
        precondition(capacity > 0)
        entries = Array(repeating:nil, count:capacity)
    }

    mutating func observe(_ mark:Mark, at time:Int64) {
        if mark.agent == "shell" { end(mark.surface,at:time); return }
        guard previous[mark.surface] != mark else { return }
        if let old = previous[mark.surface],
           old.incarnation != mark.incarnation || old.workspace != mark.workspace {
            end(mark.surface,at:time)
        }
        previous[mark.surface] = mark
        var event = mark
        if event.turn.isEmpty, let lastTurn = turns[event.surface] { event.turn = lastTurn }
        if !mark.turn.isEmpty { turns[mark.surface] = mark.turn }
        append(event,at:time)
    }

    private var turns: [String:String] = [:]
    mutating func end(_ key:String, at time:Int64) {
        guard var old = previous.removeValue(forKey:key) else { return }
        old.status = "Interrupted"
        old.attentionReason = ""
        old.outcome = ""
        old.activityUnread = false
        old.note = "Session ended"
        old.turn = turns.removeValue(forKey:key) ?? old.turn
        append(old,at:time)
    }

    private mutating func append(_ mark:Mark, at time:Int64) {
        head += 1
        entries[Int(head % UInt64(entries.count))] = [
            "seq":String(head), "workspace":mark.workspace, "surface":mark.surface,
            "incarnation":mark.incarnation, "agent":mark.agent, "status":mark.status,
            "attentionReason":mark.attentionReason, "outcome":mark.outcome, "activityUnread":mark.activityUnread,
            "at":time, "turn":clean(mark.turn,limit:128),
            "title":clean(mark.title,limit:140), "note":clean(mark.note,limit:180)
        ]
    }

    // The upper bound is the head from the snapshot that requested this page.
    // Keep each page below the 256 KiB control frame even with escaped JSON.
    func page(after:UInt64, through:UInt64) throws -> JSON {
        guard after <= through, through <= head else { throw LocalRejection("bad_range") }
        let floor = head > UInt64(entries.count) ? head - UInt64(entries.count) : 0
        var cursor = min(through,max(after,floor))
        var events = [JSON]()
        while cursor < through && events.count < 48 {
            cursor += 1
            if let event = entries[Int(cursor % UInt64(entries.count))] { events.append(event) }
        }
        return ["events":events,"after":String(cursor),"gap":floor > after]
    }
}
