import Foundation
import Darwin

/// The host can drop redundant invalidations. It must never block the main
/// queue on a controller read, a full pipe or a Node process shutting down.
final class Supervisor {
    enum Phase:String { case stopped, starting, ready, retrying, failed }
    let profile:Profile
    let epoch:String
    private(set) var generation:UInt64 = 0
    private(set) var phase:Phase = .stopped
    private(set) var description = ""
    var onChange:()->Void = {}
    var relay:JSON = ["enabled":false]
    var onReply: (JSON)->Void = { _ in }
    #if GEJU_TEST
    var fixture:FixtureChannel?
    func endTestChild() { process?.terminate() }
    #endif
    private var process:Process?
    private var pipe:Pipe?
    private var token = ""
    private let io = DispatchQueue(label:"geju.core-outbound",qos:.userInitiated)
    private var queuedBytes = 0
    private var queuedCount = 0
    private var failures:[UInt64] = []
    private var currentRevision = ""
    private var lastReady = ""
    private var previousReady = ""
    private var rejectedRevision:String?
    private(set) var revision = ""
    private var heartbeat = mono()
    private var retry:DispatchWorkItem?
    private var stopping = false
    private var restartRequested = false
    private var pendingFeed = false
    private var replies:[String:(JSON)->Void] = [:]
    private var startTime:UInt64 = 0
    private(set) var startupMs:Int = 0

    init(_ profile:Profile, epoch:String) { self.profile = profile; self.epoch = epoch }

    private func change(_ next:Phase, _ text:String = "") {
        phase = next
        description = text
        onChange()
    }
    func start(_ initial:String? = nil) {
        guard !stopping, process == nil else { return }
        retry?.cancel()
        guard let node = profile.node else { change(.failed,"Install Node 22.18 or newer and rebuild to enable the board."); return }
        generation += 1
        if let initial { currentRevision = initial }
        revision = currentRevision
        let root = profile.assets("core",revision:revision)
        let proc = Process(), input = Pipe()
        token = id()+id()
        heartbeat = mono()
        if startTime == 0 { startTime = heartbeat }
        proc.executableURL = node
        proc.arguments = ["--disable-warning=ExperimentalWarning",root.appendingPathComponent("core/src/main.ts").path]
        proc.currentDirectoryURL = root
        proc.environment = ["PATH":node.deletingLastPathComponent().path + ":/usr/bin:/bin:/usr/sbin:/sbin",
                            "HOME":profile.root.path,"LANG":"en_US.UTF-8","NODE_NO_WARNINGS":"1"]
        proc.standardInput = input
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        #if GEJU_TEST
        let output=fixture?.configure(proc)
        #endif
        _ = fcntl(input.fileHandleForWriting.fileDescriptor,F_SETNOSIGPIPE,1)
        proc.terminationHandler = { [weak self] child in
            DispatchQueue.main.async { self?.exited(child) }
        }
        do {
            try proc.run()
            pipe = input
            process = proc
            #if GEJU_TEST
            if let output { fixture?.receive(output,proc.processIdentifier,generation) }
            #endif
            change(.starting)
            guard send(["type":"boot","v":1,"socket":profile.controllerSocket.path,"database":profile.root.appendingPathComponent("store.sqlite").path,
                        "token":token,"epoch":epoch,"gen":String(generation),"port":profile.port,"relay":relay],boot:true)
            else { stopChild(); return }
        } catch {
            change(.failed,"Couldn’t launch Node. Check the Node path and rebuild.")
        }
    }

    func follow(_ rev:String) {
        guard !rev.isEmpty, rev != rejectedRevision else { return }
        if rev == currentRevision {
            // Reverting a failed edit can put the already running fallback
            // back in the manifest. Clear the warning without another restart.
            if rejectedRevision != nil {
                rejectedRevision = nil
                if phase == .ready { change(.ready) }
            }
            return
        }
        restart(rev)
    }

    func restart(_ rev:String? = nil) {
        guard !stopping else { return }
        retry?.cancel()
        startTime = mono()
        if let rev {
            rejectedRevision = nil
            currentRevision = rev
        }
        failures = []
        if process == nil { start() }
        else { restartRequested = true; stopChild() }
    }

    func accept(_ fields:JSON,pid:pid_t) throws {
        guard !token.isEmpty, process?.processIdentifier == pid,
              fields["token"] as? String == token, fields["epoch"] as? String == epoch,
              fields["gen"] as? String == String(generation),
              phase == .ready || (phase == .starting && ["ready","activity","project"].contains(fields["op"] as? String ?? "")) else {
            throw LocalRejection("fenced")
        }
        heartbeat = mono()
    }

