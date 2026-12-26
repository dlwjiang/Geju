import Foundation

// Window memory only. Keep reply text out of the serializable session,
// event journal, hook trace and controller projections.
struct BriefResult {
    let id: String
    let surface: String
    let incarnation: UInt64
    let text: String
    let at: Int64
}

struct BriefCapture {
    static let byteLimit = 8 * 1024
    private static let perWorkspace = 32
    private static let perWindow = 128
    private static let transferLimit: UInt64 = 2_000_000_000

    private struct Transfer {
        let workspace, launch, nonce: String
        let incarnation, stamp, issued: UInt64
        let caller: Origin
        var text: String?
    }
    private struct Saved {
        let workspace: String
        let stamp: UInt64
        let result: BriefResult
    }
    private var since: [String:UInt64] = [:]
    private var pending: [String:Transfer] = [:]
    private var history: [Saved] = []

    mutating func setEnabled(_ enabled:Bool, workspace:String) {
        guard !workspace.isEmpty else { return }
        if enabled {
            if since[workspace] == nil && since.count < Layout.limit { since[workspace] = mono() }
        } else {
            since[workspace] = nil
            pending = pending.filter { $0.value.workspace != workspace }
            history.removeAll { $0.workspace == workspace }
        }
    }

    func enabled(_ workspace:String) -> Bool { since[workspace] != nil }

    func results(_ workspace:String) -> [BriefResult] {
        history.compactMap { $0.workspace == workspace ? $0.result : nil }
    }

    mutating func retain(_ workspaces:Set<String>) {
        since = since.filter { workspaces.contains($0.key) }
        pending = pending.filter { workspaces.contains($0.value.workspace) }
        history.removeAll { !workspaces.contains($0.workspace) }
    }

    mutating func closed(_ surface:String) { pending[surface] = nil }

    // Accept only explicit final-answer fields. Never infer a response from
    // a prompt, transcript, tool result, terminal screen or status line.
    static func finalReply(_ raw:JSON, mode:String) -> String? {
        let fields: [String]
        switch mode {
        case "Stop": fields = ["last_assistant_message","lastAssistantMessage"]
        case "AfterAgent": fields = ["prompt_response","promptResponse"]
        default: return nil
        }
        guard Launch.validLifecycle(raw) else { return nil }
        if let declared = (raw["hook_event_name"] ?? raw["hookEventName"]) as? String, declared != mode { return nil }
        if ["cancelled","canceled","aborted","interrupted","is_error","isError","stop_hook_active"]
            .contains(where: { StatusLine.boolValue(raw[$0]) == true }) { return nil }
        if let status = raw["status"] as? String, rejectedReason(status) { return nil }
        let event = Observation(payload:raw,mode:mode)
        guard isRootResult(event) else { return nil }
        for field in fields {
            if let reply = raw[field] as? String, !reply.isEmpty { return reply }
        }
        return nil
    }

    private static func rejectedReason(_ value:String) -> Bool {
        ["aborted","abort","cancelled","canceled","interrupted","failed","failure","error","fatal",
         "user_abort","user_cancelled","user_canceled","user_interrupt"].contains(value.lowercased())
    }

    private static func isRootResult(_ event:Observation) -> Bool {
        event.event == "stop" && event.child.isEmpty && event.parentTurn.isEmpty && !event.detached &&
            !event.error && !event.continuing && !event.cancelled && !rejectedReason(event.reason)
    }

    static func bounded(_ value:String) -> String? {
        var result = ""
        var bytes = 0
        for c in value.unicodeScalars {
            if c != "\n" && c != "\t" && CharacterSet.controlCharacters.contains(c) { continue }
            if (0x202a...0x202e).contains(c.value) || (0x2066...0x2069).contains(c.value) { continue }
            if bytes + c.utf8.count > byteLimit {
                while bytes > byteLimit - 3 { bytes -= result.unicodeScalars.removeLast().utf8.count }
                result.append("…")
                break
            }
            result.unicodeScalars.append(c)
            bytes += c.utf8.count
        }
        let text = result.trimmingCharacters(in:.whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    // This is called only after the ordinary lifecycle reducer accepted Stop.
    // The callback must have been captured after the user opted in.
    mutating func offer(workspace:String, surface:String, state:SurfaceState,
                        event:Observation, stamp:UInt64, caller:Origin) -> String? {
        guard let start = since[workspace], stamp >= start, state.completionSource == stamp,
              state.adapter != .shell, !state.launch.isEmpty, caller.birth > 0, caller.pid > 1,
              Self.isRootResult(event), pending[surface]?.stamp != stamp,
              pending[surface] != nil || pending.count < Layout.limit,
              !history.contains(where: { $0.result.surface == surface && $0.stamp == stamp }) else { return nil }
        let nonce = id()
        pending[surface] = Transfer(workspace:workspace, launch:state.launch, nonce:nonce,
                                    incarnation:state.incarnation, stamp:stamp, issued:mono(), caller:caller)
        return nonce
    }

    // Only the exact helper that supplied the metadata may redeem this nonce.
    // A pending reply is never exposed until the lifecycle reports success.
    mutating func receive(workspace:String, surface:String, state:SurfaceState, nonce:String,
                          text:String, caller:Origin, now:UInt64 = mono()) -> Bool {
        guard let transfer = pending[surface], transfer.text == nil, transfer.nonce == nonce,
              transfer.workspace == workspace, enabled(workspace), transfer.caller.matches(caller),
              transfer.incarnation == state.incarnation, transfer.launch == state.launch,
              transfer.stamp == state.completionSource, now >= transfer.issued,
              now - transfer.issued <= Self.transferLimit, text.utf8.count <= Self.byteLimit,
              let safe = Self.bounded(text) else { return false }
        pending[surface]?.text = safe
        return true
    }

    @discardableResult
    mutating func reconcile(surface:String, state:SurfaceState, at time:Int64, workspace:String? = nil) -> Bool {
        guard let transfer = pending[surface] else { return false }
        guard enabled(transfer.workspace), workspace == nil || workspace == transfer.workspace,
              transfer.incarnation == state.incarnation, transfer.launch == state.launch,
              transfer.stamp == state.completionSource else {
            closed(surface)
            return false
        }
        guard let text = transfer.text, state.outcome == "result" else { return false }
        closed(surface)
        let result = BriefResult(id:id(),surface:surface,incarnation:transfer.incarnation,text:text,at:time)
        history.append(Saved(workspace:transfer.workspace,stamp:transfer.stamp,result:result))
        if history.lazy.filter({ $0.workspace == transfer.workspace }).count > Self.perWorkspace,
           let first = history.firstIndex(where: { $0.workspace == transfer.workspace }) {
            history.remove(at:first)
        }
        if history.count > Self.perWindow { history.removeFirst() }
        return true
    }
}
