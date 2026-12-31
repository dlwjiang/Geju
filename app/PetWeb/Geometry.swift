// CoreGraphics is unavailable in a browser. These are the operations the
// simulation needs on measured, nonnegative rectangles. Keep 64-bit point
// coordinates on wasm32 so thresholds match the desktop's CGFloat.
typealias CGFloat = Double

struct CGPoint: Equatable {
    let x, y: Double
}

struct CGSize: Equatable {
    let width, height: Double
    static let zero = CGSize(width: 0, height: 0)
}

struct CGRect: Equatable {
    let x, y, width, height: Double
    var minX: Double { x }
    var minY: Double { y }
    var midX: Double { x + width * 0.5 }
    var maxX: Double { x + width }
    var maxY: Double { y + height }

    func contains(_ p: CGPoint) -> Bool {
        p.x >= minX && p.x < maxX && p.y >= minY && p.y < maxY
    }
}
