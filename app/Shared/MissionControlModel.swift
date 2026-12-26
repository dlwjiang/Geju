import Foundation

enum MissionControlSection: String, Equatable {
    case attention
    case panes
    case workspaces
    case actions
    case chief
    case beacons
    case agents

    var title: String {
        switch self {
        case .attention: return "NEEDS ATTENTION"
        case .panes: return "PANES"
        case .workspaces: return "WORKSPACES"
        case .actions: return "ACTIONS"
        case .chief: return "CHIEF"
        case .beacons: return "PANE BEACON"
        case .agents: return "LAUNCH AGENT"
        }
    }

    var rank: Int {
        switch self {
        case .attention: return 0
        case .panes: return 1
        case .workspaces: return 2
        case .actions: return 3
        case .chief: return 4
        case .beacons: return 0
        case .agents: return 0
        }
    }
}

enum MissionControlSubmode: Equatable {
    case setBeacon(paneKey: String, paneTitle: String, currentLabel: String, currentHue: String)
    case launchAgent
    case draftPane(paneKey: String, paneTitle: String, workspaceName: String)

    var badge: String {
        switch self {
        case .setBeacon: return "Beacon"
        case .launchAgent: return "Launch"
        case let .draftPane(_, paneTitle, _): return "@\(paneTitle)"
        }
    }

    var placeholder: String {
        switch self {
        case let .setBeacon(_, paneTitle, _, _): return "Short label for \(paneTitle) (pick hue below)…"
        case .launchAgent: return "Filter agent CLI (Antigravity, Codex, Claude, Gemini)…"
        case let .draftPane(_, paneTitle, _): return "Stage unsubmitted draft in \(paneTitle)…"
        }
    }
}

enum MissionControlQuery: Equatable {
    case triage
    case universal(String)
    case commands(String)
    case askChief(String)
    case dispatch(target: String, message: String)
    case beacons(String)

    static func parse(_ raw: String) -> MissionControlQuery {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .triage }
        if trimmed.hasPrefix(">") {
            let rest = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            return .commands(rest)
        }
        if trimmed.hasPrefix("?") {
            let rest = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            return .askChief(rest)
        }
        if trimmed.hasPrefix("@") {
            let rest = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            if let spaceIdx = rest.firstIndex(where: { $0.isWhitespace }) {
                let target = String(rest[..<spaceIdx]).trimmingCharacters(in: .whitespacesAndNewlines)
                let message = String(rest[spaceIdx...]).trimmingCharacters(in: .whitespacesAndNewlines)
                return .dispatch(target: target, message: message)
            }
            return .dispatch(target: rest, message: "")
        }
        if trimmed.hasPrefix("#") {
            let rest = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            return .beacons(rest)
        }
        return .universal(trimmed)
    }

    var badge: String? {
        switch self {
        case .triage, .universal: return nil
        case .commands: return "Commands"
        case .askChief: return "Chief"
        case .dispatch: return "Dispatch"
        case .beacons: return "Beacons"
        }
    }
}

enum MissionControlKind: Equatable {
    case review(workspace: String, paneKey: String, approval: String, title: String)
    case stagedDispatch(id: String, paneKey: String, workspaceName: String, targetName: String, text: String, reason: String)
    case pane(key: String, workspaceKey: String, workspaceName: String, agent: String, status: String, unread: Bool, isCurrent: Bool, cwd: String, branch: String, model: String)
    case workspace(key: String, name: String, home: String, index: Int, paneCount: Int, unreadCount: Int, isCurrent: Bool)
    case action(command: String, target: String, payload: [String: String])
    case enterSubmode(MissionControlSubmode)
    case askChief(prompt: String)
    case draftToPane(paneKey: String, paneTitle: String, text: String)
    case applyBeacon(paneKey: String, hue: String, label: String)
    case launchAgentChoice(agent: String)
}

struct MissionControlItem: Equatable {
    let id: String
    let section: MissionControlSection
    let title: String
    let subtitle: String
    let keywords: String
    let badge: String
    let badgeTone: String
    let shortcut: String
    let beaconLabel: String
    let beaconHue: String
    let icon: String
    let priority: Int
    let kind: MissionControlKind

