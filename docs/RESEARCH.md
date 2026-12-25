# Research Findings: cmux 2.0, Fork Strategy, and Multi-Agent Collaboration

*Snapshot date: December 25, 2026*

---

## 1. cmux 2.0: Direction & Community Backlash

**cmux** (by Manaflow, YC-backed) originally went viral on `v0.x` (culminating at `v0.65.2`, now called **cmux Classic**) as a fast, native macOS terminal multiplexer built on Swift/AppKit + `libghostty` (`GPL-3.0-or-later`), reading `~/.config/ghostty/config` and adding vertical workspace tabs, notification rings, and a local Unix socket API for parallel coding agents.

Around **December 16, 2026**, Manaflow shipped **cmux 2.0** (from the `cmux-next` rewrite), pivoting the app from a terminal multiplexer into an all-in-one AI agent orchestration platform:

### What Changed in cmux 2.0
- **Agent-Chat & "Chief" First:** Shifted defaults from raw shell splits to integrated agent chat panes (live tool calls/diffs) and **Chief**, a built-in Home screen orchestrator.
- **Rust Core Daemon (`cmux-tui`) & `cmux.protocol/2`:** Separated the Swift UI from a persistent Rust core daemon managing `session -> workspaces -> screens -> panes -> tabs`, plus `cmuxd-remote` (SSH daemon for macOS & Linux arm64/amd64) and `acpmux` (Agent Client Protocol session host).
- **Embedded Chromium & Computer Use (`cmux-cua`):** Replaced lightweight `WKWebView`-only panes with an embedded Chromium engine (Chrome extensions, DevTools, CDP, macOS Computer Use workflows), plus native Git worktree workspaces and a background task output viewer.
- **Commercial Cloud & Mobile Ecosystem:** Paired with **cmux Remote v2.0** (iOS/iPadOS companion app) and paid cloud tiers (`Plus $15/mo`, `Pro $50/mo`, `Max $200/mo`, `Team $60/user/mo`) for cloud VMs and multi-device sync. *(The core desktop app remained open source under `GPL-3.0-or-later`.)*

