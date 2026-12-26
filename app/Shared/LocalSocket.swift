
import Foundation
import Darwin

enum SocketFailure: Error, CustomStringConvertible {
    case invalid, io(String,Int32), busy, tooLarge
    var description:String {
        switch self {
        case .invalid: return "Invalid local request."
        case .tooLarge: return "Frame exceeds 256 KiB."
        case .busy: return "Another geju owns this channel."
        case let .io(op,err): return "\(op) failed (\(String(cString:strerror(err))))."
        }
    }
}

enum Wire {
    static let limit = 256*1024
    static func address(_ path:String, _ block:(UnsafePointer<sockaddr>,socklen_t)->Int32) throws {
        var addr = sockaddr_un()
        let n = path.utf8.count
        let length = MemoryLayout<sockaddr_un>.size
        guard n > 0, n < MemoryLayout.size(ofValue:addr.sun_path), !path.utf8.contains(0) else { throw SocketFailure.invalid }
        addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(length)
        _ = withUnsafeMutableBytes(of:&addr.sun_path) { dest in path.withCString { memcpy(dest.baseAddress!,$0,n+1) } }
        let rc = withUnsafePointer(to:&addr) { p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1) { block($0,socklen_t(length)) }
        }
        if rc != 0 { throw SocketFailure.io("Unix socket",errno) }
    }
    static func setup(_ fd:Int32) {
        var yes:Int32 = 1
        var timeout = timeval(tv_sec:2,tv_usec:0)
        _ = fcntl(fd,F_SETFD,FD_CLOEXEC)
        setsockopt(fd,SOL_SOCKET,SO_NOSIGPIPE,&yes,socklen_t(MemoryLayout.size(ofValue:yes)))
        for opt in [SO_RCVTIMEO,SO_SNDTIMEO] {
            setsockopt(fd,SOL_SOCKET,opt,&timeout,socklen_t(MemoryLayout.size(ofValue:timeout)))
        }
    }
    static func read(_ fd:Int32) throws -> JSON {
        var data = Data()
        var buf = [UInt8](repeating:0,count:8192)
        let end = mono() + 2_000_000_000
        while mono() < end {
            let count = Darwin.read(fd,&buf,8192)
            if count == -1 && errno == EINTR { continue }
            guard count > 0 else { throw SocketFailure.invalid }
            let line = buf[0..<count].firstIndex(of:10)
            data.append(contentsOf:buf[0..<(line ?? count)])
            guard data.count <= limit else { throw SocketFailure.tooLarge }
            if line != nil {
                guard let obj = try JSONSerialization.jsonObject(with:data) as? JSON else { throw SocketFailure.invalid }
                return obj
            }
        }
        throw SocketFailure.invalid
    }
    static func send(_ fd:Int32,_ data:Data) throws {
        try data.withUnsafeBytes { raw in
            guard let start = raw.baseAddress else { return }
            var offset = 0
            while offset < data.count {
                let n = Darwin.write(fd,start+offset,data.count-offset)
                if n < 0 && errno == EINTR { continue }
                guard n > 0 else { throw SocketFailure.io("write",errno) }
                offset += n
            }
        }
    }
    // Keep the full snapshot on the common path. If long display strings
    // overflow, reduce only presentation data on the I/O queue. Preserve
    // every identity, revision, alert, policy and the exact shared root.
    static func replyBytes(_ result:JSON) throws -> Data {
        func encode(_ fields:JSON) throws -> Data {
            try JSONSerialization.data(withJSONObject:["ok":true,"result":fields], options:[.withoutEscapingSlashes])
        }
        var data = try encode(result)
        if data.count > limit, let spaces=result["workspaces"] as? [JSON] {
            var reduced=result
            reduced["workspaces"]=spaces.map { w -> JSON in
                var space=w
                space["name"]=clean(w["name"] as? String ?? "",limit:48)
                space["panes"]=(w["panes"] as? [JSON] ?? []).map { p -> JSON in
                    var pane=p
                    for field in ["title","alias","branch","notice"] {
                        pane[field]=clean(p[field] as? String ?? "",limit:48)
                    }
                    pane["questions"]=(p["questions"] as? [String] ?? []).prefix(1).map { clean($0,limit:48) }
                    return pane
                }
                return space
            }
            data=try encode(reduced)
        }
        guard data.count <= limit else { throw SocketFailure.tooLarge }
        data.append(10)
        return data
    }

    static func send(_ fd:Int32,object:JSON) throws {
        var data = try JSONSerialization.data(withJSONObject:object)
        guard data.count <= limit else { throw SocketFailure.tooLarge }
        data.append(10)
        try send(fd,data)
    }
    // Saturation is an explicit refusal before any work was accepted. Never
    // block the accept queue waiting for a slow client to read this response.
    static func refuseBusy(_ fd:Int32) {
        setup(fd)
        let frame = "{\"ok\":false,\"error\":\"busy\"}\n"
        frame.withCString { ptr in
            _ = Darwin.send(fd,ptr,frame.utf8.count,MSG_DONTWAIT)
        }
    }
    static func request(_ path:String, _ object:JSON) throws -> JSON {
        let fd = socket(AF_UNIX,SOCK_STREAM,0)
        guard fd >= 0 else { throw SocketFailure.io("socket",errno) }
        defer { close(fd) }
        setup(fd)
        try address(path) { Darwin.connect(fd,$0,$1) }
        _ = try peer(fd)
        try send(fd,object:object)
        return try read(fd)
    }
    static func peer(_ fd:Int32) throws -> pid_t {
        var addr = sockaddr_un()
        var size = socklen_t(MemoryLayout.size(ofValue:addr))
        let rc = withUnsafeMutablePointer(to:&addr) { p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1) { getpeername(fd,$0,&size) }
        }
        var uid:uid_t = 0, gid:gid_t = 0, pid:pid_t = 0
        size = socklen_t(MemoryLayout.size(ofValue:pid))
        guard rc == 0, addr.sun_family == sa_family_t(AF_UNIX),
              getpeereid(fd,&uid,&gid) == 0, uid == geteuid(),
              getsockopt(fd,SOL_LOCAL,LOCAL_PEERPID,&pid,&size)==0,
              pid > 0, size == MemoryLayout.size(ofValue:pid) else { throw SocketFailure.invalid }
        return pid
    }
}