    init(
        id: String,
        section: MissionControlSection,
        title: String,
        subtitle: String = "",
        keywords: String = "",
        badge: String = "",
        badgeTone: String = "neutral",
        shortcut: String = "",
        beaconLabel: String = "",
        beaconHue: String = "",
        icon: String = "",
        priority: Int = 0,
        kind: MissionControlKind
    ) {
        self.id = id
        self.section = section
        self.title = title
        self.subtitle = subtitle
        self.keywords = keywords
        self.badge = badge
        self.badgeTone = badgeTone
        self.shortcut = shortcut
        self.beaconLabel = beaconLabel
        self.beaconHue = beaconHue
        self.icon = icon
        self.priority = priority
        self.kind = kind
    }

    var previewPaneKey: String? {
        switch kind {
        case let .pane(key, _, _, _, _, _, _, _, _, _): return key
        case let .review(_, paneKey, _, _): return paneKey
        case let .stagedDispatch(_, paneKey, _, _, _, _): return paneKey
        case let .draftToPane(paneKey, _, _): return paneKey
        default: return nil
        }
    }
}

enum MissionControlMatcher {
    static func score(query: String, title: String, subtitle: String = "", keywords: String = "") -> Int? {
        let tokens = query
            .lowercased()
            .split(whereSeparator: { $0.isWhitespace })
            .map(String.init)
            .filter { !$0.isEmpty }
        guard !tokens.isEmpty else { return 1 }

        let t = title.lowercased()
        let s = subtitle.lowercased()
        let k = keywords.lowercased()
        let combined = [t, s, k].filter { !$0.isEmpty }.joined(separator: " ")

        var total = 0
        for token in tokens {
            guard let best = tokenScore(token, title: t, subtitle: s, keywords: k, combined: combined) else {
                return nil
            }
            total += best
        }
        if tokens.count > 1, let phrase = substringScore(tokens.joined(separator: " "), in: t, base: 40) {
            total += phrase
        }
        return total
    }

    private static func tokenScore(_ token: String, title: String, subtitle: String, keywords: String, combined: String) -> Int? {
        if title == token { return 130 }
        if title.hasPrefix(token) { return 105 }
        if wordPrefixMatch(token, in: title) { return 88 }
        if title.contains(token) { return 68 }
        if wordPrefixMatch(token, in: keywords) { return 60 }
        if wordPrefixMatch(token, in: subtitle) { return 52 }
        if keywords.contains(token) { return 42 }
        if subtitle.contains(token) { return 36 }
        if let fuzzy = subsequenceScore(token, in: title) { return 24 + min(22, fuzzy) }
        if let fuzzy = subsequenceScore(token, in: combined) { return 12 + min(14, fuzzy) }
        return nil
    }

    private static func substringScore(_ needle: String, in haystack: String, base: Int) -> Int? {
        guard !needle.isEmpty, haystack.contains(needle) else { return nil }
        return haystack.hasPrefix(needle) ? base + 15 : base
    }

    private static func wordPrefixMatch(_ token: String, in text: String) -> Bool {
        guard !text.isEmpty else { return false }
        var isBoundary = true
        for idx in text.indices {
            let ch = text[idx]
            if isBoundary && text[idx...].hasPrefix(token) { return true }
            isBoundary = ch.isWhitespace || ch == "-" || ch == "_" || ch == "/" || ch == "." || ch == ":" || ch == "·"
        }
        return false
    }

    private static func subsequenceScore(_ token: String, in text: String) -> Int? {
        guard !token.isEmpty, !text.isEmpty else { return nil }
        var needleIdx = token.startIndex
        var consecutive = 0
        var bestBonus = 0
        var prevMatched = false
        for ch in text {
            if ch == token[needleIdx] {
                consecutive = prevMatched ? consecutive + 1 : 1
                bestBonus += prevMatched ? 3 : 1
                prevMatched = true
                needleIdx = token.index(after: needleIdx)
                if needleIdx == token.endIndex {
                    return bestBonus + consecutive
                }
            } else {
                prevMatched = false
            }
        }
        return nil
    }
}

