
// Native terminal view derived from cmux's GhosttyNSView and TerminalSurface.
// Copyright Manaflow, Inc. and contributors, modified for geju. See app/LICENSE.
import AppKit
import Carbon.HIToolbox
import GhosttyKit
import UniformTypeIdentifiers

final class GhosttyNSView: NSView {
    let context = TerminalContext()
    let runtime: GhosttyRuntime
    let surfaceID: String
    private(set) var terminal: ghostty_surface_t?
    private var visible = false
    private var pixelSize = CGSize.zero
    private var cachedTTY: String?
    private var tracking: NSTrackingArea?
    private var marked = NSAttributedString(string: "")
    private var markSelection = NSRange(location:NSNotFound,length:0)
    let terminalAccessibilityText = TerminalAccessibilityText()
    var numpadIMECommitDeduplicator = NumpadIMECommitDeduplicator()
    var externalCommittedTextDepth = 0
    var keyTextAccumulator: [String]?
    var receive: (TerminalEvent)->Void = { _ in }
    var onFocus: ()->Void = {}
    var onHuman: ()->Void = {}
    var baseDirectories: ()->[String] = { [] }
    var hoveredLink: String = ""
    private var contextResolution: TerminalResolution?

    init(runtime: GhosttyRuntime, surfaceID: String) {
        self.runtime = runtime
        self.surfaceID = surfaceID
        super.init(frame:NSRect(x:0,y:0,width:700,height:450))
        wantsLayer = true
        context.view = self
        registerForDraggedTypes([.fileURL,.string])
    }
    required init?(coder: NSCoder) { nil }
    override var acceptsFirstResponder: Bool { true }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    func attach(directory: String, environment: [String:String], command: String? = nil) throws {
        guard terminal == nil, context.view === self, let app = runtime.app else { throw HostError("Terminal host unavailable") }
        var c = ghostty_surface_config_new()
        c.platform_tag = GHOSTTY_PLATFORM_MACOS
        c.platform = ghostty_platform_u(macos:ghostty_platform_macos_s(nsview:Unmanaged.passUnretained(self).toOpaque()))
        c.scale_factor = Double(window?.backingScaleFactor ?? 2)
        c.userdata = Unmanaged.passUnretained(context).toOpaque()
        c.pty_tee_userdata = c.userdata
        c.pty_tee_cb = { data,ptr,len in
            if let ptr, let c = TerminalContext.from(data) { c.output.append(UnsafeRawBufferPointer(start:ptr,count:Int(len))) }
        }
        var storage = [UnsafeMutablePointer<CChar>]()
        defer { storage.forEach { free($0) } }
        func cstr(_ s:String) -> UnsafePointer<CChar> {
            let p = strdup(s)!
            storage.append(p)
            return UnsafePointer(p)
        }
        if let command { c.command = cstr(command) }
        c.working_directory = cstr(directory)
        c.initial_input = cstr("")
        var vars = environment.map { ghostty_env_var_s(key:cstr($0.key),value:cstr($0.value)) }
        terminal = vars.withUnsafeMutableBufferPointer { p in
            c.env_vars = p.baseAddress
            c.env_var_count = p.count
            return ghostty_surface_new(app,&c)
        }
        guard let terminal else { throw HostError("Ghostty could not start a terminal") }
        ghostty_surface_set_focus(terminal,false)
        ghostty_surface_set_occlusion(terminal,false)
        updateScale()
    }

    func shutdown() {
        context.view = nil
        let surface = terminal
        terminal = nil
        if surface != nil { detachRenderer() }
        removeFromSuperview()
        if let surface { runtime.retire(surface, owner:self) }
    }

    // Adapted from cmux's TerminalSurfaceRuntimeDisplayLayer. Ghostty's
    // IOSurfaceLayer can receive a final display after removal. Disconnect its
    // unretained renderer pointers on main before a worker frees the renderer.
    private func detachRenderer() {
        guard let layer, let type = object_getClass(layer) else { return }
        func slot(_ name:String) -> Int? {
            guard let ivar = class_getInstanceVariable(type,name),
                  let encoding = ivar_getTypeEncoding(ivar), String(cString:encoding) == "@" else { return nil }
            return ivar_getOffset(ivar)
        }
        guard let callback = slot("display_cb"), let context = slot("display_ctx") else { return }
        let raw = Unmanaged.passUnretained(layer).toOpaque()
        for offset in [callback,context] {
            raw.storeBytes(of:nil as UnsafeMutableRawPointer?, toByteOffset:offset, as:UnsafeMutableRawPointer?.self)
        }
    }

