import Foundation

// Repeat real host transitions using synthetic hooks. No sockets, CLIs or PTYs.
var traces=[JSON]()
struct Trial {
    var session = Session()
    let launch = id()
    var time: Int64 = 0
    var state: SurfaceState { session.state }
    init(_ agent: Agent = .claude) throws {
        try session.begin(agent, token: launch, from: Origin(pid:123, group:123, birth:456), at:0)
    }
    @discardableResult mutating func send(_ mode:String, _ turn:String="", _ data: JSON=[:], stamp:UInt64?=nil) throws -> Bool {
        time += 1
        var event = data
        if !turn.isEmpty { event["turn_id"]=turn }
        return try session.observe(["mode":mode,"launch":launch,"event":Launch.reduced(event),"stamp":String(stamp ?? UInt64(time))], at:time)
    }
    func report(_ name:String) {
        var row = state.presentation()
        row["acked"]=String(state.acked)
        row["case"]=name
        row["turn"]=state.activeTurn
        traces.append(row)
    }
}

var normal = try Trial()
try normal.send("SessionStart")
normal.report("start")
try normal.send("UserPromptSubmit","a")
normal.report("begin")
try normal.send("PermissionRequest","a",["tool_use_id":"q1"])
normal.report("approval")
normal.session.ack(normal.state.attention)
normal.report("read prompt")
try normal.send("PostToolUse","a",["tool_use_id":"q1"])
normal.report("answer")
try normal.send("Stop","a")
normal.report("settled")
normal.session.ack(normal.state.attention)
normal.report("read result")

var signals = try Trial()
try signals.send("UserPromptSubmit","a")
signals.session.note()
signals.report("terminal signal")
signals.session.ackActivity(signals.state.activity)
try signals.send("SubagentStart","",["agent_id":"child"])
try signals.send("PermissionRequest","",["agent_id":"child","tool_use_id":"request"])
try signals.send("SubagentStop","",["agent_id":"child"])
signals.report("abandoned child question")
try signals.send("SubagentStart","",["agent_id":"background","run_in_background":true])
try signals.send("Stop","a")
signals.report("reply with independent worker")
signals.session.ack(signals.state.attention)
try signals.send("SubagentStop","",["agent_id":"background"])
signals.report("independent worker finished")
try signals.send("UserPromptSubmit","b")
try signals.send("Stop","b",["error":true])
signals.report("blocking failure")
signals.session.ack(signals.state.attention)
signals.report("read failure")

for read in [false,true] {
    var worker = try Trial()
    try worker.send("UserPromptSubmit","a")
    try worker.send("SubagentStart","",["agent_id":"worker1"])
    try worker.send("Stop","a")
    worker.report("parent stopped, read next=\(read)")
    if read {
        worker.session.ack(worker.state.attention)
        worker.report("read while child active")
    }
    try worker.send("SubagentStop","",["agent_id":"worker1"])
    worker.report("worker ended, earlier read=\(read)")
}

// A stamp records when the event was produced, independent of delivery order.
for named in [true,false] {
    var t = try Trial()
    try t.send("UserPromptSubmit","a",stamp:1)
    try t.send("UserPromptSubmit","b",stamp:3)
    try t.send("Stop",named ? "a" : "",stamp:2)
    t.report("late stop, identified=\(named)")
    if named {
        try t.send("Stop",stamp:4)
        t.report("current stop, no ID")
    }
}
for first in [true,false] {
    var t = try Trial(.agy)
    try t.send("statusline","",["agent_state":"idle"],stamp:1)
    if first {
        try t.send("UserPromptSubmit","b",stamp:3)
        try t.send("statusline","",["agent_state":"idle"],stamp:2)
    } else {
        try t.send("statusline","",["agent_state":"idle"],stamp:2)
        try t.send("UserPromptSubmit","b",stamp:3)
    }
    t.report("mixed sources, delayed idle=\(first)")
    if !first {
        try t.send("statusline","",["agent_state":"idle"],stamp:4)
        t.report("mixed sources, current idle")
    }
}

// Duplicate completions and stale acknowledgements at the layout limit.
var pressure = try (0..<64).map{ _ in try Trial() }
for round in 0..<100 {
    let name="t\(round)"
    for i in pressure.indices { try pressure[i].send("UserPromptSubmit",name) }
    for i in pressure.indices.reversed() {
        let old=pressure[i].state.attention
        try pressure[i].send("Stop",name)
        try pressure[i].send("Stop",name)
        pressure[i].session.ack(old)
        precondition(pressure[i].state.attention == old+1 && pressure[i].state.strip == .done && pressure[i].state.unread)
    }
    precondition(pressure.filter{$0.state.unread}.count == 64)
    for i in pressure.indices {
        pressure[i].session.ack(pressure[i].state.attention)
        precondition(pressure[i].state.strip == .ready && !pressure[i].state.unread)
    }
}

// Rotate eight distinct roles through each group. Check the same snapshots
// in the desktop, SQLite Board and Relay projections in verify.mjs.
var snapshots = [[JSON]]()
var sample = try (0..<64).map{ _ in try Trial() }
for round in 0..<100 {
    let turn = "t-\(round)"
    var cut=[JSON]()
    for i in sample.indices {
        let kind=(i+round)%8
        try sample[i].send("UserPromptSubmit",turn)
        switch kind {
        case 0,1:
            try sample[i].send("PermissionRequest",turn,["tool_use_id":"q-\(round)"])
            if kind==1 { sample[i].session.ack(sample[i].state.attention) }
        case 2:
            try sample[i].send("SubagentStart","",["agent_id":"child-\(round)"])
        case 3,4: break
        default:
            try sample[i].send("Stop",turn)
            if kind==7 { sample[i].session.ack(sample[i].state.attention) }
        }
        var row=sample[i].state.presentation()
        row["turn"]=sample[i].state.activeTurn
        cut.append(row)
    }
    snapshots.append(cut)
    for i in sample.indices.reversed() {
        switch (i+round)%8 {
        case 0,1: try sample[i].send("PostToolUse",turn,["tool_use_id":"q-\(round)"])
        case 2: try sample[i].send("SubagentStop","",["agent_id":"child-\(round)"])
        default:break
        }
        try sample[i].send("Stop",turn)
        sample[i].session.ack(sample[i].state.attention)
        precondition(sample[i].state.strip == .ready)
    }
}

let result:JSON = ["traces":traces,"snapshots":snapshots]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:result))
