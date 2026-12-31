import Foundation

// Offline microbenchmarks of host-side work. For comparable numbers, run with -O.
// Consume each result so a release build cannot discard the measured calls.
@main
struct HostPaths {
    static func sample(_ label: String, _ iterations: Int, _ f: () -> Int) {
        var check = 0
        for _ in 0..<5 { check &+= f() }
        var samples = [Double]()
        for _ in 0..<31 {
            let t = DispatchTime.now().uptimeNanoseconds
            for _ in 0..<iterations { check &+= f() }
            samples.append(Double(DispatchTime.now().uptimeNanoseconds - t) / Double(iterations) / 1_000)
        }
        samples.sort()
        print(label, String(format:"median %.3f µs   p95 %.3f µs",samples[15],samples[29]), check)
    }

    static func tree(_ leaves: Int) -> PaneTree {
        if leaves <= 1 { return PaneTree() }
        return PaneTree(tabs:[], children:[tree(leaves/2),tree(leaves - leaves/2)])
    }

    static func fleet(spaces: Int, groups: Int) -> Layout {
        var layout = Layout(home:"/fixture")
        layout.spaces = (0..<spaces).map { _ in
            var w = Workspace(home:"/fixture")
            w.tree = tree(groups)
            w.active = w.tree.all[0]
            return w
        }
        layout.beacons = Dictionary(uniqueKeysWithValues:layout.groupKeys.map { ($0, PaneBeacon(label:"",hue:"gold")) })
        precondition(layout.valid())
        return layout
    }

    @inline(never)
    static func beaconBytes(_ layout: Layout) -> Int {
        var sum = 0
        for w in layout.spaces {
            #if GEJU_AUDIT_BASELINE
            for key in w.tree.all {
                sum += layout.beacon(for:key)?.hue.utf8.count ?? 0
            }
            #else
            for row in layout.panesWithBeacons(in: w) {
                sum += row.beacon?.hue.utf8.count ?? 0
            }
            #endif
        }
        return sum
    }

    @inline(never)
    static func questionBytes(_ state: SurfaceState) -> Int {
        #if GEJU_AUDIT_BASELINE
        ((state.presentation()["questions"] as? [String])?.first ?? "").utf8.count
        #else
        (state.questionTitles.first ?? "").utf8.count
        #endif
    }

    static func tails() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("geju-probe-" + UUID().uuidString + ".jsonl")
        defer { try? FileManager.default.removeItem(at:url) }
        let turn = #"{"type":"turn_context","payload":{"model":"codex-test","effort":"high"}}"# + "\n"
        let usage = #"{"type":"event_msg","payload":{"type":"token_count","info":{"model_context_window":2000,"last_token_usage":{"total_tokens":200}},"rate_limits":{"primary":{"used_percent":35.0}}}}"# + "\n"
        let other = #"{"type":"event_msg","payload":{"type":"message","text":""# + String(repeating:"another line ",count:33) + "\"}}\n"
        let noise = String(repeating:other,count:4000)
        func run(_ label: String, _ text: String, _ model: String) throws {
            try text.write(to:url,atomically:true,encoding:.utf8)
            precondition(CodexTelemetry.parseRolloutTail(url:url).model == model)
            sample("Tail \(label), \(text.utf8.count) bytes", 1) {
                CodexTelemetry.parseRolloutTail(url:url).model.utf8.count
            }
        }
        try run("missing", String(repeating:other,count:16), "")
        try run("last", noise + turn + usage, "codex-test")
        try run("near end", noise + turn + usage + String(repeating:other,count:12), "codex-test")
        try run("missing", noise, "")
        try run("first", turn + usage + noise, "codex-test")
        try run("long line", turn + usage + String(repeating:"a",count:1_980_000), "codex-test")
    }

    // Only --files touches a directory tree. Limit file existence checks to
    // the private fixture so enclosing repositories cannot alter the walk.
    static func fileSearch() throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent("geju-lookup-" + UUID().uuidString)
        try files.createDirectory(at:root,withIntermediateDirectories:true)
        defer { try? files.removeItem(at:root) }
        for index in 0..<4000 {
            try Data().write(to:root.appendingPathComponent("file-\(index).txt"))
        }
        let base = root.path
        for names in [["file-1.txt"], ["absent.swift"], ["missing/Store.swift","store.ts","not-present.mjs"]] {
            let expected = names == ["file-1.txt"]
            sample("File menu, \(names.count) candidates, hit \(expected)", 1) {
                let hit = TerminalPathResolver.resolveMatches(hoveredLink:nil,selectedText:nil,
                    cursorCandidates:names,baseDirectories:[base],homeDirectory:base,
                    fileExists:{ $0.hasPrefix(base + "/") && files.fileExists(atPath:$0) })
                precondition((hit != nil) == expected)
                return hit == nil ? 0 : 1
            }
        }
    }

    static func main() throws {
        if CommandLine.arguments.contains("--files") { try fileSearch(); return }
        let line = "• Checking UI changes " + String(repeating:"x",count:95) + "\n"
        for (rows, hasFooter) in [(24,true),(80,true),(240,true),(80,false)] {
            let text = String(repeating:line,count:rows-2) +
                (hasFooter ? "GPT-6.3-Astra high · 84% left · ~/sample\n" : line) + "↑ previous command\n"
            let footer = CodexTelemetry.parseFooter(text)
            precondition(hasFooter ? footer?["context_pct"] as? Int == 16 : footer == nil)
            sample("Footer \(rows) rows, hit \(hasFooter)", 12) {
                CodexTelemetry.parseFooter(text)?["context_pct"] as? Int ?? -1
            }
        }
        for (spaces,groups) in [(1,4),(16,4),(1,64)] {
            let layout = fleet(spaces:spaces,groups:groups)
            precondition(beaconBytes(layout) == 4 * spaces * groups)
            sample("Beacon lookup \(spaces) × \(groups)", groups==64 ? 4 : 32) { beaconBytes(layout) }
        }
        var state = SurfaceState()
        state.bind(.codex, launch:"synthetic", at:0)
        sample("First question, empty", 1024) { questionBytes(state) }
        _ = state.apply(Observation("ask",request:"A"),launch:"synthetic",at:1)
        precondition(questionBytes(state) > 0)
        sample("First question, pending", 1024) { questionBytes(state) }
        try tails()
    }
}
