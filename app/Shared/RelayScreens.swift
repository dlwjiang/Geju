import Foundation

/// Main-queue cache of canonical Ghostty snapshots. These are VT bytes, never
/// the PTY stream. A cache key identifies an exact screen, not input authority.
final class RelayScreens {
    struct Scope: Equatable {
        let workspace:String
        let surface:String
        let incarnation:UInt64
        let controller:UInt64
        let limit:Int
        let cols:Int
        let rows:Int
    }

    struct Frame {
        let token:String
        let scope:Scope
        let cursor:UInt64
        let bytes:Data
        let expires:UInt64

        var header:JSON {
            ["frame":token,"cursor":String(cursor),"cols":scope.cols,"rows":scope.rows]
        }
    }

    private var frames:[String:Frame] = [:]
    private static let maxFrames = 12
    private static let maxBytes = 131072

    func reset() { frames.removeAll() }
    func expire(at now:UInt64) {
        for (key,frame) in frames where frame.expires <= now { frames.removeValue(forKey:key) }
    }

    func base(_ scope:Scope,request:JSON,at now:UInt64) -> Frame? {
        guard let f=frames[scope.surface], f.expires>now, f.scope==scope,
              request["frame"] as? String == f.token, request["cursor"] as? String == String(f.cursor) else { return nil }
        return f
    }

    func capture(_ scope:Scope,_ bytes:Data,cursor:UInt64,from base:Frame?,at now:UInt64) throws -> JSON {
        guard bytes.count <= Self.maxBytes else { throw LocalRejection("oversized_frame") }
        let next=Frame(token:id(),scope:scope,cursor:cursor,bytes:bytes,expires:now+20_000_000_000)
        var answer=next.header
        answer["_binary"]=bytes
        if let base, base.scope==scope, base.expires>now, base.cursor<=cursor,
           frames[scope.surface]?.token==base.token,
           let (prefix,suffix)=Self.splice(base.bytes,bytes) {
            answer["base"]=base.token
            answer["prefix"]=prefix
            answer["suffix"]=suffix
            answer["length"]=bytes.count
            answer["_binary"]=bytes.subdata(in:(bytes.startIndex+prefix)..<(bytes.endIndex-suffix))
        }
        if frames[scope.surface] == nil, frames.count >= Self.maxFrames,
           let oldest=frames.min(by:{$0.value.expires<$1.value.expires}) {
            frames.removeValue(forKey:oldest.key)
        }
        frames[scope.surface]=next
        return answer
    }

    // Compare raw bytes so split UTF-8 sequences and escape codes can be
    // restored before decoding. Skip deltas that barely pay for the header.
    private static func splice(_ old:Data,_ new:Data) -> (Int,Int)? {
        let size=min(old.count,new.count)
        guard size>=128 else { return nil }
        return old.withUnsafeBytes { (a:UnsafeRawBufferPointer) in
            new.withUnsafeBytes { (b:UnsafeRawBufferPointer) in
                guard let x=a.baseAddress,let y=b.baseAddress else { return nil }
                var prefix=0, suffix=0
                while prefix+256<=size && memcmp(x+prefix,y+prefix,256)==0 { prefix+=256 }
                while prefix<size && a[prefix]==b[prefix] { prefix+=1 }
                while prefix+suffix+256<=size && memcmp(x+(a.count-suffix-256),y+(b.count-suffix-256),256)==0 { suffix+=256 }
                while prefix+suffix<size && a[a.count-suffix-1]==b[b.count-suffix-1] { suffix+=1 }
                return prefix+suffix>=128 ? (prefix,suffix) : nil
            }
        }
    }
}
