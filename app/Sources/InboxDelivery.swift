import AppKit
import GhosttyKit

extension Desktop {
    func setCoordination(_ data: JSON) {
        let workspace = current.key
        let previous = inboxGrants[workspace]
        let from = previous?.mode ?? .off
        guard mode == "settings", data["workspace"] as? String == workspace,
              data["policy"] as? String == (previous?.policy ?? ""),
              data["from"] as? String == from.rawValue,
              let next = CoordinationMode(rawValue:data["mode"] as? String ?? ""), next != from else { return }

        if next.needsConsent(from:from) {
            let automatic = next == .auto
            let details = automatic
                ? "Agents in this workspace can share tasks. Pending work can continue a turn or start a new one using credits. At an idle prompt Geju only submits “" + InboxWake.prompt + "”"
                : "Agents in this workspace can discover each other and exchange tasks. Click Run to wake an idle peer."
            guard confirm(automatic ? "Allow automatic coordination?" : "Allow agents to share tasks?",
                          details + "\n\nThis permission resets when Geju quits.", automatic ? "Allow Auto" : "Allow Manual"),
                  !stopping, mode == "settings", current.key == workspace, inboxGrants[workspace] == previous
            else { schedule(); return }
        }

        let nextGrant = InboxGrant(next, keeping:previous)
        inboxGrants[workspace] = nextGrant
        if nextGrant?.policy != previous?.policy {
            for key in current.tree.all { panes[key]?.inboxWake.update(nil) }
            changed("policy")
        } else {
            // Wake behavior is local. The controller keeps the same queue.
            schedule()
        }
    }

    func updateInboxes(_ rows: [JSON]) {
        let now = nowMs()
        var notices = [String:InboxNotice]()
        for row in rows {
            guard let key = row["target"] as? String, let p = panes[key],
                  let notice = InboxNotice(row, now:now), notice.incarnation == p.state.incarnation,
                  inboxGrants[notice.workspace]?.policy == notice.policy,
                  layout.workspace(containing:key)?.key == notice.workspace else { continue }
            notices[key] = notice
        }
        for p in panes.values where p.inboxWake.notice != notices[p.key] {
            p.inboxWake.update(notices[p.key])
            schedule(pane:p.key)
        }
    }

    // Both wake paths use the current grant and process identity. A notice
    // is display data, never authorization to submit text or continue a turn.
    func checkPendingInbox(_ p: Pane, workspace: String, completion: @escaping ([String]) -> Void) {
        guard let policy = inboxGrants[workspace]?.policy,
              layout.workspace(containing:p.key)?.key == workspace, p.activeOwner,
              !p.state.stale, supervisor.phase == .ready else { completion([]); return }
        let incarnation = p.state.incarnation, launch = p.state.launch
        supervisor.call(["type":"agent","workspace":workspace,"actor":p.key,"incarnation":String(incarnation),
                         "method":"pendingInbox","args":JSON(),"policy":policy,"cut":String(journal.seq)]) { [weak self] result in
            guard let self, !self.stopping, self.panes[p.key] === p, !p.closed, p.activeOwner,
                  self.inboxGrants[workspace]?.policy == policy,
                  self.layout.workspace(containing:p.key)?.key == workspace, !p.state.stale,
                  p.state.incarnation == incarnation, p.state.launch == launch,
                  let ids = result["ids"] as? [String], ids.count <= 24 else { completion([]); return }
            completion(ids)
        }
    }

    func inboxStopWorkspace(_ p: Pane, _ fields: JSON) -> String? {
        guard p.inboxWake.connectedAt > 0, fields["mode"] as? String == "Stop",
              p.state.launch == fields["launch"] as? String, p.state.execution == .running,
              !p.state.activeTurn.isEmpty, p.state.pending.isEmpty, p.state.activeWorkers == 0,
              p.state.backgroundTasks == 0, p.session.pendingCompletionID == nil, p.review == nil,
              let workspace = layout.workspace(containing:p.key)?.key, inboxGrants[workspace]?.mode == .auto,
              let payload = fields["event"] as? JSON else { return nil }
        let stop = Observation(payload:payload,mode:"Stop")
        guard stop.child.isEmpty, stop.parentTurn.isEmpty, !stop.detached, !stop.error, !stop.cancelled else { return nil }
        return workspace
    }

