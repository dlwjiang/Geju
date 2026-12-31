import Foundation
import AppKit
import GhosttyKit

struct RemotePermit {
    let nonce:String
    let snapshot:GuardStamp
    let expires:UInt64
}

private final class ResponseBox:@unchecked Sendable {
    private let wait = DispatchSemaphore(value:0)
    private var result:Result<JSON,Error>?
    func complete(_ value:Result<JSON,Error>) {
        result = value
        wait.signal()
    }
    func read() throws -> JSON {
        guard wait.wait(timeout:.now()+1.85) == .success, let result else { throw LocalRejection("outcome_unknown") }
        return try result.get()
    }
}

extension Desktop {
    // LocalListener owns all framing, deadline and peer-credential checks.
    // A worker waits for the main queue, never the other way around.
    func handleSocket(_ body:JSON,pid:pid_t) throws -> JSON {
        guard body["v"] as? Int == 1, let op = body["op"] as? String else { throw LocalRejection("protocol") }
        let response = ResponseBox(), started = mono()
        DispatchQueue.main.async { [weak self] in
            do {
                guard let self, !self.stopping, mono()-started < 1_200_000_000 else { throw LocalRejection("busy") }
                if body["role"] as? String == "core" {
                    try self.supervisor.accept(body,pid:pid)
                    response.complete(.success(try self.coreRequest(op,body)))
                } else if op == "hook", body["checkInbox"] as? Bool == true,
                          let p = self.panes[body["surface"] as? String ?? ""],
                          let workspace = self.inboxStopWorkspace(p, body) {
                    // The controller rechecks the queue even if the desktop
                    // hasn't received a projection for a just-arrived task.
                    let revision = p.state.revision, input = p.state.inputRev
                    self.checkPendingInbox(p, workspace:workspace) { ids in
                        do {
                            guard !self.stopping, self.panes[p.key] === p, !p.closed else { throw LocalRejection("closed") }
                            let shouldContinue = p.state.revision == revision && p.state.inputRev == input &&
                                self.inboxStopWorkspace(p, body) == workspace && p.inboxWake.hasUnseen(ids)
                            let result = try self.hook(p,body,pid:pid,continueInbox:shouldContinue)
                            if result["continueInbox"] as? Bool == true { _ = p.inboxWake.take(ids) }
                            response.complete(.success(result))
                        } catch { response.complete(.failure(error)) }
                    }
                } else if op == "bus" {
                    try self.agentRequest(body,pid:pid) { result in
                        if let error = result["error"] as? String { response.complete(.failure(LocalRejection(error))) }
                        else { response.complete(.success(result)) }
                    }
                } else { response.complete(.success(try self.shellRequest(op,body,pid:pid))) }
            } catch { response.complete(.failure(error)) }
        }
        return try response.read()
    }

    private func agentRequest(_ data:JSON,pid:pid_t,reply:@escaping (JSON)->Void) throws {
        let mailboxMethods = ["peers","inbox","send","claim","reply","cancel"]
        let memoryMethods = ["memory_wake","memory_zoom","memory_recall","memory_note","memory_capture","memory_export"]
        let chiefOnlyMethods = ["fleet_status","fleet_memory","tail_pane","chief_stage_prompt"]
        guard let key = data["surface"] as? String, let p = panes[key], !p.closed,
              let name = data["method"] as? String, let args = data["args"] as? JSON else {
            throw LocalRejection("cooperation_disabled")
        }
        if key == chiefKey {
            try chiefSocketRequest(p, name:name, args:args, data:data, pid:pid, reply:reply)
            return
        }
        if chiefOnlyMethods.contains(name) { throw LocalRejection("chief_only") }
        guard let workspace = layout.workspace(containing:key) else {
            throw LocalRejection("cooperation_disabled")
        }
        let incarnation = p.state.incarnation

        // Scoped workspace memory (ChiefMem) is available to authenticated panes in
        // their own workspace without enabling the peer-to-peer agent mailbox.
        if memoryMethods.contains(name) {
            func stillInWorkspace(_ host:Desktop) -> Bool {
                host.layout.spaces.contains { $0.key == workspace.key && $0.tree.all.contains(key) }
            }
            if p.activeOwner, !p.state.stale, !p.state.launch.isEmpty,
               data["launch"] as? String == p.state.launch {
                if name == "memory_capture", p.session.notedThisTurn {
                    reply(["ok":true,"stored":false,"skipped":"noted_this_turn"])
                    return
                }
                let launchToken = p.state.launch
                supervisor.call(["type":"agent","workspace":workspace.key,"actor":key,"incarnation":String(incarnation),
                                 "method":name,"args":args,"cut":String(journal.seq)]) { [weak self] result in
                    guard let self, let pane = self.panes[key], pane.state.incarnation == incarnation,
                          stillInWorkspace(self), pane.activeOwner else { reply(["error":"revoked"]); return }
                    if name == "memory_note", result["ok"] as? Bool == true, result["error"] == nil {
                        if pane.state.launch == launchToken {
                            pane.session.markNotedThisTurn()
                        }
                        self.drainMemoryRollups(workspaceKey: workspace.key)
                    }
                    reply(result)
                }
                return
            }
            if name != "memory_capture", data["cap"] as? String == p.cap {
                let info = geju_peer(pid)
                guard info.birth != 0, let ttyName = p.view.tty, info.tty == geju_tty("/dev/"+ttyName) else {
                    throw LocalRejection("unauthorized")
                }
                supervisor.call(["type":"cli","workspace":workspace.key,"actor":key,"incarnation":String(incarnation),
                                 "method":name,"args":args,"cut":String(journal.seq)]) { [weak self] result in
                    guard let self, let pane = self.panes[key], pane.state.incarnation == incarnation,
                          stillInWorkspace(self) else { reply(["error":"revoked"]); return }
                    if name == "memory_note", result["ok"] as? Bool == true, result["error"] == nil {
                        self.drainMemoryRollups(workspaceKey: workspace.key)
                    }
                    reply(result)
                }
                return
            }
            throw LocalRejection("unauthorized")
        }

        guard mailboxMethods.contains(name), let policy = inboxGrants[workspace.key]?.policy else {
            throw LocalRejection("cooperation_disabled")
        }
        func stillGranted(_ host:Desktop) -> Bool {
            host.inboxGrants[workspace.key]?.policy == policy &&
            host.layout.spaces.contains { $0.key == workspace.key && $0.tree.all.contains(key) }
        }
        if p.activeOwner, !p.state.stale, !p.state.launch.isEmpty,
           data["launch"] as? String == p.state.launch {
            supervisor.call(["type":"agent","workspace":workspace.key,"actor":key,"incarnation":String(incarnation),
                             "method":name,"args":args,"cut":String(journal.seq),"policy":policy]) { [weak self] result in
                guard let self, let pane = self.panes[key], pane.state.incarnation == incarnation,
                      stillGranted(self), pane.activeOwner else { reply(["error":"revoked"]); return }
                reply(result)
            }
            return
        }
        throw LocalRejection("cooperation_disabled")
    }

