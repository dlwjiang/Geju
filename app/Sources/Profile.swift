import AppKit
import Darwin

struct Profile {
    let dev:Bool
    let resources:URL
    let root:URL
    let live:URL?
    let node:URL?
    var name:String { dev ? "geju DEV" : "geju" }
    var port:Int { dev ? 4382 : 4381 }
    var service:String { dev ? "io.geju.dev.chief" : "io.geju.chief" }
    var socket:URL { root.appendingPathComponent("geju.sock") }
    var controllerSocket:URL { root.appendingPathComponent("core.sock") }
    var file:URL { root.appendingPathComponent("windows.json") }
    var cli:URL { resources.appendingPathComponent("bin/geju") }

    #if GEJU_TEST
    init(testRoot:URL,resources:URL) {
        dev = true
        self.resources = resources
        self.root = testRoot
        live = testRoot.appendingPathComponent("live")
        node = CommandLine.arguments.count > 2 ? URL(fileURLWithPath:CommandLine.arguments[2]) : nil
    }
    #endif

    init() throws {
        let bundle = Bundle.main
        guard let res = bundle.resourceURL else { throw HostError("The geju app resources are missing.") }
        let flag = bundle.bundleIdentifier == "io.geju.dev"
        dev = flag
        resources = res
        let support = try FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
        root = support.appendingPathComponent(flag ? "io.geju.dev" : "io.geju")
        try ensurePrivateDirectory(root)
        if flag, let p = bundle.object(forInfoDictionaryKey:"GejuDevelopmentPath") as? String, p.hasPrefix("/"),
           let key = bundle.object(forInfoDictionaryKey:"GejuNativeRevision") as? String,
           Self.revisionKey(key,length:64) {
            live = URL(fileURLWithPath:p).appendingPathComponent(".build/live").appendingPathComponent(key)
        } else { live = nil }
        let installed = bundle.object(forInfoDictionaryKey:"GejuNode") as? String ?? ""
        node = [installed,"/opt/homebrew/bin/node","/usr/local/bin/node"].first {
            $0.hasPrefix("/") && FileManager.default.isExecutableFile(atPath:$0)
        }.map { URL(fileURLWithPath:$0) }
    }

