import Darwin
import Foundation

struct ShortcutSpec: Equatable {
    let key: String
    let command: Bool
    let shift: Bool
    let option: Bool
    let control: Bool

    static let namedKeys: [String: (equiv: String, canonical: String, symbol: String)] = [
        "enter": ("\r", "enter", "↵"),
        "return": ("\r", "enter", "↵"),
        "tab": ("\t", "tab", "⇥"),
        "escape": ("\u{1b}", "esc", "⎋"),
        "esc": ("\u{1b}", "esc", "⎋"),
        "space": (" ", "space", "Space"),
        "backspace": ("\u{08}", "backspace", "⌫"),
        "delete": ("\u{08}", "backspace", "⌫"),
        "up": ("\u{F700}", "up", "↑"),
        "down": ("\u{F701}", "down", "↓"),
    ]

    static let reserved: Set<String> = [
        "cmd+q",
        "cmd+h",
        "cmd+opt+h",
        "cmd+m",
        "cmd+c",
        "cmd+v",
        "cmd+x",
        "cmd+a",
        "cmd+z",
        "cmd+shift+z",
        "cmd+1",
        "cmd+2",
        "cmd+3",
        "cmd+4",
        "cmd+5",
        "cmd+6",
        "cmd+7",
        "cmd+8",
        "cmd+9",
    ]

    var canonical: String {
        var parts: [String] = []
        if command { parts.append("cmd") }
        if control { parts.append("ctrl") }
        if option { parts.append("opt") }
        if shift { parts.append("shift") }
        let keyPart = Self.namedKeys.values.first(where: { $0.equiv == key })?.canonical ?? key
        parts.append(keyPart)
        return parts.joined(separator: "+")
    }

    var display: String {
        var out = ""
        if control { out += "⌃" }
        if option { out += "⌥" }
        if shift { out += "⇧" }
        if command { out += "⌘" }
        if let named = Self.namedKeys.values.first(where: { $0.equiv == key }) {
            out += named.symbol
        } else {
            out += key.uppercased()
        }
        return out
    }

    var isReserved: Bool {
        Self.reserved.contains(canonical)
    }

    static func parse(_ raw: String) -> ShortcutSpec? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty, trimmed.utf8.count <= 64 else { return nil }

        // Split on '+' while preserving a trailing literal '+' key (e.g., "cmd++").
        var tokens: [String] = []
        var cur = ""
        let chars = Array(trimmed)
        var i = 0
        while i < chars.count {
            let ch = chars[i]
            if ch == "+" {
                if !cur.isEmpty {
                    tokens.append(cur)
                    cur = ""
                } else if i == chars.count - 1 {
                    tokens.append("+")
                }
            } else if !ch.isWhitespace {
                cur.append(ch)
            }
            i += 1
        }
        if !cur.isEmpty { tokens.append(cur) }
        guard tokens.count >= 2 else { return nil }

        var cmd = false
        var shift = false
        var opt = false
        var ctrl = false
        var keyToken: String?

        for (idx, token) in tokens.enumerated() {
            let isLast = idx == tokens.count - 1
            if !isLast {
                switch token {
                case "cmd", "command", "meta", "super", "⌘": cmd = true
                case "shift", "⇧": shift = true
                case "opt", "option", "alt", "⌥": opt = true
                case "ctrl", "control", "⌃": ctrl = true
                default: return nil
                }
            } else {
                keyToken = token
            }
        }

        // Require Command or Control so plain typing and Option diacritics stay intact.
        guard cmd || ctrl, let rawKey = keyToken, !rawKey.isEmpty else { return nil }

        let resolvedKey: String
        if let named = namedKeys[rawKey] {
            resolvedKey = named.equiv
        } else if rawKey.count == 1, let scalar = rawKey.unicodeScalars.first,
                  scalar.isASCII, scalar.value >= 0x21, scalar.value <= 0x7E {
            if rawKey == "+" {
                resolvedKey = "="
            } else {
                resolvedKey = rawKey.lowercased()
            }
        } else {
            return nil
        }

        return ShortcutSpec(key: resolvedKey, command: cmd, shift: shift, option: opt, control: ctrl)
    }
}

