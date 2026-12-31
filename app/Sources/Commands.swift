import AppKit
import GhosttyKit

extension Desktop {
    func confirm(_ title:String,_ details:String,_ action:String) -> Bool {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = details
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:action)
        return alert.runModal() == .alertSecondButtonReturn
    }

    func ask(_ title:String, _ value:String, message:String = "", secret:Bool = false) -> String? {
        let prompt = NSAlert()
        prompt.messageText = title
        prompt.informativeText = message
        let rect = NSRect(x:0,y:0,width:340,height:26)
        let field = secret ? NSSecureTextField(frame:rect) : NSTextField(frame:rect)
        field.stringValue = value
        prompt.accessoryView = field
        prompt.addButton(withTitle:"Save")
        prompt.addButton(withTitle:"Cancel")
        prompt.window.initialFirstResponder = field
        guard prompt.runModal() == .alertFirstButtonReturn else { return nil }
        return field.stringValue
    }

    func groupHasAgent(_ key:String) -> Bool {
        guard let group = current.tree.group(containing:key) else { return false }
        return group.tabs.contains { panes[$0]?.state.adapter != .shell }
    }

    func splitAxis(for key:String) -> String {
        guard let frame = panes[key]?.view.frame, frame.width > 0, frame.height > 0 else { return "x" }
        return frame.width >= frame.height ? "x" : "y"
    }

    @discardableResult
    func create(_ type:String, path:String? = nil, launch:Agent? = nil, resume:String = "") -> String? {
        finishSplitAnimation()
        let parentKey = layout.active
        let effectiveType:String = (type == "tab" && ((launch != nil && launch != .shell) || groupHasAgent(parentKey)))
            ? splitAxis(for:parentKey)
            : type
        let parentRect:NSRect? = (mode == "terminal" && !zoomed && (effectiveType == "x" || effectiveType == "y") && panes[parentKey]?.view.isHidden == false)
            ? panes[parentKey]?.view.frame
            : nil
        let isBlankWorkspace = effectiveType == "workspace" && path == nil
        let directory = path ?? (isBlankWorkspace ? defaultTerminalDirectory : (configuredRootDirectory ?? focused?.directory ?? NSHomeDirectory()))
        let workspaceName = isBlankWorkspace ? "General" : ""
        guard let key = layout.add(effectiveType,directory:directory,name:workspaceName) else { inform("This layout has reached its pane limit."); return nil }
        if let launch { pendingStart[key] = (launch,resume) }
        mode = "terminal"
        zoomed = false
        searchVisible = false
        mount()
        probe()
        markLayout()
        if webReady { recordPendingSplit(type:effectiveType,parentKey:parentKey,parentRect:parentRect,childKey:key) }
        return key
    }

    @discardableResult
    func createProgrammaticSplit(
        workspaceKey: String,
        relativeTo anchorKey: String,
        axis: String,
        directory: String,
        title: String = "",
        launch: Agent? = nil,
        command: String? = nil,
        focus: Bool = false,
        creator: SpawnCreator? = nil,
        agentSpawned: Bool = false,
        allowBootstrap: Bool = false
    ) -> Pane? {
        guard let wsIdx = layout.spaces.firstIndex(where: { $0.key == workspaceKey }) else { return nil }
        guard layout.spaces[wsIdx].tree.all.count < 12, layout.all.count < Layout.limit else { return nil }
        let modeAxis = ["x", "y", "tab"].contains(axis) ? axis : "x"
        let effectiveFocus = focus && (wsIdx == layout.current) && mode == "terminal"
        let parentRect: NSRect? = (mode == "terminal" && !zoomed && wsIdx == layout.current && (modeAxis == "x" || modeAxis == "y") && panes[anchorKey]?.view.isHidden == false)
            ? panes[anchorKey]?.view.frame
            : nil
        guard let newKey = layout.addSplit(modeAxis, in: workspaceKey, relativeTo: anchorKey, directory: directory, focus: effectiveFocus) else {
            return nil
        }
        let cleanedTitle = clean(title, limit: 72)
        if !cleanedTitle.isEmpty { layout.names[newKey] = cleanedTitle }
        if let launch, launch != .shell {
            pendingStart[newKey] = (launch, "")
        } else if let command, !command.isEmpty {
            pendingStartCommand[newKey] = command
        }
        let willBootstrap = allowBootstrap && creator != nil && launch == nil && command == nil
        if willBootstrap {
            pendingBootstrap.insert(newKey)
        }
        if effectiveFocus {
            mode = "terminal"
            zoomed = false
            searchVisible = false
        }
        mount()
        guard let pane = panes[newKey] else {
            pendingBootstrap.remove(newKey)
            return nil
        }
        pane.spawnedBy = creator
        pane.agentSpawned = agentSpawned
        if willBootstrap, let creator {
            pane.spawnBootstrap = SpawnBootstrap(
                creator: creator,
                initialInputRev: pane.state.inputRev,
                expiresAt: mono() + 10_000_000_000,
                used: false
            )
            // Give the creator a brief window to deliver the startup command via
            // tmuxBootstrap before spawning an interactive shell (avoids pasting
            // into a .zshrc-launched foreground program like ssh or a REPL).
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self, weak pane] in
                guard let self else { return }
                self.pendingBootstrap.remove(newKey)
                guard !self.stopping, let pane, !pane.closed,
                      self.panes[newKey] === pane, pane.view.terminal == nil else { return }
                self.attach(pane)
            }
        } else if pane.view.terminal == nil && (pendingStart[newKey] != nil || pendingStartCommand[newKey] != nil) {
            // Attach immediately when a command or agent is queued so teammates start even in background workspaces.
            attach(pane)
        }
        probe()
        markLayout(focus: effectiveFocus, structural: true)
        if webReady && wsIdx == layout.current && mode == "terminal" {
            recordPendingSplit(type: modeAxis, parentKey: anchorKey, parentRect: parentRect, childKey: newKey)
        }
        return pane
    }

    func chooseDirectory() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.prompt = "Open Workspace"
        panel.beginSheetModal(for:window) { [weak self] response in
            if response == .OK, let path = panel.url?.path { self?.create("workspace",path:path) }
        }
    }

    func reveal(_ key:String,_ seen:UInt64? = nil, activity:UInt64? = nil, acknowledge shouldAck:Bool = true) {
        let old = layout.visible
        guard layout.select(key) else { return }
        let structural = mode != "terminal" || zoomed || old != layout.visible || searchVisible
        zoomed = false
        mode = "terminal"
        if shouldAck, let p = focused {
            acknowledge(p,seen ?? p.state.attention,activity:seen == nil ? p.state.activity : activity)
            notifications.clear(pane:p.key)
        }
        searchVisible = false
        markLayout(structural:structural)
    }

    func closePane(_ key:String) {
        guard let p = panes[key] else { return }
        let label = clean(layout.names[key] ?? p.name, limit:48)
        removePane(key)
        inform("Closed “\(label)” — ⌘Z to undo")
    }
    func closeWorkspaces(_ key:String,others:Bool) {
        let targets = layout.closable(key,others:others)
        guard !targets.isEmpty else { return }
        let keys = targets.flatMap { $0.tree.all }
        let action = others ? "Close Other Workspaces" : "Close Workspace"
        let count = keys.count == 1 ? "one terminal" : "\(keys.count) terminals"
        let message = "This will end \(count) and any commands running there." +
            (others ? " Pinned workspaces stay open." : "")
        guard confirm(action+"?",message,action),
              targets == layout.closable(key,others:others) else { return }
        if others { layout.select(key) }
        removePanes(keys)
    }

    func removePane(_ key:String) { removePanes([key]) }
    private func removePanes(_ keys:[String]) {
        let filtered = keys.filter { $0 != chiefKey }
        guard filtered.contains(where:{panes[$0] != nil}) else { return }
        let removedSet = Set(filtered)
        let survivingSpaces = Set(layout.spaces.filter { !$0.tree.all.allSatisfy { removedSet.contains($0) } }.map(\.key))
        finishSplitAnimation()
        for key in filtered {
            guard let p = panes.removeValue(forKey:key) else { continue }
            let workspaceSurvives = layout.workspace(containing:key).map { survivingSpaces.contains($0.key) } ?? false
            if let placement = layout.capturePlacement(for:key) {
                let alias = layout.names[key] ?? ""
                let rawLabel = !alias.isEmpty ? alias : p.name
                let label = clean(rawLabel, limit:72)
                let resume:ResumePoint? = {
                    if let b = p.session.bookmark, b.valid { return b }
                    if p.state.adapter != .shell {
                        let fallback = ResumePoint(agent:p.state.adapter, conversation:p.state.conversation, directory:p.directory)
                        if fallback.valid { return fallback }
                    }
                    return nil
                }()
                closedTerminals.append(ClosedTerminal(
                    placement:placement,
                    directory:p.directory,
                    alias:alias,
                    label:label.isEmpty ? "Terminal" : label,
                    beacon:layout.beacon(for:key),
                    agent:p.state.adapter,
                    resume:resume
                ))
                if closedTerminals.count > 20 { closedTerminals.removeFirst() }
            }
            pendingStart[key] = nil
            pendingStartCommand[key] = nil
            turnHistories[key] = nil
            scrollbackStore.remove(paneID:key)
            briefCapture.closed(key)
            summarizer.cancel(paneKey:key, profile:profile, revision:supervisor.revision, includeMemory: !workspaceSurvives)
            p.session.end(at:nowMs())
            layout.close(key,fallback:defaultTerminalDirectory)
            p.shutdown()
            changed("close",key)
        }
        history.prune(Set(filtered),active:(mode == "chief" && !chiefKey.isEmpty) ? chiefKey : layout.active)
        let remaining = Set(layout.spaces.map(\.key))
        if !chiefScope.isEmpty && !remaining.contains(chiefScope) { chiefScope = "" }
        if let pk = chiefPeek, removedSet.contains(pk.surface) || !remaining.contains(pk.workspace) { chiefPeek = nil }
        chiefStaged.removeAll { removedSet.contains($0.target) || !remaining.contains($0.workspace) }
        if !relayWorkspace.isEmpty && !remaining.contains(relayWorkspace) { stopRelay() }
        inboxGrants = inboxGrants.filter { remaining.contains($0.key) }
        disclosures.formIntersection(remaining)
        compositions = compositions.filter {remaining.contains($0.key)}
        memoryDrafts.retain(remaining)
        briefCapture.retain(remaining)
        summarizer.retainRollups(remaining, profile:profile, revision:supervisor.revision)
        briefings.retain(remaining)
        petOverlay.retainWorkspaces(remaining)
        toolGrants = toolGrants.filter { remaining.contains($0.key) }
        workspaceSpawnTimestamps = workspaceSpawnTimestamps.filter { remaining.contains($0.key) }
        zoomed = false
        mount()
        probe()
        markLayout()
    }

    func undoCloseTerminal() {
        guard let closed = closedTerminals.last else { return }
        guard layout.all.count < Layout.limit else {
            inform("This layout has reached its pane limit.")
            return
        }
        var isDir:ObjCBool = false
        let resolvedDir = (Self.acceptable(closed.directory) &&
            FileManager.default.fileExists(atPath:closed.directory,isDirectory:&isDir) &&
            isDir.boolValue) ? closed.directory : defaultTerminalDirectory

        var launchAgent:Agent? = nil
        var resumeConv = ""
        var launchDir = resolvedDir
        if closed.agent != .shell {
            if let point = closed.resume, point.valid {
                var pointIsDir:ObjCBool = false
                let dirOK = FileManager.default.fileExists(atPath:point.directory,isDirectory:&pointIsDir) && pointIsDir.boolValue
                let alreadyOpen = panes.values.contains {
                    $0.state.adapter == point.agent && $0.state.conversation == point.conversation
                }
                if dirOK && !alreadyOpen {
                    launchDir = point.directory
                    launchAgent = point.agent
                    resumeConv = point.conversation
                } else {
                    launchAgent = closed.agent
                }
            } else {
                launchAgent = closed.agent
            }
        }

        finishSplitAnimation()
        guard let newKey = layout.restoreClosed(closed, directory:launchDir) else {
            inform("Couldn’t restore the closed terminal.")
            return
        }
        closedTerminals.removeLast()

        if let launchAgent {
            pendingStart[newKey] = (launchAgent, resumeConv)
        } else if let bookmark = closed.resume, bookmark.valid {
            _ = layout.remember(bookmark, for:newKey)
        }

        mode = "terminal"
        zoomed = false
        searchVisible = false
        mount()
        probe()
        markLayout()

        let label = clean(closed.label, limit:48)
        if let launchAgent, !resumeConv.isEmpty {
            inform("Restored “\(label)” (resuming \(launchAgent.rawValue))")
        } else {
            inform("Restored “\(label)”")
        }
    }

    enum ResumeOutcome {
        case resumed
        case alreadyOpen(String)
        case missingDirectory
        case busyShell
        case notResumable
    }

    func isBusyShell(_ p:Pane) -> Bool {
        guard p.state.adapter == .shell, !p.closed else { return false }
        if !p.state.ports.isEmpty { return true }
        let fg = p.view.foreground
        return p.shell > 1 && fg > 1 && fg != p.shell
    }

    var hasResumablePanes:Bool {
        panes.values.contains { $0.key != chiefKey && $0.state.adapter == .shell && $0.session.bookmark?.valid == true }
    }

    func resumePaneInPlace(_ key:String, allowBusy:Bool = false, startedConversations:inout Set<String>) -> ResumeOutcome {
        guard key != chiefKey, let p = panes[key], p.state.adapter == .shell,
              let point = p.session.bookmark, point.valid else { return .notResumable }
        let convKey = "\(point.agent.rawValue):\(point.conversation)"
        if let other = panes.values.first(where: { $0.key != key && $0.state.adapter == point.agent && $0.state.conversation == point.conversation }) {
            p.session.clearBookmark()
            _ = layout.remember(nil,for:key)
            return .alreadyOpen(other.key)
        }
        if startedConversations.contains(convKey) {
            p.session.clearBookmark()
            _ = layout.remember(nil,for:key)
            return .alreadyOpen("")
        }
        var isDir:ObjCBool = false
        guard FileManager.default.fileExists(atPath:point.directory,isDirectory:&isDir), isDir.boolValue else {
            return .missingDirectory
        }
        if !allowBusy && isBusyShell(p) {
            return .busyShell
        }

        let oldFrame = p.view.frame
        let wasVisible = !p.view.isHidden
        let nextIncarnation = p.state.incarnation + 1

        pendingStart[key] = nil
        briefCapture.closed(key)
        summarizer.cancel(paneKey:key, profile:profile, revision:supervisor.revision)
        if chiefPeek?.surface == key { chiefPeek = nil }
        chiefStaged.removeAll { $0.target == key }

        panes.removeValue(forKey:key)
        p.shutdown()

        layout.directories[key] = point.directory
        _ = layout.remember(nil,for:key)
        startedConversations.insert(convKey)

        let replacement = makePane(key:key,directory:point.directory,restoring:nil,incarnation:nextIncarnation)
        if oldFrame.width >= 1 && oldFrame.height >= 1 {
            replacement.view.frame = oldFrame
        } else if let ws = layout.workspace(containing:key) {
            let b = stage.bounds
            let area = NSRect(x:4,y:36,width:max(320,b.width-8),height:max(200,b.height-40))
            if let fallback = PaneFrame.fallback(ws.tree,area).first(where: { $0.key == key }) {
                replacement.view.frame = fallback.rect
            }
        }
        panes[key] = replacement
        pendingStart[key] = (point.agent,point.conversation)
        attach(replacement)
        if wasVisible && mode == "terminal" && visible.contains(key) {
            replacement.view.show(true,dim:key != layout.active)
        }
        return .resumed
    }

    func resumeMany(_ keys:[String], scopeLabel:String = "") {
        var started = Set<String>()
        var resumed = 0, already = 0, busy = 0, missing = 0
        for key in keys {
            switch resumePaneInPlace(key,allowBusy:false,startedConversations:&started) {
            case .resumed: resumed += 1
            case .alreadyOpen: already += 1
            case .busyShell: busy += 1
            case .missingDirectory: missing += 1
            case .notResumable: break
            }
        }
        if resumed > 0 || already > 0 {
            probe()
            markLayout(focus:mode == "terminal",structural:true)
        }
        var notes:[String] = []
        if busy > 0 { notes.append("\(busy) busy \(busy == 1 ? "shell" : "shells") skipped") }
        if missing > 0 { notes.append("\(missing) missing \(missing == 1 ? "folder" : "folders")") }
        let suffix = notes.isEmpty ? "" : " (\(notes.joined(separator:", ")))"
        let place = scopeLabel.isEmpty ? "" : " in \(scopeLabel)"
        if resumed > 0 {
            let noun = resumed == 1 ? "session" : "sessions"
            inform("Resumed \(resumed) \(noun)\(place) in place\(suffix).")
        } else if !notes.isEmpty {
            inform("Couldn’t resume\(place): \(notes.joined(separator:", ")).")
        } else if already > 0 {
            inform("Saved \(already == 1 ? "session is" : "sessions are") already open.")
        }
    }

    func dismissBookmarks(_ keys:[String]) {
        var changedAny = false
        for key in keys {
            guard let p = panes[key], p.state.adapter == .shell, p.session.bookmark != nil else { continue }
            p.session.clearBookmark()
            _ = layout.remember(nil,for:key)
            changedAny = true
            dirtyPanes.insert(key)
        }
        guard changedAny else { return }
        persistence.write(layout)
        changed("bookmark")
    }

    func cycle(_ items:[String],_ dir:Int) {
        guard let i = items.firstIndex(of:layout.active) else { return }
        reveal(items[(i+items.count+dir)%items.count], acknowledge:false)
    }

    func perform(_ action:String,_ data:JSON = [:]) {
        guard !stopping else { return }
        if action != "missionControl" && missionControl.isOpen {
            missionControl.dismiss(restoreFocus:false)
        }
        if action != "turnOutline" && action != "expandPrompt" && turnPopover.isOpen {
            turnPopover.dismiss()
        }
        let key = data["target"] as? String ?? layout.active
        let text = data["text"] as? String ?? ""
        let target = panes[key]
        switch action {
        case "agentSetupOpen","agentSetupRefresh","agentSetupFinish","agentSetupSettings","agentSetupCopy":
            handleAgentSetup(action,text)
        case "briefEnable","briefRequest","briefCancel":
            handleBriefing(action,data)
        case "missionControl":
            missionControl.toggle(in:stage.bounds)
        case "workspace","tab","x","y":
            if action == "tab" && target != nil { layout.select(key) }
            create(action)
        case "open": chooseDirectory()
        case "openServer":
            guard let pane = target, mode == "terminal", visible.contains(key),
                  pane.state.adapter == .shell, pane.state.strip == .serving,
                  let ports = data["ports"] as? [Int], !ports.isEmpty,
                  ports == pane.state.ports.filter({ (1..<49152).contains($0) }) else { return }
            openServer(for:pane, ports:ports, anchor:data)
        case "revealInFinder":
            guard let p = target else { return }
            var isDir:ObjCBool = false
            guard FileManager.default.fileExists(atPath:p.directory,isDirectory:&isDir), isDir.boolValue else {
                inform("This folder is no longer available.")
                return
            }
            NSWorkspace.shared.open(URL(fileURLWithPath:p.directory,isDirectory:true))
        case "newAgent":
            guard let agent = Agent(rawValue:text), agent != .shell else { return }
            create("tab",launch:agent)
        case "resume":
            guard let p = target, p.state.adapter == .shell, let point = p.session.bookmark, point.valid else { return }
            let busy = isBusyShell(p)
            if busy {
                let label = clean(layout.names[key] ?? p.name,limit:48)
                let details = "A command is currently running in “\(label)”. Resuming \(point.agent.rawValue) will replace it in place without changing your layout."
                guard confirm("Replace active shell to resume \(point.agent.rawValue)?",details,"Resume in Place"),
                      panes[key] === p, p.state.adapter == .shell, p.session.bookmark == point else { return }
            }
            var started = Set<String>()
            switch resumePaneInPlace(key,allowBusy:busy,startedConversations:&started) {
            case .resumed:
                probe()
                markLayout(focus:mode == "terminal" && visible.contains(key),structural:true)
            case let .alreadyOpen(otherKey):
                persistence.write(layout)
                changed("bookmark",key)
                if !otherKey.isEmpty { reveal(otherKey) }
            case .missingDirectory:
                inform("The original folder is unavailable. Open it before resuming.")
            case .busyShell, .notResumable:
                break
            }
        case "resumeWorkspace":
            let spaceID = (data["target"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? current.key
            guard let ws = layout.spaces.first(where: { $0.key == spaceID }) else { return }
            let label = ws.name.isEmpty ? URL(fileURLWithPath:ws.home).lastPathComponent : ws.name
            resumeMany(ws.tree.all,scopeLabel:clean(label,limit:40))
        case "resumeAll":
            resumeMany(layout.spaces.flatMap(\.tree.all))
        case "dismissResume":
            let spaceID = data["target"] as? String ?? ""
            if spaceID.isEmpty {
                dismissBookmarks(layout.spaces.flatMap(\.tree.all))
            } else if let ws = layout.spaces.first(where: { $0.key == spaceID }) {
                dismissBookmarks(ws.tree.all)
            }
        case "close":
            if mode == "chief" && (data["target"] == nil || key == chiefKey) {
                if chiefFullManifold {
                    mode = "terminal"
                    searchVisible = false
                    markLayout(focus:true)
                } else if confirm("Restart Chief session?","Restarting Chief ends its current CLI process and opens a fresh \(layout.resolvedChiefCli) shell in ~.","Restart Chief") {
                    perform("chiefRestart")
                }
            } else {
                closePane(key)
            }
        case "closeWorkspace","closeOthers": closeWorkspaces(key,others:action == "closeOthers")
        case "back","forward":
            if let location = history.step(back:action == "back") {
                if !chiefKey.isEmpty && location == chiefKey { perform("openChief") }
                else { reveal(location, acknowledge:false) }
            }
        case "markUnread":
            guard let p = target, !p.state.unread else { return }
            p.session.note(.manual)
            changed("attention",p.key)
        case "paneMenu":
            let rawX = (data["x"] as? Double) ?? 0
            let rawY = (data["y"] as? Double) ?? 0
            guard rawX.isFinite, rawY.isFinite else { return }
            showPaneMenu(for: key, at: NSPoint(x: rawX, y: rawY))
        case "restore","undoClose":
            undoCloseTerminal()
        case "previous","next": cycle(current.tree.all,action == "next" ? 1 : -1)
        case "nextSplit": cycle(layout.visible,1)
        case "nextAttention":
            let all = layout.all
            let start = (all.firstIndex(of:layout.active) ?? 0)+1
            let ordered = Array(all.dropFirst(start))+Array(all.prefix(start))
            if let next = ordered.first(where:{panes[$0]?.state.unread == true}) ??
                ordered.first(where:{panes[$0]?.state.strip == .approve}) { reveal(next, acknowledge:false) }
            else { inform("You’re all caught up.") }
        case "select":
            if mode == "settings", !agentSetup.open, data["workspaceHeading"] as? Bool == true,
               let space = layout.workspace(containing:key) {
                selectSettingsWorkspace(space.key)
                return
            }
            let preserveUnread = data["preserveUnread"] as? Bool == true
            reveal(key,UInt64(data["attention"] as? String ?? ""),activity:UInt64(data["activity"] as? String ?? ""),acknowledge:!preserveUnread)
        case "ack":
            if let target { acknowledge(target,UInt64(data["attention"] as? String ?? "") ?? target.state.attention,
                                        activity:UInt64(data["activity"] as? String ?? "")) }
        case "rename":
            guard let p = target, let name = ask("Name this terminal",layout.names[key] ?? p.name,message:"Leave empty to use the terminal title.") else { return }
            layout.names[key] = clean(name,limit:72).isEmpty ? nil : clean(name,limit:72)
            markLayout(focus:false,structural:false)
        case "setBeacon":
            guard layout.groupKey(for:key) != nil else { return }
            let label = data["label"] as? String ?? ""
            let hue = data["hue"] as? String ?? ""
            layout.setBeacon(key, label:label, hue:hue)
            markLayout(focus:false,structural:false)
        case "autoBeacons":
            let wsKey = layout.spaces.contains(where:{ $0.key == key }) ? key : current.key
            let overwrite = data["overwrite"] as? Bool == true
            layout.autoBeacons(for:wsKey, overwrite:overwrite)
            markLayout(focus:false,structural:false)
        case "workspaceName","pin","reorder":
            let spaceKey = (action == "workspaceName" && data["target"] == nil) ? current.key : key
            guard let i = layout.spaces.firstIndex(where:{$0.key == spaceKey}) else { return }
            if action == "workspaceName" {
                guard let value = (data["text"] as? String) ?? ask("Name this workspace",layout.spaces[i].name), let j = layout.spaces.firstIndex(where:{$0.key == spaceKey}) else { return }
                layout.spaces[j].name = clean(value,limit:64)
            } else if action == "pin" {
                layout.spaces[i].pinned.toggle()
                layout.reorder(spaceKey,to:i)
            } else if let idx = data["index"] as? Int { layout.reorder(spaceKey,to:idx) }
            markLayout(focus:false,structural:false)
        case "ratio":
            guard let n = data["value"] as? Double, n.isFinite else { return }
            layout.spaces[layout.current].tree.edit(key) { if !$0.children.isEmpty { $0.ratio = min(0.9,max(0.1,n)) } }
            markLayout(focus:false)
        case "width":
            guard let n = data["value"] as? Int else { return }
            layout.sidebar = min(520,max(202,n))
            layout.sidebarCustomized = true
            markLayout(focus:false)
        case "theme":
            guard ["luminance","stone","sage"].contains(text) else { return }
            layout.theme = text
            markLayout(focus:false,structural:false)
        case "completionColor":
            guard mode == "settings", let color = CompletionColor(text), color != layout.completion else { return }
            layout.completionColor = color
            persistence.write(layout)
            schedule()
        case "petsEnabled":
            guard mode == "settings" else { return }
            let enabled = (data["value"] as? Bool) ?? (text == "on" || !layout.resolvedPetsEnabled)
            layout.petsEnabled = enabled
            persistence.write(layout)
            syncPets()
            schedule()
        case "notificationMode":
            guard mode == "settings", let next = Layout.NotificationMode(rawValue:text),
                  next != layout.notificationMode else { return }
            let wasOn = layout.resolvedDesktopNotifications
            layout.notificationMode = next
            notifications.setSound(layout.resolvedDesktopNotificationSound)
            persistence.write(layout)
            if !wasOn && layout.resolvedDesktopNotifications {
                for p in panes.values { notifications.recordSeen(pane:p.key, attention:p.state.attention) }
                if notifications.permission == "notDetermined" {
                    notifications.requestPermission { [weak self] in self?.schedule() }
                }
            }
            updateNotificationBadge()
            schedule()
        case "desktopNotificationTest":
            guard mode == "settings" else { return }
            notifications.sendTest(sound:layout.resolvedDesktopNotificationSound) { [weak self] message in
                self?.inform(message)
                self?.schedule()
            }
        case "desktopNotificationSettings":
            guard mode == "settings" else { return }
            if notifications.permission == "notDetermined" {
                notifications.requestPermission { [weak self] in self?.schedule() }
            } else {
                notifications.openSystemSettings()
            }
        case "agySetup":
            guard mode == "settings" else { return }
            let status = AgySetup.inspect()
            if text == "uninstall" {
                guard confirm("Remove Antigravity CLI integration?",
                              "Deletes ~/.gemini/config/plugins/geju and removes Geju’s statusLine entry from ~/.gemini/antigravity-cli/settings.json.",
                              "Uninstall") else { return }
                do {
                    _ = try AgySetup.uninstall()
                    inform("Antigravity CLI integration removed.")
                } catch {
                    inform(error.localizedDescription)
                }
                schedule()
            } else {
                var detail = "Installs Geju hooks, the workspace skill and a local MCP server in ~/.gemini/config/plugins/geju. Updates statusLine with a .geju.bak backup. Only integrated Geju launches expose tools. Sandbox permissions stay unchanged."
                if !status.cmuxHooks.isEmpty || status.statusLine == .cmux {
                    detail += "\n\nLegacy cmux hooks/statusLine will be backed up and cleaned up automatically."
                }
                let button = status.health == .conflict ? "Clean Up & Install" : (status.health == .ready ? "Reinstall" : "Install")
                guard confirm("Set up Antigravity CLI (agy)?", detail, button) else { return }
                do {
                    let result = try AgySetup.install(cleanCmux:true, fallbackBin:profile.cli.path,
                                                      skillFile:profile.resources.appendingPathComponent("skills/geju/SKILL.md"))
                    inform("Antigravity CLI integration ready (\(result.actions.count) updated). Restart running agy sessions to apply.")
                } catch {
                    inform(error.localizedDescription)
                }
                schedule()
            }
        case "sidebar": sidebarVisible.toggle(); markLayout(focus:false)
        case "zoom":
            if !zoomed && current.tree.visible.contains(key) { layout.select(key) }
            zoomed.toggle()
            mode = "terminal"
            markLayout()
        case "board":
            if mode == "chief" && chiefFullManifold {
                mode = "terminal"
                searchVisible = false
                markLayout(focus:true)
            } else {
                mode = "chief"
                chiefFullManifold = true
                chiefScope = current.key
                searchVisible = false
                markLayout(focus:false)
            }
        case "settingsWorkspace":
            if mode == "settings" && !agentSetup.open {
                selectSettingsWorkspace(text, phone:data["phone"] as? Bool == true)
            }
        case "openSettings":
            guard ["workspace","phone","app","advanced"].contains(text) else { return }
            agentSetup.dismiss()
            settingsDestination = text
            settingsVisit &+= 1
            mode = "settings"
            searchVisible = false
            markLayout(focus:false)
        case "terminal","settings":
            mode = mode == action ? "terminal" : action
            searchVisible = false
            markLayout(focus:mode == "terminal")
        case "openChief","chief":
            if action == "chief" && mode == "chief" {
                mode = "terminal"
                searchVisible = false
                markLayout(focus:true)
            } else {
                mode = "chief"
                searchVisible = false
                chiefFullManifold = false
                mountChief(launchAgent:!chiefLaunchedOnce)
                if let cp = chiefPane { acknowledge(cp,cp.state.attention,activity:cp.state.activity) }
                markLayout(focus:true)
            }
        case "chiefCli":
            guard Layout.chiefClis.contains(text) else { return }
            layout.chiefCli = text
            persistence.write(layout)
            schedule()
        case "chiefGuardrail":
            guard Layout.chiefGuardrails.contains(text) else { return }
            layout.chiefGuardrail = text
            persistence.write(layout)
            schedule()
        case "summaryProvider","summaryModel":
            guard mode == "settings" else { return }
            let available = summarizer.availableProviders(profile:profile)
            if action == "summaryProvider" {
                guard Layout.summaryProviders.contains(text), layout.resolvedSummaryProvider != text else { return }
                layout.summaryProvider = text
                layout.migrateSummaryModel(available:available)
            } else {
                guard let provider = layout.summaryTarget(available:available),
                      provider == data["provider"] as? String else { schedule(); return }
                layout.setModel(text, for:provider)
            }
            summarizer.cancelAll()
            persistence.write(layout)
            if layout.resolvedSummaryProvider != "off" {
                for space in layout.spaces { drainMemoryRollups(workspaceKey:space.key) }
            }
            schedule()
        case "userConfigToggle","setRootDirectory","chooseRootDirectory","setShortcut","resetShortcuts","openUserConfig","reloadUserConfig":
            if mode == "settings" { configureUserPreferences(action, data) }
        case "chiefSplit":
            guard let n = data["value"] as? Double, n.isFinite else { return }
            layout.chiefSplit = min(0.72,max(0.25,n))
            markLayout(focus:false)
        case "chiefFullManifold":
            if let v = data["value"] as? Bool { chiefFullManifold = v }
            else { chiefFullManifold.toggle() }
            if mode == "chief" && !chiefFullManifold {
                mountChief(launchAgent:!chiefLaunchedOnce)
                if let cp = chiefPane { acknowledge(cp,cp.state.attention,activity:cp.state.activity) }
            }
            markLayout(focus:!chiefFullManifold)
        case "chiefScope":
            if text.isEmpty {
                chiefScope = ""
            } else if layout.spaces.contains(where:{ $0.key == text }) {
                chiefScope = text
            } else { return }
            changed("scope")
        case "chiefMemoryWorkspace":
            guard layout.spaces.contains(where:{ $0.key == text }) else { return }
            chiefScope = text
            changed("scope")
        case "chiefPeek":
            let requested = data["target"] as? String ?? ""
            if requested.isEmpty {
                chiefPeek = nil
                schedule()
                return
            }
            guard requested != chiefKey, let targetPane = panes[requested], !targetPane.closed,
                  let workspace = layout.workspace(containing:requested) else {
                chiefPeek = nil
                inform("Pane is no longer available to peek.")
                return
            }
            guard let (bytes, _) = targetPane.view.vtTail(rows:28) else {
                inform("No terminal snapshot available yet for “\(clean(layout.names[requested] ?? targetPane.name,limit:48))”.")
                return
            }
            let rawText = String(decoding:bytes,as:UTF8.self)
            let stripped = Self.stripAnsiForChief(rawText,maxBytes:8_000)
            chiefPeek = ChiefPeek(
                surface:requested,
                workspace:workspace.key,
                incarnation:targetPane.state.incarnation,
                title:clean(layout.names[requested] ?? targetPane.name,limit:72),
                text:stripped,
                at:nowMs()
            )
            schedule()
        case "chiefRestart":
            if let existing = panes.removeValue(forKey:chiefKey) {
                pendingStart[chiefKey] = nil
                existing.session.end(at:nowMs())
                existing.shutdown()
            }
            mode = "chief"
            chiefFullManifold = false
            mountChief(launchAgent:true)
            markLayout(focus:true)
        case "chiefAsk":
            let prompt = clean(text,limit:2000)
            guard !prompt.isEmpty, DraftGate.safe(prompt) else { inform("Prompt text could not be staged cleanly."); return }
            mode = "chief"
            chiefFullManifold = false
            let wasMounted = chiefPane != nil && chiefPane?.closed == false
            mountChief(launchAgent:!chiefLaunchedOnce)
            markLayout(focus:true)
            if wasMounted, let cp = chiefPane, cp.canReceiveDraft {
                cp.session.human()
                cp.view.pasteText(prompt)
                inform("Drafted in Chief CLI — press Enter to send.")
            } else {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(prompt,forType:.string)
                if !wasMounted {
                    inform("Chief is starting — prompt copied to clipboard.")
                } else if let cp = chiefPane, !cp.activeOwner || cp.state.adapter == .shell {
                    inform("Chief is at shell (not running \(layout.resolvedChiefCli)) — prompt copied to clipboard.")
                } else {
                    inform("Chief is busy or has a draft — prompt copied to clipboard.")
                }
            }
        case "chiefApproveDispatch","chiefDismissDispatch":
            guard let dispatchId = data["dispatchId"] as? String,
                  let idx = chiefStaged.firstIndex(where:{ $0.id == dispatchId }) else { return }
            let item = chiefStaged[idx]
            guard mode == "chief", chiefScope.isEmpty || chiefScope == item.workspace else { return }
            if action == "chiefApproveDispatch" {
                guard item.expiresAt > nowMs(), layout.resolvedChiefGuardrail != "observe",
                      layout.spaces.contains(where:{ $0.key == item.workspace && $0.tree.all.contains(item.target) }),
                      let dest = panes[item.target], !dest.closed,
                      dest.state.incarnation == item.incarnation,
                      DraftGate.safe(item.text) else {
                    chiefStaged.remove(at:idx)
                    inform("Target pane changed before approval. Dispatch cancelled.")
                    schedule()
                    return
                }
                // A modal confirmation spins the run loop. Recheck the
                // original authorization and expiry before pasting anything.
                let delivered = stageDraft(item.target,text:item.text) {
                    self.chiefStaged.contains { $0.id == dispatchId } && item.expiresAt > nowMs() &&
                    self.mode == "chief" && (self.chiefScope.isEmpty || self.chiefScope == item.workspace) &&
                    self.layout.resolvedChiefGuardrail != "observe" &&
                    self.layout.spaces.contains { $0.key == item.workspace && $0.tree.all.contains(item.target) }
                }
                guard delivered else { return }
            }
            chiefStaged.removeAll { $0.id == dispatchId }
            schedule()
        case "find":
            guard let pane = activeTerminalPane else { return }
            searchVisible.toggle()
            if !searchVisible { pane.view.binding("end_search") }
            markLayout(focus:!searchVisible)
        case "search":
            guard let pane = activeTerminalPane, searchVisible else { return }
            let query = clean(text,limit:256)
            pane.view.binding(query.isEmpty ? "end_search" : "search:"+query)
        case "match":
            if searchVisible, let pane = activeTerminalPane {
                pane.view.binding(text == "next" ? "navigate_search:next" : "navigate_search:previous")
            }
        case "scrollBottom":
            guard let pane = (data["target"] as? String).flatMap({ panes[$0] }) ?? activeTerminalPane,
                  !pane.closed else { return }
            scrollToBottomOfPane(pane)
        case "prevTurn":
            guard let pane = (data["target"] as? String).flatMap({ panes[$0] }) ?? activeTerminalPane,
                  !pane.closed else { return }
            stepTurn(pane, delta: -1)
        case "nextTurn":
            guard let pane = (data["target"] as? String).flatMap({ panes[$0] }) ?? activeTerminalPane,
                  !pane.closed else { return }
            stepTurn(pane, delta: 1)
        case "turnOutline":
            guard let pane = (data["target"] as? String).flatMap({ panes[$0] }) ?? activeTerminalPane,
                  !pane.closed, !pane.session.turns.isEmpty else { return }
            refreshTurnViewport(pane)
            statusTooltip.dismiss()
            let rect = turnAnchorRect(data: data, pane: pane)
            let label: String = {
                switch pane.state.adapter {
                case .agy: return "Antigravity"
                case .claude: return "Claude"
                case .codex: return "Codex"
                case .gemini: return "Gemini"
                case .shell: return "Session"
                }
            }()
            let epoch = pane.session.conversationEpoch
            turnPopover.showOutline(
                turns: pane.session.turns,
                focusedIndex: pane.focusedTurn,
                viewport: pane.turnMap.viewport,
                locatedRows: pane.turnMap.rows,
                agentLabel: label,
                shortcuts: shortcutLabels,
                anchorRect: rect,
                in: stage,
                onJump: { [weak self, weak pane] idx in
                    guard let self, let pane, !pane.closed, pane.session.conversationEpoch == epoch else { return }
                    self.jumpToTurn(pane, index: idx)
                },
                onDismiss: { [weak self] in
                    self?.focusNative()
                }
            )
        case "expandPrompt":
            guard let pane = (data["target"] as? String).flatMap({ panes[$0] }) ?? activeTerminalPane,
                  !pane.closed, !pane.session.turns.isEmpty else { return }
            let requested = (data["turn"] as? Int) ?? (data["turn"] as? NSNumber)?.intValue
            let targetTurn = requested.flatMap({ i in pane.session.turns.first(where: { $0.index == i }) })
                ?? pane.focusedTurn.flatMap({ i in pane.session.turns.first(where: { $0.index == i }) })
                ?? pane.session.turns.last
            guard let turn = targetTurn else { return }
            statusTooltip.dismiss()
            let rect = turnAnchorRect(data: data, pane: pane)
            let epoch = pane.session.conversationEpoch
            turnPopover.showPrompt(
                paneKey: pane.key,
                turn: turn,
                totalCount: pane.session.turns.last?.index ?? turn.index,
                canJump: !turn.restored || pane.turnMap.rows[turn.index] != nil,
                anchorRect: rect,
                in: stage,
                onJump: { [weak self, weak pane] in
                    guard let self, let pane, !pane.closed, pane.session.conversationEpoch == epoch else { return }
                    self.jumpToTurn(pane, index: turn.index)
                },
                onCopy: { [weak self] in
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(turn.displayPrompt, forType: .string)
                    self?.inform("Copied prompt to clipboard.")
                },
                onDismiss: { [weak self] in
                    self?.focusNative()
                }
            )
        case "fullscreen": window.toggleFullScreen(nil)
        case "bigger","smaller","resetFont","clear":
            if let pane = activeTerminalPane {
                let names = ["bigger":"increase_font_size:1","smaller":"decrease_font_size:1","resetFont":"reset_font_size","clear":"clear_screen"]
                pane.view.binding(names[action]!)
            }
        case "reload":
            webFailures.removeAll()
            let nextStatus = profile.devStatus()
            if nextStatus != devStatus { devStatus = nextStatus }
            loadUI(profile.versions().ui)
            if profile.dev, let s = nextStatus {
                switch s.state {
                case "stopped": inform("Reloaded UI · Watcher off — run npm run dev for live updates.")
                case "paused": inform("Reloaded UI · Swift + protocol changed — quit & rerun npm run dev.")
                case "rebuild": inform("Reloaded UI · Swift changes still need restarting npm run dev.")
                case "error": inform("Reloaded last good UI · \(s.reason)")
                default: inform("Reloaded UI.")
                }
            }
        case "restart": supervisor.restart(profile.versions().core)
        case "toolReview":
            let space=current.key
            guard mode == "settings", data["workspace"] as? String == space,
                  let enabled = data["value"] as? Bool, enabled != (toolGrants[space] != nil) else { return }
            if !enabled {
                toolGrants[space]=nil
                for p in panes.values where p.review?.workspace==space {p.review=nil}
            } else if confirm("Review supported CLI tool requests?",
                    "New Claude and Codex launches can wait up to 45 seconds for you to review an action. A paired device with controls can also decide. Requests with sensitive or unsupported arguments stay in the CLI.","Enable for This Session"),
                    mode == "settings", current.key == space, toolGrants[space] == nil {
                toolGrants[space]=id()
            }
            changed("policy")
        case "reviewTool":
            if let p=target { showReview(p,data) }
        case "runInbox":
            guard let p = target, mode == "terminal", visible.contains(key),
                  let task = data["latest"] as? String, p.inboxWake.notice?.tasks.last == task,
                  data["revision"] as? String == String(p.state.revision) else { return }
            wakeIdlePane(p, manual:true)
        case "setCoordination":
            setCoordination(data)
        case "configureRelay","copyLink","disclose","apiKey","askProvider","enrich","compressMemory":
            preference(action,data)
        case "moveTicket","resetTicket","ticketName","askChief","delegate","resolve","cancelTask","createTicket","clearChat",
             "memoryNote","memoryEdit","memoryRedact","memoryForget","memoryAblate","memoryClean","memoryInspect":
            commandCore(action,data)
        case "draft": stageDraft(key,text:text)
        case "copyText":
            guard !text.isEmpty, text.utf8.count <= 8192 else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text,forType:.string)
            inform("Copied to clipboard.")
        default:
            if action.hasPrefix("space-"), let n = Int(action.dropFirst(6)), layout.spaces.indices.contains(n) {
                if mode == "settings" && !agentSetup.open { selectSettingsWorkspace(layout.spaces[n].key) }
                else { reveal(layout.spaces[n].active, acknowledge:false) }
            }
        }
    }

    private func turnAnchorRect(data: JSON, pane: Pane) -> NSRect {
        if let x = (data["x"] as? Double) ?? (data["x"] as? NSNumber)?.doubleValue,
           let y = (data["y"] as? Double) ?? (data["y"] as? NSNumber)?.doubleValue,
           let w = (data["w"] as? Double) ?? (data["w"] as? NSNumber)?.doubleValue,
           let h = (data["h"] as? Double) ?? (data["h"] as? NSNumber)?.doubleValue,
           x.isFinite, y.isFinite, w.isFinite, h.isFinite, w > 0, h > 0 {
            return NSRect(x: x, y: y, width: w, height: h)
        }
        let f = pane.view.frame
        if f.width > 10 && f.height > 10 {
            return NSRect(x: f.minX + 12, y: max(36, f.minY - 2), width: 64, height: 4)
        }
        return NSRect(x: 24, y: 40, width: 64, height: 4)
    }

    private func stepTurn(_ pane: Pane, delta: Int) {
        let turns = pane.session.turns
        guard !turns.isEmpty else { return }
        if let ft = pane.focusedTurn, let idx = turns.firstIndex(where: { $0.index == ft }) {
            let nextIdx = idx + delta
            if nextIdx >= turns.count {
                scrollToBottomOfPane(pane)
                return
            }
            let clamped = max(0, nextIdx)
            jumpToTurn(pane, index: turns[clamped].index)
        } else {
            if delta < 0 {
                let targetIdx = turns.count >= 2 ? turns.count - 2 : 0
                jumpToTurn(pane, index: turns[targetIdx].index)
            } else {
                scrollToBottomOfPane(pane)
            }
        }
    }

    private func openServer(for pane: Pane, ports: [Int], anchor: JSON) {
        // The pane or its listeners can change while the native menu is tracking.
        func open(_ port: Int) {
            guard !stopping, !pane.closed, panes[pane.key] === pane,
                  pane.state.adapter == .shell, pane.state.ports.contains(port),
                  let url = URL(string: "http://localhost:\(port)/") else { return }
            NSWorkspace.shared.open(url)
        }
        if ports.count == 1 { open(ports[0]); return }
        guard let x = anchor["x"] as? Double, let y = anchor["y"] as? Double,
              x.isFinite, y.isFinite else { return }
        let handler = PaneMenuActionHandler()
        let menu = NSMenu(title: "Open Local Server")
        for port in ports {
            let item = menu.addItem(withTitle: "Open localhost:\(port)", action: #selector(PaneMenuActionHandler.invoke(_:)), keyEquivalent: "")
            item.target = handler
            item.representedObject = handler.register { open(port) }
        }
        let point = NSPoint(x: max(0, min(x, stage.bounds.width) - menu.size.width),
                            y: max(0, min(y, stage.bounds.height)))
        withExtendedLifetime(handler) {
            _ = menu.popUp(positioning: nil, at: point, in: stage)
        }
    }

    private func showPaneMenu(for key: String, at point: NSPoint) {
        guard let pane = panes[key], !pane.closed else { return }
        let wsKey = layout.workspace(containing: key)?.key ?? current.key
        let groupHasAnyAgent: Bool = {
            if pane.state.adapter != .shell { return true }
            guard let ws = layout.workspace(containing: key),
                  let group = ws.tree.group(containing: key) else { return false }
            return group.tabs.contains { panes[$0]?.state.adapter != .shell }
        }()
        let isActionablyUnread = pane.state.unread && pane.state.attentionReason != .activity

        let handler = PaneMenuActionHandler()
        let menu = NSMenu(title: "Pane")
        menu.autoenablesItems = false

        func addAction(_ title: String, to targetMenu: NSMenu, image: NSImage? = nil, state: NSControl.StateValue = .off, enabled: Bool = true, _ block: @escaping () -> Void) {
            let item = NSMenuItem(title: title, action: #selector(PaneMenuActionHandler.invoke(_:)), keyEquivalent: "")
            item.target = handler
            item.representedObject = handler.register(block)
            item.image = image
            item.state = state
            item.isEnabled = enabled
            targetMenu.addItem(item)
        }

        if isActionablyUnread {
            addAction("Mark as Read", to: menu) { [weak self] in
                guard let self, let p = self.panes[key] else { return }
                self.acknowledge(p, p.state.attention, activity: p.state.activity)
            }
        } else {
            addAction("Mark as Unread", to: menu) { [weak self] in
                guard let self, let p = self.panes[key] else { return }
                p.session.note(.manual)
                self.changed("attention", p.key)
            }
        }

        if groupHasAnyAgent {
            menu.addItem(.separator())
            let currentBeacon = layout.beacon(for: key)
            let currentHue = currentBeacon?.hue ?? ""
            let currentLabel = currentBeacon?.label ?? ""

            let colorParent = NSMenuItem(title: "Pane Color", action: nil, keyEquivalent: "")
            if !currentHue.isEmpty, let swatch = Self.beaconSwatchImage(for: currentHue) {
                colorParent.image = swatch
            }
            let colorMenu = NSMenu(title: "Pane Color")
            colorMenu.autoenablesItems = false

            let hues: [(id: String, name: String)] = [
                ("gold", "Gold"),
                ("cyan", "Cyan"),
                ("violet", "Violet"),
                ("emerald", "Emerald"),
                ("coral", "Coral"),
                ("sapphire", "Sapphire"),
                ("tangerine", "Tangerine"),
                ("teal", "Teal"),
            ]
            for h in hues {
                addAction(h.name, to: colorMenu, image: Self.beaconSwatchImage(for: h.id), state: currentHue == h.id ? .on : .off) { [weak self] in
                    guard let self else { return }
                    let label = self.layout.beacon(for: key)?.label ?? ""
                    self.layout.setBeacon(key, label: label, hue: h.id)
                    self.markLayout(focus: false, structural: false)
                }
            }
            colorMenu.addItem(.separator())
            addAction("Set Beacon Label…", to: colorMenu) { [weak self] in
                guard let self else { return }
                let existing = self.layout.beacon(for: key)
                guard let nextLabel = self.ask("Beacon label", existing?.label ?? "", message: "Short label shown next to this pane’s title. Leave empty to clear.") else { return }
                let trimmed = clean(nextLabel, limit: 24)
                let nextHue = existing?.hue.isEmpty == false ? existing!.hue : (trimmed.isEmpty ? "" : "gold")
                self.layout.setBeacon(key, label: trimmed, hue: nextHue)
                self.markLayout(focus: false, structural: false)
            }
            addAction("Clear Color & Label", to: colorMenu, enabled: !currentHue.isEmpty || !currentLabel.isEmpty) { [weak self] in
                guard let self else { return }
                self.layout.setBeacon(key, label: "", hue: "")
                self.markLayout(focus: false, structural: false)
            }
            colorMenu.addItem(.separator())
            addAction("Auto-color Workspace Panes", to: colorMenu) { [weak self] in
                guard let self else { return }
                self.layout.autoBeacons(for: wsKey, overwrite: false)
                self.markLayout(focus: false, structural: false)
            }
            colorParent.submenu = colorMenu
            menu.addItem(colorParent)
        }

        menu.addItem(.separator())
        addAction("Rename Terminal…", to: menu) { [weak self] in
            self?.perform("rename", ["target": key])
        }
        if pane.state.adapter == .shell, let bookmark = pane.session.bookmark, bookmark.valid {
            let agentName: String = {
                switch bookmark.agent {
                case .agy: return "Antigravity"
                case .claude: return "Claude Code"
                case .codex: return "Codex"
                case .gemini: return "Gemini CLI"
                case .shell: return "Shell"
                }
            }()
            addAction("Resume \(agentName) in Place", to: menu) { [weak self] in
                self?.perform("resume", ["target": key])
            }
        }

        let clampedX = min(max(8, point.x), max(8, stage.bounds.width - 16))
        let clampedY = min(max(8, point.y), max(8, stage.bounds.height - 16))
        withExtendedLifetime(handler) {
            _ = menu.popUp(positioning: nil, at: NSPoint(x: clampedX, y: clampedY), in: stage)
        }
    }

    private static func beaconSwatchImage(for hue: String) -> NSImage? {
        let hex: UInt32
        switch hue {
        case "gold": hex = 0xe8b85a
        case "cyan": hex = 0x38bdf8
        case "violet": hex = 0xb18cff
        case "emerald": hex = 0x34d399
        case "coral": hex = 0xfb7185
        case "sapphire": hex = 0x60a5fa
        case "tangerine": hex = 0xfb923c
        case "teal": hex = 0x2dd4bf
        default: return nil
        }
        let color = NSColor(
            srgbRed: CGFloat((hex >> 16) & 0xff) / 255.0,
            green: CGFloat((hex >> 8) & 0xff) / 255.0,
            blue: CGFloat(hex & 0xff) / 255.0,
            alpha: 1.0
        )
        let size = NSSize(width: 10, height: 10)
        return NSImage(size: size, flipped: false) { rect in
            let inset = rect.insetBy(dx: 0.75, dy: 0.75)
            let path = NSBezierPath(ovalIn: inset)
            color.setFill()
            path.fill()
            NSColor.white.withAlphaComponent(0.22).setStroke()
            path.lineWidth = 0.75
            path.stroke()
            return true
        }
    }
}

private final class PaneMenuActionHandler: NSObject {
    private var callbacks: [Int: () -> Void] = [:]
    private var nextTag = 1

    func register(_ block: @escaping () -> Void) -> NSNumber {
        let id = nextTag
        nextTag += 1
        callbacks[id] = block
        return NSNumber(value: id)
    }

    @objc func invoke(_ sender: NSMenuItem) {
        guard let num = sender.representedObject as? NSNumber,
              let block = callbacks[num.intValue] else { return }
        block()
    }
}