    private func chiefSocketRequest(_ p:Pane,name:String,args:JSON,data:JSON,pid:pid_t,reply:@escaping (JSON)->Void) throws {
        let incarnation = p.state.incarnation
        let asAgent = p.activeOwner && !p.state.stale && !p.state.launch.isEmpty && data["launch"] as? String == p.state.launch
        let asShell:Bool = {
            guard data["cap"] as? String == p.cap else { return false }
            let info = geju_peer(pid)
            guard info.birth != 0, let ttyName = p.view.tty else { return false }
            return info.tty == geju_tty("/dev/"+ttyName)
        }()
        guard asAgent || asShell else { throw LocalRejection("unauthorized") }

        switch name {
        case "fleet_status":
            let spaces:[JSON] = layout.spaces.map { w in
                let wsPanes:[JSON] = layout.panesWithBeacons(in:w).compactMap { sid, beacon in
                    guard let pane = panes[sid] else { return nil }
                    var proj = pane.projection(alias:layout.names[sid],beacon:beacon,forCore:false)
                    proj["workspace"] = w.key
                    return proj
                }
                return ["id":w.key,"name":w.name,"home":w.home,"cooperate":inboxGrants[w.key] != nil,
                        "active":w.active,"panes":wsPanes]
            }
            reply(["guardrail":layout.resolvedChiefGuardrail,"stagedCount":chiefStaged.count,
                   "currentWorkspace":current.key,"workspaces":spaces])
        case "tail_pane":
            guard let targetKey = args["surface"] as? String, targetKey != chiefKey,
                  let targetPane = panes[targetKey], !targetPane.closed,
                  let workspace = layout.workspace(containing:targetKey) else {
                throw LocalRejection("unknown_surface")
            }
            let rawRows = (args["rows"] as? Int) ?? Int(args["rows"] as? String ?? "") ?? 80
            let rows = min(250, max(1, rawRows))
            let time = mono()
            guard time >= targetPane.lastRemote + 40_000_000 else { throw LocalRejection("slow_down") }
            targetPane.lastRemote = time
            guard let (bytes, _) = targetPane.view.vtTail(rows:rows) else { throw LocalRejection("no_snapshot") }
            let rawText = String(decoding:bytes,as:UTF8.self)
            let stripped = Self.stripAnsiForChief(rawText,maxBytes:24_000)
            reply(["surface":targetKey,"workspace":workspace.key,"workspaceName":workspace.name,
                   "title":layout.names[targetKey] ?? targetPane.name,"rows":rows,"tainted":true,"text":stripped])
        case "chief_stage_prompt":
            guard let targetKey = args["surface"] as? String, targetKey != chiefKey,
                  let targetPane = panes[targetKey], !targetPane.closed,
                  let workspace = layout.workspace(containing:targetKey) else {
                throw LocalRejection("unknown_surface")
            }
            guard let rawText = args["text"] as? String, DraftGate.safe(rawText) else {
                throw LocalRejection("invalid_text")
            }
            let reason = clean(args["reason"] as? String ?? "",limit:200)
            let guardrail = layout.resolvedChiefGuardrail
            if guardrail == "observe" { throw LocalRejection("guardrail_observe_only") }
            if guardrail == "direct", targetPane.canReceiveDraft {
                targetPane.session.human()
                targetPane.view.pasteText(rawText)
                changed("chief_direct",targetKey)
                inform("Chief drafted a prompt in “\(clean(layout.names[targetKey] ?? targetPane.name,limit:48))” (unsubmitted).")
                reply(["staged":false,"delivered":true,"guardrail":"direct","surface":targetKey,"workspace":workspace.key])
                return
            }
            let now = nowMs()
            chiefStaged.removeAll { $0.expiresAt <= now }
            guard chiefStaged.count < 12 else { throw LocalRejection("review_queue_full") }
            let dispatch = ChiefStagedDispatch(
                id:id(), workspace:workspace.key, workspaceName:workspace.name,
                target:targetKey, targetName:clean(layout.names[targetKey] ?? targetPane.name,limit:72),
                incarnation:targetPane.state.incarnation, text:rawText, reason:reason,
                createdAt:now, expiresAt:now + 120_000
            )
            chiefStaged.append(dispatch)
            schedule()
            inform("Chief staged a prompt for “\(dispatch.targetName)”. Review in Command Deck.")
            reply(["staged":true,"id":dispatch.id,"guardrail":guardrail,"surface":targetKey,"workspace":workspace.key,
                   "note":guardrail == "direct" ? "Target pane was busy or prompt non-empty; staged for approval." : "Waiting for founder approval in Chief Command Deck."])
        case "fleet_memory","memory_wake","memory_zoom","memory_recall","memory_note","memory_export":
            let guardrail = layout.resolvedChiefGuardrail
            if name == "memory_note" && guardrail == "observe" {
                throw LocalRejection("guardrail_observe_only")
            }
            let requestedWorkspace = args["workspace"] as? String ?? ""
            supervisor.call(["type":"chief","workspace":requestedWorkspace,"actor":p.key,"incarnation":String(incarnation),
                             "guardrail":guardrail,"method":name,"args":args,"cut":String(journal.seq)]) { [weak self] result in
                guard let self, let pane = self.panes[p.key], pane.state.incarnation == incarnation,
                      (!asAgent || pane.activeOwner) else { reply(["error":"revoked"]); return }
                if name == "memory_note", result["ok"] as? Bool == true, result["error"] == nil,
                   let targetWorkspace = result["workspace"] as? String, !targetWorkspace.isEmpty {
                    self.drainMemoryRollups(workspaceKey: targetWorkspace)
                }
                reply(result)
            }
        default:
            throw LocalRejection("unsupported_method")
        }
    }

