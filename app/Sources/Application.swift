import AppKit
import GhosttyKit

private extension ShortcutSpec {
    var modifierFlags: NSEvent.ModifierFlags {
        var flags: NSEvent.ModifierFlags = []
        if command { flags.insert(.command) }
        if shift { flags.insert(.shift) }
        if option { flags.insert(.option) }
        if control { flags.insert(.control) }
        return flags
    }
}

final class Application:NSObject,NSApplicationDelegate,NSMenuDelegate,NSMenuItemValidation {
    var desktop:Desktop?
    let picker = NSMenu(title:"Terminals")
    private var shortcutItems:[String:NSMenuItem] = [:]
    private var workspaceAlternateItem:NSMenuItem?
    func applicationDidFinishLaunching(_ notification:Notification) {
        do {
            let profile = try Profile()
            let configFile = UserConfigFile()
            let runtime = try GhosttyRuntime(resources:profile.resources, preferUserTheme:configFile.value.ghosttyTheme)
            let desktop = Desktop(profile:profile, runtime:runtime, configFile:configFile)
            desktop.onShortcutsChanged = { [weak self] cfg in self?.applyShortcuts(cfg) }
            self.desktop = desktop
            menus(profile.name)
            applyShortcuts(configFile.value)
            try desktop.start()
            NSApp.activate(ignoringOtherApps:true)
        } catch {
            let errorBox = NSAlert()
            errorBox.messageText = "Couldn’t open geju"
            errorBox.informativeText = (error as? LocalizedError)?.errorDescription ?? String(describing:error)
            errorBox.runModal()
            self.desktop?.runtime.stop()
            self.desktop = nil
            NSApp.terminate(nil)
        }
    }
    func applicationDidBecomeActive(_ notification:Notification) {
        if let app = desktop?.runtime.app { ghostty_app_set_focus(app,true) }
        desktop?.refreshDevStatus()
    }
    func applicationDidResignActive(_ notification:Notification) {
        if let app = desktop?.runtime.app { ghostty_app_set_focus(app,false) }
    }
    func applicationShouldTerminate(_ sender:NSApplication) -> NSApplication.TerminateReply {
        guard let d = desktop else { return .terminateNow }
        if d.stopping { return d.runtime.app == nil ? .terminateNow : .terminateLater }
        if d.panes.values.contains(where:{ !$0.closed && ($0.state.adapter != .shell || $0.shell != $0.view.foreground || $0.shell == 0) }),
           !d.confirm("Quit \(d.profile.name)?","Your layout will be saved. Running shells, commands and agent sessions will end.","Quit") {
            return .terminateCancel
        }
        // Keep AppKit processing events while the last native terminals exit.
        d.shutdown()
        guard d.runtime.app != nil else { return .terminateNow }
        d.runtime.onStopped = { sender.reply(toApplicationShouldTerminate:true) }
        return .terminateLater
    }
    func applicationWillTerminate(_ notification:Notification) { desktop?.shutdown() }