    var foreground: Int32 {
        guard let t = terminal else { return 0 }
        return Int32(exactly:ghostty_surface_foreground_pid(t)) ?? 0
    }
    var tty: String? {
        if let cachedTTY { return cachedTTY }
        guard let t = terminal else { return nil }
        let v = ghostty_surface_tty_name(t)
        defer { ghostty_string_free(v) }
        guard let p = v.ptr, v.len > 0 else { return nil }
        let path = String(decoding:Data(bytes:p,count:Int(v.len)),as:UTF8.self)
        cachedTTY = (path as NSString).lastPathComponent
        return cachedTTY
    }
    var grid: (Int,Int) {
        guard let t = terminal else { return (0,0) }
        let v = ghostty_surface_size(t)
        return (Int(v.columns),Int(v.rows))
    }
    var hasEmptyPrompt: Bool {
        guard let t = terminal, !hasMarkedText(), !ghostty_surface_is_alternate_screen(t) else { return false }
        var input = ghostty_surface_prompt_input_s()
        return ghostty_surface_prompt_input(t,&input) && input.length == 0 && !input.has_selection
    }

    func inboxEditorMatches(agent: Agent, staged: Bool, untouched: Bool) -> Bool {
        guard let t = terminal, !hasMarkedText(), !ghostty_surface_has_selection(t) else { return false }
        var grid = ghostty_surface_grid_metrics_s()
        guard ghostty_surface_grid_metrics(t, &grid), grid.cursor_in_viewport,
              grid.columns >= 20, grid.cursor_row < grid.rows, grid.rows - grid.cursor_row <= 10,
              turnViewport()?.live == true else { return false }
        let end = Int(grid.cursor_row)
        var lines = [String]()
        for row in (staged ? max(0,end - 3) : end)...end {
            guard let line = readViewportText(from:(0,row), to:(Int(grid.columns) - 1,row)) else { return false }
            lines.append(line.trimmingCharacters(in:.newlines))
        }
        return InboxWake.matchesEditor(lines, column:Int(grid.cursor_column), agent:agent, staged:staged, untouched:untouched)
    }

    func updateScale() {
        guard let t = terminal, let window else { return }
        let s = window.backingScaleFactor
        ghostty_surface_set_content_scale(t,s,s)
        if let n = window.screen?.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber {
            ghostty_surface_set_display_id(t,n.uint32Value)
        }
        pixelSize = .zero
        resize()
    }
    override func viewDidChangeBackingProperties() { super.viewDidChangeBackingProperties(); updateScale() }
    override func setFrameSize(_ newSize: NSSize) { super.setFrameSize(newSize); resize() }
    private func resize() {
        let size = convertToBacking(bounds).size
        guard let t = terminal, size != pixelSize, size.width >= 1, size.height >= 1 else { return }
        pixelSize = size
        ghostty_surface_set_size(t,UInt32(size.width.rounded()),UInt32(size.height.rounded()))
    }
    func show(_ value: Bool, dim: Bool = false) {
        isHidden = !value
        alphaValue = dim ? 0.72 : 1
        guard let t = terminal, visible != value else { return }
        visible = value
        ghostty_surface_set_occlusion(t,value)
        if value { resize(); ghostty_surface_refresh(t) }
    }
    override func becomeFirstResponder() -> Bool {
        guard let t = terminal, !isHidden else { return false }
        ghostty_surface_set_focus(t,true)
        onFocus()
        return true
    }
    override func resignFirstResponder() -> Bool {
        if let t = terminal { ghostty_surface_set_focus(t,false) }
        return true
    }