struct ShortcutAction: Equatable {
    let id: String
    let label: String
    let category: String
    let defaultBinding: String

    static let catalog: [ShortcutAction] = [
        ShortcutAction(id: "workspace", label: "New Workspace", category: "Workspaces", defaultBinding: "cmd+n"),
        ShortcutAction(id: "open", label: "Open Folder…", category: "Workspaces", defaultBinding: "cmd+o"),
        ShortcutAction(id: "workspaceName", label: "Rename Workspace…", category: "Workspaces", defaultBinding: "cmd+shift+r"),
        ShortcutAction(id: "x", label: "Split Right", category: "Panes", defaultBinding: "cmd+d"),
        ShortcutAction(id: "y", label: "Split Down", category: "Panes", defaultBinding: "cmd+shift+d"),
        ShortcutAction(id: "tab", label: "New Tab in Pane", category: "Panes", defaultBinding: "cmd+opt+t"),
        ShortcutAction(id: "restore", label: "Reopen Closed Terminal", category: "Panes", defaultBinding: "cmd+shift+t"),
        ShortcutAction(id: "rename", label: "Rename Terminal…", category: "Panes", defaultBinding: "cmd+r"),
        ShortcutAction(id: "close", label: "Close Terminal", category: "Panes", defaultBinding: "cmd+w"),
        ShortcutAction(id: "zoom", label: "Zoom Pane", category: "Panes", defaultBinding: "cmd+shift+enter"),
        ShortcutAction(id: "previous", label: "Previous Terminal", category: "Navigation", defaultBinding: "cmd+shift+["),
        ShortcutAction(id: "next", label: "Next Terminal", category: "Navigation", defaultBinding: "cmd+shift+]"),
        ShortcutAction(id: "nextSplit", label: "Next Split", category: "Navigation", defaultBinding: "cmd+]"),
        ShortcutAction(id: "nextAttention", label: "Next Unread", category: "Navigation", defaultBinding: "cmd+shift+u"),
        ShortcutAction(id: "turnOutline", label: "Turn Outline…", category: "Navigation", defaultBinding: "cmd+shift+j"),
        ShortcutAction(id: "prevTurn", label: "Previous Turn", category: "Navigation", defaultBinding: "cmd+up"),
        ShortcutAction(id: "nextTurn", label: "Next Turn", category: "Navigation", defaultBinding: "cmd+down"),
        ShortcutAction(id: "missionControl", label: "Mission Control…", category: "View", defaultBinding: "cmd+k"),
        ShortcutAction(id: "sidebar", label: "Toggle Sidebar", category: "View", defaultBinding: "cmd+b"),
        ShortcutAction(id: "openChief", label: "Chief Command Deck", category: "View", defaultBinding: "cmd+0"),
        ShortcutAction(id: "chief", label: "Toggle Chief", category: "View", defaultBinding: "cmd+j"),
        ShortcutAction(id: "board", label: "Workspace Manifold", category: "View", defaultBinding: "cmd+shift+b"),
        ShortcutAction(id: "find", label: "Find in Terminal", category: "Terminal", defaultBinding: "cmd+f"),
        ShortcutAction(id: "clear", label: "Clear Screen", category: "Terminal", defaultBinding: "cmd+opt+k"),
        ShortcutAction(id: "bigger", label: "Larger Text", category: "Terminal", defaultBinding: "cmd+="),
        ShortcutAction(id: "smaller", label: "Smaller Text", category: "Terminal", defaultBinding: "cmd+-"),
        ShortcutAction(id: "resetFont", label: "Reset Text Size", category: "Terminal", defaultBinding: "cmd+opt+0"),
        ShortcutAction(id: "fullscreen", label: "Toggle Full Screen", category: "View", defaultBinding: "cmd+ctrl+f"),
        ShortcutAction(id: "settings", label: "Settings…", category: "App", defaultBinding: "cmd+,"),
        ShortcutAction(id: "reload", label: "Reload Interface", category: "App", defaultBinding: "cmd+opt+r"),
    ]

    static let byID: [String: ShortcutAction] = Dictionary(uniqueKeysWithValues: catalog.map { ($0.id, $0) })
}

enum ShortcutValidationError: Error, Equatable {
    case unknownAction
    case invalidSyntax
    case reservedBinding(String)
    case duplicateBinding(existingAction: String, existingLabel: String)