    static func stripAnsiForChief(_ raw:String, maxBytes:Int) -> String {
        // Strip CSI / OSC / single-char ESC sequences and unsafe control chars while preserving newlines & tabs.
        var out = ""
        out.reserveCapacity(min(raw.utf8.count, maxBytes))
        var i = raw.startIndex
        while i < raw.endIndex && out.utf8.count < maxBytes {
            let ch = raw[i]
            if ch == "\u{1b}" {
                let next = raw.index(after:i)
                if next < raw.endIndex {
                    let c = raw[next]
                    if c == "[" {
                        var j = raw.index(after:next)
                        while j < raw.endIndex {
                            let scalar = raw[j].unicodeScalars.first?.value ?? 0
                            j = raw.index(after:j)
                            if (0x40...0x7E).contains(scalar) { break }
                        }
                        i = j; continue
                    } else if c == "]" {
                        var j = raw.index(after:next)
                        while j < raw.endIndex {
                            if raw[j] == "\u{07}" { j = raw.index(after:j); break }
                            if raw[j] == "\u{1b}" {
                                let k = raw.index(after:j)
                                if k < raw.endIndex && raw[k] == "\\" { j = raw.index(after:k); break }
                            }
                            j = raw.index(after:j)
                        }
                        i = j; continue
                    } else {
                        i = raw.index(after:next); continue
                    }
                }
                i = next; continue
            }
            let scalar = ch.unicodeScalars.first?.value ?? 0
            if ch == "\n" || ch == "\t" || (scalar >= 0x20 && scalar != 0x7F && !(0x80...0x9F).contains(scalar)) {
                out.append(ch)
            }
            i = raw.index(after:i)
        }
        return out
    }

