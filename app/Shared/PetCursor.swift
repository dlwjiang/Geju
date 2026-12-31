#if !os(WASI)
import CoreGraphics
#endif

// Both hosts rasterize the same small glyph once. The point that a pet
// chases is the center of the toy, also the click hot spot.
enum PetCursor: Hashable, CaseIterable {
    case feather
    case ball
    case kibble(pieces: Int)
    case kibbleRattle

    // Both hosts cache this small, contiguous set. Zero restores the work
    // cursor. Each position after the two toys represents one less piece.
    static let allCases: [PetCursor] = [.feather, .ball] +
        (0...PetKibble.capacity).reversed().map { .kibble(pieces: $0) } + [.kibbleRattle]

    init?(rawValue: Int32) {
        guard rawValue > 0, rawValue <= Self.allCases.count else { return nil }
        self = Self.allCases[Int(rawValue) - 1]
    }

    var rawValue: Int32 {
        switch self {
        case .feather: return 1
        case .ball: return 2
        case .kibble(let pieces): return Int32(3 + PetKibble.capacity - pieces)
        case .kibbleRattle: return Int32(Self.allCases.count)
        }
    }

    static let side = 23
    static let center = side / 2

    private static let palette: [UInt8: UInt32] = [
        .init(ascii: "k"): 0x241b29,  // ink
        .init(ascii: "w"): 0xfffbea,
        .init(ascii: "s"): 0xb28b60,
        .init(ascii: "l"): 0x92ffeb,
        .init(ascii: "t"): 0x29ccc6,
        .init(ascii: "d"): 0x22758f,
        .init(ascii: "g"): 0xffc24c,
        .init(ascii: "o"): 0xe76838,
        .init(ascii: "b"): 0xffffff,
        .init(ascii: "h"): 0xecff61,
        .init(ascii: "y"): 0xd2f619,
        .init(ascii: "m"): 0x94d312,
        .init(ascii: "v"): 0x5b911c,
        // Glass jar, metal lid and kibble.
        .init(ascii: "K"): 0x261c27,
        .init(ascii: "W"): 0xfffdf0,
        .init(ascii: "R"): 0xf6554b,
        .init(ascii: "A"): 0xffa08a,
        .init(ascii: "V"): 0xb72e3d,
        .init(ascii: "U"): 0x7c2035,
        .init(ascii: "I"): 0xe6f6ff,
        .init(ascii: "B"): 0xaac2dc,
        .init(ascii: "L"): 0x6683a3,
        .init(ascii: "D"): 0x45231b,
        .init(ascii: "H"): 0xffd985,
        .init(ascii: "C"): 0xf5983a,
        .init(ascii: "T"): 0xd86b25,
        .init(ascii: "S"): 0x9c441a
    ]

    private static let plume = [
        ".......................",
        "..................kkkk.",
        "...............kkkwwsk.",
        ".............kkwwllltk.",
        "...........kkwwlllttdk.",
        "..........kwlllltttdk..",
        ".........kwlllttwttdk..",
        "........kwlllttwtdkk...",
        "........klttltwtdkk....",
        ".......kwtlktwtttdk....",
        ".......kltktwttddk.....",
        "......kwttkwttdkk......",
        "......kltkwttdk........",
        "......ktkwttddk........",
        "......kdwtdkkk.........",
        ".....kkwdkk............",
        "....kwgkk..............",
        "....kgogk..............",
        "...kookk...............",
        "..kwgk.................",
        ".kwsk..................",
        ".kkk...................",
        "......................."
    ]

    // White seams with a green edge keep both arcs distinct at cursor size.
    private static let tennis = [
        ".......................",
        "........kkkkkkk........",
        "......kkkyyyyykkk......",
        ".....kkyyyyyyyyykk.....",
        "....kyhhhhhyyyyyvbk....",
        "...kyhhhhhhhyyyvbbbk...",
        "..kkvvhhhhhhyyvbbbvkk..",
        "..kbbbvhhhhhyyvbbvymk..",
        ".kkbbbbvhhhhyybbbyymkk.",
        ".kyvvbbbvhhhyvbbvyymmk.",
        ".kyyyvbbvhhyyvbbvymmmk.",
        ".kyyyvbbbyyyyybbbvmmvk.",
        ".kyyyyvbbvyyyyvbbvmmvk.",
        ".kyyyyvbbvyyyyvbbbvvvk.",
        ".kkyyybbbyyyyyyvbbbbkk.",
        "..kyyvbbvyyyyyymvbbbk..",
        "..kkvbbbvyyyyymmmvvkk..",
        "...kbbbvyyymmmmmvvvk...",
        "....kbvmmmmmmmmvvvk....",
        ".....kkmmmmmvvvvkk.....",
        "......kkkvvvvvkkk......",
        "........kkkkkkk........",
        "......................."
    ]