    var message: String {
        switch self {
        case .unknownAction:
            return "Unknown shortcut action."
        case .invalidSyntax:
            return "Use a modifier plus a key, like cmd+shift+d or ctrl+g."
        case let .reservedBinding(binding):
            return "\(binding) is reserved by macOS editing, app controls, or workspace switching (⌘1–⌘9)."
        case let .duplicateBinding(_, label):
            return "Already assigned to “\(label)”."
        }
    }
}

struct UserConfig: Codable, Equatable {
    var ghosttyTheme: Bool = false
    var scrollbackRestore: Bool = true
    var claudeTeamsSplits: Bool = true
    var rootDirectory: String = ""
    var shortcuts: [String: String] = [:]

    enum CodingKeys: String, CodingKey {
        case ghosttyTheme
        case scrollbackRestore
        case claudeTeamsSplits
        case rootDirectory
        case shortcuts
    }

    init(
        ghosttyTheme: Bool = false,
        scrollbackRestore: Bool = true,
        claudeTeamsSplits: Bool = true,
        rootDirectory: String = "",
        shortcuts: [String: String] = [:]
    ) {
        self.ghosttyTheme = ghosttyTheme
        self.scrollbackRestore = scrollbackRestore
        self.claudeTeamsSplits = claudeTeamsSplits
        self.rootDirectory = Self.normalizeRootDirectory(rootDirectory) ?? ""
        self.shortcuts = shortcuts
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ghosttyTheme = try c.decodeIfPresent(Bool.self, forKey: .ghosttyTheme) ?? false
        scrollbackRestore = try c.decodeIfPresent(Bool.self, forKey: .scrollbackRestore) ?? true
        claudeTeamsSplits = try c.decodeIfPresent(Bool.self, forKey: .claudeTeamsSplits) ?? true
        let rawRoot = try c.decodeIfPresent(String.self, forKey: .rootDirectory) ?? ""
        rootDirectory = Self.normalizeRootDirectory(rawRoot) ?? ""
        let rawShortcuts = try c.decodeIfPresent([String: String].self, forKey: .shortcuts) ?? [:]
        shortcuts = Self.sanitizeShortcuts(rawShortcuts)
    }