    private func shellRequest(_ op:String,_ data:JSON,pid:pid_t) throws -> JSON {
        guard let key = data["surface"] as? String, let p = panes[key], !p.closed else { throw LocalRejection("unknown_surface") }
        if op == "hook" {return try hook(p,data,pid:pid)}
        if op == "briefResult" { return try briefResult(p,data,pid:pid) }
        if op == "turnPrompt" { return try turnPrompt(p,data,pid:pid) }
        if op == "turnSummary" { return try turnSummary(p,data,pid:pid) }
        if op == "decision" {return try collectDecision(p,data,pid:pid)}
        let shell = data["cap"] as? String == p.cap
        if op == "status", shell || (!p.state.launch.isEmpty && data["launch"] as? String == p.state.launch) {
            return p.projection(alias:layout.names[key],beacon:layout.beacon(for:key),forCore:false)
        }
        let info = geju_peer(pid)
        let isShell = shell && info.birth != 0 && (p.view.tty.map { info.tty == geju_tty("/dev/" + $0) } ?? false)
        let isAgent = p.activeOwner && !p.state.stale && !p.state.launch.isEmpty && data["launch"] as? String == p.state.launch
        guard isShell || isAgent else {
            throw LocalRejection("unauthorized")
        }
        let callerCreator = SpawnCreator(surface: key, incarnation: p.state.incarnation)
        // Agent callers and any split pane spawned by an agent stay strictly
        // workspace-scoped so an agent cannot escalate to shell privileges via split.
        let isUnrestrictedShell = isShell && !p.agentSpawned
        switch op {
        case "notify":
            return try handleNotify(p, data: data)
        case "panes":
            return try handleListPanes(caller: p)
        case "split":
            return try handleSplit(caller: p, creator: callerCreator, data: data, unrestrictedShell: isUnrestrictedShell)
        case "focus":
            return try handleFocus(caller: p, creator: callerCreator, data: data, unrestrictedShell: isUnrestrictedShell)
        case "tmuxRename":
            return try handleTmuxRename(caller: p, creator: callerCreator, data: data, unrestrictedShell: isUnrestrictedShell)
        case "tmuxKill":
            return try handleTmuxKill(caller: p, creator: callerCreator, data: data, unrestrictedShell: isUnrestrictedShell)
        case "tmuxBootstrap":
            return try handleTmuxBootstrap(caller: p, creator: callerCreator, data: data)
        case "workspace":
            guard isUnrestrictedShell else { throw LocalRejection("unauthorized") }
            return try handleWorkspace(data: data)
        case "launch":
            guard isShell else { throw LocalRejection("unauthorized") }
            guard let agent = Agent(rawValue:data["agent"] as? String ?? ""), let token = data["token"] as? String,
                  info.group > 1, info.group == info.foreground, p.view.foreground == info.group else {
                throw LocalRejection("not_foreground")
            }
            let who = Origin(pid:pid,group:info.group,birth:info.birth)
            let launchNow = nowMs()
            try p.session.begin(agent,token:token,from:who,resume:data["resume"] as? String ?? "",directory:p.directory,at:launchNow)
            if let telem = data["telemetry"] as? JSON {
                _ = p.session.seedTelemetry(telem, at: launchNow)
            }
            p.remote = nil
            p.notice = ""
            changed("bind",key)
            let isChiefPane = key == chiefKey
            let cooperateHere = isChiefPane || layout.spaces.contains { inboxGrants[$0.key] != nil && $0.tree.all.contains(key) }
            if !isChiefPane, cooperateHere, data["inboxHooks"] as? Bool == true {
                p.inboxWake = InboxWake(connectedAt:mono())
            }
            let reviewHere = !isChiefPane && layout.spaces.contains { toolGrants[$0.key] != nil && $0.tree.all.contains(key) }
            return ["cooperate":cooperateHere,"chief":isChiefPane,"incarnation":String(p.state.incarnation),
                    "review":reviewHere,"claudeTeamsSplits":userConfig.claudeTeamsSplits]
        case "prompt":
            guard isShell else { throw LocalRejection("unauthorized") }
            guard let parent = data["parent"] as? Int32, parent == info.parent, parent > 1 else { throw LocalRejection("invalid_parent") }
            p.shell = parent
            if let owner = p.session.owner, !owner.matches(Probe.origin(owner.pid)) { reclaim(p) }
            if let path = data["directory"] as? String { directory(p,path) }
            return [:]
        default: throw LocalRejection("unsupported")
        }
    }

    private func allowWorkspaceSpawn(_ wsKey: String) -> Bool {
        let now = mono()
        let cutoff = now > 60_000_000_000 ? now - 60_000_000_000 : 0
        var times = (workspaceSpawnTimestamps[wsKey] ?? []).filter { $0 >= cutoff }
        guard times.count < 8 else {
            workspaceSpawnTimestamps[wsKey] = times
            return false
        }
        times.append(now)
        workspaceSpawnTimestamps[wsKey] = times
        return true
    }

    private func handleNotify(_ p: Pane, data: JSON) throws -> JSON {
        let kind = clean(data["kind"] as? String ?? "result", limit: 24).lowercased()
        let title = clean(data["title"] as? String ?? "", limit: 120)
        let message = clean(data["message"] as? String ?? "", limit: 200)
        if !title.isEmpty { p.title = title }
        if !message.isEmpty { p.notice = message }
        if let telem = data["telemetry"] as? JSON, !telem.isEmpty, p.state.adapter != .shell {
            _ = p.session.seedTelemetry(telem, at: nowMs())
        }
        switch kind {
        case "result", "done":
            p.session.note(.result)
        case "error", "fail", "failed":
            if p.notice.isEmpty { p.notice = "Command failed." }
            p.session.note(.result)
        case "input", "approve", "blocked":
            p.session.note(.input)
        case "info", "notice":
            p.session.note(.manual)
        case "working", "running":
            break
        default:
            p.session.note(.result)
        }
        changed("attention", p.key, freshAttention: true)
        if p.state.adapter == .shell {
            maybeNotify(p, allowShell: true)
        }
        return ["ok": true, "surface": p.key]
    }

