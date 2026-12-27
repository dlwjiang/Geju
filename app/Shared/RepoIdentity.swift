import CryptoKit
import Darwin
import Foundation

enum RepoIdentity {
    struct GitInfo: Equatable {
        let branch: String
        let repoRoot: String
    }

    private static func firstLine(_ url: URL) -> String? {
        var st = stat()
        guard lstat(url.path, &st) == 0, st.st_mode & S_IFMT == S_IFREG, st.st_size <= 4096,
              let f = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? f.close() }
        guard let data = try? f.read(upToCount: 4096) else { return nil }
        return String(decoding: data, as: UTF8.self).components(separatedBy: .newlines).first
    }

    private static func isDirectory(_ url: URL) -> Bool {
        var st = stat()
        return lstat(url.path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFDIR
    }

    private static func parseBranch(_ head: String) -> String {
        if head.hasPrefix("ref: refs/heads/") {
            return clean(String(head.dropFirst(16)), limit: 100)
        }
        if head.count >= 7 && head.allSatisfy({ $0.isHexDigit }) {
            return String(head.prefix(8))
        }
        return ""
    }

    static func canonicalPath(_ url: URL) -> String {
        let resolved = url.resolvingSymlinksInPath().standardizedFileURL
        if let canonical = (try? resolved.resourceValues(forKeys: [.canonicalPathKey]))?.canonicalPath,
           !canonical.isEmpty {
            return canonical
        }
        return resolved.path
    }

    /// Resolves git branch and canonical main repository root without spawning `git`
    /// or running hooks/helpers in untrusted directories. Linked worktrees share
    /// the main repository's canonical root via `commondir`; submodules keep their
    /// own root so they do not collide with the superproject.
    static func resolve(_ path: String) -> GitInfo {
        guard path.hasPrefix("/") else { return GitInfo(branch: "", repoRoot: "") }
        var d = URL(fileURLWithPath: path).standardizedFileURL
        for _ in 0..<32 where d.path != "/" {
            let dotGit = d.appendingPathComponent(".git")
            if let gitfile = firstLine(dotGit), gitfile.hasPrefix("gitdir: ") {
                let target = String(gitfile.dropFirst(8)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !target.isEmpty {
                    let gitDir = URL(fileURLWithPath: target, relativeTo: d).standardizedFileURL
                    if let head = firstLine(gitDir.appendingPathComponent("HEAD")) {
                        let branch = parseBranch(head)
                        let root: String
                        if let commonRaw = firstLine(gitDir.appendingPathComponent("commondir"))?
                            .trimmingCharacters(in: .whitespacesAndNewlines),
                           !commonRaw.isEmpty {
                            let commonDir = URL(fileURLWithPath: commonRaw, relativeTo: gitDir).standardizedFileURL
                            let canonicalCommon = canonicalPath(commonDir)
                            if (canonicalCommon as NSString).lastPathComponent == ".git" {
                                root = (canonicalCommon as NSString).deletingLastPathComponent
                            } else {
                                root = canonicalCommon
                            }
                        } else {
                            root = canonicalPath(d)
                        }
                        return GitInfo(branch: branch, repoRoot: root == "/" ? "" : root)
                    }
                }
            } else if isDirectory(dotGit), let head = firstLine(dotGit.appendingPathComponent("HEAD")) {
                let root = canonicalPath(d)
                return GitInfo(branch: parseBranch(head), repoRoot: root == "/" ? "" : root)
            }
            d.deleteLastPathComponent()
        }
        return GitInfo(branch: "", repoRoot: "")
    }

    /// Computes a stable, path-opaque storage key (`repo_<32 hex>`) for a canonical repo root.
    static func memoryKey(for repoRoot: String) -> String {
        guard !repoRoot.isEmpty else { return "" }
        let hex = SHA256.hash(data: Data(repoRoot.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
        return "repo_" + hex
    }

    /// Selects the canonical repo root for a workspace: majority across live panes'
    /// non-empty repo roots (tie-breaking to the active pane), falling back to the
    /// workspace's own home directory repo root.
    static func workspaceRepoRoot(homeRoot: String, activePaneRoot: String, paneRoots: [String]) -> String {
        var counts = [String: Int]()
        var order = [String]()
        for root in paneRoots where !root.isEmpty {
            if counts[root] == nil { order.append(root) }
            counts[root, default: 0] += 1
        }
        guard !order.isEmpty else { return homeRoot }
        var best = order[0]
        var bestCount = counts[best] ?? 0
        for root in order.dropFirst() {
            let count = counts[root] ?? 0
            if count > bestCount || (count == bestCount && root == activePaneRoot) {
                best = root
                bestCount = count
            }
        }
        return best
    }
}
