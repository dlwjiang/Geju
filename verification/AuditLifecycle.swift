import Foundation

// Standalone audit of callback order. Use the native reducer and CLI field
// filter with synthetic payloads. No live agents, sockets or desktop required.
// Run with bash verification/attention/run.sh.
@main
struct AuditLifecycle {
    struct Trial {
        let token = id()
        var session = Session()
        var arrival: Int64 = 0

        init() throws {
            try session.begin(.claude, token: token, from: Origin(pid: 22, group: 22, birth: 1), at: 0)
        }

        @discardableResult
        mutating func send(_ mode: String, stamp: UInt64, fields: JSON = [:]) throws -> Bool {
            var event = fields
            event["session_id"] = "audit-session"
            arrival += 1
            return try session.observe([
                "launch": token, "mode": mode, "event": Launch.reduced(event), "stamp": String(stamp)
            ], at: arrival)
        }
    }

    static func permutations(_ values: [Int], run: ([Int]) throws -> Void) rethrows {
        if values.isEmpty { try run([]); return }
        for value in values {
            try permutations(values.filter { $0 != value }) { rest in try run([value] + rest) }
        }
    }

    static func orderChecks() throws {
        var count = 0
        try permutations(Array(0..<5)) { order in
            var trial = try Trial()
            try trial.send("UserPromptSubmit", stamp: 30, fields: ["turn_id":"T"])
            var settled = false
            for step in order {
                switch step {
                case 0: try trial.send("statusline", stamp: 20, fields:["agent_state":"idle"])
                case 1: try trial.send("Stop", stamp: 15)
                case 2: try trial.send("statusline", stamp: 25, fields:["agent_state":"running"])
                case 3: try trial.send("UserPromptSubmit", stamp: 11, fields:["turn_id":"old"])
                default:
                    try trial.send("Stop", stamp: 40, fields:["turn_id":"T"])
                    settled = true
                }
                let s = trial.session.state
                precondition(s.strip == (settled ? .done : .running), "reordered root \(order)")
                precondition(s.attention == (settled ? 1 : 0), "false result \(order)")
            }
            count += 1
        }
        try permutations([0,1,2]) { order in
            var trial = try Trial()
            try trial.send("UserPromptSubmit", stamp: 1, fields:["turn_id":"T"])
            try trial.send("SubagentStart", stamp: 2, fields:["agent_id":"a"])
            try trial.send("SubagentStart", stamp: 3, fields:["agent_id":"b"])
            for (i,step) in order.enumerated() {
                trial.session.ack(trial.session.state.attention)
                let mode = step == 0 ? "Stop" : "SubagentStop"
                let event = step == 0 ? ["turn_id":"T"] : ["agent_id":step == 1 ? "a" : "b"]
                for _ in 0..<2 {
                    try trial.send(mode, stamp: UInt64(6-step), fields:event)
                    precondition(trial.session.state.attention == (i == 2 ? 1 : 0), "worker order \(order)")
                }
            }
            precondition(trial.session.state.strip == .done)
            count += 1
        }
        for order in [[1,2],[2,1]] {
            var trial = try Trial()
            try trial.send("SessionStart", stamp: 10)
            for step in order {
                try trial.send(step == 1 ? "UserPromptSubmit" : "Stop", stamp:UInt64(step*20), fields:["turn_id":"T"])
            }
            precondition(trial.session.state.strip == .done && trial.session.state.attention == 1)
            count += 1
        }
        print("PASS \(count) permutations of root lifecycle, worker exits, reads and duplicate callbacks")
    }

    static func main() throws {
        var failed = 0
        func check(_ label: String, _ trial: Trial, expected: Strip, accepted: Bool? = nil) {
            let state = trial.session.state
            let pass = state.strip == expected && accepted != false
            if !pass { failed += 1 }
            print("\(pass ? "PASS" : "FAIL") \(label) | expected \(expected.rawValue), got \(state.strip.rawValue), turn=\(state.activeTurn), attention=\(state.attention), accepted=\(accepted.map { String($0) } ?? "-")")
        }

        // Interactive Claude is configured with both callback paths. A provider
        // must supply a lifecycle field for the mixed-source case to apply.
        let arguments = Launch.arguments(.claude, [], enabled: true).joined()
        precondition(arguments.contains("UserPromptSubmit") && arguments.contains("statusline"))
        for delayed in [false, true] {
            let name = delayed ? "delayed idle" : "ordered idle"
            var trial = try Trial()
            try trial.send("statusline", stamp: 10, fields: ["agent_state": "idle"])
            if !delayed { try trial.send("statusline", stamp: 20, fields: ["agent_state": "idle"]) }
            try trial.send("UserPromptSubmit", stamp: 30, fields: ["turn_id": "T"])
            if delayed { try trial.send("statusline", stamp: 20, fields: ["agent_state": "idle"]) }
            check(name, trial, expected: .running)
            let stopped = try trial.send("Stop", stamp: 40, fields: ["turn_id": "T"])
            check(name + " then current Stop", trial, expected: .done, accepted: stopped)
        }

        var telemetry = try Trial()
        try telemetry.send("UserPromptSubmit", stamp: 30)
        try telemetry.send("statusline", stamp: 20, fields: ["model_name": "example"])
        check("delayed telemetry only", telemetry, expected: .running)

        var drift = try Trial()
        try drift.send("UserPromptSubmit", stamp: 10, fields: ["turn_id":"live"])
        try drift.send("futureHook", stamp: 20)
        try drift.send("statusline", stamp: 30, fields: ["agent_state":"future_state"])
        try drift.send("Stop", stamp: 40, fields: ["turn_id":123])
        check("unknown and malformed callbacks", drift, expected: .running)
        precondition(drift.session.unsupportedCallbacks == 3 && drift.session.state.activeTurn == "live")

        // No status line or turn IDs needed. Compare the *same* three hook
        // payloads under ordered delivery and a late Stop from the first turn.
        for delayed in [false, true] {
            var trial = try Trial()
            try trial.send("UserPromptSubmit", stamp: 10)
            if !delayed { try trial.send("Stop", stamp: 20) }
            try trial.send("UserPromptSubmit", stamp: 30)
            if delayed { try trial.send("Stop", stamp: 20) }
            check(delayed ? "delayed unnamed Stop" : "ordered unnamed Stop", trial, expected: .running)
        }
        if failed > 0 { exit(1) }
        try orderChecks()
    }
}
