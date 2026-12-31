
import Foundation

/// Each split contains a group of tabs. Hidden tabs retain their own terminal.
struct PaneTree: Codable, Equatable {
    var key = id()
    var tabs = [id()]
    var tab = 0
    var axis = "x"
    var ratio = 0.5
    var children: [PaneTree] = []

    var all: [String] { children.isEmpty ? tabs : children.flatMap(\.all) }
    var visible: [String] { children.isEmpty ? (tabs.indices.contains(tab) ? [tabs[tab]] : []) : children.flatMap(\.visible) }
    var leafKeys: [String] { children.isEmpty ? [key] : children.flatMap(\.leafKeys) }
    var allNodeKeys: [String] { [key] + children.flatMap(\.allNodeKeys) }
    var asJSON: JSON {
        if children.isEmpty { return ["key":key, "tabs":tabs, "tab":tab] }
        return ["key":key, "axis":axis, "ratio":ratio,"children":children.map(\.asJSON)]
    }

    func valid(_ depth: Int = 0) -> Bool {
        guard depth < 32, ratio.isFinite, (0.1...0.9).contains(ratio), UUID(uuidString:key) != nil else { return false }
        if children.isEmpty { return tabs.indices.contains(tab) && tabs.allSatisfy { UUID(uuidString:$0) != nil } }
        return children.count == 2 && tabs.isEmpty && ["x","y"].contains(axis) && children.allSatisfy { $0.valid(depth+1) }
    }

    @discardableResult
    mutating func edit(_ target: String, _ block: (inout PaneTree)->Void) -> Bool {
        if key == target || tabs.contains(target) { block(&self); return true }
        for i in children.indices where children[i].edit(target, block) { return true }
        return false
    }

    mutating func remove(_ surface: String) {
        if let i = tabs.firstIndex(of:surface) {
            tabs.remove(at:i)
            if tab > i || tab == tabs.count { tab = max(0,tab-1) }
        } else if let i = children.firstIndex(where:{$0.all.contains(surface)}) {
            children[i].remove(surface)
            if children[i].all.isEmpty { self = children[1-i] }
        }
    }

    struct SplitContext: Equatable {
        let parentKey: String
        let axis: String
        let ratio: Double
        let wasFirst: Bool
        let siblingNodeKey: String
        let siblingSurface: String
    }

    func parentSplit(ofLeafContaining surface: String) -> SplitContext? {
        guard children.count == 2 else { return nil }
        if children[0].children.isEmpty && children[0].tabs.contains(surface) {
            return SplitContext(parentKey: key, axis: axis, ratio: ratio, wasFirst: true,
                                siblingNodeKey: children[1].key, siblingSurface: children[1].all.first ?? "")
        }
        if children[1].children.isEmpty && children[1].tabs.contains(surface) {
            return SplitContext(parentKey: key, axis: axis, ratio: ratio, wasFirst: false,
                                siblingNodeKey: children[0].key, siblingSurface: children[0].all.first ?? "")
        }
        return children[0].parentSplit(ofLeafContaining: surface) ?? children[1].parentSplit(ofLeafContaining: surface)
    }
}

enum ClosedPlacement: Equatable {
    case tab(workspaceKey: String, groupKey: String, tabIndex: Int, siblingSurface: String)
    case split(workspaceKey: String, groupKey: String, parentKey: String, axis: String, ratio: Double, wasFirst: Bool, siblingNodeKey: String, siblingSurface: String)
    case workspace(workspaceKey: String, groupKey: String, index: Int, name: String, pinned: Bool, home: String)
}

struct ClosedTerminal: Equatable {
    let placement: ClosedPlacement
    let directory: String
    let alias: String
    let label: String
    let beacon: PaneBeacon?
    let agent: Agent
    let resume: ResumePoint?
}