    private func handleListPanes(caller: Pane) throws -> JSON {
        guard caller.key != chiefKey, let ws = layout.workspace(containing: caller.key) else {
            throw LocalRejection("unknown_workspace")
        }
        let rows: [JSON] = ws.tree.all.compactMap { sid in
            guard let pane = panes[sid], !pane.closed else { return nil }
            let grid = pane.view.grid
            return [
                "id": sid,
                "tmuxId": TmuxShim.formatPaneID(sid),
                "title": clean(layout.names[sid] ?? pane.name, limit: 72),
                "agent": pane.state.adapter.rawValue,
                "status": pane.state.strip.rawValue,
                "active": sid == ws.active,
                "cwd": pane.directory,
                "branch": pane.branch,
                "ports": pane.state.ports,
                "cols": grid.0,
                "rows": grid.1,
            ]
        }
        return [
            "workspace": ws.key,
            "workspaceName": ws.name.isEmpty ? URL(fileURLWithPath: ws.home).lastPathComponent : ws.name,
            "active": ws.active,
            "panes": rows,
        ]
    }

    private func handleSplit(caller: Pane, creator: SpawnCreator, data: JSON, unrestrictedShell: Bool) throws -> JSON {
        guard caller.key != chiefKey, let ws = layout.workspace(containing: caller.key) else {
            throw LocalRejection("unknown_workspace")
        }
        let source = data["source"] as? String ?? "cli"
        if source == "tmux" && !userConfig.claudeTeamsSplits {
            throw LocalRejection("tmux_splits_disabled")
        }
        guard allowWorkspaceSpawn(ws.key) else { throw LocalRejection("rate_limited") }
        let requestedTarget = TmuxShim.normalizePaneID(data["target"] as? String)
        let anchorKey: String
        if let requestedTarget, ws.tree.all.contains(requestedTarget), panes[requestedTarget] != nil {
            anchorKey = requestedTarget
        } else {
            anchorKey = caller.key
        }
        let rawAxis = (data["axis"] as? String ?? "x").lowercased()
        let axis = ["x", "y", "tab"].contains(rawAxis) ? rawAxis : "x"
        let anchorDir = panes[anchorKey]?.directory ?? caller.directory
        let dir: String = {
            if let requestedDir = data["directory"] as? String, Desktop.acceptable(requestedDir) {
                var isDir: ObjCBool = false
                if FileManager.default.fileExists(atPath: requestedDir, isDirectory: &isDir), isDir.boolValue {
                    return requestedDir
                }
            }
            return anchorDir
        }()
        let title = clean(data["title"] as? String ?? "", limit: 72)
        let launchAgent: Agent? = (data["agent"] as? String).flatMap { Agent(rawValue: $0) }.flatMap { $0 == .shell ? nil : $0 }
        let command: String?
        if let rawCmd = data["command"] as? String, !rawCmd.isEmpty {
            guard TmuxShim.isSafeStartupCommand(rawCmd) else { throw LocalRejection("invalid_command") }
            command = rawCmd
        } else {
            command = nil
        }
        let focus = (data["focus"] as? Bool) ?? (source != "tmux" && unrestrictedShell)
        let allowBootstrap = source == "tmux" && (data["bootstrap"] as? Bool == true) && userConfig.claudeTeamsSplits && launchAgent == nil && command == nil
        guard let newPane = createProgrammaticSplit(
            workspaceKey: ws.key,
            relativeTo: anchorKey,
            axis: axis,
            directory: dir,
            title: title,
            launch: launchAgent,
            command: command,
            focus: focus,
            creator: creator,
            agentSpawned: !unrestrictedShell,
            allowBootstrap: allowBootstrap
        ) else {
            throw LocalRejection("pane_limit_reached")
        }
        return [
            "id": newPane.key,
            "tmuxId": TmuxShim.formatPaneID(newPane.key),
            "workspace": ws.key,
            "workspaceName": ws.name.isEmpty ? URL(fileURLWithPath: ws.home).lastPathComponent : ws.name,
            "cwd": newPane.directory,
            "title": clean(layout.names[newPane.key] ?? newPane.name, limit: 72),
        ]
    }

    private func handleFocus(caller: Pane, creator: SpawnCreator, data: JSON, unrestrictedShell: Bool) throws -> JSON {
        guard caller.key != chiefKey, let ws = layout.workspace(containing: caller.key) else {
            throw LocalRejection("unknown_workspace")
        }
        guard let targetID = TmuxShim.normalizePaneID(data["target"] as? String),
              ws.tree.all.contains(targetID), let targetPane = panes[targetID], !targetPane.closed else {
            throw LocalRejection("unknown_surface")
        }
        if !unrestrictedShell && targetID != caller.key && targetPane.spawnedBy != creator {
            throw LocalRejection("unauthorized")
        }
        reveal(targetID, acknowledge: false)
        return ["ok": true, "id": targetID, "tmuxId": TmuxShim.formatPaneID(targetID)]
    }

    private func handleTmuxRename(caller: Pane, creator: SpawnCreator, data: JSON, unrestrictedShell: Bool) throws -> JSON {
        guard caller.key != chiefKey, let ws = layout.workspace(containing: caller.key) else {
            throw LocalRejection("unknown_workspace")
        }
        let targetID = TmuxShim.normalizePaneID(data["target"] as? String) ?? caller.key
        guard ws.tree.all.contains(targetID), let targetPane = panes[targetID], !targetPane.closed else {
            throw LocalRejection("unknown_surface")
        }
        if !unrestrictedShell && targetID != caller.key && targetPane.spawnedBy != creator {
            throw LocalRejection("unauthorized")
        }
        let rawTitle = clean(data["title"] as? String ?? "", limit: 72)
        layout.names[targetID] = rawTitle.isEmpty ? nil : rawTitle
        markLayout(focus: false, structural: false)
        return ["ok": true, "id": targetID]
    }

