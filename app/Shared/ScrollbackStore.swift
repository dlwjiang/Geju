import Darwin
import Foundation

/// Persists strictly sanitized terminal scrollback across app restarts.
///
/// Only printable text, whitespace (`\n`, `\r`, `\t`), and SGR style escapes
/// (`ESC [ <0-9;:> m`) survive sanitization. All OSC (52 clipboard, 9/99/777
/// notifications, 0/2 title, 7 cwd, 8 hyperlinks), DCS/APC/PM/SOS, and non-SGR
/// CSI sequences (DSR/DA terminal queries, cursor jumps, mode toggles) are stripped.
struct ScrollbackStore {
    static let defaultMaxBytes = 65_536
    static let maxFileBytes = 131_072
    let directory: URL

    init(root: URL) {
        self.directory = root.appendingPathComponent("scrollback", isDirectory: true)
    }

    init(directory: URL) {
        self.directory = directory
    }

    static func sanitize(_ raw: Data, maxBytes: Int = defaultMaxBytes) -> Data {
        guard !raw.isEmpty, maxBytes > 0 else { return Data() }
        let decoded = String(decoding: raw, as: UTF8.self)
        let scalars = Array(decoded.unicodeScalars)
        var out = String.UnicodeScalarView()
        out.reserveCapacity(min(scalars.count, maxBytes))

        var i = 0
        let count = scalars.count
        while i < count {
            let s = scalars[i]
            let v = s.value

            // 7-bit ESC sequences
            if v == 0x1B {
                let nextIdx = i + 1
                if nextIdx >= count { break }
                let c = scalars[nextIdx].value
                if c == 0x5B { // CSI: ESC [
                    var j = nextIdx + 1
                    var params = ""
                    var sgrSafe = true
                    while j < count {
                        let b = scalars[j].value
                        if (0x40...0x7E).contains(b) {
                            // Final byte reached
                            if b == 0x6D && sgrSafe && params.count <= 48 { // 'm' = SGR
                                out.append(UnicodeScalar(0x1B)!)
                                out.append("[")
                                out.append(contentsOf: params.unicodeScalars)
                                out.append("m")
                            }
                            j += 1
                            break
                        }
                        if params.count < 64 && ((0x30...0x39).contains(b) || b == 0x3B || b == 0x3A) {
                            params.unicodeScalars.append(scalars[j])
                        } else {
                            sgrSafe = false
                        }
                        j += 1
                    }
                    i = j
                    continue
                } else if c == 0x5D || c == 0x50 || c == 0x58 || c == 0x5E || c == 0x5F {
                    // OSC (]), DCS (P), SOS (X), PM (^), APC (_) — consume until BEL, ST (ESC \), or 8-bit ST (0x9C)
                    var j = nextIdx + 1
                    while j < count {
                        let b = scalars[j].value
                        if b == 0x07 || b == 0x9C {
                            j += 1
                            break
                        }
                        if b == 0x1B && j + 1 < count && scalars[j + 1].value == 0x5C {
                            j += 2
                            break
                        }
                        j += 1
                    }
                    i = j
                    continue
                } else if c == 0x28 || c == 0x29 || c == 0x2A || c == 0x2B || c == 0x23 || c == 0x25 || c == 0x20 {
                    // 3-byte ESC intermediate sequence (charset selection, etc.)
                    i = min(count, nextIdx + 2)
                    continue
                } else {
                    // Single-char ESC sequence
                    i = nextIdx + 1
                    continue
                }
            }

            // 8-bit C1 CSI (U+009B)
            if v == 0x9B {
                var j = i + 1
                while j < count {
                    let b = scalars[j].value
                    j += 1
                    if (0x40...0x7E).contains(b) { break }
                }
                i = j
                continue
            }

            // 8-bit C1 OSC/DCS/SOS/PM/APC
            if v == 0x9D || v == 0x90 || v == 0x98 || v == 0x9E || v == 0x9F {
                var j = i + 1
                while j < count {
                    let b = scalars[j].value
                    if b == 0x07 || b == 0x9C { j += 1; break }
                    if b == 0x1B && j + 1 < count && scalars[j + 1].value == 0x5C { j += 2; break }
                    j += 1
                }
                i = j
                continue
            }

            // Safe whitespace and printable characters (exclude C0, DEL, C1, BiDi overrides)
            let isSafeWhitespace = (v == 0x0A || v == 0x0D || v == 0x09)
            let isBidi = (0x202A...0x202E).contains(v) || (0x2066...0x2069).contains(v)
            let isPrintable = v >= 0x20 && v != 0x7F && !(0x80...0x9F).contains(v) && !isBidi
            if isSafeWhitespace || isPrintable {
                out.append(s)
            }
            i += 1
        }

        // Trim trailing empty lines and whitespace-only tail lines.
        var lines = String(out).split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        while let last = lines.last, stripSGR(last).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            lines.removeLast()
        }
        guard !lines.isEmpty else { return Data() }