struct Workspace: Codable, Equatable {
    var key = id()
    var name = ""
    var pinned = false
    var tree: PaneTree
    var active: String
    var home: String
    init(home: String, name: String = "") {
        tree = PaneTree()
        active = tree.tabs[0]
        self.home = home
        self.name = name
    }

    mutating func focus(_ surface: String) {
        if tree.edit(surface, { node in
            if let i = node.tabs.firstIndex(of:surface) { node.tab = i }
        }), tree.visible.contains(surface) { active = surface }
    }

    mutating func add(_ mode: String) -> String? {
        add(mode, relativeTo: active, focus: true)
    }

    mutating func add(_ mode: String, relativeTo targetSurface: String, focus: Bool) -> String? {
        let newID = id()
        let anchor = tree.all.contains(targetSurface) ? targetSurface : active
        var next = tree
        guard next.edit(anchor, { node in
            if mode == "tab" {
                node.tabs.append(newID)
                if focus { node.tab = node.tabs.count-1 }
            } else {
                node = PaneTree(tabs:[], axis:mode, children:[node, PaneTree(tabs:[newID])])
            }
        }), next.valid() else { return nil }
        tree = next
        if focus { active = newID }
        return newID
    }
}

// A visit names a live terminal, so changing the order of cards or tabs does
// not invalidate the title-bar arrows. This state survives a WebKit remount.
struct FocusHistory {
    private var previous = [String]()
    private var next = [String]()
    private var current:String
    init(_ key:String) { current = key }
    var canGoBack:Bool { !previous.isEmpty }
    var canGoForward:Bool { !next.isEmpty }

    mutating func visit(_ key:String) {
        guard current != key else { return }
        previous.append(current)
        if previous.count > 128 { previous.removeFirst() }
        next.removeAll()
        current = key
    }
    mutating func step(back:Bool) -> String? {
        if back {
            guard let key = previous.popLast() else { return nil }
            next.append(current)
            current = key
        } else {
            guard let key = next.popLast() else { return nil }
            previous.append(current)
            current = key
        }
        return current
    }
    mutating func prune(_ removed:Set<String>, active:String) {
        func kept(_ visits:[String]) -> [String] {
            visits.reduce(into:[]) { result, key in
                if !removed.contains(key) && result.last != key { result.append(key) }
            }
        }
        previous = kept(previous)
        next = kept(next)
        current = active
        while previous.last == active { previous.removeLast() }
        while next.last == active { next.removeLast() }
    }
}

struct PaneBeacon: Codable, Equatable {
    var label: String
    var hue: String
}