    static func revisionKey(_ value:String,length:Int) -> Bool {
        value.utf8.count == length && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
    // Both immutable asset directories must be complete before adopting either.
    func versions() -> (ui:String,core:String) {
        guard let root = live, let data = try? Data(contentsOf:root.appendingPathComponent("versions.json")),
              data.count < 4096, let fields = try? JSONSerialization.jsonObject(with:data) as? JSON,
              let ui = fields["ui"] as? String, let core = fields["core"] as? String,
              Self.revisionKey(ui,length:20), Self.revisionKey(core,length:20),
              FileManager.default.fileExists(atPath:root.appendingPathComponent("ui/"+ui+"/index.html").path),
              FileManager.default.fileExists(atPath:root.appendingPathComponent("core/"+core+"/core/src/main.ts").path)
        else { return ("","") }
        return (ui,core)
    }
    struct DevStatus: Equatable {
        let state:String
        let reason:String
        let files:[String]
        let updatedAt:Int64
        var asJSON:JSON {
            ["state":state,"reason":reason,"files":files,"updatedAt":updatedAt]
        }
    }
    func devStatus() -> DevStatus? {
        guard dev, let root = live else { return nil }
        let file = root.appendingPathComponent("status.json")
        guard let data = try? Data(contentsOf:file), data.count < 4096,
              let fields = try? JSONSerialization.jsonObject(with:data) as? JSON,
              let rawState = fields["state"] as? String,
              ["live","rebuild","paused","error","stopped"].contains(rawState)
        else {
            return DevStatus(state:"stopped",reason:"Watcher not running. Run npm run dev for live CSS & UI hot reload.",files:[],updatedAt:0)
        }
        let reason = String((fields["reason"] as? String ?? "").prefix(240))
        let files = (fields["files"] as? [String] ?? []).prefix(6).map { ($0 as NSString).lastPathComponent }
        let updatedAt = (fields["updatedAt"] as? NSNumber)?.int64Value ?? 0
        let pid = (fields["pid"] as? NSNumber)?.int32Value ?? 0
        if rawState != "stopped" {
            let alive = pid > 0 && (kill(pid,0) == 0 || errno == EPERM)
            if !alive {
                let msg = (rawState == "rebuild" || rawState == "paused")
                    ? "Watcher stopped (native changes pending). Quit DEV and rerun npm run dev to rebuild."
                    : "Watcher stopped. Run npm run dev to resume hot reload."
                return DevStatus(state:"stopped",reason:msg,files:files,updatedAt:updatedAt)
            }
        }
        return DevStatus(state:rawState,reason:reason,files:files,updatedAt:updatedAt)
    }
    func assets(_ name:String,revision:String) -> URL {
        if let live, !revision.isEmpty, Launch.validSession(revision) {
            let folder = live.appendingPathComponent(name).appendingPathComponent(revision)
            if FileManager.default.fileExists(atPath:folder.appendingPathComponent(name == "ui" ? "index.html" : "core/src/main.ts").path) {
                return folder
            }
        }
        return name == "ui" ? resources.appendingPathComponent("ui") : resources
    }

    var shellFiles: URL { root.appendingPathComponent("zsh") }
    // macOS /etc/zshrc derives HISTFILE from ZDOTDIR, and plugins can write
    // completions there before user startup. Never point it into a signed app.
    func prepareShell() throws {
        try ensurePrivateDirectory(shellFiles)
        for file in [".zshenv",".zprofile",".zshrc"] {
            let source=resources.appendingPathComponent("zsh").appendingPathComponent(file)
            let target=shellFiles.appendingPathComponent(file)
            try Data(contentsOf:source).write(to:target,options:.atomic)
            guard chmod(target.path,0o600)==0 else { throw SocketFailure.io("shell bootstrap",errno) }
        }
    }

    func environment(_ key:String,cap:String,chief:Bool = false) -> [String:String] {
        let env = ProcessInfo.processInfo.environment
        let shell = env["SHELL"] ?? "/bin/zsh"
        var values = ["GEJU_BIN":cli.path,"GEJU_SURFACE":key,"GEJU_CAP":cap,"GEJU_SOCK":socket.path,
                      "GEJU_GEMINI_DEFAULTS":resources.appendingPathComponent("gemini-defaults.json").path,
                      "GEJU_TMUX_SHIM_DIR":resources.appendingPathComponent("tmux-shim").path,
                      "GEJU_SKILLS_DIR":resources.appendingPathComponent("skills").path,
                      "TERM_PROGRAM":"geju","TERM_PROGRAM_VERSION":"1.0.0","COLORTERM":"truecolor"]
        if chief { values["GEJU_CHIEF"] = "1" }
        if (shell as NSString).lastPathComponent == "zsh" {
            values["GEJU_ORIGINAL_ZDOTDIR"] = env["ZDOTDIR"] ?? NSHomeDirectory()
            values["ZDOTDIR"] = shellFiles.path
        }
        #if GEJU_TEST
        values["HOME"]=root.path
        #endif
        let path = env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        values["PATH"] = cli.deletingLastPathComponent().path + ":" + path
        return values
    }
}

final class LayoutPersistence {
    private let io = DispatchQueue(label:"geju.windows",qos:.utility)
    private var scheduled:DispatchWorkItem?
    private let file:URL
    init(_ file:URL) { self.file = file }
    private func save(_ state:Layout) {
        guard state.valid(), let data = try? JSONEncoder().encode(state), data.count <= 512*1024 else { return }
        do { try data.write(to:file,options:.atomic); _ = chmod(file.path,0o600) }
        catch { NSLog("Could not save geju window layout.") }
    }
    func write(_ state:Layout, final:Bool = false) {
        scheduled?.cancel()
        if final { io.sync { save(state) }; return }
        let job = DispatchWorkItem { [weak self] in self?.save(state) }
        scheduled = job
        io.asyncAfter(deadline:.now()+0.4, execute:job)
    }
}

struct Probe {
    let id:String, directory:String, tty:String
    var device:UInt32 { tty.isEmpty ? .max : geju_tty("/dev/"+tty) }
    func ports() -> [Int] {
        var buffer = [Int32](repeating:0,count:24)
        let count = geju_ports(device,&buffer,24)
        return buffer.prefix(Int(count)).map(Int.init)
    }
    static func gitInfo(_ path:String) -> RepoIdentity.GitInfo {
        RepoIdentity.resolve(path)
    }
    static func git(_ path:String) -> String {
        RepoIdentity.resolve(path).branch
    }
    static func origin(_ pid:pid_t) -> Origin {
        let info = geju_peer(pid)
        return Origin(pid:pid,group:info.group,birth:info.birth)
    }
    static func detect(_ pid:pid_t) -> Agent {
        guard pid > 1 else { return .shell }
        var name = [CChar](repeating:0,count:256)
        if proc_name(pid,&name,256) <= 0 { return .shell }
        return Agent.detect(String(cString:name))
    }
}
