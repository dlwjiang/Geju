import Foundation

// Emit the same framed responses as LocalListener without opening a socket.
@main struct RelayScreensFixture {
    typealias Scope = RelayScreens.Scope
    static func scope(_ key:String="a",workspace:String="project",incarnation:UInt64=2,controller:UInt64=1,
                      limit:Int=200,cols:Int=100,rows:Int=25) -> Scope {
        Scope(workspace:workspace,surface:key,incarnation:incarnation,controller:controller,limit:limit,cols:cols,rows:rows)
    }
    static func main() throws {
        let cache=RelayScreens()
        var bytes=Data(repeating:97,count:100_000)
        let first=try cache.capture(scope(),bytes,cursor:42,from:nil,at:1)
        let saved=cache.base(scope(),request:first,at:2)!
        for other in [scope("b"),scope(workspace:"other"),scope(incarnation:3),scope(controller:2),
                      scope(limit:100),scope(cols:120),scope(rows:26)] {
            precondition(cache.base(other,request:first,at:3)==nil)
        }
        precondition(cache.base(scope(),request:["frame":saved.token,"cursor":"41"],at:3)==nil)
        precondition(cache.base(scope(),request:first,at:saved.expires)==nil)
        for i in 0..<12 { _=try cache.capture(scope("s"+String(i)),bytes,cursor:1,from:nil,at:UInt64(i+2)) }
        precondition(cache.base(scope(),request:first,at:14)==nil)
        let later=try cache.capture(scope(),bytes,cursor:43,from:saved,at:15)
        precondition(later["base"]==nil)
        cache.reset()
        precondition(cache.base(scope(),request:later,at:16)==nil)
        do {
            _=try cache.capture(scope(),Data(repeating:65,count:131073),cursor:1,from:nil,at:1)
            preconditionFailure("oversized frame")
        } catch let error as LocalRejection { precondition(error.code=="oversized_frame") }

        var previous=JSON(), cursor:UInt64=0
        func emit(_ bytes:Data) throws {
            cursor+=1
            let base=cache.base(scope(),request:previous,at:cursor)
            var reply=try cache.capture(scope(),bytes,cursor:cursor,from:base,at:cursor)
            let binary=reply.removeValue(forKey:"_binary") as! Data
            reply["byteLength"]=binary.count
            let header=try Wire.replyBytes(reply)
            print((header+binary).base64EncodedString())
            previous=reply
        }
        try emit(bytes)
        for i in 0..<100 {
            bytes[10_000+i*700]=98
            try emit(bytes)
        }
        // Change only the end of a code point, then vary lengths and VT modes.
        let head=String(repeating:"界",count:100)
        let tail=String(repeating:"Z",count:256)
        for middle in ["🙂\r\n","🙃\r\n","🙃\n","", "", "\u{1b}[?1049h\u{1b}[2J", "\u{1b}[?1049l"] {
            try emit(Data((head+middle+tail).utf8))
        }
        try emit(Data(repeating:120,count:131072))
        try emit(Data())
    }
}
