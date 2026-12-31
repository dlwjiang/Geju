// Compile with SummaryWorker.swift alone. No live profile or provider is reachable.
// /usr/bin/true stands in for an active worker. The main queue cannot process
// its output until the entire synchronous cancellation batch has finished.
import Foundation

typealias JSON = [String: Any]
func id() -> String { UUID().uuidString }
struct Profile {
    let root: URL
    let node: URL?
    func assets(_ name: String, revision: String) -> URL { root }
}
struct AgentBinaries {
    enum Agent { case codex, agy }
    init?(_ profile: Profile) {}
    func executable(_ agent: Agent) -> String? { "/unused" }
    func environment(in url: URL) -> [String: String] { [:] }
}

@main
struct SummaryQueue {
    @MainActor static func main() async throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent("geju-queue-" + id())
        defer { try? files.removeItem(at: root) }
        let worker = root.appendingPathComponent("core/src/turn-summary.ts")
        try files.createDirectory(at: worker.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data().write(to: worker)
        let profile = Profile(root: root, node: URL(fileURLWithPath: "/usr/bin/true"))
        // With no executable, a newly admitted job completes synchronously with
        // nil. One main-queue barrier suffices to observe all admissions.
        let offline = Profile(root: root, node: nil)
        let pool = SummaryCoordinator()
        var completed: [String] = []
        func turn(_ key: String) {
            let job = TurnSummaryJob(paneKey: key, workspaceKey: key, launch: "", conversation: "",
                currentTitle: "", previousBrief: "", prompt: "", reply: "", dedupe: "", memorySeq: nil,
                preferredProvider: "codex", preferredModel: "")
            pool.enqueue(job, profile: profile, revision: "") { _ in completed.append("turn-" + key) }
        }
        func rollup(_ key: String) {
            let job = MemoryRollupJob(workspaceKey: key, level: 1, lo: 0, hi: 2, subtreeRev: "1",
                left: "", right: "", preferredProvider: "codex", preferredModel: "")
            pool.enqueueRollup(job, profile: profile, revision: "") { _ in completed.append(key) }
        }

        func flush() async {
            await withCheckedContinuation { done in
                DispatchQueue.main.async { done.resume() }
            }
        }

        turn("same")
        rollup("same")
        precondition(completed.isEmpty)
        pool.cancel(paneKey: "same", profile: offline, revision: "")
        await flush()
        precondition(completed == ["same"], "A rollup stalled after its blocking turn was cancelled")
        precondition(pool.latest?.provider == "codex" && pool.latest?.failure == "unavailable")

        rollup("old1")
        rollup("old2")
        turn("next")
        pool.retainRollups([], profile: offline, revision: "")
        await flush()
        precondition(completed == ["same", "turn-next"], "A turn stalled after both workers were retired")

        turn("closing")
        rollup("closing")
        pool.cancel(paneKey: "closing", profile: offline, revision: "")
        pool.retainRollups([], profile: offline, revision: "")
        await flush()
        turn("disabled")
        rollup("disabled")
        pool.cancel(paneKey: "disabled", profile: offline, revision: "")
        pool.cancelAll()
        await flush()
        precondition(completed == ["same", "turn-next"], "Cancelled work was restarted")
        precondition(pool.latest == nil, "A stale worker result survived cancellation")
        print("Passed summary cancellation and queued worker recovery")
    }
}
