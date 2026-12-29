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
        let directory = path ?? (isBlankWorkspace ? NSHomeDirectory() : (focused?.directory ?? NSHomeDirectory()))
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
        finishSplitAnimation()
        for key in filtered {
            guard let p = panes.removeValue(forKey:key) else { continue }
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
            briefCapture.closed(key)
            summarizer.cancel(paneKey:key)
            p.session.end(at:nowMs())
            layout.close(key,fallback:NSHomeDirectory())
            p.shutdown()
            changed("close",key)
        }
        history.prune(Set(filtered),active:(mode == "chief" && !chiefKey.isEmpty) ? chiefKey : layout.active)
        let remaining = Set(layout.spaces.map(\.key))
        let removedSet = Set(filtered)
        if !chiefScope.isEmpty && !remaining.contains(chiefScope) { chiefScope = "" }
        if let pk = chiefPeek, removedSet.contains(pk.surface) || !remaining.contains(pk.workspace) { chiefPeek = nil }
        chiefStaged.removeAll { removedSet.contains($0.target) || !remaining.contains($0.workspace) }
        if !relayWorkspace.isEmpty && !remaining.contains(relayWorkspace) { stopRelay() }
        cooperate.formIntersection(remaining)
        cooperationIDs = cooperationIDs.filter { remaining.contains($0.key) }
        disclosures.formIntersection(remaining)
        compositions = compositions.filter {remaining.contains($0.key)}
        memoryDrafts.retain(remaining)
        briefCapture.retain(remaining)
        summarizer.retainRollups(remaining)
        briefings.retain(remaining)
        toolGrants = toolGrants.filter { remaining.contains($0.key) }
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
            isDir.boolValue) ? closed.directory : NSHomeDirectory()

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
        summarizer.cancel(paneKey:key)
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
        } else if let ws = layout.spaces.first(where: { $0.tree.all.contains(key) }) {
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
        case "desktopNotifications":
            guard mode == "settings" else { return }
            let enabled = (data["value"] as? Bool) ?? (text == "on" || !layout.resolvedDesktopNotifications)
            layout.desktopNotifications = enabled
            persistence.write(layout)
            if enabled {
                for p in panes.values { notifications.recordSeen(pane:p.key, attention:p.state.attention) }
                if notifications.permission == "notDetermined" {
                    notifications.requestPermission { [weak self] in self?.schedule() }
                }
            }
            updateNotificationBadge()
            schedule()
        case "desktopNotificationSound":
            guard mode == "settings" else { return }
            let sound = (data["value"] as? Bool) ?? (text == "on" || !layout.resolvedDesktopNotificationSound)
            layout.desktopNotificationSound = sound
            notifications.setSound(sound)
            persistence.write(layout)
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
                var detail = "Installs the self-gating Geju plugin at ~/.gemini/config/plugins/geju and configures statusLine in ~/.gemini/antigravity-cli/settings.json (with .geju.bak backups). Antigravity CLI keeps working normally outside Geju."
                if !status.cmuxHooks.isEmpty || status.statusLine == .cmux {
                    detail += "\n\nLegacy cmux hooks/statusLine will be backed up and cleaned up automatically."
                }
                let button = status.health == .conflict ? "Clean Up & Install" : (status.health == .ready ? "Reinstall" : "Install")
                guard confirm("Set up Antigravity CLI (agy)?", detail, button) else { return }
                do {
                    let result = try AgySetup.install(cleanCmux:true, fallbackBin:profile.cli.path)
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
        case "summaryProvider":
            guard Layout.summaryProviders.contains(text) else { return }
            layout.summaryProvider = text
            if text == "off" { summarizer.cancelAll() }
            persistence.write(layout)
            schedule()
        case "summaryModel":
            let cleaned = clean(text, limit: 80)
            layout.summaryModel = cleaned.isEmpty ? nil : cleaned
            persistence.write(layout)
            schedule()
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
                  let workspace = layout.spaces.first(where:{ $0.tree.all.contains(requested) }) else {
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
            guard data["workspace"] as? String == space else { return }
            if toolGrants[space] != nil {
                toolGrants[space]=nil
                for p in panes.values where p.review?.workspace==space {p.review=nil}
            } else if confirm("Review supported CLI tool requests?",
                    "New Claude and Codex launches can wait up to 45 seconds for you to review an action. A paired device with controls can also decide. Requests with sensitive or unsupported arguments stay in the CLI.","Enable for This Session"),
                    current.key == space {
                toolGrants[space]=id()
            }
            changed("policy")
        case "reviewTool":
            if let p=target { showReview(p,data) }
        case "cooperate":
            let workspace = current.key
            guard data["workspace"] as? String == workspace else { return }
            if cooperate.contains(workspace) { cooperate.remove(workspace) }
            else if confirm("Allow agents to exchange tasks?","Only agents in this workspace can participate. Agents launched with geju can read and claim messages. Other workspaces stay isolated.","Allow for This Session"),
                    current.key == workspace { cooperate.insert(workspace) }
            cooperationIDs[workspace] = cooperate.contains(workspace) ? id() : nil
            changed("policy")
        case "relay","copyLink","relayControl","relayPush","disclose","apiKey","askProvider","enrich","compressMemory":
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
                reveal(layout.spaces[n].active, acknowledge:false)
            }
        }
    }
}
