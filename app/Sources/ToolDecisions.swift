import AppKit

extension Desktop {
    func valid(_ review:ToolReview,_ pane:Pane) -> Bool {
        pane.activeOwner && review.caller.matches(Probe.origin(review.caller.pid)) &&
          review.valid(pane.state,policy:toolGrants[review.workspace] ?? "",foreground:pane.view.foreground,at:mono())
    }
    func reviews(_ workspace:String,includeArguments:Bool) -> [JSON] {
        guard let w=layout.spaces.first(where:{$0.key==workspace}), toolGrants[workspace] != nil else { return [] }
        return w.tree.all.compactMap { key in
            guard let p=panes[key], let review=p.review, review.decision==nil, valid(review,p) else {return nil}
            guard review.workspace == workspace else { return nil }
            var item = review.display(includeArguments:includeArguments)
            item["workspace"] = workspace
            return item
        }
    }
    func showReview(_ p:Pane,_ fields:JSON) {
        guard var review=p.review, review.key==fields["review"] as? String,
              layout.spaces.contains(where:{ $0.key==review.workspace && $0.tree.all.contains(p.key) }),
              mode == "chief" ? (chiefScope.isEmpty || chiefScope==review.workspace) : review.workspace==current.key,
              review.decision==nil, valid(review,p) else { inform("This review has expired.");return }
        let alert=NSAlert()
        alert.messageText="Allow \(p.state.adapter.rawValue) to use \(review.title) once?"
        alert.informativeText="In “\(clean(p.name,limit:50))” · \(clean(p.directory,limit:160))\nReview every argument. Choosing In Terminal leaves the decision to your CLI."
        let scroll=NSScrollView(frame:NSRect(x:0,y:0,width:510,height:230))
        scroll.hasVerticalScroller=true
        let text=NSTextView(frame:NSRect(origin:.zero,size:scroll.contentSize))
        text.font=NSFont.monospacedSystemFont(ofSize:12,weight:.regular)
        text.isEditable=false
        text.isRichText=false
        text.isVerticallyResizable=true
        text.textContainerInset=NSSize(width:9,height:7)
        text.string=review.arguments
        scroll.documentView=text
        alert.accessoryView=scroll
        alert.addButton(withTitle:"In Terminal")
        alert.addButton(withTitle:"Deny")
        alert.addButton(withTitle:"Allow Once")
        let answer=alert.runModal()
        var reply=fields
        reply["choice"]=answer == .alertThirdButtonReturn ? "allow" : answer == .alertSecondButtonReturn ? "deny" : "local"
        do {
            guard let live=p.review,live.key==review.key else {throw LocalRejection("stale_approval")}
            review=live
            try respond(p,reply)
            if reply["choice"] as? String=="local" {reveal(p.key)}
        } catch {inform("No decision sent. This review changed or was already answered.")}
    }

