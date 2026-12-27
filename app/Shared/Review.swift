import Foundation
import CryptoKit

/// Only a waiting CLI hook can consume a decision. No permission decision
/// ever becomes a terminal keystroke. Expiry returns control to the CLI.
struct ToolReview {
    let key:String
    let workspace:String
    let policy:String
    let launch:String
    let caller:Origin
    let request:String
    let title:String
    let arguments:String
    let digest:String
    let promptRev:UInt64
    let surface:String
    let incarnation:UInt64
    let inputRev:UInt64
    let foreground:Int32
    let deadline:UInt64
    private(set) var decision:String?

    static let reviewableTools: Set<String> = ["Bash","Read","Edit","Write","apply_patch","Grep","Glob"]
    static func preview(_ input:Any?) -> String? {
        guard let value = input as? JSON, !value.isEmpty,
              let bytes = try? JSONSerialization.data(withJSONObject:value,options:[.sortedKeys,.withoutEscapingSlashes]),
              bytes.count <= 3072, let text = String(data:bytes,encoding:.utf8),
              DraftGate.safe(text), Disclosure.sanitize(text) == text else { return nil }
        return text
    }
    init?(pane:String,workspace:String,policy:String,caller:Origin,state:SurfaceState,
          epoch:String,foreground:Int32,title:String,arguments:String,now:UInt64) {
        guard [.codex,.claude].contains(state.adapter), !policy.isEmpty, !state.stale, !state.launch.isEmpty,
              state.pending.count==1, let prompt = state.pending.values.first, prompt.owner=="root",
              Self.reviewableTools.contains(title),
              title == prompt.title, caller.birth>0, foreground>1, arguments.utf8.count<=3072,
              let json = try? JSONSerialization.jsonObject(with:Data(arguments.utf8)) as? JSON,
              Self.preview(json) == arguments else { return nil }
        let nonce=id()
        key=nonce
        self.workspace=workspace
        self.policy=policy
        self.caller=caller
        self.title=title
        self.arguments=arguments
        launch=state.launch
        request=prompt.key
        promptRev=prompt.revision
        surface=pane
        incarnation=state.incarnation
        inputRev=state.inputRev
        self.foreground=foreground
        deadline=now+45_000_000_000
        let data=Launch.config(["epoch":epoch,"key":nonce,"workspace":workspace,"policy":policy,"surface":pane,
            "incarnation":String(state.incarnation),"promptRev":String(prompt.revision),"foreground":Int(foreground),
            "title":title,"arguments":arguments,"inputRev":String(state.inputRev)])
        digest=SHA256.hash(data:Data(data.utf8)).map { String(format:"%02x",$0) }.joined()
    }
    func valid(_ state:SurfaceState,policy:String,foreground:Int32,at now:UInt64)->Bool {
        state.incarnation==incarnation && state.inputRev==inputRev && state.launch==launch &&
          self.foreground==foreground && !state.stale && self.policy==policy && now<deadline &&
          state.pending.count==1 && state.pending[request]?.revision==promptRev
    }
    mutating func decide(_ fields:JSON,state:SurfaceState,policy:String,foreground:Int32,at now:UInt64) throws {
        guard decision==nil, valid(state,policy:policy,foreground:foreground,at:now),
              fields["review"] as? String==key, fields["digest"] as? String==digest,
              fields["revision"] as? String==String(promptRev), fields["incarnation"] as? String==String(incarnation),
              let choice=fields["choice"] as? String, ["allow","deny","local"].contains(choice) else {
            throw LocalRejection("stale_approval")
        }
        decision=choice
    }
    func display(includeArguments:Bool) -> JSON {
        var result:JSON=["review":key,"target":surface,"incarnation":String(incarnation),
                         "title":title,"digest":digest,"revision":String(promptRev)]
        if includeArguments { result["arguments"]=arguments }
        return result
    }
}