    private func handleTmuxKill(caller: Pane, creator: SpawnCreator, data: JSON, unrestrictedShell: Bool) throws -> JSON {
        guard caller.key != chiefKey, let ws = layout.workspace(containing: caller.key) else {
            throw LocalRejection("unknown_workspace")
        }
        guard let targetID = TmuxShim.normalizePaneID(data["target"] as? String),
              ws.tree.all.contains(targetID), let targetPane = panes[targetID], !targetPane.closed else {
            throw LocalRejection("unknown_surface")
        }
        if !unrestrictedShell {
            // Agents and agent-spawned panes may ONLY close split panes they themselves spawned.
            guard targetID != caller.key, targetPane.spawnedBy == creator else {
                throw LocalRejection("unauthorized")
            }
        }
        removePane(targetID)
        return ["ok": true, "id": targetID]
    }

    private func handleTmuxBootstrap(caller: Pane, creator: SpawnCreator, data: JSON) throws -> JSON {
        guard userConfig.claudeTeamsSplits else { throw LocalRejection("tmux_splits_disabled") }
        guard caller.key != chiefKey, let ws = layout.workspace(containing: caller.key) else {
            throw LocalRejection("unknown_workspace")
        }
        guard let targetID = TmuxShim.normalizePaneID(data["target"] as? String),
              targetID != caller.key,
              ws.tree.all.contains(targetID),
              let targetPane = panes[targetID], !targetPane.closed else {
            throw LocalRejection("pty_injection_denied")
        }
        // Strictly single-use, 10s, creator-bound bootstrap on a freshly spawned idle shell pane.
        guard let boot = targetPane.spawnBootstrap,
              !boot.used,
              mono() < boot.expiresAt,
              boot.creator == creator,
              targetPane.state.adapter == .shell,
              targetPane.session.owner == nil,
              targetPane.state.inputRev == boot.initialInputRev else {
            throw LocalRejection("pty_injection_denied")
        }
        // If the terminal already attached, require the login shell itself to be
        // idle at its prompt in the foreground — never inject into ssh/REPL/child procs.
        if targetPane.view.terminal != nil {
            guard targetPane.shell > 1, targetPane.view.foreground == targetPane.shell else {
                throw LocalRejection("pty_injection_denied")
            }
        }
        // Burn token immediately before validating text so it can never be probed or reused.
        targetPane.spawnBootstrap?.used = true
        guard let text = data["text"] as? String, TmuxShim.isSafeStartupCommand(text) else {
            throw LocalRejection("invalid_command")
        }
        let pressEnter = data["enter"] as? Bool ?? true
        pendingBootstrap.remove(targetID)
        if targetPane.view.terminal == nil {
            pendingStartCommand[targetID] = text
            attach(targetPane)
        } else {
            targetPane.view.pasteText(text)
            if pressEnter {
                targetPane.view.sendKey(code: 36, action: GHOSTTY_ACTION_PRESS, unshifted: 13, text: "\r")
                targetPane.view.sendKey(code: 36, action: GHOSTTY_ACTION_RELEASE, unshifted: 13)
            }
        }
        return ["ok": true, "id": targetID]
    }

    private func handleWorkspace(data: JSON) throws -> JSON {
        let sub = (data["sub"] as? String ?? "list").lowercased()
        switch sub {
        case "list":
            let rows: [JSON] = layout.spaces.enumerated().map { idx, w in
                [
                    "index": idx + 1,
                    "id": w.key,
                    "name": w.name.isEmpty ? URL(fileURLWithPath: w.home).lastPathComponent : w.name,
                    "home": w.home,
                    "current": idx == layout.current,
                    "panes": w.tree.all.count,
                ]
            }
            return ["current": current.key, "workspaces": rows]
        case "new":
            guard allowWorkspaceSpawn("_workspaces_") else { throw LocalRejection("rate_limited") }
            let dir: String = {
                if let raw = data["directory"] as? String, Desktop.acceptable(raw) {
                    var isDir: ObjCBool = false
                    if FileManager.default.fileExists(atPath: raw, isDirectory: &isDir), isDir.boolValue {
                        return raw
                    }
                }
                return defaultTerminalDirectory
            }()
            guard let newSurface = create("workspace", path: dir) else {
                throw LocalRejection("pane_limit_reached")
            }
            let rawName = clean(data["name"] as? String ?? "", limit: 64)
            if !rawName.isEmpty, let idx = layout.spaces.firstIndex(where: { $0.tree.all.contains(newSurface) }) {
                layout.spaces[idx].name = rawName
                markLayout(focus: false, structural: false)
            }
            let ws = layout.workspace(containing: newSurface) ?? current
            return [
                "id": ws.key,
                "surface": newSurface,
                "name": ws.name.isEmpty ? URL(fileURLWithPath: ws.home).lastPathComponent : ws.name,
                "home": ws.home,
            ]
        case "focus":
            let query = clean(data["target"] as? String ?? "", limit: 128)
            guard !query.isEmpty else { throw LocalRejection("invalid_target") }
            if let ws = layout.spaces.first(where: { $0.key == query }) {
                reveal(ws.active, acknowledge: false)
                return ["ok": true, "id": ws.key]
            }
            if let num = Int(query), (1...layout.spaces.count).contains(num) {
                let ws = layout.spaces[num - 1]
                reveal(ws.active, acknowledge: false)
                return ["ok": true, "id": ws.key]
            }
            if let ws = layout.spaces.first(where: {
                let display = $0.name.isEmpty ? URL(fileURLWithPath: $0.home).lastPathComponent : $0.name
                return display.caseInsensitiveCompare(query) == .orderedSame
            }) {
                reveal(ws.active, acknowledge: false)
                return ["ok": true, "id": ws.key]
            }
            throw LocalRejection("unknown_workspace")
        default:
            throw LocalRejection("unsupported")
        }
    }