    func readText(_ tag: ghostty_point_tag_e = GHOSTTY_POINT_ACTIVE) -> String? {
        guard let t = terminal else { return nil }
        var text = ghostty_text_s()
        let selection = ghostty_selection_s(
            top_left:ghostty_point_s(tag:tag,coord:GHOSTTY_POINT_COORD_TOP_LEFT,x:0,y:0),
            bottom_right:ghostty_point_s(tag:tag,coord:GHOSTTY_POINT_COORD_BOTTOM_RIGHT,x:0,y:0),rectangle:false)
        guard ghostty_surface_read_text(t,selection,&text) else { return nil }
        defer { ghostty_surface_free_text(t,&text) }
        guard let p = text.text else { return "" }
        return String(decoding:Data(bytes:p,count:Int(text.text_len)),as:UTF8.self)
    }
    func vtTail(rows:Int) -> (Data,UInt64)? {
        guard let t = terminal else { return nil }
        var text = ghostty_text_s(), seq: UInt64 = 0
        guard ghostty_surface_read_screen_tail_vt_with_output_sequence(t,UInt(max(1,min(5000,rows))),131072,&text,&seq) else { return nil }
        defer { ghostty_surface_free_text(t,&text) }
        guard let p = text.text else { return (Data(),seq) }
        return (Data(bytes:p,count:Int(text.text_len)),seq)
    }
    func readSelectionSnapshot() -> (string:String,range:NSRange)? {
        guard let t = terminal, ghostty_surface_has_selection(t) else { return nil }
        var text = ghostty_text_s()
        guard ghostty_surface_read_selection(t,&text) else { return nil }
        defer { ghostty_surface_free_text(t,&text) }
        guard let p = text.text else { return nil }
        return (String(decoding:Data(bytes:p,count:Int(text.text_len)),as:UTF8.self),
                NSRange(location:Int(text.offset_start),length:Int(text.offset_len)))
    }
    func binding(_ action: String) {
        if let t = terminal { _ = ghostty_surface_binding_action(t,action,UInt(action.utf8.count)) }
    }
    @objc func copy(_ sender:Any?) {
        guard let s = readSelectionSnapshot()?.string else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(s,forType:.string)
    }
    @objc func paste(_ sender:Any?) {
        if let s = NSPasteboard.general.string(forType:.string) { ownerPaste(s) }
    }
    @objc override func selectAll(_ sender:Any?) { binding("select_all") }
    func ownerPaste(_ text:String) {
        guard !text.isEmpty else { return }
        onHuman()
        if text.contains("\n") || text.contains("\r") || text.contains("\u{1b}") {
            let alert = NSAlert()
            alert.messageText = "Paste multiple lines into this terminal?"
            alert.informativeText = "The shell may execute pasted lines. Check the destination and text first.\n\n" + String(text.prefix(380))
            alert.addButton(withTitle:"Cancel")
            alert.addButton(withTitle:"Paste")
            guard alert.runModal() == .alertSecondButtonReturn, window?.firstResponder === self else { return }
        }
        pasteText(text.replacingOccurrences(of:"\u{1b}",with:""))
    }
    func pasteText(_ text:String) {
        guard let t = terminal else { return }
        text.withCString { ghostty_surface_text(t,$0,UInt(text.utf8.count)) }
    }
    func typeText(_ text:String) {
        guard let t = terminal else { return }
        text.withCString { ghostty_surface_text_input(t,$0,UInt(text.utf8.count)) }
    }

