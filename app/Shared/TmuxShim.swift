import Foundation

enum TmuxCommand: Equatable {
    case version
    case hasSession(target: String?)
    case displayMessage(target: String?, format: String, printOut: Bool)
    case listPanes(target: String?, format: String?, all: Bool)
    case splitWindow(target: String?, axis: String, directory: String?, printInfo: Bool, format: String?, detached: Bool, command: String?)
    case newWindow(name: String?, directory: String?, printInfo: Bool, format: String?, detached: Bool, command: String?)
    case selectPane(target: String?, title: String?)
    case sendKeys(target: String?, literal: Bool, text: String, pressEnter: Bool)
    case killPane(target: String?)
    case noop
    case unsupported(String)
}

enum TmuxShim {
    static let maxCommandBytes = 4096

    static func normalizePaneID(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.hasPrefix("%") {
            let stripped = String(trimmed.dropFirst())
            return stripped.isEmpty ? nil : stripped
        }
        return trimmed
    }

    static func formatPaneID(_ surfaceID: String) -> String {
        surfaceID.hasPrefix("%") ? surfaceID : "%\(surfaceID)"
    }

    static func shellQuote(_ arg: String) -> String {
        if arg.isEmpty { return "''" }
        let safe = arg.unicodeScalars.allSatisfy { scalar in
            let v = scalar.value
            return (0x30...0x39).contains(v) || (0x41...0x5A).contains(v) || (0x61...0x7A).contains(v)
                || v == 0x2D || v == 0x2E || v == 0x2F || v == 0x3A || v == 0x3D || v == 0x40 || v == 0x5F
        }
        if safe { return arg }
        // Iterate strictly over Unicode scalars so an ASCII apostrophe (U+0027)
        // followed by a combining mark (e.g. U+0301) is still escaped.
        var out = String.UnicodeScalarView()
        out.append("'")
        for scalar in arg.unicodeScalars {
            if scalar.value == 0x27 {
                out.append(contentsOf: "'\\''".unicodeScalars)
            } else {
                out.append(scalar)
            }
        }
        out.append("'")
        return String(out)
    }

    static func joinCommandArgs(_ args: [String]) -> String? {
        guard !args.isEmpty else { return nil }
        if args.count == 1 {
            let single = args[0].trimmingCharacters(in: .whitespacesAndNewlines)
            return single.isEmpty ? nil : single
        }
        return args.map(shellQuote).joined(separator: " ")
    }

    static func isSafeStartupCommand(_ cmd: String) -> Bool {
        let trimmed = cmd.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty, trimmed.utf8.count <= maxCommandBytes else { return false }
        for scalar in trimmed.unicodeScalars {
            let v = scalar.value
            if v == 0x09 { continue } // allow tab
            if v < 0x20 || v == 0x7F || (0x80...0x9F).contains(v) { return false }
        }
        return true
    }

    static func expandFormat(_ template: String, vars: [String: String]) -> String {
        var result = template
        for (key, value) in vars {
            result = result.replacingOccurrences(of: "#{\(key)}", with: value)
        }
        return result
    }

