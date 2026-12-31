import CoreGraphics
import Foundation

struct PaneFrame: Equatable {
    let key:String
    let rect:CGRect

    private static func number(_ x:Any?) -> Double? {
        guard let n = x as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        return n.doubleValue
    }

    static func parse(_ payload:JSON, visible:[String:UInt64], in bounds:CGRect, safeLeft:CGFloat) -> [Self]? {
        guard let values = payload["frames"] as? [JSON], values.count == visible.count,
              let width = number(payload["width"]), let height = number(payload["height"]),
              abs(width - bounds.width) < 1.25, abs(height - bounds.height) < 1.25 else { return nil }
        var accepted = [Self]()
        var seen = Set<String>()
        for value in values {
            guard let key = value["key"] as? String, let serial = value["incarnation"] as? String,
                  let expected = visible[key], serial == String(expected), seen.insert(key).inserted,
                  let x = number(value["x"]), let y = number(value["y"]),
                  let w = number(value["w"]), let h = number(value["h"]),
                  [x,y,w,h].allSatisfy(\.isFinite), w >= 1, h >= 1, x >= safeLeft-1, y >= 34,
                  x + w <= bounds.width+1, y+h <= bounds.height+1 else { return nil }
            let r = CGRect(x:x.rounded(),y:y.rounded(),width:(x+w).rounded()-x.rounded(),height:(y+h).rounded()-y.rounded())
                .intersection(bounds)
            guard r.width >= 1 && r.height >= 1, !accepted.contains(where:{$0.rect.intersects(r)}) else { return nil }
            accepted.append(Self(key:key,rect:r))
        }
        return accepted
    }

    static func fallback(_ node:PaneTree,_ rect:CGRect) -> [Self] {
        if node.children.isEmpty { return [Self(key:node.tabs[node.tab],rect:rect)] }
        let horiz = node.axis == "x"
        let extent = horiz ? rect.width : rect.height
        let pieces = rect.divided(atDistance:(extent*node.ratio).rounded(),from:horiz ? .minXEdge : .minYEdge)
        guard min(pieces.slice.width,pieces.slice.height,pieces.remainder.width,pieces.remainder.height) >= 6 else { return [] }
        return fallback(node.children[0],pieces.slice.insetBy(dx:1,dy:1)) +
               fallback(node.children[1],pieces.remainder.insetBy(dx:1,dy:1))
    }
}

/// Terminals own the measurements, but the ledge belongs to their tab group.
/// Cache a complete set of group rectangles so a tab selection can change
/// focus and status before WebKit sends its next batch of measurements.
struct PetPaneLayout {
    let workspaceKey: String
    private let rects: [String: CGRect]

    init?(workspace: Workspace, frames: [PaneFrame]) {
        let groups = Dictionary(uniqueKeysWithValues: zip(workspace.tree.visible, workspace.tree.leafKeys))
        guard frames.count == groups.count, !frames.isEmpty else { return nil }
        var rects: [String: CGRect] = [:]
        for frame in frames {
            guard let group = groups[frame.key], rects[group] == nil else { return nil }
            rects[group] = frame.rect
        }
        workspaceKey = workspace.key
        self.rects = rects
    }

    func inputs(in workspace: Workspace, status: (String) -> PetPaneStatus?) -> [PetPaneInput]? {
        let groups = workspace.tree.leafKeys
        guard workspace.key == workspaceKey, groups.count == rects.count else { return nil }
        var panes = [PetPaneInput]()
        for (group, tab) in zip(groups, workspace.tree.visible) {
            guard let rect = rects[group], let state = status(tab) else { return nil }
            panes.append(PetPaneInput(id: group, rect: rect, active: tab == workspace.active, status: state))
        }
        return panes
    }
}
