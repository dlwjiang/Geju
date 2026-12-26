import Foundation
import Darwin

/// One short-lived adapter per confirmed request. The controller pipe has a
/// 1.4 s deadline and carries the entire workspace roster, so it is deliberately
/// not part of this route. Only the approved packet crosses this private pipe.
final class BriefProcess: @unchecked Sendable {
    private let child = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let directory:URL
    private var completion:((JSON) -> Void)?
    private var timer:DispatchWorkItem?

    init?(profile:Profile, revision:String) {
        guard let node = profile.node, let binaries = AgentBinaries(profile) else { return nil }
        let adapter = profile.assets("core",revision:revision).appendingPathComponent("core/src/codex-brief.ts")
        guard FileManager.default.isReadableFile(atPath:adapter.path) else {return nil}
        #if GEJU_TEST
        let codex = profile.root.appendingPathComponent("bin/brief-fixture.cjs").path
        guard FileManager.default.isExecutableFile(atPath:codex) else { return nil }
        #else
        guard let codex = binaries.executable(.codex) else { return nil }
        #endif
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("geju-brief-"+id(),isDirectory:true)
        child.currentDirectoryURL = directory
        child.executableURL = node
        child.arguments = ["--disable-warning=ExperimentalWarning",adapter.path,codex]
        child.environment = binaries.environment(in:directory)
        child.standardInput = input
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
    }

    // Lifecycle and callbacks stay on the main queue. Only pipe I/O runs in
    // the background. The parent's write end stays open to signal liveness.
    func start(_ data:Data, completion:@escaping (JSON) -> Void) {
        self.completion = completion
        guard mkdir(directory.path,0o700) == 0 else { finish(["error":"unavailable"]); return }
        let folder = directory
        child.terminationHandler = { _ in try? FileManager.default.removeItem(at:folder) }
        let writer = input.fileHandleForWriting, reader = output.fileHandleForReading
        _ = fcntl(writer.fileDescriptor,F_SETNOSIGPIPE,1)
        do { try child.run() } catch {
            try? FileManager.default.removeItem(at:folder)
            finish(["error":"unavailable"])
            return
        }
        let deadline = DispatchWorkItem { [weak self] in self?.finish(["error":"timeout"]) }
        timer = deadline
        DispatchQueue.main.asyncAfter(deadline:.now()+100,execute:deadline)
        DispatchQueue.global(qos:.utility).async { [weak self] in
            var reply:JSON = ["error":"failed"]
            do {
                try writer.write(contentsOf:data)
                var received = Data()
                while let bytes = try reader.read(upToCount:4096), !bytes.isEmpty {
                    received.append(bytes)
                    if received.count > 32*1024 {break}
                    if let end = received.firstIndex(of:10) {
                        if let response = try JSONSerialization.jsonObject(with:received[..<end]) as? JSON { reply = response }
                        break
                    }
                }
            } catch { /* Never surface partial data, paths or provider diagnostics. */ }
            let result = reply
            DispatchQueue.main.async { [weak self] in self?.finish(result) }
        }
    }

    private func finish(_ value:JSON) {
        guard let send = completion else {return}
        cancel()
        send(value)
    }

    func cancel() {
        completion = nil
        timer?.cancel()
        timer = nil
        if child.isRunning {
            child.terminate()
            let proc = child
            DispatchQueue.main.asyncAfter(deadline:.now()+2) {
                if proc.isRunning { kill(proc.processIdentifier,SIGKILL) }
            }
        }
        let writer = input.fileHandleForWriting
        DispatchQueue.global(qos:.utility).async { try? writer.close() }
    }

    static func message(_ code:String) -> String {
        switch code {
        case "unavailable": return "Couldn’t start Codex. Install the Codex CLI alongside Node or in ~/.local/bin, then retry."
        case "login": return "Sign in to the Codex CLI with ChatGPT. Briefings cannot use an API key."
        case "unsupported": return "Codex couldn’t confirm an isolated ChatGPT thread. Update the CLI and retry."
        case "limit": return "Codex usage is limited right now. Try again later."
        case "timeout": return "Codex took too long. No automatic retry was made."
        case "protocol": return "Codex returned an incomplete or unsupported briefing. Try again or update the CLI."
        default: return "Codex couldn’t finish this briefing. Check your connection and sign-in, then retry."
        }
    }
}