struct Layout: Codable, Equatable {
    static let limit = 64
    static let beaconHues = ["gold","cyan","violet","emerald","coral","sapphire","tangerine","teal"]
    var spaces: [Workspace]
    var current = 0
    var directories: [String:String] = [:]
    var names: [String:String] = [:]
    var beacons: [String:PaneBeacon]?
    var bookmarks: [String:ResumePoint]?
    var groupKeys: [String] { spaces.flatMap { $0.tree.leafKeys } }
    func workspace(containing surface: String) -> Workspace? {
        spaces.first { $0.tree.group(containing: surface) != nil }
    }
    func groupKey(for target:String) -> String? {
        for space in spaces {
            if space.tree.leafKeys.contains(target) { return target }
            if let g = space.tree.group(containing:target) { return g.key }
        }
        return nil
    }
    func beacon(for surfaceOrGroup:String) -> PaneBeacon? {
        guard let beacons else { return nil }
        if let gk = groupKey(for:surfaceOrGroup), let b = beacons[gk] { return b }
        return beacons[surfaceOrGroup]
    }
    // Full snapshots already visit each group. Resolve its beacon once and
    // keep the same tab order and legacy surface fallback as beacon(for:).
    func panesWithBeacons(in space: Workspace) -> [(id: String, beacon: PaneBeacon?)] {
        var rows: [(String, PaneBeacon?)] = []
        func visit(_ node: PaneTree) {
            if node.children.isEmpty {
                let group = beacons?[node.key]
                for key in node.tabs { rows.append((key, group ?? beacons?[key])) }
            } else {
                for child in node.children { visit(child) }
            }
        }
        visit(space.tree)
        return rows
    }
    mutating func pruneBeacons() {
        guard let raw = beacons else { return }
        let liveGroups = Set(groupKeys)
        let pruned = raw.filter { liveGroups.contains($0.key) }
        beacons = pruned.isEmpty ? nil : pruned
    }
    mutating func setBeacon(_ target:String, label:String, hue:String) {
        guard let gk = groupKey(for:target) else { return }
        let safeHue = Self.beaconHues.contains(hue) ? hue : ""
        let safeLabel = clean(label,limit:24)
        if safeLabel.isEmpty && safeHue.isEmpty {
            beacons?[gk] = nil
        } else {
            if beacons == nil { beacons = [:] }
            beacons?[gk] = PaneBeacon(label:safeLabel, hue:safeHue)
        }
        pruneBeacons()
    }
    mutating func assignDefaultBeacon(for target:String) {
        guard let space = spaces.first(where:{ $0.tree.leafKeys.contains(target) || $0.tree.all.contains(target) }),
              let gk = groupKey(for:target) else { return }
        if let h = beacon(for:gk)?.hue, Self.beaconHues.contains(h) { return }
        let groups = space.tree.leafKeys
        var used = Set<String>()
        for other in groups where other != gk {
            if let h = beacon(for:other)?.hue, Self.beaconHues.contains(h) { used.insert(h) }
        }
        let nextHue = Self.beaconHues.first(where:{ !used.contains($0) })
            ?? Self.beaconHues[max(0, groups.count - 1) % Self.beaconHues.count]
        let existingLabel = beacon(for:gk)?.label ?? ""
        if beacons == nil { beacons = [:] }
        beacons?[gk] = PaneBeacon(label:existingLabel, hue:nextHue)
    }
    mutating func autoBeacons(for workspaceKey:String, overwrite:Bool = false) {
        guard let space = spaces.first(where:{ $0.key == workspaceKey }) else { return }
        let groups = space.tree.leafKeys
        var used = Set<String>()
        if !overwrite {
            for gk in groups {
                if let h = beacon(for:gk)?.hue, Self.beaconHues.contains(h) { used.insert(h) }
            }
        }
        var cursor = 0
        for gk in groups {
            let existing = beacon(for:gk)
            if !overwrite, let h = existing?.hue, Self.beaconHues.contains(h) { continue }
            let nextHue:String
            if let unused = Self.beaconHues.first(where:{ !used.contains($0) }) {
                nextHue = unused
                used.insert(unused)
            } else {
                nextHue = Self.beaconHues[cursor % Self.beaconHues.count]
            }
            cursor += 1
            if beacons == nil { beacons = [:] }
            beacons?[gk] = PaneBeacon(label:existing?.label ?? "", hue:nextHue)
        }
        pruneBeacons()
    }
    mutating func remember(_ point:ResumePoint?, for key:String) -> Bool {
        guard bookmarks?[key] != point, point?.valid != false, all.contains(key) else {return false}
        if bookmarks == nil { bookmarks=[:] }
        bookmarks?[key] = point
        if bookmarks?.isEmpty == true { bookmarks=nil }
        return true
    }
    var theme = "luminance"
    // Older layouts omit this field. Preserve their panes and use white.
    var completionColor: CompletionColor?
    var completion: CompletionColor { completionColor ?? .white }
    var desktopNotifications: Bool?
    var desktopNotificationSound: Bool?
    var resolvedDesktopNotifications: Bool { desktopNotifications ?? true }
    var resolvedDesktopNotificationSound: Bool { desktopNotificationSound ?? true }
    enum NotificationMode: String { case off, silent, sound }
    var notificationMode: NotificationMode {
        get { resolvedDesktopNotifications ? (resolvedDesktopNotificationSound ? .sound : .silent) : .off }
        set {
            desktopNotifications = newValue != .off
            if newValue != .off { desktopNotificationSound = newValue == .sound }
        }
    }
    var petsEnabled: Bool?
    var resolvedPetsEnabled: Bool { petsEnabled ?? true }
    var sidebar = 448
    var sidebarCustomized:Bool?
    static let chiefClis = ["agy","claude","codex"]
    static let chiefGuardrails = ["observe","direct"]
    static let summaryProviders = ["auto","codex","agy","off"]
    var chiefPane: String?
    var chiefCli: String?
    var chiefGuardrail: String?
    var chiefSplit: Double?
    var summaryProvider: String?
    // Older layouts used a single model for every provider.
    var summaryModel: String?
    var summaryModels: [String:String]?
    var resolvedSummaryProvider: String {
        if let v = summaryProvider, Self.summaryProviders.contains(v) { return v }
        return "auto"
    }
    func summaryTarget(available: [String]) -> String? {
        switch resolvedSummaryProvider {
        case "off": return nil
        case "auto": return available.first
        default: return resolvedSummaryProvider
        }
    }
    func model(for provider:String) -> String {
        clean(summaryModels?[provider] ?? "", limit:80)
    }
    mutating func setModel(_ model:String, for provider:String) {
        guard provider == "codex" || provider == "agy" else { return }
        let cleaned = clean(model, limit:80)
        var models = summaryModels ?? [:]
        models[provider] = cleaned.isEmpty ? nil : cleaned
        summaryModels = models.isEmpty ? nil : models
    }
    mutating func migrateSummaryModel(available:[String]) {
        guard let legacy = summaryModel, let provider = summaryTarget(available:available) else { return }
        if model(for:provider).isEmpty { setModel(legacy, for:provider) }
        summaryModel = nil
    }
    var resolvedChiefCli: String {
        if let v = chiefCli, Self.chiefClis.contains(v) { return v }
        return "agy"
    }
    var resolvedChiefGuardrail: String {
        if let v = chiefGuardrail, Self.chiefGuardrails.contains(v) { return v }
        return "direct"
    }
    var resolvedChiefSplit: Double {
        if let v = chiefSplit, v.isFinite { return min(0.72, max(0.25, v)) }
        return 0.42
    }
    @discardableResult
    mutating func ensureChiefPane() -> String {
        let taken = Set(all).union(spaces.map(\.key))
        if let key = chiefPane, UUID(uuidString:key) != nil, !taken.contains(key) { return key }
        let key = id()
        chiefPane = key
        return key
    }
    var active: String { spaces[current].active }
    var all: [String] { spaces.flatMap { $0.tree.all } }
    var visible: [String] { spaces[current].tree.visible }

