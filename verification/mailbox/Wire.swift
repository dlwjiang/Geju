import Foundation

// Built only in mailbox-cli.test.mjs, in place of LocalSocket.swift. Echo
// outgoing fields so the test can feed the actual envelopes to a local Store.
struct LocalRejection: Error {
    let code:String
    init(_ code:String) { self.code = code }
}

enum Wire {
    private static var stamp:String?
    static func request(_ path:String,_ body:JSON) throws -> JSON {
        if path == "offline-fixture", body["op"] as? String == "launch",
           let surface = body["surface"] as? String, surface.hasPrefix("agy-") {
            precondition(body["agent"] as? String == "agy" && body["cap"] as? String == "fixture")
            return ["ok":true,"result":["cooperate":surface == "agy-inbox"]]
        }
        if path == "offline-fixture", body["op"] as? String == "hook", body["surface"] as? String == "wake" {
            let check = body["checkInbox"] as? Bool == true
            return ["ok":true,"result":["continueInbox":check, "inboxAvailable":true]]
        }
        if path == "offline-fixture", let surface=body["surface"] as? String, surface.hasPrefix("brief-") {
            precondition(body["launch"] as? String == "example")
            switch body["op"] as? String {
            case "hook":
                precondition(!Launch.config(body).contains("sample reply"))
                print(body["briefAvailable"] as? Bool == true ? "available" : "metadata")
                let reply:JSON = surface == "brief-off" ? [:] : ["briefNonce":"fixture"]
                return ["ok":true,"result":reply]
            case "briefResult":
                precondition(body["nonce"] as? String == "fixture")
                print(body["text"] as? String ?? "")
                return ["ok":true,"result":JSON()]
            default: preconditionFailure("Unexpected brief RPC")
            }
        }
        if path == "offline-fixture", body["op"] as? String == "hook", let capture=body["stamp"] as? String {
            if stamp == nil {
                stamp = capture
                let code = body["surface"] as? String == "busy" ? "busy" : "outcome_unknown"
                return ["ok":false,"error":code]
            }
            precondition(stamp == capture)
            return ["ok":true,"result":JSON()]
        }
        guard path == "offline-fixture", body["op"] as? String == "bus" else {
            throw LocalRejection("unexpected_request")
        }
        return ["ok":true,"result":body]
    }
}