    private func coreRequest(_ op:String,_ data:JSON) throws -> JSON {
        switch op {
        case "ready": return windowState(forCore:true)
        case "ping": return ["seq":String(journal.seq)]
        case "snapshot": return windowState(forCore:true)
        case "activity":
            guard let after=UInt64(data["after"] as? String ?? ""),
                  let through=UInt64(data["through"] as? String ?? "") else { throw LocalRejection("bad_range") }
            return try activity.page(after:after,through:through)
        case "replay":
            guard let after = UInt64(data["after"] as? String ?? ""),
                  let entries = journal.after(after,epoch:data["epoch"] as? String ?? "") else { return ["gap":true] }
            return ["seq":String(journal.seq),"events":entries,"gap":false]
        case "project":
            guard let value = data["body"] as? JSON else { throw LocalRejection("bad_board") }
            let applicable = data["current"] == nil || (data["current"] as? String == current.key &&
                data["chiefScope"] as? String == (mode == "chief" ? chiefScope : nil))
            if applicable {
                board = value
                updateInboxes(data["inboxes"] as? [JSON] ?? [])
            }
            if supervisor.phase == .starting {
                // The first projection proves SQLite opened and accepted the cut.
                supervisor.ready()
                if data["seq"] as? String != String(journal.seq) { supervisor.invalidate() }
                for space in layout.spaces {
                    drainMemoryRollups(workspaceKey: space.key)
                }
            }
            let wasRunning = relayRunning
            relayRunning = value["relayRunning"] as? Bool == true && !relayWorkspace.isEmpty
            if !applicable { supervisor.invalidate() }
            if !supportsPatches || mode != "terminal" || wasRunning != relayRunning { schedule() }
            return ["applied":applicable]
        case "reply": supervisor.reply(data); return [:]
        case "info":
            if let message = data["text"] as? String { inform(message) }
            return [:]
        case "sessions":
            guard !relayWorkspace.isEmpty, data["workspace"] as? String == relayWorkspace,
                  let rows=data["sessions"] as? [JSON],rows.count<=64 else { throw LocalRejection("not_shared") }
            supervisor.relay["sessions"]=rows
            return [:]
        case "reviews":
            guard relayControl, data["workspace"] as? String == relayWorkspace else { throw LocalRejection("not_shared") }
            return ["reviews":reviews(relayWorkspace,includeArguments:true)]
        case "review":
            guard relayControl else {throw LocalRejection("read_only")}
            let pane=try sharedPane(data)
            try respond(pane,data)
            return ["ok":true]
        case "screen","read","keys","text","ack":
            let p = try sharedPane(data)
            switch op {
            case "screen","read": return try readSurface(op,p,data)
            case "keys","text": return try operate(op,p,data)
            case "ack":
                guard relayControl, let seen = UInt64(data["attention"] as? String ?? "") else { throw LocalRejection("read_only") }
                acknowledge(p,seen); return [:]
            default: break
            }
        default: break
        }
        throw LocalRejection("unsupported")
    }

    private func sharedPane(_ data:JSON) throws -> Pane {
        guard !relayWorkspace.isEmpty, data["workspace"] as? String == relayWorkspace,
              let key = data["surface"] as? String, let p = panes[key],
              let w = layout.spaces.first(where:{$0.key == relayWorkspace}), w.tree.all.contains(key),
              data["incarnation"] as? String == String(p.state.incarnation) else { throw LocalRejection("not_shared") }
        return p
    }

    func stamp(_ p:Pane) -> GuardStamp {
        GuardStamp(epoch:journal.epoch,surface:p.key,incarnation:p.state.incarnation,revision:p.state.revision,
                   input:p.state.inputRev,foreground:p.view.foreground,agent:p.state.adapter,
                   controller:supervisor.generation,output:p.view.context.output.mark().offset)
    }