    init(home: String) {
        spaces = [Workspace(home:home)]
        assignDefaultBeacon(for:active)
    }
    func valid() -> Bool {
        guard spaces.indices.contains(current), (180...520).contains(sidebar),
              ["luminance","stone","sage"].contains(theme),
              Set(spaces.map(\.key)).count == spaces.count,
              spaces.allSatisfy({UUID(uuidString:$0.key) != nil && $0.tree.valid() && $0.tree.visible.contains($0.active)}) else { return false }
        let panes = all
        guard panes.count <= Self.limit && Set(panes).count == panes.count else { return false }
        if let cp = chiefPane {
            guard UUID(uuidString:cp) != nil, !panes.contains(cp), !spaces.contains(where:{ $0.key == cp }) else { return false }
        }
        if let cli = chiefCli, !Self.chiefClis.contains(cli) { return false }
        if let gr = chiefGuardrail, !Self.chiefGuardrails.contains(gr) { return false }
        if let sp = summaryProvider, !Self.summaryProviders.contains(sp) { return false }
        if let sp = chiefSplit, (!sp.isFinite || !(0.25...0.72).contains(sp)) { return false }
        return true
    }

    @discardableResult
    mutating func add(_ mode: String, directory: String, name: String = "") -> String? {
        guard all.count < Self.limit else { return nil }
        if mode == "workspace" {
            spaces.append(Workspace(home:directory, name:name))
            current = spaces.count-1
        } else {
            guard ["tab","x","y"].contains(mode), spaces[current].add(mode) != nil else { return nil }
        }
        directories[active] = directory
        if mode != "tab" { assignDefaultBeacon(for:active) }
        return active
    }

