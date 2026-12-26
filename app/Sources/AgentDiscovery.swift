import Foundation
import Darwin

// The setup screen and the briefing adapter must find the same Codex, even
// when Finder launched Geju without Homebrew or nvm on PATH.
struct AgentBinaries {
    let home, path:String
    init?(_ profile:Profile) {
        let node = profile.node?.deletingLastPathComponent().path
        #if GEJU_TEST
        var st = stat()
        guard profile.root.lastPathComponent.hasPrefix("native-smoke-"),
              lstat(profile.root.path,&st) == 0, st.st_mode & S_IFMT == S_IFDIR else { return nil }
        home = profile.root.path
        let dirs = [node, "/usr/bin", "/bin"]
        #else
        home = NSHomeDirectory()
        let dirs = [node, home+"/.local/bin", home+"/.codex/bin", "/opt/homebrew/bin",
                    "/usr/local/bin", "/usr/bin", "/bin"]
        #endif
        path = dirs.compactMap { $0 }.filter { $0.hasPrefix("/") && !$0.contains(":") }.joined(separator:":")
    }

    func executable(_ agent:Agent) -> String? {
        var st = stat()
        #if GEJU_TEST
        let bin = home+"/bin"
        let file = bin+"/"+agent.rawValue
        guard agent != .shell, lstat(bin,&st) == 0, st.st_mode & S_IFMT == S_IFDIR,
              lstat(file,&st) == 0, FileManager.default.isExecutableFile(atPath:file) else { return nil }
        #else
        guard let file = Launch.executable(agent,path:path), stat(file,&st) == 0 else { return nil }
        #endif
        return st.st_mode & S_IFMT == S_IFREG ? file : nil
    }

    func environment(in directory:URL) -> [String:String] {
        ["HOME":home,"PATH":path,"TMPDIR":directory.path,"LANG":"en_US.UTF-8"]
    }
}

struct AgentDiscovery {
    let installed:[String]
    let codexAuth:String

    // Synchronous and bounded. Run on the setup worker, never the UI queue.
    static func scan(_ profile:Profile) -> AgentDiscovery {
        guard let binaries = AgentBinaries(profile) else { return AgentDiscovery(installed:[],codexAuth:"missing") }
        let codex = binaries.executable(.codex)
        let others:[Agent] = [.claude,.agy,.gemini]
        let installed = (codex == nil ? [] : ["codex"]) + others.filter { binaries.executable($0) != nil }.map(\.rawValue)
        let auth = codex.map { status($0, binaries:binaries) } ?? "missing"
        return AgentDiscovery(installed:installed,codexAuth:auth)
    }

    private static func status(_ codex:String, binaries:AgentBinaries) -> String {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("geju-setup-"+id(),isDirectory:true)
        guard mkdir(directory.path,0o700) == 0 else { return "unknown" }
        defer { try? FileManager.default.removeItem(at:directory) }
        var fds:[Int32] = [-1,-1]
        guard pipe(&fds) == 0 else { return "unknown" }
        let reader = fds[0], writer = fds[1]
        defer { close(reader) }
        let child = spawn(codex,directory:directory,environment:binaries.environment(in:directory),writer:writer)
        close(writer)
        guard let child else { return "unknown" }

        // Wait for both EOF and exit. A CLI wrapper may keep a grandchild
        // holding stderr, or close stdout long before it actually exits.
        let deadline = mono() + 1_500_000_000
        var bytes = [UInt8](repeating:0,count:4097)
        var used = 0, status:Int32 = 0
        var eof = false
        while mono() < deadline {
            if !eof {
                var fd = pollfd(fd:reader,events:Int16(POLLIN),revents:0)
                let ready = poll(&fd,1,100)
                if ready == 0 || (ready < 0 && errno == EINTR) { continue }
                guard ready > 0 else { break }
                let count = bytes.withUnsafeMutableBytes { ptr in
                    read(reader,ptr.baseAddress!.advanced(by:used),ptr.count-used)
                }
                if count < 0 && errno == EINTR { continue }
                guard count >= 0 else { break }
                used += count
                guard used < bytes.count else { break }
                eof = count == 0
            }
            if eof {
                let done = waitpid(child,&status,WNOHANG)
                if done == child { return classify(bytes.prefix(used),status:status) }
                if done < 0 && errno != EINTR { return "unknown" }
                usleep(10_000)
            }
        }
        // Own an isolated process group. Terminate the wrapper and its CLI
        // together and reap asynchronously so a wedged child cannot stall setup.
        kill(-child,SIGKILL)
        DispatchQueue.global(qos:.utility).async {
            while waitpid(child,nil,0) < 0 && errno == EINTR {}
        }
        return "unknown"
    }

    private static func spawn(_ codex:String,directory:URL,environment:[String:String],writer:Int32) -> pid_t? {
        var attr:posix_spawnattr_t?
        var files:posix_spawn_file_actions_t?
        guard posix_spawnattr_init(&attr) == 0 else { return nil }
        defer { posix_spawnattr_destroy(&attr) }
        guard posix_spawn_file_actions_init(&files) == 0 else { return nil }
        defer { posix_spawn_file_actions_destroy(&files) }
        guard writer > STDERR_FILENO,
              posix_spawnattr_setpgroup(&attr,0) == 0,
              posix_spawnattr_setflags(&attr,Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
              posix_spawn_file_actions_addchdir_np(&files,directory.path) == 0,
              posix_spawn_file_actions_addopen(&files,STDIN_FILENO,"/dev/null",O_RDONLY,0) == 0,
              posix_spawn_file_actions_adddup2(&files,writer,STDOUT_FILENO) == 0,
              posix_spawn_file_actions_adddup2(&files,writer,STDERR_FILENO) == 0 else { return nil }
        var args = [strdup(codex),strdup("login"),strdup("status"),nil]
        var env = environment.map { strdup($0.key+"="+$0.value) } + [nil]
        defer { for ptr in args + env { free(ptr) } }
        guard !args.dropLast().contains(nil), !env.dropLast().contains(nil) else { return nil }
        var child:pid_t = 0
        return posix_spawn(&child,codex,&files,&attr,&args,&env) == 0 ? child : nil
    }

    // Accept only recognized output with a consistent exit code. Never display,
    // persist or log diagnostics, paths or even a masked API key.
    private static func classify(_ bytes:ArraySlice<UInt8>,status:Int32) -> String {
        guard let line = String(bytes:bytes,encoding:.utf8)?.trimmingCharacters(in:.whitespacesAndNewlines) else { return "unknown" }
        if line == "Not logged in", status == 1 << 8 || status == 0 { return "signedOut" }
        guard status == 0 else { return "unknown" }
        if line == "Logged in using ChatGPT" || line == "Logged in with ChatGPT" { return "chatgpt" }
        let lines = line.components(separatedBy:"\n")
        if lines.count == 2, lines[1] == "Authentication is checked when you send a request.",
           lines[0].hasPrefix("API key configured - "), validKeyLabel(lines[0].dropFirst("API key configured - ".count)) {
            return "apiKey"
        }
        for label in ["Logged in using an API key","Logged in with an API key"] {
            if line == label || (line.hasPrefix(label+" - ") && validKeyLabel(line.dropFirst(label.count+3))) { return "apiKey" }
        }
        return "unknown"
    }

    private static func validKeyLabel(_ suffix:Substring) -> Bool {
        (1...128).contains(suffix.utf8.count) && suffix.allSatisfy { $0.isLetter || $0.isNumber || "-_.…*".contains($0) }
    }
}