    private static let jar = [
        ".......................",
        ".....KKKKKKKKKKKKK.....",
        "....KWWRRARARRARRVK....",
        "....KRRRRRRRRRVVVVK....",
        "....KVVVVVVVVUUUUUK....",
        ".....KIBBBBBBBBBLK.....",
        "....KIIIIIIIIIIIILK....",
        "..KI~~~~~~~~~~~~~~~LK..",
        "..KI~*~~~~~~~~~~~~~LK..",
        "..KI~*~~~~~~~~~~~~~LK..",
        "..KI~*~~~~~~~~~~~~~LK..",
        "..KI~*~~~~~~~~~~~~~LK..",
        "..KI~~~~~~~~~~~~~~~LK..",
        "..KB~~~~~~~~~~~~~~~LK..",
        "..KB~~~~~~~~~~~~~~~LK..",
        "..KB~~~~~~~~~~~~~~~LK..",
        "..KB~~~~~~~~~~~~~~~LK..",
        "..KB~~~~~~~~~~~~~~~LK..",
        "..KB~~~~~~~~~~~~~~~LK..",
        "..KB~~~~~~~~~~~~~~~LK..",
        "...KIBBBBBBBBBBBBLLK...",
        "....KKKKKKKKKKKKKKK....",
        "......................."
    ]

    // One stamp at every fill level, with one bright corner per piece. Paint
    // from the back so adjacent pieces can share their dark outlines.
    private static let loose = [
        (11, 17), (7, 16), (15, 16),
        (7, 12), (11, 13), (15, 11)
    ]
    // The third row settles the pile so even the top pieces keep their outline.
    private static let packed = [
        (11, 17), (6, 17), (16, 17),
        (7, 13), (11, 13), (15, 13),
        (11, 9), (6, 9), (16, 9)
    ]
    private static let nugget = [".DDD.", "DHCDD", "DCCCD", "DSSSD", ".DDD."]

    private static func filledJar(_ pieces: Int) -> [[UInt8]] {
        var cells = jar.map { Array($0.utf8) }
        let centers = pieces > loose.count ? packed : loose
        for i in centers.indices.prefix(pieces).reversed() {
            let (x, y) = centers[i]
            for (dy, row) in nugget.enumerated() {
                for (dx, key) in row.utf8.enumerated() where key != UInt8(ascii: ".") {
                    let toasted = i % 3 == 1 && key == UInt8(ascii: "C")
                    cells[y + dy - 2][x + dx - 2] = toasted ? UInt8(ascii: "T") : key
                }
            }
        }
        return cells
    }

    func paint(_ pixel: (Int, Int, UInt32, CGFloat) -> Void) {
        let rows: [[UInt8]]
        switch self {
        case .feather: rows = Self.plume.map { Array($0.utf8) }
        case .ball: rows = Self.tennis.map { Array($0.utf8) }
        case .kibble(let pieces): rows = Self.filledJar(pieces)
        case .kibbleRattle: rows = Self.filledJar(0)
        }
        for (y, row) in rows.enumerated() {
            for (x, key) in row.enumerated() {
                if key == UInt8(ascii: "~") {
                    pixel(x, y, 0xedc798, 38.0 / 255)
                } else if key == UInt8(ascii: "*") {
                    pixel(x, y, 0xffffff, 156.0 / 255)
                } else if let rgb = Self.palette[key] {
                    pixel(x, y, rgb, 1)
                }
            }
        }
        if self == .kibbleRattle {
            for y in 6...9 {
                pixel(0, y, 0xfffdf0, 1)
                pixel(22, y + 2, 0xfffdf0, 1)
            }
        }
    }
}

extension PetSimulation {
    var playCursor: PetCursor? {
        guard pointer != nil else { return nil }
        if shakingEmptyJar { return .kibbleRattle }
        if showingKibbleJar { return .kibble(pieces: availablePieces) }
        if let pet = critters.first(where: { $0.cursorResponse != nil }) {
            return pet.kind == .cat ? .feather : .ball
        }
        return lockedToy
    }
}