    @discardableResult
    mutating func addSplit(_ mode: String, in workspaceKey: String, relativeTo targetSurface: String, directory: String, focus: Bool) -> String? {
        guard all.count < Self.limit, ["tab","x","y"].contains(mode),
              let idx = spaces.firstIndex(where: { $0.key == workspaceKey }),
              let newID = spaces[idx].add(mode, relativeTo: targetSurface, focus: focus) else { return nil }
        directories[newID] = directory
        if mode != "tab" { assignDefaultBeacon(for: newID) }
        if focus { current = idx }
        return newID
    }

    @discardableResult
    mutating func select(_ target: String) -> Bool {
        if let i = spaces.firstIndex(where:{$0.key == target}) { current = i; return true }
        guard let i = spaces.firstIndex(where:{$0.tree.all.contains(target)}) else { return false }
        current = i
        spaces[i].focus(target)
        return true
    }
    mutating func close(_ target: String, fallback: String) {
        guard let i = spaces.firstIndex(where:{$0.tree.all.contains(target)}) else { return }
        _ = remember(nil,for:target)
        directories[target] = nil
        names[target] = nil
        spaces[i].tree.remove(target)
        if let next = spaces[i].tree.visible.first {
            if spaces[i].active == target { spaces[i].active = next }
        } else {
            spaces.remove(at:i)
            var createdFallback = false
            if spaces.isEmpty { spaces.append(Workspace(home:fallback)); createdFallback = true }
            if current > i || current == spaces.count { current = max(0,current-1) }
            if createdFallback { assignDefaultBeacon(for:active) }
        }
        pruneBeacons()
    }

    func capturePlacement(for surface: String) -> ClosedPlacement? {
        guard let wsIdx = spaces.firstIndex(where: { $0.tree.all.contains(surface) }) else { return nil }
        let space = spaces[wsIdx]
        guard let group = space.tree.group(containing: surface) else { return nil }
        if group.tabs.count > 1, let tabIndex = group.tabs.firstIndex(of: surface) {
            let siblingSurface = tabIndex > 0 ? group.tabs[tabIndex - 1] : group.tabs[1]
            return .tab(workspaceKey: space.key, groupKey: group.key, tabIndex: tabIndex, siblingSurface: siblingSurface)
        }
        if let ctx = space.tree.parentSplit(ofLeafContaining: surface) {
            return .split(workspaceKey: space.key, groupKey: group.key, parentKey: ctx.parentKey,
                          axis: ctx.axis, ratio: ctx.ratio, wasFirst: ctx.wasFirst,
                          siblingNodeKey: ctx.siblingNodeKey, siblingSurface: ctx.siblingSurface)
        }
        return .workspace(workspaceKey: space.key, groupKey: group.key, index: wsIdx,
                          name: space.name, pinned: space.pinned, home: space.home)
    }

