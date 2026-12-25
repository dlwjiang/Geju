import Foundation

struct Case:Decodable { let name:String; let events:String; let settled:UInt64 }

extension Case {
    static func all() throws -> [Case] {
        let value=try String(contentsOfFile:"protocol/fixtures/turns.jsonl",encoding:.utf8)
        return try value.split(separator:"\n").map { try JSONDecoder().decode(Case.self,from:Data($0.utf8)) }
    }

    func messages(_ token:String,conversation:String) -> [(Character,JSON)] {
        var turn=1
        var steps:[(Character,JSON)]=[]
        for (i,letter) in events.enumerated() {
            if letter=="d" { continue }
            if letter=="m" { continue } // No legacy depth exists in the geju registry.
            var mode="PreInvocation"
            var data:JSON=["conversationId":conversation]
            switch letter {
            case "r": mode="statusline";data["agent_state"]="thinking"
            case "l": mode="PromptSubmit"
            case "p": data["turn_id"]="turn-\(turn)"
            case "a","q":
                mode=letter=="a" ? "PreAsk" : "PostAsk"
                data["toolCall"]=["id":"q1"]
            case "s","y":
                mode="Stop";data["fullyIdle"]=letter=="s";if letter=="s" { turn+=1 };data["terminationReason"]="NO_TOOL_CALL"
            default: fatalError("unknown fixture")
            }
            let fields:JSON=["mode":mode,"stamp":String(i+1),"event":Launch.reduced(data),"launch":token]
            steps.append((letter,fields))
        }
        return steps
    }
}