    static func normalizeRootDirectory(_ raw: String, home: String = NSHomeDirectory()) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "" }
        guard trimmed.utf8.count < 4096, !trimmed.utf8.contains(0) else { return nil }
        let expanded: String
        if trimmed == "~" {
            expanded = home
        } else if trimmed.hasPrefix("~/") {
            expanded = home + String(trimmed.dropFirst())
        } else {
            expanded = trimmed
        }
        guard expanded.hasPrefix("/"), expanded.utf8.count < 4096, !expanded.utf8.contains(0) else { return nil }
        return URL(fileURLWithPath: expanded).standardizedFileURL.path
    }

    func resolvedRootDirectory(
        home: String = NSHomeDirectory(),
        isDirectory: ((String) -> Bool)? = nil
    ) -> String? {
        guard !rootDirectory.isEmpty,
              let normalized = Self.normalizeRootDirectory(rootDirectory, home: home),
              !normalized.isEmpty else { return nil }
        if let isDirectory {
            return isDirectory(normalized) ? normalized : nil
        }
        var flag: ObjCBool = false
        guard FileManager.default.fileExists(atPath: normalized, isDirectory: &flag), flag.boolValue else {
            return nil
        }
        return normalized
    }

    static func sanitizeShortcuts(_ raw: [String: String]) -> [String: String] {
        var cleanMap: [String: String] = [:]
        var usedBindings = Set<String>()
        for action in ShortcutAction.catalog {
            guard let rawVal = raw[action.id] else { continue }
            let trimmed = rawVal.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if trimmed.isEmpty || trimmed == "none" || trimmed == "unbound" {
                cleanMap[action.id] = ""
                continue
            }
            guard let parsed = ShortcutSpec.parse(trimmed), !parsed.isReserved else { continue }
            let canonical = parsed.canonical
            if canonical == action.defaultBinding { continue }
            guard !usedBindings.contains(canonical) else { continue }
            usedBindings.insert(canonical)
            cleanMap[action.id] = canonical
        }
        return cleanMap
    }

    func resolvedShortcuts() -> [String: ShortcutSpec?] {
        var result: [String: ShortcutSpec?] = [:]
        var claimed = Set<String>()

        // First apply valid explicit overrides so they take precedence over defaults.
        for action in ShortcutAction.catalog {
            guard let rawOverride = shortcuts[action.id] else { continue }
            let trimmed = rawOverride.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if trimmed.isEmpty || trimmed == "none" || trimmed == "unbound" {
                result[action.id] = .some(nil)
                continue
            }
            if let spec = ShortcutSpec.parse(trimmed), !spec.isReserved, !claimed.contains(spec.canonical) {
                result[action.id] = spec
                claimed.insert(spec.canonical)
            }
        }

        // Fill remaining actions with their defaults unless an override claimed that chord.
        for action in ShortcutAction.catalog where result[action.id] == nil {
            if let def = ShortcutSpec.parse(action.defaultBinding), !claimed.contains(def.canonical) {
                result[action.id] = def
                claimed.insert(def.canonical)
            } else {
                result[action.id] = .some(nil)
            }
        }
        return result
    }

    func shortcut(for actionID: String) -> ShortcutSpec? {
        resolvedShortcuts()[actionID] ?? nil
    }

    var shortcutLabels: [String:String] {
        let resolved = resolvedShortcuts()
        var labels = resolved.mapValues { $0?.display ?? "" }
        if (resolved["workspace"] ?? nil) != nil && !resolved.values.contains(where:{ $0?.canonical == "cmd+t" }) {
            labels["workspaceAlternate"] = "⌘T"
        }
        return labels
    }

    mutating func setShortcut(_ actionID: String, to raw: String) -> Result<String, ShortcutValidationError> {
        guard let action = ShortcutAction.byID[actionID] else { return .failure(.unknownAction) }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if trimmed.isEmpty || trimmed == "none" || trimmed == "unbound" {
            shortcuts[actionID] = ""
            return .success("")
        }
        guard let spec = ShortcutSpec.parse(trimmed) else { return .failure(.invalidSyntax) }
        if spec.isReserved { return .failure(.reservedBinding(spec.display)) }
        let canonical = spec.canonical

        let currentResolved = resolvedShortcuts()
        for other in ShortcutAction.catalog where other.id != actionID {
            if let existing = currentResolved[other.id] ?? nil, existing.canonical == canonical {
                return .failure(.duplicateBinding(existingAction: other.id, existingLabel: other.label))
            }
        }

        if canonical == action.defaultBinding {
            shortcuts.removeValue(forKey: actionID)
        } else {
            shortcuts[actionID] = canonical
        }
        return .success(canonical)
    }

    mutating func resetShortcuts() {
        shortcuts.removeAll()
    }

    func asProjection(path: String, fileExists: Bool) -> JSON {
        let resolved = resolvedShortcuts()
        let rows: [JSON] = ShortcutAction.catalog.map { action in
            let spec = resolved[action.id] ?? nil
            let defaultSpec = ShortcutSpec.parse(action.defaultBinding)
            let isCustom = shortcuts[action.id] != nil
            return [
                "id": action.id,
                "label": action.label,
                "category": action.category,
                "binding": spec?.canonical ?? "",
                "display": spec?.display ?? "Unbound",
                "defaultBinding": action.defaultBinding,
                "defaultDisplay": defaultSpec?.display ?? action.defaultBinding,
                "custom": isCustom,
            ]
        }
        return [
            "path": path,
            "exists": fileExists,
            "ghosttyTheme": ghosttyTheme,
            "scrollbackRestore": scrollbackRestore,
            "claudeTeamsSplits": claudeTeamsSplits,
            "rootDirectory": rootDirectory,
            "shortcuts": rows,
        ]
    }

    static func configURL(env: [String: String] = ProcessInfo.processInfo.environment) -> URL {
        if let custom = env["GEJU_CONFIG_PATH"], custom.hasPrefix("/"), !custom.utf8.contains(0) {
            return URL(fileURLWithPath: custom)
        }
        if let xdg = env["XDG_CONFIG_HOME"], xdg.hasPrefix("/"), !xdg.utf8.contains(0) {
            return URL(fileURLWithPath: xdg, isDirectory: true)
                .appendingPathComponent("geju", isDirectory: true)
                .appendingPathComponent("config.json")
        }
        let home = env["HOME"] ?? NSHomeDirectory()
        return URL(fileURLWithPath: home, isDirectory: true)
            .appendingPathComponent(".config", isDirectory: true)
            .appendingPathComponent("geju", isDirectory: true)
            .appendingPathComponent("config.json")
    }

    static func load(from url: URL = configURL()) -> UserConfig {
        UserConfigFile(url: url).value
    }

    func save(to url: URL = Self.configURL()) throws {
        var file = UserConfigFile(url: url)
        try file.save(self)
    }
}