    private func readSurface(_ op:String,_ p:Pane,_ data:JSON) throws -> JSON {
        let ring = p.view.context.output
        if op == "read" {
            guard let cursor = UInt64(data["cursor"] as? String ?? "") else { throw LocalRejection("bad_cursor") }
            let credit = data["credit"] as? Int ?? 0
            let grid = p.view.grid
            if credit<=0 {
                let head=ring.mark().offset
                return ["gap":cursor>head,"cursor":String(min(cursor,head)),"head":String(head),
                        "cols":grid.0,"rows":grid.1,"_binary":Data()]
            }
            ring.renew()
            let chunk = ring.read(after:cursor,credit:credit)
            return ["gap":chunk.gap,"cursor":String(chunk.next),"head":String(chunk.head),
                    "cols":grid.0,"rows":grid.1,"_binary":chunk.bytes]
        }
        let time = mono()
        let limit = data["rows"] as? Int ?? 250
        let conditional = data["conditional"] as? Bool == true
        func scope() -> RelayScreens.Scope {
            let (cols,rows)=p.view.grid
            return RelayScreens.Scope(workspace:relayWorkspace,surface:p.key,incarnation:p.state.incarnation,
                                      controller:supervisor.generation,limit:limit,cols:cols,rows:rows)
        }
        let base = conditional ? relayScreens.base(scope(),request:data,at:time) : nil
        func eligible() -> Bool {
            relayControl && p.activeOwner && p.state.recent(at:nowMs()) &&
                p.state.pending.isEmpty && p.state.execution != .unknown
        }
        if let base, ring.mark().offset==base.cursor {
            let allowed=eligible()
            if !allowed { p.remote=nil }
            var answer=base.header
            answer["unchanged"]=true
            if !allowed && data["permit"] == nil { return answer }
            // Never infer a usable permit from matching bytes. Recheck the
            // original grant, output cut and all input authority revisions.
            if allowed, let ticket=p.remote, ticket.nonce==data["permit"] as? String,
               ticket.expires>time+10_000_000_000, ticket.snapshot.output==base.cursor, ticket.snapshot==stamp(p) {
                answer["permit"]=ticket.nonce
                return answer
            }
        }
        // Bound the cost of libghostty's atomic screen and sequence capture.
        guard time >= p.lastRemote+40_000_000 else { throw LocalRejection("slow_down") }
        p.lastRemote = time
        guard let (text,cut) = p.view.vtTail(rows:limit) else { throw LocalRejection("no_snapshot") }
        let current=scope()
        var answer:JSON
        if conditional {
            answer=try relayScreens.capture(current,text,cursor:cut,from:base,at:time)
        } else {
            answer=["cursor":String(cut),"cols":current.cols,"rows":current.rows,"_binary":text]
        }
        if eligible() {
            let snapshot = stamp(p)
            if snapshot.output == cut {
                if p.remote?.snapshot != snapshot || (p.remote?.expires ?? 0) <= time+10_000_000_000 {
                    p.remote = RemotePermit(nonce:id(),snapshot:snapshot,expires:time+20_000_000_000)
                }
                answer["permit"] = p.remote?.nonce
            }
        } else { p.remote=nil }
        return answer
    }
    private func operate(_ op:String,_ p:Pane,_ body:JSON) throws -> JSON {
        guard relayControl, let ticket = p.remote, body["permit"] as? String == ticket.nonce else { throw LocalRejection("read_only_or_stale") }
        p.remote = nil
        let t = mono()
        guard p.activeOwner, t < ticket.expires, p.state.pending.isEmpty, p.state.recent(at:nowMs()),
              p.state.execution != .unknown, t >= p.state.lastHuman+1_500_000_000,
              !p.view.hasMarkedText(), ticket.snapshot == stamp(p) else { throw LocalRejection("stale_snapshot") }
        if op == "text" {
            guard p.state.activeWorkers == 0, p.state.backgroundTasks==0, p.state.execution == .idle,
                  let value = body["text"] as? String, DraftGate.safe(value), p.view.hasEmptyPrompt,
                  !body.keys.contains("submit") else { throw LocalRejection("draft_unverified") }
            p.session.human()
            p.view.pasteText(value)
        } else {
            let allowed:[String:UInt16] = ["left":123,"right":124,"down":125,"up":126,"escape":53,"esc":53,"ctrl+c":8,"tab":48]
            let key = (body["key"] as? String ?? "").lowercased()
            guard let code = allowed[key], (p.state.idleWithoutWorkers || ["escape","esc","ctrl+c"].contains(key)) else {
                throw LocalRejection("local_key_required")
            }
            p.session.human()
            let modifiers:NSEvent.ModifierFlags = key=="ctrl+c" ? [.control] : []
            let base:UInt32 = key=="ctrl+c" ? 99 : 0
            p.view.sendKey(code:code,flags:modifiers,unshifted:base)
            p.view.sendKey(code:code,action:GHOSTTY_ACTION_RELEASE,flags:modifiers,unshifted:base)
        }
        changed("input",p.key)
        return ["accepted":true]
    }

    @discardableResult
    func stageDraft(_ key:String,text:String,stillValid:()->Bool = { true }) -> Bool {
        guard let p = panes[key], p.canReceiveDraft,
              let draft = p.session.gate.stage(text,for:stamp(p),at:mono()) else {
            inform("This agent isn’t ready for a draft. Copy the text or open its pane."); return false
        }
        let choice = confirm("Paste this draft into “\(clean(p.name,limit:48))”?","\(draft.text)\n\nThe text will stay unsubmitted. You’ll review it in the terminal.","Paste Draft")
        defer { if p.session.gate.current?.nonce == draft.nonce { p.session.gate.cancel() } }
        guard choice else { return false }
        guard stillValid(), panes[key] === p, p.canReceiveDraft,
              let value = p.session.gate.consume(draft.nonce,stamp:stamp(p),state:p.state,emptyDraft:p.view.hasEmptyPrompt,at:mono())
        else { inform("The draft or target changed. No text pasted."); return false }
        p.session.human()
        p.view.pasteText(value)
        reveal(key)
        return true
    }
}
