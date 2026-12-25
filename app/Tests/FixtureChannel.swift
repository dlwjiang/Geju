import Foundation
import Darwin

/// Tests can exercise the host queue and real child lifecycle with no local
/// server. The production app never builds or ships this transport.
final class FixtureChannel:@unchecked Sendable {
    weak var desktop:Desktop?
    let script=URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("verification/pipe-client.mjs")
    var previous:(JSON,pid_t)?
    init(_ desktop:Desktop) {self.desktop=desktop}
    func configure(_ child:Process)->Pipe {
        child.arguments=["--disable-warning=ExperimentalWarning",script.path]
        let pipe=Pipe()
        child.standardOutput=pipe
        return pipe
    }

    func receive(_ pipe:Pipe,_ pid:pid_t,_ gen:UInt64) {
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            var held=Data()
            while let self {
                let chunk=pipe.fileHandleForReading.availableData
                guard !chunk.isEmpty else {return}
                held.append(chunk)
                while let idx=held.firstIndex(of:10) {
                    guard let request=try? JSONSerialization.jsonObject(with:held[..<idx]) as? JSON,
                          let rid=request["requestID"] as? String,let d=self.desktop else {return}
                    held.removeSubrange(...idx)
                    var reply:JSON=["requestID":rid,"type":"testReply"]
                    do {reply["result"]=try d.handleSocket(request,pid:pid)}
                    catch {reply["error"]="offline"}
                    let value=reply
                    DispatchQueue.main.async { [weak self, weak d] in
                        guard let d,d.supervisor.generation==gen else {return}
                        self?.previous=(request,pid)
                        d.supervisor.send(value,boot:true)
                    }
                }
            }
        }
    }
}