    @discardableResult
    func sendKey(code: UInt16, action: ghostty_input_action_e = GHOSTTY_ACTION_PRESS,
                 flags: NSEvent.ModifierFlags = [], consumed: NSEvent.ModifierFlags = [],
                 unshifted: UInt32 = 0, text: String? = nil) -> Bool {
        guard let t = terminal else { return false }
        var key = ghostty_input_key_s()
        key.keycode = UInt32(code)
        key.action = action
        key.mods = cmuxGhosttyModsFromFlags(modifierFlagsRawValue:flags.rawValue)
        key.consumed_mods = cmuxGhosttyModsFromFlags(modifierFlagsRawValue:consumed.rawValue)
        key.unshifted_codepoint = unshifted
        key.composing = hasMarkedText()
        if let text, shouldSendText(text) {
            return text.withCString { key.text = $0; return ghostty_surface_key(t,key) }
        }
        return ghostty_surface_key(t,key)
    }


    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect:.zero,options:[.activeInKeyWindow,.mouseMoved,.mouseEnteredAndExited,.inVisibleRect],
                                  owner:self,userInfo:nil)
        tracking = area
        addTrackingArea(area)
    }

    // The cursor rect owns the toy, so AppKit can still hand the pointer
    // back to a divider, a drag or another window normally.
    var petCursor: NSCursor? {
        didSet {
            guard oldValue !== petCursor, let w = window as? WorkspaceWindow else { return }
            w.invalidateCursorRects(for: self)
            guard w.isKeyWindow, !w.suppressTerminalCursor, w.dragCursor == nil else { return }
            if let petCursor { petCursor.set() }
            else if w.petCursor == nil && NSCursor.current === oldValue { NSCursor.iBeam.set() }
        }
    }

    override func resetCursorRects() {
        if let w = window as? WorkspaceWindow {
            if let cursor = w.dragCursor { addCursorRect(bounds,cursor:cursor); return }
            if w.suppressTerminalCursor { return }
            if let cursor = petCursor ?? w.petCursor { addCursorRect(bounds,cursor:cursor); return }
        }
        var r = bounds
        if let stage = superview as? StageView, let overlay = stage.trenchOverlay {
            r = overlay.trimTerminalCursorRect(r, in:self)
        }
        if !r.isEmpty { addCursorRect(r,cursor:petCursor ?? .iBeam) }
    }

    private func move(_ event:NSEvent) {
        guard let t = terminal else { return }
        let p = convert(event.locationInWindow,from:nil)
        ghostty_surface_mouse_pos(t,p.x,bounds.height-p.y,
            cmuxGhosttyMouseModsFromFlags(modifierFlagsRawValue:event.modifierFlags.rawValue))
    }
    private func button(_ event:NSEvent,_ which:ghostty_input_mouse_button_e,_ pressed:Bool) {
        guard let t = terminal else { return }
        if pressed { onHuman(); window?.makeFirstResponder(self) }
        move(event)
        _ = ghostty_surface_mouse_button(t,pressed ? GHOSTTY_MOUSE_PRESS : GHOSTTY_MOUSE_RELEASE,which,
            cmuxGhosttyMouseModsFromFlags(modifierFlagsRawValue:event.modifierFlags.rawValue))
    }
    override func mouseDown(with event:NSEvent) { button(event,GHOSTTY_MOUSE_LEFT,true) }
    override func mouseUp(with event:NSEvent) { button(event,GHOSTTY_MOUSE_LEFT,false) }
    override func otherMouseDown(with event:NSEvent) { button(event,GHOSTTY_MOUSE_MIDDLE,true) }
    override func otherMouseUp(with event:NSEvent) { button(event,GHOSTTY_MOUSE_MIDDLE,false) }
    override func mouseDragged(with event:NSEvent) { move(event) }
    override func mouseMoved(with event:NSEvent) { move(event) }
    override func mouseEntered(with event:NSEvent) { move(event) }
    override func otherMouseDragged(with event:NSEvent) { move(event) }
    override func rightMouseDragged(with event:NSEvent) { move(event) }
    override func mouseExited(with event:NSEvent) {
        hoveredLink = ""
        if let t = terminal { ghostty_surface_mouse_pos(t,-1,-1,GHOSTTY_MODS_NONE) }
    }
    private func readViewportText(from: (Int, Int), to: (Int, Int)) -> String? {
        guard let t = terminal else { return nil }
        var text = ghostty_text_s()
        let selection = ghostty_selection_s(
            top_left: ghostty_point_s(tag: GHOSTTY_POINT_VIEWPORT, coord: GHOSTTY_POINT_COORD_EXACT,
                                      x: UInt32(max(0, from.0)), y: UInt32(max(0, from.1))),
            bottom_right: ghostty_point_s(tag: GHOSTTY_POINT_VIEWPORT, coord: GHOSTTY_POINT_COORD_EXACT,
                                          x: UInt32(max(0, to.0)), y: UInt32(max(0, to.1))),
            rectangle: false)
        guard ghostty_surface_read_text(t, selection, &text) else { return nil }
        defer { ghostty_surface_free_text(t, &text) }
        guard let p = text.text else { return "" }
        return String(decoding: Data(bytes: p, count: Int(text.text_len)), as: UTF8.self)
    }
    private func viewportCandidates(at point: NSPoint) -> [String] {
        guard let t = terminal else { return [] }
        var metrics = ghostty_surface_grid_metrics_s()
        guard ghostty_surface_grid_metrics(t, &metrics),
              metrics.columns > 0, metrics.rows > 0,
              metrics.cell_width > 0, metrics.cell_height > 0 else { return [] }
        let cols = Int(metrics.columns)
        let rows = Int(metrics.rows)
        let topY = bounds.height - point.y
        let col = Int(floor((point.x - metrics.padding_left) / metrics.cell_width))
        let row = Int(floor((topY - metrics.padding_top) / metrics.cell_height))
        guard (0..<cols).contains(col), (0..<rows).contains(row) else { return [] }
        guard let cell = readViewportText(from: (col, row), to: (col, row)) else { return [] }
        let isWhitespaceCell = cell.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if isWhitespaceCell {
            // Ghostty trims trailing empty cells on a row; bail out on blank margin past the last
            // character, while still allowing clicks on spaces inside quoted paths or markdown links.
            guard let rest = readViewportText(from: (col, row), to: (cols - 1, row)),
                  !rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
        }
        let startRow = max(0, row - 2)
        let endRow = min(rows - 1, row + 2)
        guard let windowText = readViewportText(from: (0, startRow), to: (cols - 1, endRow)),
              !windowText.isEmpty,
              let prefix = readViewportText(from: (0, startRow), to: (col, row)) else { return [] }
        let windowChars = Array(windowText)
        var cursorIndex: Int
        if prefix.isEmpty {
            cursorIndex = 0
        } else {
            cursorIndex = max(0, min(prefix.count - 1, windowChars.count - 1))
            if isWhitespaceCell,
               !windowChars[cursorIndex].isWhitespace,
               prefix.count < windowChars.count,
               windowChars[prefix.count].isWhitespace {
                cursorIndex = prefix.count
            }
        }
        return TerminalPathResolver.extractCandidates(from: windowText, at: cursorIndex)
    }
    private func contextURL(from sender: Any?) -> URL? {
        if let url = (sender as? NSMenuItem)?.representedObject as? URL { return url }
        switch contextResolution?.primaryTarget {
        case let .file(url)?, let .web(url)?: return url
        case nil: return nil
        }
    }
    @objc private func revealContextFile(_ sender: Any?) {
        guard let url = contextURL(from: sender), url.isFileURL else { return }
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }
    @objc private func openContextTarget(_ sender: Any?) {
        guard let url = contextURL(from: sender) else { return }
        NSWorkspace.shared.open(url)
    }
    @objc private func copyContextTarget(_ sender: Any?) {
        guard let url = contextURL(from: sender) else { return }
        let value = url.isFileURL ? url.path : url.absoluteString
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(value, forType: .string)
    }
    override func rightMouseDown(with event:NSEvent) {
        guard let t = terminal else { return }
        if ghostty_surface_mouse_captured(t) { button(event,GHOSTTY_MOUSE_RIGHT,true); return }
        window?.makeFirstResponder(self)
        let point = convert(event.locationInWindow, from: nil)
        contextResolution = TerminalPathResolver.resolveMatches(
            hoveredLink: hoveredLink,
            selectedText: readSelectionSnapshot()?.string,
            cursorCandidates: viewportCandidates(at: point),
            baseDirectories: baseDirectories()
        )
        let menu = NSMenu()
        func addItem(_ title: String, action: Selector, url: URL) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            item.target = self
            item.representedObject = url
        }
        switch contextResolution {
        case let .files(matches)? where matches.count == 1:
            let url = matches[0].url
            addItem("Reveal in Finder", action: #selector(revealContextFile(_:)), url: url)
            addItem("Open", action: #selector(openContextTarget(_:)), url: url)
            addItem("Copy Path", action: #selector(copyContextTarget(_:)), url: url)
            menu.addItem(.separator())
        case let .files(matches)? where matches.count > 1:
            let primary = matches[0]
            addItem("Reveal “\(primary.displayPath)” in Finder", action: #selector(revealContextFile(_:)), url: primary.url)
            addItem("Open “\(primary.displayPath)”", action: #selector(openContextTarget(_:)), url: primary.url)
            addItem("Copy Path", action: #selector(copyContextTarget(_:)), url: primary.url)
            let othersItem = NSMenuItem(title: "Other Matching Paths", action: nil, keyEquivalent: "")
            let submenu = NSMenu(title: "Other Matching Paths")
            for match in matches.dropFirst().prefix(7) {
                let sub = submenu.addItem(withTitle: match.displayPath, action: #selector(revealContextFile(_:)), keyEquivalent: "")
                sub.target = self
                sub.representedObject = match.url
            }
            othersItem.submenu = submenu
            menu.addItem(othersItem)
            menu.addItem(.separator())
        case let .web(url)?:
            addItem("Open Link", action: #selector(openContextTarget(_:)), url: url)
            addItem("Copy Link", action: #selector(copyContextTarget(_:)), url: url)
            menu.addItem(.separator())
        default: break
        }
        for (title,action) in [("Copy",#selector(copy(_:))),("Paste",#selector(paste(_:))),
                                ("Select All",#selector(selectAll(_:)))] {
            menu.addItem(withTitle:title,action:action,keyEquivalent:"").target = self
        }
        NSMenu.popUpContextMenu(menu,with:event,for:self)
    }
    override func rightMouseUp(with event:NSEvent) {
        if let t = terminal, ghostty_surface_mouse_captured(t) { button(event,GHOSTTY_MOUSE_RIGHT,false) }
    }
    override func scrollWheel(with event:NSEvent) {
        guard let t = terminal else { return }
        let precise = event.hasPreciseScrollingDeltas
        var m:Int32 = 0
        switch event.momentumPhase {
        case .began: m = Int32(GHOSTTY_MOUSE_MOMENTUM_BEGAN.rawValue)
        case .changed: m = Int32(GHOSTTY_MOUSE_MOMENTUM_CHANGED.rawValue)
        case .ended: m = Int32(GHOSTTY_MOUSE_MOMENTUM_ENDED.rawValue)
        case .cancelled: m = Int32(GHOSTTY_MOUSE_MOMENTUM_CANCELLED.rawValue)
        default: break
        }
        let multiplier: CGFloat = precise ? 2 : 1
        ghostty_surface_mouse_scroll(t,event.scrollingDeltaX*multiplier,event.scrollingDeltaY*multiplier,
            ghostty_input_scroll_mods_t((m << 1) | (precise ? 1 : 0)))
    }
    override func draggingEntered(_ sender:NSDraggingInfo) -> NSDragOperation { .copy }
    override func performDragOperation(_ sender:NSDraggingInfo) -> Bool {
        let paste = sender.draggingPasteboard
        let urls = paste.readObjects(forClasses:[NSURL.self],options:[.urlReadingFileURLsOnly:true]) as? [URL]
        let text = urls?.map { "'" + $0.path.replacingOccurrences(of:"'",with:"'\\''") + "'" }.joined(separator:" ")
        guard let s = (text?.isEmpty == false ? text : paste.string(forType:.string)) else { return false }
        window?.makeFirstResponder(self)
        ownerPaste(s)
        return true
    }

    override func keyDown(with event: NSEvent) {
        guard let t = terminal else { return }
        onHuman()
        let flags = event.modifierFlags
        let converted = ghostty_surface_key_translation_mods(t,cmuxGhosttyModsFromFlags(modifierFlagsRawValue:flags.rawValue))
        let translate = cmuxTranslationModifierFlags(original:flags,ghosttyTranslationMods:converted)
        var effective = event
        if translate != flags, let chars = event.characters(byApplyingModifiers:translate),
           let other = NSEvent.keyEvent(with:.keyDown,location:event.locationInWindow,modifierFlags:translate,
               timestamp:event.timestamp,windowNumber:event.windowNumber,context:nil,characters:chars,
               charactersIgnoringModifiers:event.charactersIgnoringModifiers ?? "",isARepeat:event.isARepeat,keyCode:event.keyCode) {
            effective = KeyboardLayout.textInputEvent(for:event,translatedEvent:other,config:runtime.config)
        }
        let before = (marked.string,markSelection)
        keyTextAccumulator = []
        if !flags.contains(.command) && (!flags.contains(.control) || hasMarkedText()) {
            interpretKeyEvents([effective])
        }
        let inserted = keyTextAccumulator ?? []
        keyTextAccumulator = nil
        if shouldSuppressGhosttyKeyForwardingAfterIMEHandling(before:before,after:(marked.string,markSelection),
            accumulatedText:inserted,event:event,inputSourceId:before.0.isEmpty && marked.length == 0 ? nil : KeyboardLayout.id) { return }
        if !inserted.isEmpty && (!before.0.isEmpty || hasMarkedText() || inserted.count > 1) {
            typeText(inserted.joined())
            return
        }
        var text = inserted.first ?? effective.characters ?? ""
        if let scalar = text.unicodeScalars.first, (0xf700...0xf8ff).contains(scalar.value) { text = "" }
        if inserted.isEmpty && flags.contains(.numericPad) { notePotentialDeferredNumpadIMECommit(text:text,event:event) }
        let base = event.characters(byApplyingModifiers:[])?.unicodeScalars.first?.value ?? 0
        sendKey(code:event.keyCode,action:event.isARepeat ? GHOSTTY_ACTION_REPEAT : GHOSTTY_ACTION_PRESS,
                flags:flags,consumed:translate.intersection([.shift,.option]), unshifted:base,text:text)
    }
    override func keyUp(with event:NSEvent) {
        if !hasMarkedText() { sendKey(code:event.keyCode,action:GHOSTTY_ACTION_RELEASE,flags:event.modifierFlags) }
    }
    override func flagsChanged(with event:NSEvent) {
        if let action = ghostty_input_action_e.modifierActionForFlagsChanged(keyCode:event.keyCode,
            modifierFlagsRawValue:event.modifierFlags.rawValue) {
            sendKey(code:event.keyCode,action:action,flags:event.modifierFlags)
        }
    }
    override func doCommand(by selector: Selector) {}
    override func insertText(_ insertString:Any) { insertText(insertString,replacementRange:NSRange(location:NSNotFound,length:0)) }
}

extension GhosttyNSView: NSTextInputClient {
    func selectedRange() -> NSRange { readSelectionSnapshot()?.range ?? NSRange(location:NSNotFound,length:0) }
    func hasMarkedText() -> Bool { marked.length > 0 }
    func markedRange() -> NSRange { hasMarkedText() ? NSRange(location:0,length:marked.length) : NSRange(location:NSNotFound,length:0) }
    func validAttributesForMarkedText() -> [NSAttributedString.Key] { [] }
    func attributedSubstring(forProposedRange range:NSRange, actualRange:NSRangePointer?) -> NSAttributedString? {
        guard let r = clampedMarkedTextRange(range,markedLength:marked.length) else { return nil }
        actualRange?.pointee = r
        return marked.attributedSubstring(from:r)
    }
    func characterIndex(for point:NSPoint) -> Int { NSNotFound }
    func firstRect(forCharacterRange range:NSRange, actualRange:NSRangePointer?) -> NSRect {
        guard let t = terminal, let window else { return .zero }
        var x=0.0,y=0.0,w=0.0,h=0.0
        ghostty_surface_ime_point(t,&x,&y,&w,&h)
        return window.convertToScreen(convert(NSRect(x:x,y:bounds.height-y-h,width:max(1,w),height:max(1,h)),to:nil))
    }
    func setMarkedText(_ text:Any, selectedRange:NSRange,replacementRange:NSRange) {
        onHuman()
        marked = text as? NSAttributedString ?? NSAttributedString(string:text as? String ?? "")
        markSelection = normalizedMarkedSelectionRange(selectedRange,markedLength:marked.length)
        if let t = terminal { marked.string.withCString { ghostty_surface_preedit(t,$0,UInt(marked.string.utf8.count)) } }
    }
    func unmarkText() {
        marked = NSAttributedString(string:"")
        markSelection = NSRange(location:NSNotFound,length:0)
        if let t = terminal { ghostty_surface_preedit(t,nil,0) }
    }
    func insertText(_ value:Any,replacementRange:NSRange) {
        let text = (value as? NSAttributedString)?.string ?? value as? String ?? ""
        if shouldSuppressDeferredNumpadIMECommit(text) { return }
        if hasMarkedText() { unmarkText() }
        if keyTextAccumulator != nil { keyTextAccumulator?.append(text) }
        else { onHuman(); typeText(text) }
    }
}