    func tryAutoWake(_ p: Pane) {
        guard let notice = p.inboxWake.notice, inboxGrants[notice.workspace]?.mode == .auto,
              !p.inboxWake.checking, p.state.idleWithoutWorkers, p.inboxWake.connectedAt > 0,
              mono() >= p.inboxWake.lastAttempt + 10_000_000_000,
              nowMs() >= p.state.changedAt + 1_500 else { return }
        wakeIdlePane(p, manual:false)
    }

    func wakeIdlePane(_ p: Pane, manual: Bool) {
        let initial = p.state
        guard let notice = p.inboxWake.notice, notice.incarnation == initial.incarnation,
              p.inboxWake.connectedAt > 0, !p.inboxWake.checking else { return }
        let untouched = initial.lastHuman <= max(p.inboxWake.connectedAt, p.session.lastTurnStartStamp)
        func eligible() -> Bool {
            !stopping && panes[p.key] === p && !p.closed && !p.view.hasMarkedText() &&
            (manual ? mode == "terminal" && visible.contains(p.key) : inboxGrants[notice.workspace]?.mode == .auto && untouched) &&
            p.inboxWake.notice == notice && inboxGrants[notice.workspace]?.policy == notice.policy &&
            supervisor.phase == .ready && notice.expires > nowMs() && p.state.launch == initial.launch &&
            p.state.revision == initial.revision && p.state.inputRev == initial.inputRev &&
            p.state.idleWithoutWorkers && p.state.activeTurn.isEmpty && p.review == nil &&
            p.session.pendingCompletionID == nil && p.session.gate.current == nil && p.remote == nil &&
            mono() >= initial.lastHuman + 1_500_000_000 && p.activeOwner
        }
        func finish(_ message: String? = nil) {
            guard panes[p.key] === p, p.state.launch == initial.launch else { return }
            p.inboxWake.endCheck()
            schedule(pane:p.key)
            if let message, manual || !p.inboxWake.hasNewWork { inform(message) }
        }
        guard eligible(), p.inboxWake.beginCheck(at:mono()) else {
            if manual { inform("Wait for an idle agent with no approvals or edits in progress.") }
            return
        }
        guard p.view.inboxEditorMatches(agent:initial.adapter, staged:false, untouched:untouched) else {
            finish("Couldn’t verify an empty agent prompt. Return to the live input line and try again.")
            return
        }
        schedule(pane:p.key)
        checkPendingInbox(p, workspace:notice.workspace) { ids in
            guard ids == notice.tasks, eligible() else { finish("The inbox or pane changed. Nothing was sent."); return }
            guard p.view.inboxEditorMatches(agent:initial.adapter, staged:false, untouched:untouched) else {
                finish("Couldn’t verify an empty agent prompt. Return to the live input line and try again.")
                return
            }
            guard p.inboxWake.take(ids,manual:manual) else { finish(); return }
            p.view.pasteText(InboxWake.prompt)
            // Recheck the exact echo and the grant before pressing Return.
            // Never clear or submit a draft if the user intervened.
            func submitWhenVisible(_ attempts: Int) {
                guard eligible() else { finish("Pane changed. The inbox prompt was left unsubmitted."); return }
                guard p.view.inboxEditorMatches(agent:initial.adapter, staged:true, untouched:untouched) else {
                    if attempts == 0 { finish("Couldn’t verify the inbox prompt. Nothing was submitted."); return }
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.08) { submitWhenVisible(attempts - 1) }
                    return
                }
                self.checkPendingInbox(p, workspace:notice.workspace) { pending in
                    guard ids == pending, eligible(),
                          p.view.inboxEditorMatches(agent:initial.adapter, staged:true, untouched:untouched)
                    else { finish("Inbox changed. The prompt was left unsubmitted."); return }
                    p.session.human()
                    p.view.sendKey(code:36, action:GHOSTTY_ACTION_PRESS, unshifted:13, text:"\r")
                    p.view.sendKey(code:36, action:GHOSTTY_ACTION_RELEASE, unshifted:13)
                    finish()
                }
            }
            DispatchQueue.main.asyncAfter(deadline:.now()+0.08) { submitWhenVisible(5) }
        }
    }
}
