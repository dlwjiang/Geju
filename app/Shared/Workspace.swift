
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
}

struct Workspace: Codable, Equatable {
    var key = id()
    var name = ""
    var pinned = false
    var tree: PaneTree
    var active: String
    var home: String
    init(home: String) {
        tree = PaneTree()
        active = tree.tabs[0]
        self.home = home
    }

    mutating func focus(_ surface: String) {
        if tree.edit(surface, { node in
            if let i = node.tabs.firstIndex(of:surface) { node.tab = i }
        }), tree.visible.contains(surface) { active = surface }
    }

    mutating func add(_ mode: String) -> String? {
        let newID = id()
        let current = active
        var next = tree
        guard next.edit(current, { node in
            if mode == "tab" {
                node.tabs.append(newID)
                node.tab = node.tabs.count-1
            } else {
                node = PaneTree(tabs:[], axis:mode, children:[node, PaneTree(tabs:[newID])])
            }
        }), next.valid() else { return nil }
        tree = next
        active = newID
        return newID
    }
}

struct Layout: Codable, Equatable {
    static let limit = 64
    var spaces: [Workspace]
    var current = 0
    var directories: [String:String] = [:]
    var names: [String:String] = [:]
    var bookmarks: [String:ResumePoint]?
    mutating func remember(_ point:ResumePoint?, for key:String) -> Bool {
        guard bookmarks?[key] != point, point?.valid != false, all.contains(key) else {return false}
        if bookmarks == nil { bookmarks=[:] }
        bookmarks?[key] = point
        if bookmarks?.isEmpty == true { bookmarks=nil }
        return true
    }
    var theme = "luminance"
    var sidebar = 268
    var active: String { spaces[current].active }
    var all: [String] { spaces.flatMap { $0.tree.all } }
    var visible: [String] { spaces[current].tree.visible }

    init(home: String) { spaces = [Workspace(home:home)] }
    func valid() -> Bool {
        guard spaces.indices.contains(current), (180...520).contains(sidebar),
              ["luminance","stone","sage"].contains(theme),
              Set(spaces.map(\.key)).count == spaces.count,
              spaces.allSatisfy({UUID(uuidString:$0.key) != nil && $0.tree.valid() && $0.tree.visible.contains($0.active)}) else { return false }
        return all.count <= Self.limit && Set(all).count == all.count
    }

    @discardableResult
    mutating func add(_ mode: String, directory: String) -> String? {
        guard all.count < Self.limit else { return nil }
        if mode == "workspace" {
            spaces.append(Workspace(home:directory))
            current = spaces.count-1
        } else {
            guard ["tab","x","y"].contains(mode), spaces[current].add(mode) != nil else { return nil }
        }
        directories[active] = directory
        return active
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
            if spaces.isEmpty { spaces.append(Workspace(home:fallback)) }
            if current > i || current == spaces.count { current = max(0,current-1) }
        }
    }
    mutating func reorder(_ key: String, to index: Int) {
        guard let i = spaces.firstIndex(where:{$0.key==key}), spaces.indices.contains(index) else { return }
        let selected = spaces[current].key
        let item = spaces.remove(at:i)
        spaces.insert(item, at:index)
        spaces.sort { $0.pinned && !$1.pinned }
        select(selected)
    }

    static func restore(from path: URL, home: String) -> Layout {
        guard let data = try? Data(contentsOf:path), data.count < 512*1024,
              var state = try? JSONDecoder().decode(Self.self, from:data), state.valid() else { return Layout(home:home) }
        let keys = Set(state.all)
        state.bookmarks = state.bookmarks?.filter { keys.contains($0.key) && $0.value.valid }
        return state
    }
}