### Why It Got Backlash
1. **Identity shift ("stopped acting like a terminal"):** Users opening their terminal multiplexer suddenly landed in a chat/GUI-first wrapper ("yet another LLM chat app").
2. **Broken muscle memory overnight:** Standard terminal shortcuts (`Cmd+T`, `Cmd+D`, `Shift+Cmd+D`) and tab-bar split buttons changed or defaulted to chat panes.
3. **"Cold plunge" via Sparkle auto-updates & painful rollbacks:** Users were upgraded mid-workday without opting in; downgrading back to `v0.65.2` caused state/migration friction.
4. **Early rewrite regressions & bloat concerns:** Unexpected quits (`cmux-next quit unexpectedly`), sidebar layout glitches, broken multilingual/IME input (e.g., GitHub Issue #86083 swallowing `Return`/`Backspace` in Korean input despite working in `0.65.2`), plus long-session RAM concerns and "Warp-ification" anxiety from Chromium + paid cloud tiers.

### Manaflow's Response
- Developers apologized on `r/cmux`, pointed users to `cmux.com/classic` as a fallback, and shipped hotfixes (`v2.0.1+`) adding a **"Work style"** toggle (GUI/chat-first vs. Terminal-first) and `"New Tab Template" -> "Terminals"` via Command Palette.
- **Assessment of "Work style":** It is only a coarse UI default toggle—not a substitute for Dark Trench's visual separation, Flight Strips' Instrument Bay, or Relay's private Tailscale + TermPrism v5 mobile workflow.

---

## 2. Why Manaflow Switched to Rust — Lindy vs. Future-Proof Analysis

### Why They Actually Rewrote in Rust
1. **Cross-platform & Cloud VM revenue (their business, not ours):** Swift/AppKit only runs on macOS. Manaflow needed one core (`cmux-tui` / `cmuxd-remote`) to run identically on Linux cloud VMs, remote SSH boxes, Windows, and macOS.
2. **Daemon resilience:** Keeping the workspace/PTY tree outside the GUI process means app crashes and updates don't kill running shells or scrollback.
3. **Structured agent protocols (`acpmux`, `cmux.protocol/2`):** Moving away from ad-hoc terminal scraping and per-CLI hook files toward typed JSON-RPC protocols and ACP.
4. **Embedded Chromium + Computer Use (`cmux-cua`).**

### Decision: What to Lindy vs. What to Adopt

| Area | Verdict | Rationale |
| :--- | :---: | :--- |
| **Swift/AppKit + `GhosttyKit` macOS host (`v0.65.2.2`)** | **Lindy** | We are macOS + Tailscale only. Pinning `v0.65.2.2` (`12023d89f`, matching installed build `113` + prebuilt `GhosttyKit.xcframework` `cb1ef7091`) and pruning unused BUSL cloud/`cmux-cua`/Go targets lets us build fast via `Xcode 27.1` CLI (`xcodebuild`) without maintaining Zig or Chromium. |
| **Embedded Chromium / `cmux-cua`** | **Skip** | Massive binary/RAM footprint; we already have real browsers, `ego-browser`, and lightweight `WKWebView` when needed. |
| **Rex / tmux detached invisible sessions** | **Reject UX** | Invisible background agents hurt spatial situational awareness and cause multi-width PTY resize fights. Modern CLIs (`agy -c`, `codex resume`, `claude --resume`) already persist conversation state to disk; fixing session-resume metadata cleanly gives ~85% of daemon survival value at ~5% of the complexity. *(Optional transparent PTY helper can be added later only if needed.)* |
| **Normalized Agent Adapters + ACP Readiness** | **Adopt** | Replacing hardcoded per-CLI hooks with a clean adapter layer (`PTY+Hooks` today, `ACP`/JSON-stream tomorrow) + our 5-state FSM is the #1 future-proofing lever. |
| **Typed Local Event/Control API** | **Adopt** | Eliminates Relay's `0.65.2` socket workarounds and plain-text `read-screen` polling; powers Flight Strips, Chief, Relay, and Tailscale session sharing cleanly. |
| **First-Class BYOK Chief + Auto-Ticket Board** | **Adopt** | Makes desktop oversight and mobile Relay dramatically cleaner than raw terminal mirroring, while keeping terminals primary. |
| **Local MCP Cross-Session Bus** | **Adopt** | Solves vendor-siloed multi-agent collaboration across `agy`, `codex`, `claude`, and `gemini` today. |

---

## 3. Fork Base Comparison & Local Environment

### Candidate Bases Evaluated
1. **`manaflow-ai/cmux` at tag `v0.65.2.2` (`12023d89feb5425c766ba05e8d8e4cfc176e3991`) (Selected Base)**
   - **License:** `GPL-3.0-or-later` for the native app *(upstream repo also contains BUSL-1.1 server/web directories which we explicitly strip in Phase 0A)*.
   - **Pros:** Exact commit matching our installed `/Applications/cmux.app` (`0.65.2` build `113`, including the OS trust-store relay TLS fix and Ghostty `cb1ef7091`); lean Swift/AppKit + prebuilt `GhosttyKit.xcframework` once unused `cmux-cua`/tunnel targets are pruned; zero 2.0 chat-first UI baggage; supports isolated CLI dev builds (`./scripts/reload.sh --tag dev`).
   - **Cons:** GPL-3.0 copyleft on distributed app binaries; no external PTY survival daemon initially (mitigated via incarnation-safe conversation resume + optional future PTY helper if empirical dogfooding justifies it).
2. **`manaflow-ai/cmux` at `v2.0.x`**
   - **Pros:** Includes Rust daemon, `cmux.protocol/2`, `acpmux`, Chromium/CDP.
   - **Cons:** Heavy Swift + Rust + Chromium stack; requires Rust toolchain; early 2.0 regressions; actively fighting Manaflow's chat-first UI direction.
3. **`yuuichieguchi/Calyx` (MIT) / Clean-Slate `GhosttyKit` (MIT)**
   - **Pros:** MIT license, clean Ghostty-based native macOS foundation (`Calyx` already has an Agents sidebar, Approval Inbox, inline Git diff review, and MCP IPC).
   - **Cons:** Requires porting our entire existing Flight Strips + Dark Trench + Relay workflow from scratch and absorbing the AppKit terminal-chrome dogfooding tail. *(Keep as a clean MIT fallback reference if we ever want an MIT rewrite later.)*

### Local Machine Toolchain (Verified 2026-12-25)
- Currently installed cmux: **`0.65.2` (build `113`, commit `12023d89f` / tag `v0.65.2.2`)** (`/Applications/cmux.app`)
- Xcode CLI: **`Xcode 27.1` (`27A9275`)** at `/Applications/Xcode-27.1.0.app/Contents/Developer` (`/usr/bin/swiftc`, `xcodebuild`; upstream targeted Xcode 26, so Phase 0A verifies Debug + Release builds explicitly)
- Currently absent in `PATH`: `zig`, `rustc`, `cargo` (`rustup` present) — *Note: upstream unmodified `scripts/setup.sh` checks Zig (`0.16.x`), Rust (`1.88.0` for `Native/DiffSidecar`), Cargo (`cmux-cua`), and Go (release tunnel) before pulling `GhosttyKit.xcframework`, so Phase 0A explicitly prunes unused bundled targets and patches `setup.sh`.*

---

## 4. Existing Pain Points in `cmux 0.65.2` (To Fix Natively)

From `../cmux-dark-trench` and `../cmux` (**cmuxRelay**), these 6 recurring issues will be solved at the root in **geju**:

1. **Password-mode breaks `:port` badges (`tty=nil`, `ports=[]`):** Built-in zsh integration pipes `report_tty` / `ports_kick` to raw `nc -U` without authenticating in `password` mode.
2. **Resumed `agy -c` sessions stuck on `ready`:** `~/.cmuxterm/antigravity-hook-sessions.json` retains dead pre-restart PIDs and `prompt-submit` never rotates them, forcing `state=ended`.
3. **Background subagents & `/swarm` (`fullyIdle: false`, `SwarmWait`) prematurely flip `running -> ready`:** Classic raw `Stop` hook ignores `fullyIdle: false` continuation yields and re-injects duplicate hooks into `~/.gemini/config/hooks.json`.
4. **Missing Ruby `approve` alerts for `ask_question` and tool confirmations:** Antigravity does not emit cmux's `Notification` hook for interactive prompts.
5. **Ghost blue `[1]` unread badges:** Parallel raw/bridge stops orphan `unreadAgentAttentionIDsBySurface`, which `mark-notification-read` does not clear.
6. **Codex launcher shadowing & Relay socket limitations:** NVM shadows cmux's per-pane Codex shim in zsh; `read-screen` strips ANSI escape sequences and forces polling/heuristics in Relay.

---

## 5. State of Multi-Agent & Cross-Session Collaboration (Late 2026)

### Vendor-by-Vendor Reality

| CLI | Native Intra-Vendor Collab | Cross-Vendor? | Universal Interop |
| :--- | :--- | :---: | :--- |
| **Claude Code** | **Agent Teams** (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, mesh mailboxes + shared task list) & **Cross-Session Messaging** (`ListAgents` / `SendMessage` across independent terminals) | No (Claude-only) | **MCP**, **ACP** |
| **Antigravity (`agy`)** | Native **Subagents** + **`/swarm`** (shared message board, peer messaging, worktrees) | No (`agy`-only) | **MCP**, Hooks, local Conversations HTTP API |
| **Codex CLI** | Native **Subagents** (`/subagents`, TOML roles in `.codex/agents/`, parallel threads) — no native peer-to-peer cross-terminal messaging | No (Codex-only) | **MCP** (client *and* can run as MCP server), **ACP** (`codex-acp`) |
| **Gemini CLI** | Hub-and-spoke **Subagents** (`.gemini/agents/*.md`) + **A2A** (remote subagents via Agent Cards) — no native local cross-terminal mailbox | A2A-only | **MCP**, **ACP** (`--experimental-acp`), **A2A** |

### Protocol Landscape
- **MCP (Model Context Protocol):** Universal tool & shared-context bus supported natively by *all four* CLIs today.
- **ACP (Agent Client Protocol):** Emerging "LSP for coding agents" (JSON-RPC 2.0 over stdio/HTTP for structured turns, diffs, plans, terminal creation, and permission approvals). Supported/adopting across Claude Code, Codex (`codex-acp`), Gemini CLI (`--experimental-acp`), OpenCode, and Goose.
- **A2A (Agent2Agent):** Remote inter-agent delegation via Agent Cards (Google / Linux Foundation).

### Key Takeaway for geju
No vendor natively lets a live `agy` pane talk to a live `codex` or `claude` pane. Because **all of them speak MCP** (with **ACP** rapidly maturing) and **geju owns the terminal host + product-state registry**, geju can provide universal, vendor-agnostic cross-session collaboration safely via:
1. A **capability-scoped local MCP coordination server (`geju-mcp`)** exposing durable mailboxes (`inbox.*`), shared board context (`board.*`), and bounded, cycle-checked cross-session delegation (`session.list`, `session.read_summary`, `session.send`).
2. **Cooperative mailbox pull first, atomic host-fenced PTY paste second:** Deliver autonomously via structured ACP/RPC or cooperative MCP mailbox pull, while gating any fallback PTY paste behind `Plane 1`'s single-use `InputPermit` (`inputRev` human preemption, `tcgetpgrp` shell check, and `\x1b[201~` bracketed-paste sanitization; see [ARCHITECTURE_AND_ALGORITHMS.md](ARCHITECTURE_AND_ALGORITHMS.md)).