    static func parse(_ rawArgs: [String]) -> TmuxCommand {
        var i = 0
        // Skip global tmux options preceding the subcommand.
        while i < rawArgs.count {
            let arg = rawArgs[i]
            if arg == "-V" { return .version }
            if arg == "-L" || arg == "-S" || arg == "-f" || arg == "-T" {
                i += 2
                continue
            }
            if arg.hasPrefix("-") && arg.count > 1 {
                // Single global flags like -u, -2, -8, -v, -C, -CC
                if arg == "-u" || arg == "-2" || arg == "-8" || arg == "-v" || arg == "-C" || arg == "-CC" || arg == "-N" || arg == "-l" {
                    i += 1
                    continue
                }
                // Combined global flag with attached arg like -Lfoo
                if arg.hasPrefix("-L") || arg.hasPrefix("-S") || arg.hasPrefix("-f") {
                    i += 1
                    continue
                }
                break
            }
            break
        }

        guard i < rawArgs.count else { return .unsupported("") }
        let sub = rawArgs[i]
        let rest = Array(rawArgs.dropFirst(i + 1))

        switch sub {
        case "-V":
            return .version
        case "has-session", "has":
            var target: String?
            var j = 0
            while j < rest.count {
                if rest[j] == "-t", j + 1 < rest.count { target = rest[j + 1]; j += 2 }
                else if rest[j].hasPrefix("-t") && rest[j].count > 2 { target = String(rest[j].dropFirst(2)); j += 1 }
                else { j += 1 }
            }
            return .hasSession(target: target)

        case "display-message", "display":
            var target: String?
            var printOut = false
            var positional: [String] = []
            var j = 0
            while j < rest.count {
                let a = rest[j]
                if a == "--" { positional.append(contentsOf: rest[(j + 1)...]); break }
                if a == "-p" { printOut = true; j += 1 }
                else if a == "-t", j + 1 < rest.count { target = rest[j + 1]; j += 2 }
                else if a.hasPrefix("-t") && a.count > 2 { target = String(a.dropFirst(2)); j += 1 }
                else if a == "-c" || a == "-d" || a == "-F", j + 1 < rest.count {
                    if a == "-F" { positional.append(rest[j + 1]) }
                    j += 2
                } else if a.hasPrefix("-") && a.count > 1 {
                    if a.contains("p") { printOut = true }
                    j += 1
                } else {
                    positional.append(a)
                    j += 1
                }
            }
            return .displayMessage(target: target, format: positional.first ?? "#{pane_id}", printOut: printOut)

        case "list-panes", "lsp":
            var target: String?
            var format: String?
            var all = false
            var j = 0
            while j < rest.count {
                let a = rest[j]
                if a == "-a" || a == "-s" { all = true; j += 1 }
                else if a == "-t", j + 1 < rest.count { target = rest[j + 1]; j += 2 }
                else if a.hasPrefix("-t") && a.count > 2 { target = String(a.dropFirst(2)); j += 1 }
                else if a == "-F", j + 1 < rest.count { format = rest[j + 1]; j += 2 }
                else if a.hasPrefix("-F") && a.count > 2 { format = String(a.dropFirst(2)); j += 1 }
                else if a == "-f", j + 1 < rest.count { j += 2 }
                else { j += 1 }
            }
            return .listPanes(target: target, format: format, all: all)

        case "split-window", "splitw":
            var target: String?
            var axis = "y" // tmux split-window default is -v (top/bottom = Geju "y")
            var directory: String?
            var printInfo = false
            var format: String?
            var detached = false
            var positional: [String] = []
            var j = 0
            while j < rest.count {
                let a = rest[j]
                if a == "--" { positional.append(contentsOf: rest[(j + 1)...]); break }
                if !a.hasPrefix("-") || a == "-" {
                    positional.append(contentsOf: rest[j...])
                    break
                }
                if a == "-t" || a == "-c" || a == "-F" || a == "-l" || a == "-p" || a == "-e" {
                    let val = j + 1 < rest.count ? rest[j + 1] : nil
                    switch a {
                    case "-t": target = val
                    case "-c": directory = val
                    case "-F": format = val
                    default: break
                    }
                    j += (val != nil ? 2 : 1)
                    continue
                }
                // Parse combined short options such as -hPd or -PF
                let chars = Array(a.dropFirst())
                var idx = 0
                var consumedNext = false
                while idx < chars.count {
                    let ch = chars[idx]
                    switch ch {
                    case "h": axis = "x"
                    case "v": axis = "y"
                    case "P": printInfo = true
                    case "d": detached = true
                    case "b", "f", "I", "Z": break
                    case "t", "c", "F", "l", "p", "e":
                        let tail = String(chars[(idx + 1)...])
                        let val: String?
                        if !tail.isEmpty {
                            val = tail
                        } else if j + 1 < rest.count {
                            val = rest[j + 1]
                            consumedNext = true
                        } else {
                            val = nil
                        }
                        if ch == "t" { target = val }
                        else if ch == "c" { directory = val }
                        else if ch == "F" { format = val }
                        idx = chars.count
                        continue
                    default: break
                    }
                    idx += 1
                }
                j += consumedNext ? 2 : 1
            }
            return .splitWindow(
                target: target,
                axis: axis,
                directory: directory,
                printInfo: printInfo,
                format: format,
                detached: detached,
                command: joinCommandArgs(positional)
            )

        case "new-window", "neww":
            var name: String?
            var directory: String?
            var printInfo = false
            var format: String?
            var detached = false
            var positional: [String] = []
            var j = 0
            while j < rest.count {
                let a = rest[j]
                if a == "--" { positional.append(contentsOf: rest[(j + 1)...]); break }
                if !a.hasPrefix("-") || a == "-" {
                    positional.append(contentsOf: rest[j...])
                    break
                }
                if a == "-n" || a == "-c" || a == "-F" || a == "-t" || a == "-e" {
                    let val = j + 1 < rest.count ? rest[j + 1] : nil
                    if a == "-n" { name = val }
                    else if a == "-c" { directory = val }
                    else if a == "-F" { format = val }
                    j += (val != nil ? 2 : 1)
                    continue
                }
                let chars = Array(a.dropFirst())
                var idx = 0
                var consumedNext = false
                while idx < chars.count {
                    let ch = chars[idx]
                    switch ch {
                    case "P": printInfo = true
                    case "d": detached = true
                    case "a", "b", "k", "S": break
                    case "n", "c", "F", "t", "e":
                        let tail = String(chars[(idx + 1)...])
                        let val: String?
                        if !tail.isEmpty {
                            val = tail
                        } else if j + 1 < rest.count {
                            val = rest[j + 1]
                            consumedNext = true
                        } else {
                            val = nil
                        }
                        if ch == "n" { name = val }
                        else if ch == "c" { directory = val }
                        else if ch == "F" { format = val }
                        idx = chars.count
                        continue
                    default: break
                    }
                    idx += 1
                }
                j += consumedNext ? 2 : 1
            }
            return .newWindow(
                name: name,
                directory: directory,
                printInfo: printInfo,
                format: format,
                detached: detached,
                command: joinCommandArgs(positional)
            )

        case "select-pane", "selectp":
            var target: String?
            var title: String?
            var j = 0
            while j < rest.count {
                let a = rest[j]
                if a == "-t", j + 1 < rest.count { target = rest[j + 1]; j += 2 }
                else if a.hasPrefix("-t") && a.count > 2 { target = String(a.dropFirst(2)); j += 1 }
                else if a == "-T", j + 1 < rest.count { title = rest[j + 1]; j += 2 }
                else if a.hasPrefix("-T") && a.count > 2 { title = String(a.dropFirst(2)); j += 1 }
                else if a == "-P", j + 1 < rest.count { j += 2 }
                else { j += 1 }
            }
            return .selectPane(target: target, title: title)

        case "send-keys", "send":
            var target: String?
            var literal = false
            var tokens: [String] = []
            var j = 0
            while j < rest.count {
                let a = rest[j]
                if a == "--" { tokens.append(contentsOf: rest[(j + 1)...]); break }
                if tokens.isEmpty && a.hasPrefix("-") && a.count > 1 {
                    if a == "-l" { literal = true; j += 1; continue }
                    if a == "-t", j + 1 < rest.count { target = rest[j + 1]; j += 2; continue }
                    if a.hasPrefix("-t") && a.count > 2 { target = String(a.dropFirst(2)); j += 1; continue }
                    if a == "-N", j + 1 < rest.count { j += 2; continue }
                    if a.contains("l") { literal = true }
                    j += 1
                    continue
                }
                tokens.append(a)
                j += 1
            }
            var pressEnter = false
            if !literal, let last = tokens.last {
                let lower = last.lowercased()
                if lower == "enter" || lower == "c-m" || lower == "return" || lower == "kpenter" {
                    pressEnter = true
                    tokens.removeLast()
                }
            }
            let text: String
            if literal {
                text = tokens.joined()
            } else {
                text = tokens.map { token in
                    token == "Space" ? " " : token
                }.joined()
            }
            return .sendKeys(target: target, literal: literal, text: text, pressEnter: pressEnter)

        case "kill-pane", "killp":
            var target: String?
            var j = 0
            while j < rest.count {
                let a = rest[j]
                if a == "-t", j + 1 < rest.count { target = rest[j + 1]; j += 2 }
                else if a.hasPrefix("-t") && a.count > 2 { target = String(a.dropFirst(2)); j += 1 }
                else { j += 1 }
            }
            return .killPane(target: target)

        case "select-layout", "selectl", "resize-pane", "resizep",
             "set-option", "set", "set-window-option", "setw",
             "rename-window", "renamew", "set-buffer", "setb":
            return .noop

        default:
            return .unsupported(sub)
        }
    }
}
