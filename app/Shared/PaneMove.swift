import Foundation

// Tab insertion indexes refer to the displayed strip before detaching anything.
struct PaneMove {
    enum Zone:String { case left, right, top, bottom, center, tabs }
    let source:String
    let destination:String
    let zone:Zone
    var whole = false
    var index:Int? = nil
}

extension PaneTree {
    func group(containing id:String) -> PaneTree? {
        if children.isEmpty { return tabs.contains(id) ? self : nil }
        for child in children {
            if let match = child.group(containing:id) { return match }
        }
        return nil
    }

    // Matching both original keys in one pass avoids transient duplicate IDs.
    fileprivate mutating func swap(_ a:PaneTree,_ b:PaneTree) {
        if key == a.key { self = b }
        else if key == b.key { self = a }
        else { for i in children.indices { children[i].swap(a,b) } }
    }

    // Preserve the divider and its ratio when dragging one sibling across the other.
    fileprivate mutating func positionSiblings(_ a:String,_ b:String,axis:String,first:Bool) -> Bool {
        if self.axis == axis && children.count == 2 &&
            children.contains(where:{$0.key == a}) && children.contains(where:{$0.key == b}) {
            if (children[0].key == a) != first { children.swapAt(0,1) }
            return true
        }
        for i in children.indices where children[i].positionSiblings(a,b,axis:axis,first:first) { return true }
        return false
    }
}

extension Workspace {
    // Apply the whole transfer to a copy. It never enters the close/create paths.
    // The terminal, shell, permissions, scrollback and bookmarks keep their identity.
    func moving(_ move:PaneMove) -> Workspace? {
        guard let source=tree.group(containing:move.source),
              let target=tree.group(containing:move.destination),
              target.visible.first == move.destination,
              !move.whole || source.visible.first == move.source else { return nil }
        let same=source.key == target.key
        let entire=move.whole || source.tabs.count==1
        guard !same || !entire else { return nil }
        let ids=move.whole ? source.tabs : [move.source]
        let selected=move.whole ? source.tab : 0
        let remaining=same ? target.tabs.filter { $0 != move.source } : target.tabs
        var next=tree
        switch move.zone {
        case .center where move.whole:
            next.swap(source,target)
        case .tabs,.center:
            guard move.zone == .tabs || !same else {return nil}
            let position=move.zone == .tabs ? move.index : target.tabs.count
            guard var index=position,(0...target.tabs.count).contains(index) else {return nil}
            if same, let old=source.tabs.firstIndex(of:move.source) {
                if old<index { index-=1 }
                if index==old {return nil}
            }
            for tab in ids { next.remove(tab) }
            guard next.edit(target.key,{ group in
                guard group.key == target.key, group.tabs == remaining, index <= group.tabs.count else {return}
                group.tabs.insert(contentsOf:ids,at:index)
                group.tab=index+selected
            }) else {return nil}
        case .left,.right,.top,.bottom:
            let axis=(move.zone == .left || move.zone == .right) ? "x":"y"
            let first=move.zone == .left || move.zone == .top
            if entire && next.positionSiblings(source.key,target.key,axis:axis,first:first) { break }
            for tab in ids { next.remove(tab) }
            let group=entire ? source : PaneTree(tabs:ids)
            guard next.edit(target.key,{ node in
                guard node.key == target.key, node.tabs == remaining else {return}
                node=PaneTree(tabs:[],axis:axis,children:first ? [group,node]:[node,group])
            }) else {return nil}
        }
        guard next != tree, next.valid(), next.all.count==tree.all.count, Set(next.all)==Set(tree.all),
              next.visible.contains(move.source) else {return nil}
        var result=self
        result.tree=next
        result.active=move.source
        return result
    }
}