enum MissionControlEngine {
    static let launchCatalog: [(id: String, title: String, subtitle: String, keywords: String)] = [
        ("agy", "Antigravity (agy)", "Launch Gemini / Antigravity CLI in a new tab", "gemini google agy antigravity neon carbon"),
        ("codex", "OpenAI Codex (codex)", "Launch OpenAI Codex CLI in a new tab", "openai codex astra sol gpt"),
        ("claude", "Claude Code (claude)", "Launch Anthropic Claude Code CLI in a new tab", "anthropic claude sonnet opus"),
        ("gemini", "Gemini CLI (gemini)", "Launch Google Gemini CLI in a new tab", "google gemini cli")
    ]

    static func filter(
        query raw: String,
        submode: MissionControlSubmode?,
        items: [MissionControlItem]
    ) -> [MissionControlItem] {
        if let submode {
            return filterSubmode(submode, rawQuery: raw)
        }

        let parsed = MissionControlQuery.parse(raw)
        switch parsed {
        case .triage:
            return triageItems(from: items)

        case let .commands(filterText):
            let actionItems = items.filter { isActionItem($0) }
            if filterText.isEmpty {
                return actionItems.sorted { ($0.priority, $0.title) < ($1.priority, $1.title) }
            }
            return ranked(actionItems, query: filterText)

        case let .askChief(prompt):
            var out: [MissionControlItem] = []
            let cleanPrompt = clean(prompt, limit: 2000)
            if !cleanPrompt.isEmpty {
                out.append(MissionControlItem(
                    id: "chief-ask-direct",
                    section: .chief,
                    title: "Ask Chief: \(clean(cleanPrompt, limit: 64))",
                    subtitle: "Stage prompt in Global Chief Command Deck (~)",
                    badge: "Chief",
                    badgeTone: "chief",
                    shortcut: "↩",
                    icon: "sparkles",
                    priority: 0,
                    kind: .askChief(prompt: cleanPrompt)
                ))
            } else {
                out.append(MissionControlItem(
                    id: "chief-open-hint",
                    section: .chief,
                    title: "Type a question or directive for Chief…",
                    subtitle: "Press ↩ to open Global Chief Command Deck (~)",
                    badge: "Chief",
                    badgeTone: "chief",
                    shortcut: "⌘0",
                    icon: "sparkles",
                    priority: 0,
                    kind: .action(command: "openChief", target: "", payload: [:])
                ))
            }
            let chiefActions = items.filter {
                if case let .action(cmd, _, _) = $0.kind {
                    return ["openChief", "board", "chiefRestart"].contains(cmd)
                }
                return false
            }
            out.append(contentsOf: chiefActions)
            return out

        case let .dispatch(target, message):
            let paneItems = items.filter {
                if case .pane = $0.kind { return true }
                return false
            }
            let matched: [MissionControlItem]
            if target.isEmpty {
                matched = paneItems.sorted { ($0.priority, $0.title) < ($1.priority, $1.title) }
            } else {
                matched = ranked(paneItems, query: target)
            }
            return matched.compactMap { item in
                guard case let .pane(key, _, workspaceName, _, _, _, _, _, _, _) = item.kind else { return nil }
                if !message.isEmpty {
                    let cleanMsg = clean(message, limit: 1500)
                    return MissionControlItem(
                        id: "dispatch-\(key)",
                        section: .panes,
                        title: "Draft to \(item.title)",
                        subtitle: "“\(clean(cleanMsg, limit: 72))” · \(workspaceName)",
                        keywords: item.keywords,
                        badge: item.badge,
                        badgeTone: item.badgeTone,
                        shortcut: "↩",
                        beaconLabel: item.beaconLabel,
                        beaconHue: item.beaconHue,
                        icon: "paperplane",
                        priority: item.priority,
                        kind: .draftToPane(paneKey: key, paneTitle: item.title, text: cleanMsg)
                    )
                }
                return MissionControlItem(
                    id: "dispatch-pick-\(key)",
                    section: .panes,
                    title: item.title,
                    subtitle: "Type a message after @\(item.beaconLabel.isEmpty ? item.title : item.beaconLabel) or press ↩ to compose · \(workspaceName)",
                    keywords: item.keywords,
                    badge: item.badge,
                    badgeTone: item.badgeTone,
                    shortcut: "↩",
                    beaconLabel: item.beaconLabel,
                    beaconHue: item.beaconHue,
                    icon: "paperplane",
                    priority: item.priority,
                    kind: .enterSubmode(.draftPane(paneKey: key, paneTitle: item.title, workspaceName: workspaceName))
                )
            }

        case let .beacons(filterText):
            let paneItems = items.filter {
                if case .pane = $0.kind { return true }
                return false
            }
            let beaconActions = items.filter {
                if case .enterSubmode(.setBeacon) = $0.kind { return true }
                if case let .action(cmd, _, _) = $0.kind, cmd == "autoBeacons" { return true }
                return false
            }
            let matchedPanes: [MissionControlItem]
            if filterText.isEmpty {
                matchedPanes = paneItems.sorted { a, b in
                    let aHas = (!a.beaconHue.isEmpty || !a.beaconLabel.isEmpty) ? 0 : 1
                    let bHas = (!b.beaconHue.isEmpty || !b.beaconLabel.isEmpty) ? 0 : 1
                    if aHas != bHas { return aHas < bHas }
                    return (a.priority, a.title) < (b.priority, b.title)
                }
            } else {
                matchedPanes = ranked(paneItems, query: filterText)
            }
            return matchedPanes + beaconActions

        case let .universal(filterText):
            var results = ranked(items, query: filterText)
            // Keep list snappy and scannable
            if results.count > 24 { results = Array(results.prefix(24)) }
            let cleanPrompt = clean(filterText, limit: 2000)
            if !cleanPrompt.isEmpty {
                let fallback = MissionControlItem(
                    id: "chief-ask-fallback",
                    section: .chief,
                    title: "Ask Chief: \(clean(cleanPrompt, limit: 64))",
                    subtitle: "Stage this prompt in Global Chief Command Deck (~)",
                    badge: "Chief",
                    badgeTone: "chief",
                    shortcut: "↩",
                    icon: "sparkles",
                    priority: 999,
                    kind: .askChief(prompt: cleanPrompt)
                )
                results.append(fallback)
            }
            return results
        }
    }

