import Foundation
import CoreGraphics

// A headless AppKit drawing target. Compare every command, including the
// direction, sheet/cel, contact shadow, pane clip, effects and toy cursor.
private final class Recorder: PetCanvas {
    let sheets: [String]
    var commands: [[Int]] = []

    init(_ manifest: PetSpriteManifest) {
        sheets = manifest.breeds.keys.sorted()
    }

    private func record(_ kind: Int, _ values: CGFloat...) {
        commands.append([kind] + values.map { Int(($0 * 1000).rounded()) })
    }

    func sprite(_ breed: PetBreed, frame: Int, rect: CGRect, flipped: Bool, clip: CGRect?) {
        let sheet = sheets.firstIndex(of: breed.rawValue)!
        record(0, CGFloat(sheet), CGFloat(frame), rect.minX, rect.minY, rect.width, rect.height,
               flipped ? 1 : 0, clip?.minX ?? 0, clip?.minY ?? 0, clip?.width ?? 0, clip?.height ?? 0)
    }

    func fill(_ rect: CGRect, color: PetColor, alpha: CGFloat) {
        record(1, rect.minX, rect.minY, rect.width, rect.height, color.r, color.g, color.b, alpha)
    }

    func sleepMark(large: Bool, x: CGFloat, y: CGFloat, alpha: CGFloat) {
        record(2, large ? 1 : 0, x, y, alpha)
    }
}

private struct Segment: Decodable {
    let seed: UInt64?
    let workspace: Int?
    let size: [CGFloat]?
    let panes, dividers: [[CGFloat]]?
    let pointer: [CGFloat]?
    let ticks: Int
}

@main struct PetFrames {
    static func main() throws {
        let decoder = JSONDecoder()
        let art = try decoder.decode(PetSpriteManifest.self,
            from: Data(contentsOf: URL(fileURLWithPath: "app/Resources/pets/manifest.json")))
        let events = try decoder.decode([Segment].self, from: FileHandle.standardInput.readDataToEndOfFile())
        let canvas = Recorder(art)
        var frames: [[[Int]]] = []
        var sim = PetSimulation(seed: 0)
        for event in events {
            if let seed = event.seed { sim = PetSimulation(seed: seed) }
            if let rows = event.panes, let size = event.size {
                let states: [PetPaneStatus] = [.ready, .shell, .working, .result]
                let panes = rows.map { p in
                    PetPaneInput(id: String(Int(p[0])), rect: CGRect(x: p[1], y: p[2], width: p[3], height: p[4]),
                                 active: p[5] != 0, status: states[Int(p[6])])
                }
                let dividers = (event.dividers ?? []).map { d in
                    PetDividerInput(id: String(Int(d[0])), isVertical: d[1] != 0,
                                    rect: CGRect(x: d[2], y: d[3], width: d[4], height: d[5]))
                }
                sim.updateLayout(workspaceKey: String(event.workspace ?? 1),
                                 stageSize: CGSize(width: size[0], height: size[1]),
                                 panes: panes, dividers: dividers, now: CGFloat(frames.count) * PetSimulation.tickInterval)
            }
            if let pointer = event.pointer {
                if pointer.isEmpty { sim.pointerLeft() }
                else { sim.pointerMoved(to: CGPoint(x: pointer[0], y: pointer[1])) }
            }
            for _ in 0..<event.ticks {
                sim.step(dt: PetSimulation.tickInterval)
                canvas.commands = []
                sim.draw(on: canvas, using: art)
                if let cursor = sim.playCursor { canvas.commands.append([3, Int(cursor.rawValue)]) }
                frames.append(canvas.commands)
            }
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(frames))
    }
}