    func ready() {
        guard phase == .starting else { return }
        startupMs = Int((mono()-startTime)/1_000_000)
        startTime = 0
        pendingFeed = false
        if lastReady != revision {
            previousReady = lastReady
            lastReady = revision
        }
        change(.ready,rejectedRevision == nil ? "" : "Controller edit failed. Using the previous version until the next edit.")
    }

    private func stopChild() {
        token = ""
        let waiters = Array(replies.values)
        replies.removeAll()
        waiters.forEach { $0(["error":"controller_offline"]) }
        let old = pipe
        pipe = nil
        io.async { try? old?.fileHandleForWriting.close() }
        if let child = process, child.isRunning {
            child.terminate()
            DispatchQueue.main.asyncAfter(deadline:.now()+1.0) { [weak self] in
                if self?.process === child && child.isRunning { kill(child.processIdentifier,SIGKILL) }
            }
        }
        change(.stopped)
    }

    private func exited(_ child:Process) {
        guard process === child else { return }
        process = nil
        stopChild()
        if stopping { return }
        if restartRequested { restartRequested = false; start(); return }
        let t = mono()
        failures = failures.filter { t - $0 < 60_000_000_000 }
        failures.append(t)
        // A runtime import error can survive type checking. Roll back only
        // the child code. Keep the database, terminals and their owners alive.
        if profile.dev, !revision.isEmpty, rejectedRevision == nil,
           revision != lastReady || failures.count >= 2 {
            rejectedRevision = revision
            currentRevision = revision == lastReady ? previousReady : lastReady
            failures = []
            change(.retrying,"The controller edit failed. Restoring the last working version…")
            start()
            return
        }
        if failures.count >= 5 { change(.failed,"Controller stopped repeatedly. Terminals are still available."); return }
        change(.retrying,"Reconnecting to the controller…")
        let work = DispatchWorkItem { [weak self] in self?.start() }
        retry = work
        DispatchQueue.main.asyncAfter(deadline:.now()+[0.2,0.5,1.5,4][failures.count-1],execute:work)
    }

    func tick() {
        if (phase == .ready || phase == .starting) && mono()-heartbeat > 12_000_000_000 { stopChild() }
    }

    func shutdown() { stopping = true; retry?.cancel(); stopChild() }

    @discardableResult
    func send(_ fields:JSON,boot:Bool = false) -> Bool {
        guard let pipe, phase == .ready || boot, !token.isEmpty, queuedCount < 128,
              var data = try? JSONSerialization.data(withJSONObject:fields), data.count <= Wire.limit,
              queuedBytes + data.count < 1_048_576 else { return false }
        data.append(10)
        queuedCount += 1
        queuedBytes += data.count
        let gen = generation, body = data
        io.async { [weak self] in
            let failed:Bool
            do { try pipe.fileHandleForWriting.write(contentsOf:body); failed = false }
            catch { failed = true }
            DispatchQueue.main.async {
                guard let self else { return }
                self.queuedCount -= 1
                self.queuedBytes -= body.count
                if self.generation == gen && failed && self.phase == .ready { self.stopChild() }
            }
        }
        return true
    }

    func invalidate() {
        guard !pendingFeed && phase == .ready else { return }
        pendingFeed = true
        let gen = generation
        DispatchQueue.main.asyncAfter(deadline:.now()+0.035) { [weak self] in
            guard let self, self.generation == gen else { return }
            self.pendingFeed = false
            self.send(["type":"invalidate"])
        }
    }

    func call(_ request:JSON, completion:@escaping (JSON)->Void) {
        let key = id()
        guard replies.count < 32 else { completion(["error":"busy"]); return }
        // Let the controller reject queued writes before our 1.4 s receipt timeout.
        guard send(["type":"call","id":key,"body":request,"deadline":nowMs()+1250]) else {
            completion(["error":"controller_offline"]); return
        }
        replies[key] = completion
        DispatchQueue.main.asyncAfter(deadline:.now()+1.4) { [weak self] in
            self?.replies.removeValue(forKey:key)?(["error":"outcome_unknown"])
        }
    }

    func reply(_ fields:JSON) {
        guard let key = fields["id"] as? String, let value = fields["body"] as? JSON else { return }
        replies.removeValue(forKey:key)?(value)
    }
}