    private static func triageItems(from items: [MissionControlItem]) -> [MissionControlItem] {
        var seenPaneKeys = Set<String>()
        var out: [MissionControlItem] = []

        // 1. Attention items first (reviews, staged dispatches, unread/approve panes)
        let attention = items
            .filter { $0.section == .attention }
            .sorted { ($0.priority, $0.title) < ($1.priority, $1.title) }
            .prefix(6)
        for item in attention {
            out.append(item)
            if case let .pane(key, _, _, _, _, _, _, _, _, _) = item.kind {
                seenPaneKeys.insert(key)
            }
        }

        // 2. Active & recent panes (deduped against attention)
        let panes = items
            .filter { item in
                guard item.section == .panes else { return false }
                if case let .pane(key, _, _, _, _, _, _, _, _, _) = item.kind {
                    return !seenPaneKeys.contains(key)
                }
                return true
            }
            .sorted { ($0.priority, $0.title) < ($1.priority, $1.title) }
            .prefix(7)
        out.append(contentsOf: panes)

        // 3. Workspaces (only when there are multiple workspaces to switch across)
        let workspaces = items
            .filter { $0.section == .workspaces }
            .sorted { ($0.priority, $0.title) < ($1.priority, $1.title) }
        if workspaces.count > 1 {
            out.append(contentsOf: workspaces.prefix(5))
        }

        // 4. Top curated quick actions
        let quickActions = items
            .filter { isActionItem($0) && $0.priority < 100 }
            .sorted { ($0.priority, $0.title) < ($1.priority, $1.title) }
            .prefix(8)
        out.append(contentsOf: quickActions)

        return out
    }

