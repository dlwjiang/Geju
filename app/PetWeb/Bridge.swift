// One module instance per canvas. Names are interned by the web host, so a
// layout only passes numbers across the boundary. The simulation still sees
// stable workspace and group keys just as it does on the desktop.
private var simulation = PetSimulation(seed: 0)
private var panes: [PetPaneInput] = []
private var dividers: [PetDividerInput] = []

@_cdecl("pets_init")
public func petsInit(_ seed: UInt64) -> Double {
    simulation = PetSimulation(seed: seed)
    return PetSimulation.tickInterval
}

@_cdecl("pets_pane")
public func petsPane(_ key: Int32, _ x: Double, _ y: Double, _ w: Double, _ h: Double,
                     _ active: Int32, _ status: Int32) {
    let state: PetPaneStatus
    switch status {
    case 1: state = .shell
    case 2: state = .working
    case 3: state = .result
    default: state = .ready
    }
    panes.append(PetPaneInput(id: String(key), rect: CGRect(x: x, y: y, width: w, height: h),
                              active: active != 0, status: state))
}

@_cdecl("pets_divider")
public func petsDivider(_ key: Int32, _ vertical: Int32, _ x: Double, _ y: Double, _ w: Double, _ h: Double) {
    dividers.append(PetDividerInput(id: String(key), isVertical: vertical != 0,
                                    rect: CGRect(x: x, y: y, width: w, height: h)))
}

@_cdecl("pets_layout")
public func petsLayout(_ workspace: Int32, _ w: Double, _ h: Double, _ now: Double) -> Int32 {
    simulation.updateLayout(workspaceKey: String(workspace), stageSize: CGSize(width: w, height: h),
                            panes: panes, dividers: dividers, now: now)
    panes.removeAll(keepingCapacity: true)
    dividers.removeAll(keepingCapacity: true)
    return simulation.needsFrames ? Int32(simulation.critters.count) : 0
}

@_cdecl("pets_move")
public func petsMove(_ x: Double, _ y: Double) -> Int32 {
    simulation.pointerMoved(to: CGPoint(x: x, y: y))
    return simulation.playCursor?.rawValue ?? 0
}

@_cdecl("pets_leave")
public func petsLeave() {
    simulation.pointerLeft()
}

@_cdecl("pets_step")
public func petsStep(_ dt: Double) -> Int32 {
    simulation.step(dt: dt)
    return simulation.needsFrames ? 1 : 0
}

@_cdecl("pets_draw")
public func petsDraw(_ still: Int32) -> Int32 {
    simulation.draw(on: BrowserCanvas(), using: webManifest, still: still != 0)
    return still == 0 ? simulation.playCursor?.rawValue ?? 0 : 0
}

// The playground shows the real supply even after the pointer leaves.
@_cdecl("pets_kibble")
public func petsKibble() -> Int32 {
    Int32(simulation.availablePieces)
}

@_cdecl("pets_serving")
public func petsServing(_ x: Double, _ y: Double) -> Int32 {
    Int32(simulation.piecesForShake(at: CGPoint(x: x, y: y)))
}

// Rasterize the play and feeding cursors once before the first workspace frame.
@_cdecl("pets_cursor")
public func petsCursor(_ index: Int32) -> Int32 {
    if index == 0 { return Int32(PetCursor.side) }
    guard let cursor = PetCursor(rawValue: index) else { return 0 }
    cursor.paint { x, y, rgb, alpha in
        fillRect(Double(x), Double(y), 1, 1,
                 Double(rgb >> 16) / 255, Double((rgb >> 8) & 255) / 255, Double(rgb & 255) / 255, alpha)
    }
    return 1
}

// Use the C calling convention so no Swift context arguments reach JavaScript.
@_extern(c)
@_extern(wasm, module: "canvas", name: "sprite")
private func drawSprite(_ sheet: Int32, _ frame: Int32, _ x: Double, _ y: Double, _ w: Double, _ h: Double,
                        _ flipped: Int32, _ clipX: Double, _ clipY: Double, _ clipWidth: Double, _ clipHeight: Double)

@_extern(c)
@_extern(wasm, module: "canvas", name: "fill")
private func fillRect(_ x: Double, _ y: Double, _ w: Double, _ h: Double,
                      _ r: Double, _ g: Double, _ b: Double, _ alpha: Double)

@_extern(c)
@_extern(wasm, module: "canvas", name: "sleepMark")
private func drawSleep(_ large: Int32, _ x: Double, _ y: Double, _ alpha: Double)

private struct BrowserCanvas: PetCanvas {
    func sprite(_ breed: PetBreed, frame: Int, rect: CGRect, flipped: Bool, clip: CGRect?) {
        guard let sheet = webSheets.firstIndex(of: breed.rawValue) else { return }
        drawSprite(Int32(sheet), Int32(frame), rect.minX, rect.minY, rect.width, rect.height,
                   flipped ? 1 : 0, clip?.minX ?? 0, clip?.minY ?? 0, clip?.width ?? 0, clip?.height ?? 0)
    }

    func fill(_ rect: CGRect, color: PetColor, alpha: CGFloat) {
        fillRect(rect.minX, rect.minY, rect.width, rect.height, color.r, color.g, color.b, alpha)
    }

    func sleepMark(large: Bool, x: CGFloat, y: CGFloat, alpha: CGFloat) {
        drawSleep(large ? 1 : 0, x, y, alpha)
    }
}