func ensurePrivateDirectory(_ url:URL) throws {
    try FileManager.default.createDirectory(at:url,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
    var st = stat()
    guard lstat(url.path,&st) == 0, st.st_uid == geteuid(), st.st_mode & S_IFMT == S_IFDIR,
          chmod(url.path,0o700) == 0 else { throw SocketFailure.invalid }
}

final class LocalListener: @unchecked Sendable {
    typealias Handle = (JSON,pid_t) throws -> JSON
    private let handler:Handle
    private let source:DispatchSourceRead
    private let path:String
    private let lease:Int32
    private let slots = DispatchSemaphore(value:24)
    private let workers = DispatchQueue(label:"geju.clients",qos:.userInitiated,attributes:.concurrent)
    private var stopped = false

    init(url:URL, handler:@escaping Handle) throws {
        let path = url.path
        try ensurePrivateDirectory(url.deletingLastPathComponent())
        let lease = open(path + ".lock",O_WRONLY | O_CREAT | O_NOFOLLOW | O_CLOEXEC,0o600)
        guard lease >= 0 else { throw SocketFailure.io("lock",errno) }
        guard flock(lease,LOCK_EX|LOCK_NB) == 0 else { close(lease); throw SocketFailure.busy }
        let fd = socket(AF_UNIX,SOCK_STREAM,0)
        guard fd >= 0 else { close(lease); throw SocketFailure.io("socket",errno) }
        do {
            var st = stat()
            if lstat(path,&st)==0 {
                guard st.st_mode & S_IFMT == S_IFSOCK, st.st_uid == geteuid() else { throw SocketFailure.invalid }
                if unlink(path) != 0 { throw SocketFailure.io("unlink",errno) }
            }
            Wire.setup(fd)
            try Wire.address(path) { Darwin.bind(fd,$0,$1) }
            guard chmod(path,0o600)==0, fcntl(fd,F_SETFL,O_NONBLOCK)==0, listen(fd,96)==0
            else { throw SocketFailure.io("listen",errno) }
        } catch { close(fd); close(lease); throw error }
        self.lease = lease
        self.path = path
        self.handler = handler
        source = DispatchSource.makeReadSource(fileDescriptor:fd,queue:DispatchQueue(label:"geju.accept"))
        source.setCancelHandler { close(fd) }
        source.setEventHandler { [weak self] in
            guard let self else { return }
            for _ in 0..<32 {
                let client = accept(fd,nil,nil)
                if client < 0 { break }
                // Give a short burst of hooks a chance to drain. The
                // controller has its own queue and independent worker slots.
                guard self.slots.wait(timeout:.now() + .milliseconds(4)) == .success else {
                    Wire.refuseBusy(client)
                    close(client)
                    continue
                }
                self.workers.async {
                    defer { close(client); self.slots.signal() }
                    _ = fcntl(client,F_SETFL,0)
                    Wire.setup(client)
                    do {
                        let pid = try Wire.peer(client)
                        let body = try Wire.read(client)
                        var result = try self.handler(body,pid)
                        // Bulk terminal data stays binary on the control socket.
                        // A JSON header announces exactly how many octets follow.
                        let binary = result.removeValue(forKey:"_binary") as? Data
                        if let binary { result["byteLength"] = binary.count }
                        try Wire.send(client,try Wire.replyBytes(result))
                        if let binary { try Wire.send(client,binary) }
                    } catch {
                        let code = (error as? LocalRejection)?.code ?? "invalid_frame"
                        try? Wire.send(client,object:["ok":false,"error":code])
                    }
                }
            }
        }
        source.resume()
    }
    func stop() {
        guard !stopped else { return }
        stopped = true
        source.cancel()
        unlink(path)
        close(lease)
    }
    deinit { stop() }
}

struct LocalRejection: Error { let code:String; init(_ code:String) { self.code = code } }