    func respond(_ p:Pane,_ fields:JSON) throws {
        guard var r=p.review,panes[p.key]===p,valid(r,p) else {throw LocalRejection("stale_approval")}
        try r.decide(fields,state:p.state,policy:toolGrants[r.workspace] ?? "",foreground:p.view.foreground,at:mono())
        p.review=r
        changed("review",p.key)
    }
    func hook(_ p:Pane,_ fields:JSON,pid:pid_t, continueInbox:Bool = false) throws -> JSON {
        let modeName = fields["mode"] as? String ?? ""
        let reduced = fields["event"] as? JSON ?? [:]
        let rawKeys = fields["rawKeys"] as? [String] ?? []
        let agent = p.state.adapter
        let beforeStrip = p.state.strip, beforeExec = p.state.execution
        let beforePending = Array(p.state.pending.keys)
        let now = nowMs()
        guard p.activeOwner else {
            hookTracer.record(HookTracer.entry(
                timestamp: now, surface: p.key, agent: agent, mode: modeName, rawKeys: rawKeys, reduced: reduced,
                beforeStrip: beforeStrip, beforeExec: beforeExec, beforePending: beforePending,
                afterStrip: beforeStrip, afterExec: beforeExec, afterPending: beforePending,
                modified: false, error: "owner_changed"
            ))
            throw LocalRejection("owner_changed")
        }
        let before = p.session.unsupportedCallbacks
        let beforeAttention = p.state.attention
        let previous = p.session.pendingCompletionID
        let toolName = reduced["tool_name"] as? String ?? ""
        let willReview = modeName == "PermissionRequest" && fields["preview"] is String &&
            ToolReview.reviewableTools.contains(toolName) &&
            p.state.pending.isEmpty &&
            layout.spaces.contains { toolGrants[$0.key] != nil && $0.tree.all.contains(p.key) }
        let modified: Bool
        do {
            var accepted = fields
            if continueInbox {
                var event = reduced
                event["fullyIdle"] = false
                accepted["event"] = event
            }
            modified = try p.session.observe(accepted,at:now,deferCompletion:true,reviewPermission:willReview)
        } catch let e as LocalRejection {
            hookTracer.record(HookTracer.entry(
                timestamp: now, surface: p.key, agent: agent, mode: modeName, rawKeys: rawKeys, reduced: reduced,
                beforeStrip: beforeStrip, beforeExec: beforeExec, beforePending: beforePending,
                afterStrip: p.state.strip, afterExec: p.state.execution, afterPending: Array(p.state.pending.keys),
                modified: false, error: e.code
            ))
            throw e
        }
        hookTracer.record(HookTracer.entry(
            timestamp: now, surface: p.key, agent: agent, mode: modeName, rawKeys: rawKeys, reduced: reduced,
            beforeStrip: beforeStrip, beforeExec: beforeExec, beforePending: beforePending,
            afterStrip: p.state.strip, afterExec: p.state.execution, afterPending: Array(p.state.pending.keys),
            modified: modified
        ))
        if let id = p.session.pendingCompletionID, previous != id {
            let launch = p.state.launch, incarnation = p.state.incarnation
            DispatchQueue.main.asyncAfter(deadline:.now()+0.75) { [weak self, weak p] in
                guard let self, let p, !self.stopping, self.panes[p.key] === p, !p.closed,
                      p.state.launch == launch, p.state.incarnation == incarnation,
                      p.session.pendingCompletionID == id else { return }
                guard p.activeOwner else {
                    p.session.suspend()
                    self.changed("suspend",p.key)
                    return
                }
                guard p.session.settleCompletion(id,at:nowMs()) else { return }
                self.changed("observation",p.key,freshAttention:true)
            }
        }
        if before != p.session.unsupportedCallbacks && mode == "settings" { schedule() }
        if let ft = p.focusedTurn, !p.session.turns.contains(where: { $0.index == ft }) {
            p.focusedTurn = nil
        }
        var reply: JSON = [:]
        if modeName == "SessionStart", p.inboxWake.connectedAt > 0,
           let workspace = layout.workspace(containing:p.key)?.key, inboxGrants[workspace] != nil {
            reply["inboxAvailable"] = true
        }
        guard modified else {return reply}
        changed("observation",p.key,freshAttention:p.state.attention != beforeAttention)
        if let stampStr = fields["stamp"] as? String,
           let stamp = UInt64(stampStr), stamp > 0,
           p.session.lastAcceptedTurnStamp == stamp {
            if continueInbox { return ["continueInbox":true] }
            reply["turnAccepted"] = true
            reply["turnEpoch"] = String(p.session.conversationEpoch)
            reply["turnConversation"] = p.state.conversation
            reply["turnIncarnation"] = String(p.state.incarnation)
            reply["turnStamp"] = stampStr
        }
        if fields["briefAvailable"] as? Bool == true, modeName == "Stop" || modeName == "AfterAgent",
           let stamp = UInt64(fields["stamp"] as? String ?? ""),
           let workspace = layout.workspace(containing:p.key)?.key,
           briefCapture.enabled(workspace), p.activeOwner,
           let nonce = briefCapture.offer(workspace:workspace,surface:p.key,state:p.state,
                                          event:Observation(payload:reduced,mode:modeName),
                                          stamp:stamp,caller:Probe.origin(pid)) {
            reply["briefNonce"] = nonce
            return reply
        }
        guard fields["mode"] as? String=="PermissionRequest", let arguments=fields["preview"] as? String,
              let payload=fields["event"] as? JSON, let tool=payload["tool_name"] as? String,
              let w=layout.workspace(containing:p.key), let policy=toolGrants[w.key],
              let pending=ToolReview(pane:p.key,workspace:w.key,policy:policy,caller:Probe.origin(pid),state:p.state,
                                     epoch:journal.epoch,foreground:p.view.foreground,title:tool,arguments:arguments,now:mono())
        else {
            if willReview && agent == .codex && p.state.pending["root/"] != nil {
                p.session.resolved("root/", at: now)
                changed("observation", p.key)
            }
            return reply
        }
        p.review=pending
        changed("review",p.key)
        reply["waiting"] = pending.key
        return reply
    }
    // Separate local RPC. Reply content is never forwarded to the controller,
    // hook diagnostics or an activity event.
    func briefResult(_ p:Pane,_ fields:JSON,pid:pid_t) throws -> JSON {
        guard panes[p.key] === p, !p.closed, p.activeOwner,
              fields["launch"] as? String == p.state.launch,
              let workspace = layout.workspace(containing:p.key)?.key,
              let nonce = fields["nonce"] as? String, let text = fields["text"] as? String,
              briefCapture.receive(workspace:workspace,surface:p.key,state:p.state,
                                   nonce:nonce,text:text,caller:Probe.origin(pid)) else {
            throw LocalRejection("stale_brief")
        }
        if briefCapture.reconcile(surface:p.key,state:p.state,at:nowMs(),workspace:workspace) { schedule() }
        return ["accepted":true]
    }
    func turnPrompt(_ p:Pane,_ fields:JSON,pid:pid_t) throws -> JSON {
        guard panes[p.key] === p, !p.closed, p.activeOwner,
              fields["launch"] as? String == p.state.launch,
              fields["incarnation"] as? String == String(p.state.incarnation),
              fields["epoch"] as? String == String(p.session.conversationEpoch),
              (fields["conversation"] as? String ?? "") == p.state.conversation,
              let stampStr = fields["stamp"] as? String,
              let stamp = UInt64(stampStr), stamp > 0,
              stamp >= p.session.lastTurnStartStamp,
              let prompt = fields["prompt"] as? String else {
            throw LocalRejection("stale_turn")
        }
        let substantive = fields["substantive"] as? Bool ?? true
        let backfill = fields["backfill"] as? Bool ?? false
        let before = p.session.turns
        if backfill {
            p.session.backfillPromptIfMissing(prompt, substantive: substantive, at: nowMs())
        } else {
            p.session.recordPrompt(prompt, substantive: substantive, at: nowMs())
            p.focusedTurn = nil
        }
        if p.session.turns != before {
            changed("turnPrompt", p.key)
        }
        return ["accepted":true]
    }
    func turnSummary(_ p:Pane,_ fields:JSON,pid:pid_t) throws -> JSON {
        guard panes[p.key] === p, !p.closed, p.activeOwner,
              fields["launch"] as? String == p.state.launch else {
            throw LocalRejection("stale_launch")
        }
        let fallback = fields["fallback"] as? String ?? ""
        if !fallback.isEmpty {
            p.session.applyFallbackSummary(fallback)
            changed("observation", p.key)
        }
        guard p.key != chiefKey,
              let reply = fields["reply"] as? String, !reply.isEmpty,
              let workspaceKey = layout.workspace(containing:p.key)?.key,
              let target = summaryTarget() else {
            return ["accepted":true]
        }
        let launch = p.state.launch
        let conversation = (fields["conversation"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? p.state.conversation
        let dedupe = fields["dedupe"] as? String ?? ""
        let memorySeq: Int?
        if let s = fields["seq"] as? Int { memorySeq = s }
        else if let n = fields["seq"] as? NSNumber { memorySeq = n.intValue }
        else { memorySeq = nil }
        let currentTitle = !p.session.aiTitle.isEmpty ? p.session.aiTitle : (!p.session.title.isEmpty ? p.session.title : p.title)
        p.summaryTicket &+= 1
        let summaryTicket = p.summaryTicket
        let job = TurnSummaryJob(
            paneKey: p.key,
            workspaceKey: workspaceKey,
            launch: launch,
            conversation: conversation,
            currentTitle: currentTitle,
            previousBrief: p.session.latestBrief,
            prompt: p.session.lastPrompt,
            reply: reply,
            dedupe: dedupe,
            memorySeq: memorySeq,
            preferredProvider: target,
            preferredModel: layout.model(for:target)
        )
        summarizer.enqueue(job, profile: profile, revision: supervisor.revision) { [weak self] out in
            guard let self, !self.stopping else { return }
            guard let out else {
                self.drainMemoryRollups(workspaceKey: job.workspaceKey)
                return
            }
            if let pane = self.panes[job.paneKey], !pane.closed,
               pane.state.launch == job.launch,
               pane.summaryTicket == summaryTicket,
               (job.conversation.isEmpty || pane.state.conversation.isEmpty || pane.state.conversation == job.conversation) {
                pane.session.applyAISummary(title: out.title, topicShifted: out.topicShifted, summary: out.summary, brief: out.brief)
                self.changed("observation", job.paneKey)
            }
            // Refine or drop the provisional ChiefMem leaf even if the pane closed or
            // switched conversations while the background worker was running, as long
            // as the workspace itself is still open.
            if let seq = job.memorySeq, !job.dedupe.isEmpty,
               self.layout.spaces.contains(where: { $0.key == job.workspaceKey }) {
                var req: JSON = [
                    "type": "desktop",
                    "workspace": job.workspaceKey,
                    "action": "memoryRefine",
                    "cut": String(self.journal.seq),
                    "seq": seq,
                    "target": job.paneKey,
                    "digest": job.dedupe,
                    "text": out.memory
                ]
                if out.memory.isEmpty {
                    req["drop"] = true
                }
                self.supervisor.call(req) { [weak self] _ in
                    self?.drainMemoryRollups(workspaceKey: job.workspaceKey)
                }
            } else {
                self.drainMemoryRollups(workspaceKey: job.workspaceKey)
            }
        }
        return ["accepted":true]
    }

    func summaryTarget() -> String? {
        guard layout.resolvedSummaryProvider != "off",
              ProcessInfo.processInfo.environment["GEJU_SUMMARY_DISABLE"] != "1" else { return nil }
        let available = summarizer.availableProviders(profile:profile)
        guard let target = layout.summaryTarget(available:available), available.contains(target) else { return nil }
        if layout.summaryModel != nil { layout.migrateSummaryModel(available:available) }
        return target
    }

    func drainMemoryRollups(workspaceKey: String, remaining: Int = 12) {
        guard !stopping, remaining > 0,
              layout.resolvedSummaryProvider != "off",
              layout.spaces.contains(where: { $0.key == workspaceKey }),
              summarizer.beginRollupDrain(workspaceKey: workspaceKey) else { return }
        stepMemoryRollup(workspaceKey: workspaceKey, remaining: remaining, skipped: [], prefetched: nil)
    }

    private func finishMemoryRollupDrain(workspaceKey: String) {
        let rescan = summarizer.endRollupDrain(workspaceKey: workspaceKey)
        if rescan {
            drainMemoryRollups(workspaceKey: workspaceKey)
        }
    }

    private func stepMemoryRollup(workspaceKey: String, remaining: Int, skipped: Set<String>, prefetched: JSON?) {
        guard !stopping, remaining > 0,
              layout.resolvedSummaryProvider != "off",
              layout.spaces.contains(where: { $0.key == workspaceKey }) else {
            finishMemoryRollupDrain(workspaceKey: workspaceKey)
            return
        }
        let handleRollup: (JSON?) -> Void = { [weak self] rollup in
            guard let self, !self.stopping,
                  let rollup,
                  let level = (rollup["level"] as? Int) ?? (rollup["level"] as? NSNumber)?.intValue,
                  let lo = (rollup["lo"] as? Int) ?? (rollup["lo"] as? NSNumber)?.intValue,
                  let hi = (rollup["hi"] as? Int) ?? (rollup["hi"] as? NSNumber)?.intValue,
                  let subtreeRev = rollup["subtreeRev"] as? String, !subtreeRev.isEmpty,
                  let left = rollup["left"] as? String, !left.isEmpty,
                  let right = rollup["right"] as? String, !right.isEmpty else {
                self?.finishMemoryRollupDrain(workspaceKey: workspaceKey)
                return
            }
            let attemptKey = "\(level):\(lo):\(subtreeRev)"
            if skipped.contains(attemptKey) {
                self.finishMemoryRollupDrain(workspaceKey: workspaceKey)
                return
            }
            guard let target = self.summaryTarget() else {
                self.finishMemoryRollupDrain(workspaceKey:workspaceKey)
                return
            }
            let job = MemoryRollupJob(
                workspaceKey: workspaceKey,
                level: level,
                lo: lo,
                hi: hi,
                subtreeRev: subtreeRev,
                left: left,
                right: right,
                preferredProvider: target,
                preferredModel: self.layout.model(for:target)
            )
            self.summarizer.enqueueRollup(job, profile: self.profile, revision: self.supervisor.revision) { [weak self] out in
                guard let self, !self.stopping else { return }
                guard let out, !out.summary.isEmpty else {
                    let nextSkipped = skipped.union([attemptKey])
                    if nextSkipped.count < 8 && remaining > 1 {
                        self.stepMemoryRollup(workspaceKey: workspaceKey, remaining: remaining - 1, skipped: nextSkipped, prefetched: nil)
                    } else {
                        self.finishMemoryRollupDrain(workspaceKey: workspaceKey)
                    }
                    return
                }
                let enrichReq: JSON = [
                    "type": "desktop",
                    "workspace": workspaceKey,
                    "action": "memoryAutoEnrich",
                    "cut": String(self.journal.seq),
                    "level": level,
                    "lo": lo,
                    "revision": subtreeRev,
                    "text": out.summary
                ]
                self.supervisor.call(enrichReq) { [weak self] result in
                    guard let self, !self.stopping else { return }
                    let enriched = result["enriched"] as? Bool == true
                    let stale = result["stale"] as? Bool == true
                    guard enriched || stale else {
                        let nextSkipped = skipped.union([attemptKey])
                        if nextSkipped.count < 8 && remaining > 1 {
                            self.stepMemoryRollup(workspaceKey: workspaceKey, remaining: remaining - 1, skipped: nextSkipped, prefetched: nil)
                        } else {
                            self.finishMemoryRollupDrain(workspaceKey: workspaceKey)
                        }
                        return
                    }
                    if let next = result["next"] as? JSON {
                        self.stepMemoryRollup(workspaceKey: workspaceKey, remaining: remaining - 1, skipped: skipped, prefetched: next)
                    } else {
                        self.finishMemoryRollupDrain(workspaceKey: workspaceKey)
                    }
                }
            }
        }

        if let prefetched {
            if let level = (prefetched["level"] as? Int) ?? (prefetched["level"] as? NSNumber)?.intValue,
               let lo = (prefetched["lo"] as? Int) ?? (prefetched["lo"] as? NSNumber)?.intValue,
               let subtreeRev = prefetched["subtreeRev"] as? String,
               skipped.contains("\(level):\(lo):\(subtreeRev)") {
                // Request the next non-skipped candidate from core instead of halting on a skipped prefetch.
            } else {
                handleRollup(prefetched)
                return
            }
        }
        var req: JSON = [
            "type": "desktop",
            "workspace": workspaceKey,
            "action": "memoryNextRollup",
            "cut": String(journal.seq)
        ]
        if !skipped.isEmpty { req["skip"] = Array(skipped) }
        supervisor.call(req) { [weak self] result in
            guard let self, !self.stopping, result["ok"] as? Bool == true else {
                self?.finishMemoryRollupDrain(workspaceKey: workspaceKey)
                return
            }
            handleRollup(result["rollup"] as? JSON)
        }
    }
    func collectDecision(_ p:Pane,_ fields:JSON,pid:pid_t) throws -> JSON {
        guard let r=p.review,r.key==fields["review"] as? String,r.caller.pid==pid,r.launch==fields["launch"] as? String,
              valid(r,p) else { throw LocalRejection("revoked") }
        guard let choice=r.decision else {return [:]}
        p.review=nil
        if choice != "local" || p.state.adapter == .codex { p.session.resolved(r.request,at:nowMs()) }
        changed("resolved",p.key)
        return ["choice":choice]
    }
}