    @discardableResult
    mutating func restoreClosed(_ closed: ClosedTerminal, directory: String) -> String? {
        guard all.count < Self.limit else { return nil }
        var taken = Set(spaces.map(\.key))
        taken.formUnion(spaces.flatMap { $0.tree.allNodeKeys })
        taken.formUnion(all)
        if let cp = chiefPane { taken.insert(cp) }
        func reusable(_ candidate: String, avoiding extra: Set<String> = []) -> String {
            if UUID(uuidString: candidate) != nil && !taken.contains(candidate) && !extra.contains(candidate) {
                return candidate
            }
            return id()
        }
        let newID = id()
        func appendTab(to wsIdx: Int) -> Bool {
            guard spaces.indices.contains(wsIdx) else { return false }
            var next = spaces[wsIdx].tree
            let target = spaces[wsIdx].active
            var added = false
            if next.edit(target, { node in
                guard node.children.isEmpty else { return }
                node.tabs.append(newID)
                node.tab = node.tabs.count - 1
                added = true
            }), added, next.valid() {
                spaces[wsIdx].tree = next
                spaces[wsIdx].active = newID
                current = wsIdx
                return true
            }
            return false
        }

        switch closed.placement {
        case let .tab(workspaceKey, groupKey, tabIndex, siblingSurface):
            guard let wsIdx = spaces.firstIndex(where: { $0.key == workspaceKey }) else {
                guard appendTab(to: current) else { return nil }
                break
            }
            func insertInto(_ target: String) -> Bool {
                guard !target.isEmpty else { return false }
                var next = spaces[wsIdx].tree
                var inserted = false
                if next.edit(target, { node in
                    guard node.children.isEmpty else { return }
                    let pos = max(0, min(tabIndex, node.tabs.count))
                    node.tabs.insert(newID, at: pos)
                    node.tab = pos
                    inserted = true
                }), inserted, next.valid() {
                    spaces[wsIdx].tree = next
                    spaces[wsIdx].active = newID
                    current = wsIdx
                    return true
                }
                return false
            }
            if !insertInto(groupKey) && !insertInto(siblingSurface) {
                guard appendTab(to: wsIdx) else { return nil }
            }

        case let .split(workspaceKey, groupKey, parentKey, axis, ratio, wasFirst, siblingNodeKey, siblingSurface):
            guard let wsIdx = spaces.firstIndex(where: { $0.key == workspaceKey }) else {
                guard appendTab(to: current) else { return nil }
                break
            }
            let leafKey = reusable(groupKey)
            let splitKey = reusable(parentKey, avoiding: [leafKey])
            let safeAxis = (axis == "x" || axis == "y") ? axis : "x"
            let safeRatio = ratio.isFinite ? min(0.9, max(0.1, ratio)) : 0.5
            let restoredLeaf = PaneTree(key: leafKey, tabs: [newID], tab: 0)
            func trySplit(_ target: String) -> Bool {
                guard !target.isEmpty else { return false }
                var next = spaces[wsIdx].tree
                var splitDone = false
                if next.edit(target, { node in
                    node = PaneTree(key: splitKey, tabs: [], tab: 0, axis: safeAxis, ratio: safeRatio,
                                    children: wasFirst ? [restoredLeaf, node] : [node, restoredLeaf])
                    splitDone = true
                }), splitDone, next.valid() {
                    spaces[wsIdx].tree = next
                    spaces[wsIdx].active = newID
                    current = wsIdx
                    return true
                }
                return false
            }
            if trySplit(siblingNodeKey) || trySplit(siblingSurface) || trySplit(spaces[wsIdx].active) {
                if let b = closed.beacon {
                    setBeacon(leafKey, label: b.label, hue: b.hue)
                } else {
                    assignDefaultBeacon(for: newID)
                }
            } else {
                guard appendTab(to: wsIdx) else { return nil }
            }

        case let .workspace(workspaceKey, groupKey, index, name, pinned, home):
            let wsKey = reusable(workspaceKey)
            let leafKey = reusable(groupKey, avoiding: [wsKey])
            var ws = Workspace(home: home.isEmpty ? directory : home)
            ws.key = wsKey
            ws.name = name
            ws.pinned = pinned
            ws.tree = PaneTree(key: leafKey, tabs: [newID], tab: 0)
            ws.active = newID
            let firstUnpinned = spaces.firstIndex(where: { !$0.pinned }) ?? spaces.count
            var insertAt = max(0, min(index, spaces.count))
            insertAt = pinned ? min(insertAt, firstUnpinned) : max(insertAt, firstUnpinned)
            spaces.insert(ws, at: insertAt)
            current = insertAt
            if let b = closed.beacon {
                setBeacon(leafKey, label: b.label, hue: b.hue)
            } else {
                assignDefaultBeacon(for: newID)
            }
        }

        directories[newID] = directory
        if !closed.alias.isEmpty { names[newID] = closed.alias }
        return newID
    }
    mutating func reorder(_ key: String, to index: Int) {
        guard let i = spaces.firstIndex(where:{$0.key==key}), spaces.indices.contains(index) else { return }
        let selected = spaces[current].key
        let item = spaces.remove(at:i)
        spaces.insert(item, at:index)
        spaces.sort { $0.pinned && !$1.pinned }
        select(selected)
    }

