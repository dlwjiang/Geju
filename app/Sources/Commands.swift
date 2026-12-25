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

    func create(_ type:String, path:String? = nil, launch:Agent? = nil, resume:String = "") {
        let directory = path ?? focused?.directory ?? NSHomeDirectory()
        guard let key = layout.add(type,directory:directory) else { inform("This layout has reached its pane limit."); return }
        if let launch { pendingStart[key] = (launch,resume) }
        mode = "terminal"
        zoomed = false
        searchVisible = false
        mount()
        markLayout()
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

    func reveal(_ key:String,_ seen:UInt64? = nil) {
        let old = layout.visible
        guard layout.select(key) else { return }
        let structural = mode != "terminal" || zoomed || old != layout.visible || searchVisible
        zoomed = false
        mode = "terminal"
        if let p = focused { acknowledge(p,seen ?? p.state.attention) }
        searchVisible = false
        markLayout(structural:structural)
    }

    func closePane(_ key:String) {
        guard let p = panes[key] else { return }
        if !p.closed && (p.state.adapter != .shell || p.view.foreground != p.shell ||
                          p.view.terminal.map({ghostty_surface_needs_confirm_quit($0)}) == true) {
            guard confirm("Close this terminal?","Closing “"+clean(p.name,limit:64)+"” will end its shell and any running commands.","Close Terminal") else { return }
        }
        if panes[key] === p { removePane(key) }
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
        guard keys.contains(where:{panes[$0] != nil}) else { return }
        for key in keys {
            guard let p = panes.removeValue(forKey:key) else { continue }
            recent.append((p.directory,layout.names[key] ?? ""))
            if recent.count > 10 { recent.removeFirst() }
            pendingStart[key] = nil
            p.session.end(at:nowMs())
            layout.close(key,fallback:NSHomeDirectory())
            p.view.shutdown()
            changed("close",key)
        }
        history.prune(Set(keys),active:layout.active)
        let remaining = Set(layout.spaces.map(\.key))
        if !relayWorkspace.isEmpty && !remaining.contains(relayWorkspace) { stopRelay() }
        cooperate.formIntersection(remaining)
        cooperationIDs = cooperationIDs.filter { remaining.contains($0.key) }
        disclosures.formIntersection(remaining)
        compositions = compositions.filter {remaining.contains($0.key)}
        toolGrants = toolGrants.filter { remaining.contains($0.key) }
        zoomed = false
        mount()
        markLayout()
    }

    func cycle(_ items:[String],_ dir:Int) {
        guard let i = items.firstIndex(of:layout.active) else { return }
        reveal(items[(i+items.count+dir)%items.count])
    }

    func perform(_ action:String,_ data:JSON = [:]) {
        guard !stopping else { return }
        let key = data["target"] as? String ?? layout.active
        let text = data["text"] as? String ?? ""
        let target = panes[key]
        switch action {
        case "workspace","tab","x","y":
            if action == "tab" && target != nil { layout.select(key) }
            create(action)
        case "open": chooseDirectory()
        case "newAgent":
            guard let agent = Agent(rawValue:text), agent != .shell else { return }
            create("tab",launch:agent)
        case "resume":
            guard let p = target, p.state.adapter == .shell, let point = p.session.bookmark, point.valid else { return }
            if let other = panes.values.first(where: { $0.state.adapter == point.agent && $0.state.conversation == point.conversation }) {
                reveal(other.key)
                return
            }
            var isDir:ObjCBool = false
            guard FileManager.default.fileExists(atPath:point.directory,isDirectory:&isDir), isDir.boolValue else {
                inform("The original folder is unavailable. Open it before resuming.")
                return
            }
            let details = "Conversation \(point.conversation)\n\(point.directory)\n\nThis starts a new process in a new tab."
            guard confirm("Resume \(point.agent.rawValue)?", details, "Resume"), panes[key] === p,
                  p.state.adapter == .shell, p.session.bookmark == point, layout.select(key) else { return }
            create("tab",path:point.directory,launch:point.agent,resume:point.conversation)
        case "close": closePane(key)
        case "closeWorkspace","closeOthers": closeWorkspaces(key,others:action == "closeOthers")
        case "back","forward":
            if let location = history.step(back:action == "back") { reveal(location) }
        case "markUnread":
            guard let p = target, !p.state.unread else { return }
            p.session.note()
            changed("attention",p.key)
        case "restore":
            if let (directory,name) = recent.popLast() {
                create("tab",path:directory)
                if !name.isEmpty { layout.names[layout.active] = name; markLayout() }
            }
        case "previous","next": cycle(current.tree.all,action == "next" ? 1 : -1)
        case "nextSplit": cycle(layout.visible,1)
        case "nextAttention":
            let all = layout.all
            let start = (all.firstIndex(of:layout.active) ?? 0)+1
            let ordered = Array(all.dropFirst(start))+Array(all.prefix(start))
            if let next = ordered.first(where:{panes[$0]?.state.unread == true}) ??
                ordered.first(where:{panes[$0]?.state.strip == .approve}) { reveal(next) }
            else { inform("You’re all caught up.") }
        case "select": reveal(key,UInt64(data["attention"] as? String ?? ""))
        case "ack":
            if let target { acknowledge(target,UInt64(data["attention"] as? String ?? "") ?? target.state.attention) }
        case "rename":
            guard let p = target, let name = ask("Name this terminal",layout.names[key] ?? p.name,message:"Leave empty to use the terminal title.") else { return }
            layout.names[key] = clean(name,limit:72).isEmpty ? nil : clean(name,limit:72)
            markLayout(focus:false,structural:false)
        case "workspaceName","pin","reorder":
            guard let i = layout.spaces.firstIndex(where:{$0.key == key}) else { return }
            if action == "workspaceName" {
                guard let value = (data["text"] as? String) ?? ask("Name this workspace",layout.spaces[i].name), let j = layout.spaces.firstIndex(where:{$0.key == key}) else { return }
                layout.spaces[j].name = clean(value,limit:64)
            } else if action == "pin" {
                layout.spaces[i].pinned.toggle()
                layout.reorder(key,to:i)
            } else if let idx = data["index"] as? Int { layout.reorder(key,to:idx) }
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
        case "sidebar": sidebarVisible.toggle(); markLayout(focus:false)
        case "zoom": zoomed.toggle(); mode = "terminal"; markLayout()
        case "terminal","board","settings":
            mode = mode == action ? "terminal" : action
            searchVisible = false
            markLayout(focus:mode == "terminal")
        case "chief":
            chief.toggle()
            if mode == "settings" { mode = "terminal" }
            markLayout(focus:!chief && mode == "terminal")
        case "find":
            if mode != "terminal" { return }
            searchVisible.toggle()
            if !searchVisible { focused?.view.binding("end_search") }
            markLayout(focus:!searchVisible)
        case "search":
            guard mode == "terminal", searchVisible else { return }
            let query = clean(text,limit:256)
            focused?.view.binding(query.isEmpty ? "end_search" : "search:"+query)
        case "match":
            if searchVisible { focused?.view.binding(text == "next" ? "navigate_search:next" : "navigate_search:previous") }
        case "fullscreen": window.toggleFullScreen(nil)
        case "bigger","smaller","resetFont","clear":
            if mode == "terminal" {
                let names = ["bigger":"increase_font_size:1","smaller":"decrease_font_size:1","resetFont":"reset_font_size","clear":"clear_screen"]
                focused?.view.binding(names[action]!)
            }
        case "reload": webFailures.removeAll(); loadUI(profile.revision("ui"))
        case "restart": supervisor.restart()
        case "toolReview":
            let space=current.key
            if toolGrants[space] != nil {
                toolGrants[space]=nil
                for p in panes.values where p.review?.workspace==space {p.review=nil}
            } else if confirm("Review supported CLI tool requests?",
                    "New Claude and Codex launches can wait up to 45 seconds for you to review an action. A paired device with controls can also decide. Requests with sensitive or unsupported arguments stay in the CLI.","Enable for This Session") {
                toolGrants[space]=id()
            }
            changed("policy")
        case "reviewTool":
            if let p=target { showReview(p,data) }
        case "cooperate":
            let workspace = current.key
            if cooperate.contains(workspace) { cooperate.remove(workspace) }
            else if confirm("Allow agents to exchange tasks?","Only agents in this workspace can participate. Agents launched with geju can read and claim messages. Other workspaces stay isolated.","Allow for This Session") { cooperate.insert(workspace) }
            cooperationIDs[workspace] = cooperate.contains(workspace) ? id() : nil
            changed("policy")
        case "relay","copyLink","relayControl","relayPush","disclose","apiKey","askProvider","enrich":
            preference(action,data)
        case "moveTicket","resetTicket","ticketName","askChief","delegate","resolve","cancelTask","createTicket","clearChat":
            commandCore(action,data)
        case "draft": stageDraft(key,text:text)
        case "copyText":
            guard !text.isEmpty, text.utf8.count <= 8192 else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text,forType:.string)
            inform("Copied to clipboard.")
        default:
            if action.hasPrefix("space-"), let n = Int(action.dropFirst(6)), layout.spaces.indices.contains(n) {
                reveal(layout.spaces[n].active)
            }
        }
    }
}
