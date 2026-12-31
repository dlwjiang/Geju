import Foundation
import Darwin

struct TurnSummaryOutput {
    let title: String
    let topicShifted: Bool
    let summary: String
    let brief: String
    let memory: String
    let provider: String
    let model: String?
}

struct TurnSummaryJob {
    let paneKey: String
    let workspaceKey: String
    let launch: String
    let conversation: String
    let currentTitle: String
    let previousBrief: String
    let prompt: String
    let reply: String
    let dedupe: String
    let memorySeq: Int?
    let preferredProvider: String
    let preferredModel: String
    var runKey: String { memorySeq.map { "\(paneKey)#\($0)" } ?? paneKey }
}

struct MemoryRollupOutput {
    let summary: String
    let provider: String
    let model: String?
}

struct MemoryRollupJob {
    let workspaceKey: String
    let level: Int
    let lo: Int
    let hi: Int
    let subtreeRev: String
    let left: String
    let right: String
    let preferredProvider: String
    let preferredModel: String
}

/// Headless, non-blocking background CLI summarizer (worker pool with per-pane
/// latest-wins coalescing for turn summaries and serialized bottom-up dyadic
/// memory rollups). Spawns `core/src/turn-summary.ts` with isolated ephemeral
/// threads so it never steals focus, opens a PTY, or pollutes history.
final class SummaryCoordinator: @unchecked Sendable {
    private final class RunningJob {
        let key: String
        let paneKey: String
        let workspaceKey: String
        let hasMemory: Bool
        let child: Process
        let input: Pipe
        let output: Pipe
        let directory: URL
        var timer: DispatchWorkItem?
        var cancelled = false
        init(key: String, paneKey: String, workspaceKey: String, hasMemory: Bool, child: Process, input: Pipe, output: Pipe, directory: URL) {
            self.key = key
            self.paneKey = paneKey
            self.workspaceKey = workspaceKey
            self.hasMemory = hasMemory
            self.child = child
            self.input = input
            self.output = output
            self.directory = directory
        }
        func cancel() {
            guard !cancelled else { return }
            cancelled = true
            timer?.cancel()
            timer = nil
            if child.isRunning {
                child.terminate()
                let proc = child
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                    if proc.isRunning { kill(proc.processIdentifier, SIGKILL) }
                }
            }
            let writer = input.fileHandleForWriting
            DispatchQueue.global(qos: .utility).async { try? writer.close() }
        }
    }

    private let maxConcurrent = 2
    private var runningTurns: [String: RunningJob] = [:]
    private var runningRollups: [String: RunningJob] = [:]
    private var turnQueue: [(TurnSummaryJob, (TurnSummaryOutput?) -> Void)] = []
    private var rollupQueue: [(MemoryRollupJob, (MemoryRollupOutput?) -> Void)] = []
    private var drainingRollups = Set<String>()
    private var pendingRollupRescan = Set<String>()
    struct Outcome: Equatable {
        let provider: String
        let model: String?
        let failure: String?
    }
    var onStatusChange: (() -> Void)?
    private(set) var latest: Outcome? {
        didSet { if latest != oldValue { onStatusChange?() } }
    }

    private func recordFailure(_ provider:String, _ result:JSON?) {
        // Only project known categories, never raw worker output.
        let code = result?["error"] as? String ?? ""
        let known = ["login", "unsupported", "protocol", "timeout", "unavailable", "limit"]
        latest = Outcome(provider:provider, model:nil, failure:known.contains(code) ? code : "failed")
    }

    private var activeCount: Int { runningTurns.count + runningRollups.count }

    func availableProviders(profile: Profile) -> [String] {
        guard let binaries = AgentBinaries(profile) else { return [] }
        var out: [String] = []
        if binaries.executable(.codex) != nil { out.append("codex") }
        if binaries.executable(.agy) != nil { out.append("agy") }
        return out
    }

    func resolve(preferred: String, profile: Profile) -> (provider: String, executable: String)? {
        guard preferred != "off", let binaries = AgentBinaries(profile) else { return nil }
        switch preferred {
        case "codex":
            return binaries.executable(.codex).map { ("codex", $0) }
        case "agy":
            return binaries.executable(.agy).map { ("agy", $0) }
        default:
            if let codex = binaries.executable(.codex) { return ("codex", codex) }
            if let agy = binaries.executable(.agy) { return ("agy", agy) }
            return nil
        }
    }

    func beginRollupDrain(workspaceKey: String) -> Bool {
        if drainingRollups.contains(workspaceKey) {
            pendingRollupRescan.insert(workspaceKey)
            return false
        }
        drainingRollups.insert(workspaceKey)
        pendingRollupRescan.remove(workspaceKey)
        return true
    }

    func endRollupDrain(workspaceKey: String) -> Bool {
        drainingRollups.remove(workspaceKey)
        return pendingRollupRescan.remove(workspaceKey) != nil
    }

    func enqueue(
        _ job: TurnSummaryJob,
        profile: Profile,
        revision: String,
        completion: @escaping (TurnSummaryOutput?) -> Void
    ) {
        #if GEJU_TEST
        completion(nil)
        return
        #else
        guard job.preferredProvider != "off",
              ProcessInfo.processInfo.environment["GEJU_SUMMARY_DISABLE"] != "1" else {
            completion(nil)
            return
        }
        // Latest-wins per pane for title-only turns, while preserving in-flight
        // and bounded queued memory-bearing turns so rapid follow-ups don't strand
        // provisional leaves unrefined or undropped.
        turnQueue.removeAll { $0.0.paneKey == job.paneKey && $0.0.memorySeq == nil }
        if let active = runningTurns[job.paneKey], !active.hasMemory {
            runningTurns.removeValue(forKey: job.paneKey)
            active.cancel()
        }
        if job.memorySeq != nil {
            turnQueue.removeAll { $0.0.runKey == job.runKey }
            if let dup = runningTurns.removeValue(forKey: job.runKey) {
                dup.cancel()
            }
            var queuedForPane = turnQueue.indices.filter {
                turnQueue[$0].0.paneKey == job.paneKey && turnQueue[$0].0.memorySeq != nil
            }
            while queuedForPane.count >= 4, let oldest = queuedForPane.first {
                turnQueue.remove(at: oldest)
                queuedForPane = turnQueue.indices.filter {
                    turnQueue[$0].0.paneKey == job.paneKey && turnQueue[$0].0.memorySeq != nil
                }
            }
        }
        turnQueue.append((job, completion))
        drain(profile: profile, revision: revision)
        #endif
    }

    func enqueueRollup(
        _ job: MemoryRollupJob,
        profile: Profile,
        revision: String,
        completion: @escaping (MemoryRollupOutput?) -> Void
    ) {
        #if GEJU_TEST
        completion(nil)
        return
        #else
        guard job.preferredProvider != "off",
              ProcessInfo.processInfo.environment["GEJU_SUMMARY_DISABLE"] != "1" else {
            completion(nil)
            return
        }
        rollupQueue.removeAll { $0.0.workspaceKey == job.workspaceKey }
        if let active = runningRollups.removeValue(forKey: job.workspaceKey) {
            active.cancel()
        }
        rollupQueue.append((job, completion))
        drain(profile: profile, revision: revision)
        #endif
    }

    func cancel(paneKey: String, profile: Profile, revision: String, includeMemory: Bool = true) {
        if includeMemory {
            turnQueue.removeAll { $0.0.paneKey == paneKey }
            for key in Array(runningTurns.keys) where runningTurns[key]?.paneKey == paneKey {
                runningTurns.removeValue(forKey: key)?.cancel()
            }
        } else {
            turnQueue.removeAll { $0.0.paneKey == paneKey && $0.0.memorySeq == nil }
            for key in Array(runningTurns.keys) where runningTurns[key]?.paneKey == paneKey && runningTurns[key]?.hasMemory == false {
                runningTurns.removeValue(forKey: key)?.cancel()
            }
        }
        drainAfterCancellation(profile: profile, revision: revision)
    }

    func retainRollups(_ keep: Set<String>, profile: Profile, revision: String) {
        rollupQueue.removeAll { !keep.contains($0.0.workspaceKey) }
        for key in Array(runningRollups.keys) where !keep.contains(key) {
            runningRollups.removeValue(forKey: key)?.cancel()
        }
        drainingRollups.formIntersection(keep)
        pendingRollupRescan.formIntersection(keep)
        drainAfterCancellation(profile: profile, revision: revision)
    }

    private func drainAfterCancellation(profile: Profile, revision: String) {
        // Cancellation drops both the result callback and the timeout. Let a
        // multi-pane close finish pruning its queues before filling free slots.
        guard activeCount < maxConcurrent, !turnQueue.isEmpty || !rollupQueue.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            self?.drain(profile: profile, revision: revision)
        }
    }

    func cancelAll() {
        latest = nil
        turnQueue.removeAll()
        rollupQueue.removeAll()
        drainingRollups.removeAll()
        pendingRollupRescan.removeAll()
        let active = Array(runningTurns.values) + Array(runningRollups.values)
        runningTurns.removeAll()
        runningRollups.removeAll()
        for r in active { r.cancel() }
    }

    private func hasPendingTurn(workspaceKey: String) -> Bool {
        if runningTurns.values.contains(where: { $0.workspaceKey == workspaceKey }) { return true }
        if turnQueue.contains(where: { $0.0.workspaceKey == workspaceKey }) { return true }
        return false
    }

    private func drain(profile: Profile, revision: String) {
        while activeCount < maxConcurrent, !turnQueue.isEmpty {
            let (job, completion) = turnQueue.removeFirst()
            startTurn(job, profile: profile, revision: revision, completion: completion)
        }
        while activeCount < maxConcurrent, !rollupQueue.isEmpty {
            guard let index = rollupQueue.firstIndex(where: { item in
                let ws = item.0.workspaceKey
                return runningRollups[ws] == nil && !hasPendingTurn(workspaceKey: ws)
            }) else { break }
            let (job, completion) = rollupQueue.remove(at: index)
            startRollup(job, profile: profile, revision: revision, completion: completion)
        }
    }

    private func startTurn(
        _ job: TurnSummaryJob,
        profile: Profile,
        revision: String,
        completion: @escaping (TurnSummaryOutput?) -> Void
    ) {
        let reqObj: JSON = [
            "mode": "turn",
            "model": job.preferredModel,
            "currentTitle": job.currentTitle,
            "previousBrief": job.previousBrief,
            "prompt": job.prompt,
            "reply": job.reply
        ]
        launchWorker(
            key: job.runKey,
            paneKey: job.paneKey,
            workspaceKey: job.workspaceKey,
            hasMemory: job.memorySeq != nil,
            isRollup: false,
            preferredProvider: job.preferredProvider,
            requestFields: reqObj,
            profile: profile,
            revision: revision
        ) { [weak self] provider, result in
            guard let result,
                  let title = result["title"] as? String, !title.isEmpty,
                  let summary = result["summary"] as? String, !summary.isEmpty,
                  let rawMemory = result["memory"] as? String,
                  let shifted = result["topicShifted"] as? Bool else {
                self?.recordFailure(provider, result)
                completion(nil)
                return
            }
            let rawBrief = (result["brief"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let brief = rawBrief.isEmpty ? summary : rawBrief
            let memory = rawMemory.trimmingCharacters(in: .whitespacesAndNewlines)
            let resolvedModel = result["model"] as? String
            self?.latest = Outcome(provider:provider, model:resolvedModel, failure:nil)
            completion(TurnSummaryOutput(
                title: title,
                topicShifted: shifted,
                summary: summary,
                brief: brief,
                memory: memory,
                provider: provider,
                model: resolvedModel
            ))
        }
    }

    private func startRollup(
        _ job: MemoryRollupJob,
        profile: Profile,
        revision: String,
        completion: @escaping (MemoryRollupOutput?) -> Void
    ) {
        let reqObj: JSON = [
            "mode": "rollup",
            "model": job.preferredModel,
            "level": job.level,
            "lo": job.lo,
            "hi": job.hi,
            "left": job.left,
            "right": job.right
        ]
        launchWorker(
            key: job.workspaceKey,
            paneKey: "",
            workspaceKey: job.workspaceKey,
            hasMemory: false,
            isRollup: true,
            preferredProvider: job.preferredProvider,
            requestFields: reqObj,
            profile: profile,
            revision: revision
        ) { [weak self] provider, result in
            guard let result,
                  let summary = result["summary"] as? String, !summary.isEmpty else {
                self?.recordFailure(provider, result)
                completion(nil)
                return
            }
            let resolvedModel = result["model"] as? String
            self?.latest = Outcome(provider:provider, model:resolvedModel, failure:nil)
            completion(MemoryRollupOutput(
                summary: summary,
                provider: provider,
                model: resolvedModel
            ))
        }
    }

    private func launchWorker(
        key: String,
        paneKey: String,
        workspaceKey: String,
        hasMemory: Bool,
        isRollup: Bool,
        preferredProvider: String,
        requestFields: JSON,
        profile: Profile,
        revision: String,
        onResult: @escaping (String, JSON?) -> Void
    ) {
        guard let node = profile.node,
              let binaries = AgentBinaries(profile),
              let resolved = resolve(preferred: preferredProvider, profile: profile) else {
            onResult(preferredProvider, ["error":"unavailable"])
            return
        }
        let worker = profile.assets("core", revision: revision).appendingPathComponent("core/src/turn-summary.ts")
        guard FileManager.default.isReadableFile(atPath: worker.path) else {
            onResult(resolved.provider, nil)
            return
        }

        var reqObj = requestFields
        reqObj["provider"] = resolved.provider
        guard var payload = try? JSONSerialization.data(withJSONObject: reqObj, options: []) else {
            onResult(resolved.provider, nil)
            return
        }
        payload.append(10)

        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("geju-summary-" + id(), isDirectory: true)
        guard mkdir(directory.path, 0o700) == 0 else {
            onResult(resolved.provider, nil)
            return
        }

        let child = Process()
        let input = Pipe()
        let output = Pipe()
        child.currentDirectoryURL = directory
        child.executableURL = node
        child.arguments = ["--disable-warning=ExperimentalWarning", worker.path, resolved.executable]
        var env = binaries.environment(in: directory)
        env["GEJU_HOOKS_DISABLED"] = "1"
        env["GEJU_MEMORY_AUTO"] = "0"
        env.removeValue(forKey: "GEJU_LAUNCH")
        child.environment = env
        child.standardInput = input
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice

        let folder = directory
        child.terminationHandler = { _ in try? FileManager.default.removeItem(at: folder) }

        let handle = RunningJob(key: key, paneKey: paneKey, workspaceKey: workspaceKey, hasMemory: hasMemory, child: child, input: input, output: output, directory: directory)
        if isRollup { runningRollups[key] = handle }
        else { runningTurns[key] = handle }

        let writer = input.fileHandleForWriting
        let reader = output.fileHandleForReading
        _ = fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1)

        do {
            try child.run()
        } catch {
            try? FileManager.default.removeItem(at: folder)
            if isRollup { runningRollups.removeValue(forKey: key) }
            else { runningTurns.removeValue(forKey: key) }
            onResult(resolved.provider, nil)
            return
        }

        let deadline = DispatchWorkItem { [weak self, weak handle] in
            guard let self, let handle, !handle.cancelled else { return }
            let stillActive: Bool
            if isRollup {
                stillActive = self.runningRollups[key] === handle
                if stillActive { self.runningRollups.removeValue(forKey: key) }
            } else {
                stillActive = self.runningTurns[key] === handle
                if stillActive { self.runningTurns.removeValue(forKey: key) }
            }
            handle.cancel()
            if stillActive { onResult(resolved.provider, ["error":"timeout"]) }
            self.drain(profile: profile, revision: revision)
        }
        handle.timer = deadline
        DispatchQueue.main.asyncAfter(deadline: .now() + 28, execute: deadline)

        DispatchQueue.global(qos: .utility).async { [weak self, weak handle] in
            var parsed: JSON?
            do {
                try writer.write(contentsOf: payload)
                var received = Data()
                while let bytes = try reader.read(upToCount: 4096), !bytes.isEmpty {
                    received.append(bytes)
                    if received.count > 24 * 1024 { break }
                    if let end = received.firstIndex(of: 10) {
                        parsed = try JSONSerialization.jsonObject(with: received[..<end]) as? JSON
                        break
                    }
                }
            } catch {
                parsed = nil
            }
            let result = parsed
            DispatchQueue.main.async { [weak self, weak handle] in
                guard let self, let handle else { return }
                let stillActive: Bool
                if isRollup {
                    stillActive = !handle.cancelled && self.runningRollups[key] === handle
                    if self.runningRollups[key] === handle { self.runningRollups.removeValue(forKey: key) }
                } else {
                    stillActive = !handle.cancelled && self.runningTurns[key] === handle
                    if self.runningTurns[key] === handle { self.runningTurns.removeValue(forKey: key) }
                }
                handle.cancel()
                if stillActive {
                    onResult(resolved.provider, result)
                }
                self.drain(profile: profile, revision: revision)
            }
        }
    }
}