    private static func filterSubmode(_ submode: MissionControlSubmode, rawQuery: String) -> [MissionControlItem] {
        switch submode {
        case let .setBeacon(paneKey, paneTitle, currentLabel, currentHue):
            let typed = clean(rawQuery, limit: 24)
            let effectiveLabel = typed.isEmpty ? currentLabel : typed
            var rows: [MissionControlItem] = Layout.beaconHues.enumerated().map { idx, hue in
                let displayHue = hue.prefix(1).uppercased() + hue.dropFirst()
                let isCurrent = hue == currentHue
                let sub = effectiveLabel.isEmpty
                    ? "Apply \(displayHue) beacon to \(paneTitle) pane group"
                    : "Set “\(effectiveLabel)” (\(displayHue)) on \(paneTitle) pane group"
                return MissionControlItem(
                    id: "beacon-hue-\(hue)",
                    section: .beacons,
                    title: displayHue,
                    subtitle: sub,
                    badge: isCurrent ? "Current" : "",
                    badgeTone: isCurrent ? "ready" : "neutral",
                    shortcut: "↩",
                    beaconLabel: effectiveLabel,
                    beaconHue: hue,
                    priority: idx,
                    kind: .applyBeacon(paneKey: paneKey, hue: hue, label: effectiveLabel)
                )
            }
            rows.append(MissionControlItem(
                id: "beacon-clear",
                section: .beacons,
                title: "Clear Beacon",
                subtitle: "Remove color & label from \(paneTitle) pane group",
                icon: "xmark.circle",
                priority: 99,
                kind: .applyBeacon(paneKey: paneKey, hue: "", label: "")
            ))
            return rows

        case .launchAgent:
            let q = rawQuery.trimmingCharacters(in: .whitespacesAndNewlines)
            let rows = launchCatalog.enumerated().map { idx, entry in
                MissionControlItem(
                    id: "launch-\(entry.id)",
                    section: .agents,
                    title: entry.title,
                    subtitle: entry.subtitle,
                    keywords: entry.keywords,
                    badge: entry.id,
                    badgeTone: "ready",
                    shortcut: "↩",
                    icon: "sparkles",
                    priority: idx,
                    kind: .launchAgentChoice(agent: entry.id)
                )
            }
            return q.isEmpty ? rows : ranked(rows, query: q)

        case let .draftPane(paneKey, paneTitle, workspaceName):
            let text = clean(rawQuery, limit: 1500)
            if text.isEmpty {
                return [MissionControlItem(
                    id: "draft-hint-\(paneKey)",
                    section: .panes,
                    title: "Type a draft for \(paneTitle)…",
                    subtitle: "Staged unsubmitted in \(workspaceName) · press ⎋ or ⌫ to go back",
                    badge: "Draft",
                    badgeTone: "chief",
                    icon: "paperplane",
                    priority: 0,
                    kind: .draftToPane(paneKey: paneKey, paneTitle: paneTitle, text: "")
                )]
            }
            return [MissionControlItem(
                id: "draft-send-\(paneKey)",
                section: .panes,
                title: "Stage draft in \(paneTitle)",
                subtitle: "“\(clean(text, limit: 88))” · \(workspaceName)",
                badge: "Unsubmitted",
                badgeTone: "ready",
                shortcut: "↩",
                icon: "paperplane",
                priority: 0,
                kind: .draftToPane(paneKey: paneKey, paneTitle: paneTitle, text: text)
            )]
        }
    }

    private static func isActionItem(_ item: MissionControlItem) -> Bool {
        switch item.kind {
        case .action, .enterSubmode: return true
        default: return false
        }
    }

    private static func ranked(_ items: [MissionControlItem], query: String) -> [MissionControlItem] {
        var scored: [(item: MissionControlItem, score: Int)] = []
        scored.reserveCapacity(items.count)
        for item in items {
            let extraKeywords = [item.keywords, item.beaconLabel, item.beaconHue, item.badge]
                .filter { !$0.isEmpty }
                .joined(separator: " ")
            guard let s = MissionControlMatcher.score(
                query: query,
                title: item.title,
                subtitle: item.subtitle,
                keywords: extraKeywords
            ) else { continue }
            let attentionBoost = item.section == .attention ? 12 : 0
            scored.append((item, s + attentionBoost))
        }
        scored.sort { a, b in
            if a.score != b.score { return a.score > b.score }
            if a.item.section.rank != b.item.section.rank { return a.item.section.rank < b.item.section.rank }
            if a.item.priority != b.item.priority { return a.item.priority < b.item.priority }
            return a.item.title.localizedCaseInsensitiveCompare(b.item.title) == .orderedAscending
        }
        return scored.map(\.item)
    }
}
