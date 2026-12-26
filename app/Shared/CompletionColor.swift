import Foundation

// Keep the terminal and the Settings preview on the same palette. Only the
// preset key or a normalized custom hex value belongs in windows.json.
struct CompletionColor: Equatable, Codable {
    let key: String
    let name: String
    let start: String
    let end: String

    private init(_ key:String, _ name:String, _ start:String, _ end:String? = nil) {
        self.key = key
        self.name = name
        self.start = start
        self.end = end ?? start
    }

    static let white = CompletionColor("white", "White", "#f3f1eb")
    static let lime = CompletionColor("lime", "Lime", "#c8f16f")
    static let palette: [CompletionColor] = [
        .white,
        .init("blue", "Blue", "#599fff"),
        .init("aqua", "Turquoise", "#46e5d1"),
        .lime,
        .init("amber", "Apricot", "#ffb362"),
        .init("coral", "Coral", "#ff706c"),
        .init("rose", "Pink", "#ff80ba"),
        .init("violet", "Lavender", "#b39bff"),
        .init("tide", "Lagoon", "#43f0d0", "#5484ff"),
        .init("dusk", "Nightfall", "#9878ff", "#fe79c7"),
        .init("citrus", "Citrus", "#e0f97a", "#53df9e"),
        .init("solar", "Sunset", "#ffcd67", "#ff546e"),
    ]

    init?(_ value:String) {
        if let preset = Self.palette.first(where: { $0.key == value }) {
            self = preset
            return
        }
        guard value.utf8.count == 7, value.first == "#",
              value.dropFirst().allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
        let hex = value.lowercased()
        self.init(hex, "Custom", hex)
    }

    init(from decoder:Decoder) throws {
        let container = try decoder.singleValueContainer()
        let key = (try? container.decode(String.self)) ?? ""
        self = Self(key) ?? .white
    }
    func encode(to encoder:Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(key)
    }

    var display: [String:String] { ["key":key, "name":name, "start":start, "end":end] }
}
