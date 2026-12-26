
import Foundation

/// One PTY producer, independent reader cursors. We reserve a byte buffer only
/// while a pane is being watched. A reader that missed output needs a snapshot.
final class OutputRing: @unchecked Sendable {
    struct Chunk {
        let start: UInt64
        let next: UInt64
        let head: UInt64
        let bytes: Data
        let gap: Bool
    }
    private let lock = NSLock()
    private let size: Int
    private var bytes: [UInt8] = []
    private var offset: UInt64 = 0
    private var retainedFrom: UInt64 = 0
    private var expiry: UInt64 = 0
    private var lastWrite: UInt64 = 0

    init(capacity: Int = 524288) { size = capacity }
    func renew(at t: UInt64 = mono()) {
        lock.lock(); defer { lock.unlock() }
        if bytes.isEmpty { bytes = [UInt8](repeating:0,count:size); retainedFrom = offset }
        expiry = t + 10_000_000_000
    }
    func expire(at t: UInt64 = mono()) {
        lock.lock(); defer { lock.unlock() }
        if t > expiry { bytes = []; retainedFrom = offset }
    }
    func mark() -> (offset: UInt64, stamp: UInt64) {
        lock.lock(); defer { lock.unlock() }
        return (offset, lastWrite)
    }
    func append(_ data: UnsafeRawBufferPointer, at t: UInt64 = mono()) {
        guard let p = data.baseAddress, data.count > 0 else { return }
        lock.lock(); defer { lock.unlock() }
        lastWrite = t
        offset &+= UInt64(data.count)
        guard !bytes.isEmpty else { retainedFrom = offset; return }
        let length = min(data.count,size)
        let first = Int((offset - UInt64(length)) % UInt64(size))
        let a = min(size - first, length), start = p.advanced(by:data.count-length)
        bytes.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress else { return }
            memcpy(base + first,start,a)
            if a < length { memcpy(base,start+a,length-a) }
        }
        if offset > UInt64(size) { retainedFrom = max(retainedFrom,offset-UInt64(size)) }
    }
    func read(after cursor: UInt64, credit: Int) -> Chunk {
        lock.lock(); defer { lock.unlock() }
        guard !bytes.isEmpty, cursor <= offset, cursor >= retainedFrom else {
            return Chunk(start:cursor,next:offset,head:offset,bytes:Data(),gap:true)
        }
        let length = min(65536, max(0,credit), Int(offset-cursor))
        let start = Int(cursor % UInt64(size)), a = min(size-start,length)
        var data = Data(bytes[start..<(start+a)])
        if length > a { data.append(contentsOf:bytes[0..<(length-a)]) }
        return Chunk(start:cursor,next:cursor+UInt64(length),head:offset,bytes:data,gap:false)
    }
}

/// Bounded by both total bytes and count. Only compact invalidations belong
/// here. Consumers fetch a current snapshot on any epoch change or gap.
struct Journal {
    private var entries: [JSON?]
    private(set) var seq: UInt64 = 0
    let epoch = id()
    init(capacity: Int = 16384) { entries = Array(repeating:nil,count:capacity) }
    mutating func record(_ kind: String, surface: String = "") {
        seq &+= 1
        entries[Int(seq % UInt64(entries.count))] = ["seq":String(seq),"kind":kind,"surface":surface]
    }
    func after(_ n: UInt64, epoch expected: String, limit: Int = 256) -> [JSON]? {
        guard epoch == expected, n <= seq, seq-n <= UInt64(entries.count) else { return nil }
        if seq == n { return [] }
        return (1...min(limit,Int(seq-n))).compactMap { entries[Int((n+UInt64($0)) % UInt64(entries.count))] }
    }
}

struct GuardStamp: Equatable {
    let epoch: String
    let surface: String
    let incarnation: UInt64
    let revision: UInt64
    let input: UInt64
    let foreground: Int32
    let agent: Agent
    let controller: UInt64
    let output: UInt64
}

/// The owner can review a staged draft. The UI passes only a request ID.
/// Never resolve a CLI's permission prompt by sending an arbitrary Y or Return.
extension SurfaceState {
    var idleWithoutWorkers:Bool {
        adapter != .shell && execution == .idle && pending.isEmpty && activeWorkers == 0 && backgroundTasks == 0 && !stale
    }
}

struct DraftGate {
    struct Draft {
        let nonce: String
        let target: GuardStamp
        let text: String
        let expires: UInt64
    }
    private(set) var current: Draft?

    static func safe(_ text:String) -> Bool {
        !text.isEmpty && text.utf8.count <= 8192 && text.unicodeScalars.allSatisfy {
            $0.value >= 32 && !(127...159).contains($0.value) &&
            !(0x2028...0x202e).contains($0.value) && !(0x2066...0x2069).contains($0.value) &&
            !(0x200b...0x200f).contains($0.value) && $0.value != 0xfeff
        }
    }
    mutating func stage(_ text: String, for target: GuardStamp, at time: UInt64) -> Draft? {
        guard Self.safe(text), target.agent != .shell, target.foreground > 1,
              (current?.expires ?? 0) <= time else { return nil }
        let d = Draft(nonce:id(),target:target,text:text,expires:time+60_000_000_000)
        current = d
        return d
    }
    mutating func cancel() { current = nil }
    mutating func consume(_ nonce: String, stamp: GuardStamp, state: SurfaceState, emptyDraft: Bool, at t: UInt64) -> String? {
        guard let d = current, d.nonce == nonce else { return nil }
        current = nil
        guard d.target == stamp, t < d.expires, state.adapter == stamp.agent,
              state.incarnation == stamp.incarnation, state.revision == stamp.revision,
              state.inputRev == stamp.input, t >= state.lastHuman, t-state.lastHuman >= 1_500_000_000,
              state.idleWithoutWorkers, emptyDraft else { return nil }
        return d.text
    }
}

struct RevisionedFrame {
    let generation: String
    let revision: String
    var lastBatch = 0

    mutating func accept(_ body: JSON) -> Bool {
        guard body["generation"] as? String == generation, body["layout"] as? String == revision,
              let batch = body["batch"] as? Int, batch > lastBatch else { return false }
        lastBatch = batch
        return true
    }
}