    func closable(_ key:String,others:Bool) -> [Workspace] {
        guard spaces.contains(where:{$0.key == key}) else { return [] }
        return spaces.filter { !$0.pinned && (others ? $0.key != key : $0.key == key) }
    }

    static func restore(from path: URL, home: String) -> Layout {
        guard let data = try? Data(contentsOf:path), data.count < 512*1024,
              var state = try? JSONDecoder().decode(Self.self, from:data) else { return Layout(home:home) }
        if let cli = state.chiefCli, !Self.chiefClis.contains(cli) { state.chiefCli = nil }
        if let sp = state.summaryProvider, !Self.summaryProviders.contains(sp) { state.summaryProvider = nil }
        if let sm = state.summaryModel {
            let cleaned = clean(sm, limit: 80)
            state.summaryModel = cleaned.isEmpty ? nil : cleaned
        }
        if let gr = state.chiefGuardrail {
            if gr == "staged" { state.chiefGuardrail = "direct" }
            else if !Self.chiefGuardrails.contains(gr) { state.chiefGuardrail = nil }
        }
        if let sp = state.chiefSplit, (!sp.isFinite || !(0.25...0.72).contains(sp)) { state.chiefSplit = nil }
        let taken = Set(state.all).union(state.spaces.map(\.key))
        if let cp = state.chiefPane, UUID(uuidString:cp) == nil || taken.contains(cp) { state.chiefPane = nil }
        guard state.valid() else { return Layout(home:home) }
        // v1 previously wrote 268 for untouched layouts. Keep custom sizes,
        // including 268 if someone explicitly returns to it after upgrading.
        if state.sidebarCustomized == nil && state.sidebar == 268 { state.sidebar = 448 }
        let keys = Set(state.all)
        state.bookmarks = state.bookmarks?.filter { keys.contains($0.key) && $0.value.valid }
        if let raw = state.beacons {
            let liveGroups = Set(state.groupKeys)
            var pruned:[String:PaneBeacon] = [:]
            // Keep native pane-group entries, then migrate any legacy per-tab entries onto their group.
            for (k, v) in raw where liveGroups.contains(k) {
                let h = Self.beaconHues.contains(v.hue) ? v.hue : ""
                let l = clean(v.label,limit:24)
                if !l.isEmpty || !h.isEmpty { pruned[k] = PaneBeacon(label:l, hue:h) }
            }
            for k in raw.keys.sorted() where !liveGroups.contains(k) {
                guard let v = raw[k], let gk = state.groupKey(for:k), pruned[gk] == nil else { continue }
                let h = Self.beaconHues.contains(v.hue) ? v.hue : ""
                let l = clean(v.label,limit:24)
                if !l.isEmpty || !h.isEmpty { pruned[gk] = PaneBeacon(label:l, hue:h) }
            }
            state.beacons = pruned.isEmpty ? nil : pruned
        }
        return state
    }
}