/// Track the bytes we loaded so an edit in another app cannot be silently
/// overwritten by the next change in Settings.
struct UserConfigFile {
    enum State: String { case missing, loaded, invalid, changed }
    let url: URL
    private(set) var value: UserConfig
    private(set) var state: State
    private var original: Data?
    private var destination: URL
    private static let limit = 65_536

    init(url: URL = UserConfig.configURL()) {
        self.url = url
        destination = url
        do {
            var attrs = try FileManager.default.attributesOfItem(atPath: url.path)
            if attrs[.type] as? FileAttributeType == .typeSymbolicLink {
                // A dotfiles manager may own the link. Replace only its regular file target.
                destination = url.resolvingSymlinksInPath()
                guard let target = try? FileManager.default.attributesOfItem(atPath: destination.path)
                else { throw CocoaError(.fileReadCorruptFile) }
                attrs = target
            }
            guard attrs[.type] as? FileAttributeType == .typeRegular,
                  let size = attrs[.size] as? NSNumber, (1...Self.limit).contains(size.intValue)
            else { throw CocoaError(.fileReadCorruptFile) }
            let data = try Data(contentsOf: destination)
            value = try JSONDecoder().decode(UserConfig.self, from: data)
            original = data
            state = .loaded
        } catch CocoaError.fileReadNoSuchFile {
            value = UserConfig()
            state = .missing
        } catch {
            // Until repaired, do not start saving transcripts or exposing the
            // Claude shim. Existing history must survive this temporary state.
            value = UserConfig(scrollbackRestore: false, claudeTeamsSplits: false)
            state = .invalid
        }
    }

    var editable: Bool { state == .loaded || state == .missing }

    mutating func checkForChanges() {
        let disk = Self(url: url)
        if disk.state == .invalid { state = .invalid }
        else if !editable || disk.destination != destination || disk.original != original { state = .changed }
    }

    func projection(path: String) -> JSON {
        var fields = value.asProjection(path: path, fileExists: state != .missing)
        fields["state"] = state.rawValue
        return fields
    }

    mutating func save(_ next: UserConfig) throws {
        checkForChanges()
        guard editable else { throw CocoaError(.fileReadCorruptFile) }
        let dir = url.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        // Preserve fields owned by newer versions and unknown shortcut IDs.
        var fields = try original.flatMap { try JSONSerialization.jsonObject(with: $0) as? JSON } ?? [:]
        var shortcuts = fields["shortcuts"] as? [String:String] ?? [:]
        for action in ShortcutAction.catalog { shortcuts[action.id] = next.shortcuts[action.id] }
        fields["shortcuts"] = shortcuts
        fields["ghosttyTheme"] = next.ghosttyTheme
        fields["scrollbackRestore"] = next.scrollbackRestore
        fields["claudeTeamsSplits"] = next.claudeTeamsSplits
        if next.rootDirectory.isEmpty {
            fields.removeValue(forKey: "rootDirectory")
        } else {
            fields["rootDirectory"] = next.rootDirectory
        }
        var data = try JSONSerialization.data(withJSONObject: fields, options: [.prettyPrinted, .sortedKeys])
        data.append(0x0A)
        guard data.count <= Self.limit else { throw CocoaError(.fileWriteOutOfSpace) }
        try data.write(to: destination, options: state == .missing ? .withoutOverwriting : .atomic)
        _ = chmod(destination.path, 0o600)
        original = data
        state = .loaded
        value = next
    }
}