    func menuNeedsUpdate(_ menu:NSMenu) {
        guard menu === picker, let d = desktop else { return }
        picker.removeAllItems()
        for (idx,w) in d.layout.spaces.enumerated() {
            if idx > 0 { picker.addItem(.separator()) }
            let group = w.name.isEmpty ? "Workspace \(idx+1)" : w.name
            let header = NSMenuItem(title:group,action:nil,keyEquivalent:"")
            header.isEnabled = false
            picker.addItem(header)
            for key in w.tree.all {
                guard let p = d.panes[key] else { continue }
                let name = clean(d.layout.names[key] ?? p.name,limit:42)
                let suffix = p.state.strip == .approve ? "Needs input" : p.state.strip.rawValue
                let button = NSMenuItem(title:"  \(name)     ·  \(suffix)",action:#selector(jump(_:)),keyEquivalent:"")
                button.state = key == d.layout.active ? .on : .off
                button.target = self
                button.representedObject = key
                picker.addItem(button)
            }
        }
    }
    @objc func invoke(_ sender:NSMenuItem) {
        if let action = sender.representedObject as? String { desktop?.perform(action) }
    }
    @objc func jump(_ sender:NSMenuItem) {
        if let key = sender.representedObject as? String { desktop?.reveal(key) }
    }
    private func nativeUndoTarget(for probe:NSMenuItem) -> AnyObject? {
        let sel = Selector(("undo:"))
        guard let target = NSApp.target(forAction:sel) as AnyObject? else { return nil }
        if let validator = target as? NSMenuItemValidation {
            return validator.validateMenuItem(probe) ? target : nil
        }
        if let validator = target as? NSUserInterfaceValidations {
            return validator.validateUserInterfaceItem(probe) ? target : nil
        }
        return target
    }
    private var canUndoClosedTerminalFromMenu:Bool {
        guard let d = desktop, d.canUndoClose else { return false }
        if NSApp.modalWindow != nil || d.missionControl.isOpen { return false }
        let responder = NSApp.keyWindow?.firstResponder
        if responder is NSTextView { return false }
        if responder is GhosttyNSView { return true }
        return d.mode == "terminal"
    }
    func validateMenuItem(_ menuItem:NSMenuItem) -> Bool {
        if menuItem.action == #selector(undoAction(_:)) {
            if NSApp.modalWindow == nil, desktop?.missionControl.isOpen != true,
               NSApp.keyWindow?.firstResponder is GhosttyNSView {
                if desktop?.canUndoClose == true {
                    menuItem.title = "Undo Close Terminal"
                    return true
                }
                menuItem.title = "Undo"
                return false
            }
            let probe = NSMenuItem(title:"Undo",action:Selector(("undo:")),keyEquivalent:"")
            if nativeUndoTarget(for:probe) != nil {
                menuItem.title = probe.title.isEmpty ? "Undo" : probe.title
                return true
            }
            if canUndoClosedTerminalFromMenu {
                menuItem.title = "Undo Close Terminal"
                return true
            }
            menuItem.title = "Undo"
            return false
        }
        if menuItem.action == #selector(invoke(_:)) {
            if (menuItem.representedObject as? String) == "restore" {
                return desktop?.canUndoClose == true
            }
            if (menuItem.representedObject as? String) == "resumeAll" {
                return desktop?.hasResumablePanes == true
            }
            if let act = menuItem.representedObject as? String,
               act == "turnOutline" || act == "prevTurn" || act == "nextTurn" {
                guard let d = desktop, !d.missionControl.isOpen,
                      let pane = d.activeTerminalPane, !pane.session.turns.isEmpty else {
                    return false
                }
                return true
            }
        }
        return true
    }
    @objc func undoAction(_ sender:Any?) {
        if NSApp.modalWindow == nil, desktop?.missionControl.isOpen != true,
           NSApp.keyWindow?.firstResponder is GhosttyNSView {
            if desktop?.canUndoClose == true { desktop?.perform("restore") }
            return
        }
        let probe = NSMenuItem(title:"Undo",action:Selector(("undo:")),keyEquivalent:"")
        if let target = nativeUndoTarget(for:probe) {
            NSApp.sendAction(Selector(("undo:")),to:target,from:sender)
            return
        }
        if canUndoClosedTerminalFromMenu {
            desktop?.perform("restore")
        }
    }
    func applyShortcuts(_ config: UserConfig) {
        let resolved = config.resolvedShortcuts()
        var claimed = Set<String>()
        for (actionID, menuItem) in shortcutItems {
            if let spec = resolved[actionID] ?? nil {
                menuItem.keyEquivalent = spec.key
                menuItem.keyEquivalentModifierMask = spec.modifierFlags
                claimed.insert(spec.canonical)
            } else {
                menuItem.keyEquivalent = ""
                menuItem.keyEquivalentModifierMask = []
            }
        }
        if let alt = workspaceAlternateItem {
            if claimed.contains("cmd+t") || (resolved["workspace"] ?? nil) == nil {
                alt.keyEquivalent = ""
                alt.keyEquivalentModifierMask = []
            } else {
                alt.keyEquivalent = "t"
                alt.keyEquivalentModifierMask = [.command]
            }
        }
    }

    func menus(_ name:String) {
        shortcutItems.removeAll()
        workspaceAlternateItem = nil
        let bar = NSMenu()
        func addMenu(_ title:String,_ menu:NSMenu? = nil) -> NSMenu {
            let item = NSMenuItem()
            item.submenu = menu ?? NSMenu(title:title)
            bar.addItem(item)
            return item.submenu!
        }
        func native(_ menu:NSMenu,_ title:String,_ key:String,_ sel:Selector,_ flags:NSEvent.ModifierFlags = [.command]) {
            let item = menu.addItem(withTitle:title,action:sel,keyEquivalent:key)
            item.keyEquivalentModifierMask = flags
        }
        @discardableResult func item(_ menu:NSMenu,_ title:String,_ key:String,_ action:String,_ flags:NSEvent.ModifierFlags = [.command], registerShortcut:Bool = true) -> NSMenuItem {
            let i = menu.addItem(withTitle:title,action:#selector(invoke(_:)),keyEquivalent:key)
            i.keyEquivalentModifierMask = flags
            i.target = self
            i.representedObject = action
            if registerShortcut && ShortcutAction.byID[action] != nil {
                shortcutItems[action] = i
            }
            return i
        }
        let app = addMenu(name)
        native(app,"About "+name,"",#selector(NSApplication.orderFrontStandardAboutPanel(_:)))
        app.addItem(.separator())
        item(app,"Settings…",",","settings")
        app.addItem(.separator())
        native(app,"Hide "+name,"h",#selector(NSApplication.hide(_:)))
        native(app,"Hide Others","h",#selector(NSApplication.hideOtherApplications(_:)),[.command,.option])
        native(app,"Show All","",#selector(NSApplication.unhideAllApplications(_:)))
        app.addItem(.separator())
        app.addItem(withTitle:"Quit "+name,action:#selector(Desktop.requestQuit(_:)),keyEquivalent:"q").target = desktop
        let file = addMenu("File")
        item(file,"New Workspace","n","workspace")
        let alternate = item(file,"New Workspace","t","workspace", registerShortcut:false)
        alternate.isHidden = true
        alternate.allowsKeyEquivalentWhenHidden = true
        workspaceAlternateItem = alternate
        item(file,"Open Folder…","o","open")
        item(file,"New Tab in Pane","t","tab",[.command,.option])
        item(file,"Reopen Closed Terminal","t","restore",[.command,.shift])
        item(file,"Resume All Sessions","","resumeAll")
        file.addItem(.separator())
        item(file,"Split Right","d","x")
        item(file,"Split Down","d","y",[.command,.shift])
        item(file,"Rename Terminal…","r","rename")
        item(file,"Rename Workspace…","r","workspaceName",[.command,.shift])
        item(file,"Close Terminal","w","close")
        let edit = addMenu("Edit")
        let undoItem = edit.addItem(withTitle:"Undo",action:#selector(undoAction(_:)),keyEquivalent:"z")
        undoItem.keyEquivalentModifierMask = [.command]
        undoItem.target = self
        for (label,key,selector) in [("Redo","Z","redo:"),("Cut","x","cut:"),
                                      ("Copy","c","copy:"),("Paste","v","paste:"),("Select All","a","selectAll:")] {
            native(edit,label,key.lowercased(),NSSelectorFromString(selector),key == "Z" ? [.command,.shift] : [.command])
        }
        edit.addItem(.separator())
        item(edit,"Find in Terminal","f","find")
        item(edit,"Clear Screen","k","clear",[.command,.option])
        let view = addMenu("View")
        item(view,"Mission Control…","k","missionControl")
        view.addItem(.separator())
        item(view,"Toggle Sidebar","b","sidebar")
        item(view,"Chief Command Deck","0","openChief")
        item(view,"Toggle Chief","j","chief")
        item(view,"Workspace Manifold","b","board",[.command,.shift])
        item(view,"Zoom Pane","\r","zoom",[.command,.shift])
        view.addItem(.separator())
        item(view,"Larger Text","=","bigger")
        item(view,"Smaller Text","-","smaller")
        item(view,"Reset Text Size","0","resetFont",[.command,.option])
        item(view,"Toggle Full Screen","f","fullscreen",[.command,.control])
        let window = addMenu("Window")
        native(window,"Minimize","m",#selector(NSWindow.performMiniaturize(_:)))
        item(window,"Previous Terminal","[","previous",[.command,.shift])
        item(window,"Next Terminal","]","next",[.command,.shift])
        item(window,"Next Split","]","nextSplit")
        item(window,"Next Unread","u","nextAttention",[.command,.shift])
        window.addItem(.separator())
        item(window,"Turn Outline…","j","turnOutline",[.command,.shift])
        item(window,"Previous Turn","\u{F700}","prevTurn")
        item(window,"Next Turn","\u{F701}","nextTurn")
        window.addItem(.separator())
        for n in 1...9 { item(window,"Workspace \(n)",String(n),"space-\(n-1)") }
        window.addItem(.separator())
        item(window,"Reload Interface","r","reload",[.command,.option])
        item(window,"Restart Controller","","restart")
        picker.delegate = self
        _ = addMenu("Terminals",picker)
        NSApp.mainMenu = bar
    }
}