        let resetSuffix = "\u{1b}[0m\n"
        var joined = lines.joined(separator: "\n") + resetSuffix
        var data = Data(joined.utf8)

        if data.count > maxBytes {
            // Keep tail within maxBytes on a clean line boundary so we never split UTF-8 or SGR escapes.
            let resetPrefix = Data("\u{1b}[0m".utf8)
            let target = max(0, maxBytes - resetPrefix.count)
            let startIdx = data.count - target
            var cut = startIdx
            while cut < data.count && data[cut] != 0x0A {
                cut += 1
            }
            if cut + 1 < data.count {
                let tail = data.subdata(in: (cut + 1)..<data.count)
                data = resetPrefix + tail
            } else {
                // Single huge line: truncate at a safe UTF-8 scalar boundary from the end.
                var trimmed = String(decoding: data.suffix(target), as: UTF8.self)
                // Drop any leading partial escape fragment before the first non-ESC/non-CSI char.
                if let nl = trimmed.firstIndex(of: "\n") {
                    trimmed = String(trimmed[trimmed.index(after: nl)...])
                }
                joined = "\u{1b}[0m" + trimmed
                if !joined.hasSuffix(resetSuffix) { joined += resetSuffix }
                data = Data(joined.utf8)
                if data.count > maxBytes {
                    data = Data(data.prefix(maxBytes))
                }
            }
        }
        return data
    }

    private static func stripSGR(_ line: String) -> String {
        var out = ""
        var i = line.startIndex
        while i < line.endIndex {
            if line[i] == "\u{1b}" {
                let n = line.index(after: i)
                if n < line.endIndex && line[n] == "[" {
                    var j = line.index(after: n)
                    while j < line.endIndex && line[j] != "m" {
                        j = line.index(after: j)
                    }
                    if j < line.endIndex {
                        i = line.index(after: j)
                        continue
                    }
                }
            }
            out.append(line[i])
            i = line.index(after: i)
        }
        return out
    }

    private func fileURL(for paneID: String, suffix: String = "vt") -> URL? {
        guard UUID(uuidString: paneID) != nil else { return nil }
        return directory.appendingPathComponent(paneID.lowercased() + "." + suffix)
    }

    private func isSafeDirectory() -> Bool {
        var st = stat()
        guard lstat(directory.path, &st) == 0 else { return false }
        return (st.st_mode & S_IFMT) == S_IFDIR && st.st_uid == getuid()
    }

    private func ensureSafeDirectory() -> Bool {
        var st = stat()
        if lstat(directory.path, &st) == 0 {
            guard (st.st_mode & S_IFMT) == S_IFDIR && st.st_uid == getuid() else { return false }
            _ = chmod(directory.path, 0o700)
            return true
        }
        let parent = directory.deletingLastPathComponent()
        do {
            try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        } catch {
            return false
        }
        if mkdir(directory.path, 0o700) != 0 && errno != EEXIST {
            return false
        }
        guard isSafeDirectory() else { return false }
        _ = chmod(directory.path, 0o700)
        return true
    }

    private func readRegularFile(_ url: URL) -> Data? {
        let fd = Darwin.open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        defer { Darwin.close(fd) }
        var st = stat()
        guard fstat(fd, &st) == 0,
              (st.st_mode & S_IFMT) == S_IFREG,
              st.st_uid == getuid(),
              st.st_size > 0,
              st.st_size <= Self.maxFileBytes else {
            return nil
        }
        var data = Data()
        data.reserveCapacity(Int(st.st_size))
        var buf = [UInt8](repeating: 0, count: 8192)
        while data.count <= Self.maxFileBytes {
            let n = Darwin.read(fd, &buf, buf.count)
            if n > 0 {
                data.append(buf, count: n)
            } else if n == 0 {
                break
            } else if errno == EINTR {
                continue
            } else {
                return nil
            }
        }
        return data.count <= Self.maxFileBytes ? data : nil
    }

    func save(paneID: String, raw: Data, maxBytes: Int = defaultMaxBytes) {
        guard let target = fileURL(for: paneID) else { return }
        write(Self.sanitize(raw, maxBytes: maxBytes), to: target)
    }

    // Prompt text is display-only. Never replay this file into a terminal.
    func saveTurns(paneID: String, history: TurnHistory?) {
        guard let target = fileURL(for: paneID, suffix: "turns") else { return }
        let data = history.flatMap { try? JSONEncoder().encode($0) }
        write(data, to: target)
    }

    func loadTurns(paneID: String, for point: ResumePoint) -> TurnHistory? {
        guard isSafeDirectory(), let target = fileURL(for: paneID, suffix: "turns"),
              let data = readRegularFile(target),
              let history = try? JSONDecoder().decode(TurnHistory.self, from: data),
              history.point == point, history.valid else { return nil }
        return history
    }

    private func write(_ data: Data?, to target: URL) {
        guard let data, !data.isEmpty, data.count <= Self.maxFileBytes else {
            if isSafeDirectory() {
                _ = unlink(target.path)
            }
            return
        }
        guard ensureSafeDirectory() else { return }
        do {
            try data.write(to: target, options: .atomic)
            _ = chmod(target.path, 0o600)
        } catch {
            // Scrollback persistence is best-effort; never block quit or startup.
        }
    }

    func pathIfPresent(paneID: String) -> String? {
        guard isSafeDirectory(), let target = fileURL(for: paneID) else { return nil }
        guard let raw = readRegularFile(target) else { return nil }
        // Re-sanitize on read so a tampered .vt file can never smuggle terminal escapes.
        let sanitized = Self.sanitize(raw, maxBytes: Self.defaultMaxBytes)
        if sanitized.isEmpty {
            _ = unlink(target.path)
            return nil
        }
        if sanitized != raw {
            do {
                try sanitized.write(to: target, options: .atomic)
                _ = chmod(target.path, 0o600)
            } catch {
                return nil
            }
        }
        return target.path
    }

    /// Atomically validates, reads, sanitizes, and unlinks a saved scrollback
    /// snapshot from a single directory + file descriptor pair (zero TOCTOU).
    func consumeSanitized(paneID: String, maxBytes: Int = defaultMaxBytes) -> Data? {
        guard let target = fileURL(for: paneID) else { return nil }
        let dirFD = open(directory.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard dirFD >= 0 else { return nil }
        defer { close(dirFD) }
        var dirSt = stat()
        guard fstat(dirFD, &dirSt) == 0,
              (dirSt.st_mode & S_IFMT) == S_IFDIR,
              dirSt.st_uid == getuid() else {
            return nil
        }
        let fileName = target.lastPathComponent
        let fd = openat(dirFD, fileName, O_RDONLY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var st = stat()
        guard fstat(fd, &st) == 0,
              (st.st_mode & S_IFMT) == S_IFREG,
              st.st_uid == getuid(),
              st.st_size >= 0,
              st.st_size <= Self.maxFileBytes else {
            return nil
        }
        var raw = Data()
        var buf = [UInt8](repeating: 0, count: 8192)
        while raw.count <= Self.maxFileBytes {
            let n = read(fd, &buf, buf.count)
            if n > 0 {
                raw.append(buf, count: n)
            } else if n == 0 {
                break
            } else if errno == EINTR {
                continue
            } else {
                return nil
            }
        }
        guard raw.count <= Self.maxFileBytes else { return nil }
        _ = unlinkat(dirFD, fileName, 0)
        let sanitized = Self.sanitize(raw, maxBytes: maxBytes)
        return sanitized.isEmpty ? nil : sanitized
    }

    func remove(paneID: String) {
        guard isSafeDirectory(), let target = fileURL(for: paneID) else { return }
        _ = unlink(target.path)
        if let turns = fileURL(for: paneID, suffix: "turns") { _ = unlink(turns.path) }
    }

    func prune(keeping liveIDs: Set<String>) {
        guard isSafeDirectory() else { return }
        let lower = Set(liveIDs.map { $0.lowercased() })
        guard let items = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else {
            return
        }
        for item in items where item.pathExtension == "vt" || item.pathExtension == "turns" {
            let stem = item.deletingPathExtension().lastPathComponent.lowercased()
            if !lower.contains(stem) {
                _ = unlink(item.path)
            }
        }
    }

    func clearAll() {
        prune(keeping: [])
    }
}
