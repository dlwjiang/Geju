# geju 格局

**A native macOS terminal workspace and coordination fabric for parallel coding agents.**

Geju runs Metal-rendered **GhosttyKit** terminals inside a native Swift/AppKit window, pairs them with a hot-reloading React/TypeScript control surface and a local SQLite controller, and gives parallel coding agents (`agy`, `codex`, `claude`, `gemini`) **logarithmic shared memory**, a **cycle-free cooperative inbox**, and a **global Chief** — without Electron, without xterm.js, and without letting agents inject keystrokes into each other's shells.

![Geju native macOS workspace showing Flight Strips, glowing agent headers, GhosttyKit splits, and the Three-Zone Cockpit](docs/assets/geju-workspace.png)

---

## Contents

- [Why Geju?](#why-geju)
- [Architecture at a Glance](#architecture-at-a-glance)
- [ChiefMem: O(log N) Dyadic Context Tree](#chiefmem-olog-n-dyadic-context-tree)
- [Shared Cooperative Comms Hub (Agent Inbox)](#shared-cooperative-comms-hub-agent-inbox)
- [Global Chief, Manifold & Three-Zone Cockpit](#global-chief-manifold--three-zone-cockpit)
- [Relay (Phone Companion) & On-Demand Codex Briefings](#relay-phone-companion--on-demand-codex-briefings)
- [Quickstart — Run geju](#quickstart--run-geju)
- [Develop & Dogfood Geju](#develop--dogfood-geju)
- [Keyboard Shortcuts & Pane Controls](#keyboard-shortcuts--pane-controls)
- [Guides, Verification & Design Record](#guides-verification--design-record)

---

## Why Geju?

Running 4–10 coding agents across multiple repositories quickly breaks traditional terminal multiplexers and web-wrapped wrappers alike. Geju is engineered around four core properties:

| Problem | Typical Wrapper / Multiplexer | How Geju Solves It |
| --- | --- | --- |
| **Terminal fidelity & survival** | Electron + xterm.js redraws on UI edits and drops IME/scrollback quality; restarts kill live agents. | Native **Swift / AppKit + GhosttyKit** owns PTYs and Metal rendering. CSS, React UI, and the Node/SQLite controller hot-reload while shells keep running. |
| **Context & memory scaling** | Flat logs grow $O(N)$ and blow up context windows; vector RAG silently drops chronological structure and leaks redacted secrets. | **ChiefMem** rolls facts into a power-of-two dyadic tree with a deterministic **$O(\log N)$ Wake frontier** inside a fixed character budget, plus instant zoom, recall, and secret ablation. |
| **Multi-agent handoffs** | Copy-pasting across panes, unguarded shared markdown files, or risky PTY keystroke injection that can loop forever. | **Cooperative Agent Inbox** provides pull-based, pane-scoped CLI & stdio MCP messaging with cycle rejection, depth/budget caps, rate limits, and idempotent crash recovery. |
| **Fleet situational awareness** | Reading raw scrollback across 8 splits to guess which agent finished, hit a quota cap, or needs input. | **Flight Strips**, **Beacons**, **Completion Rings**, and the **Three-Zone Cockpit** parse live CLI hooks & statuslines directly, paired with a global **Chief** and **Manifold**. |

---

## Architecture at a Glance

Geju separates **rendering & PTY ownership** (native Swift), **human interface** (React in WKWebView), and **durable coordination state** (an isolated Node 24 + `node:sqlite` WAL controller).

```mermaid
flowchart LR
    subgraph Host["Native macOS Host (Swift / AppKit + GhosttyKit)"]
        PTY["GhosttyKit Metal Terminals\nPTYs · IME · Scrollback · Splits"]
        Hooks["Direct CLI Hooks & Statusline\nagy · codex · claude · gemini"]
        UI["WKWebView React/TS Shell\nFlight Strips · Cockpit · Manifold · Cmd+K"]
    end

    subgraph Core["Supervised Local Controller (Node 24 + SQLite WAL)"]
        Lease["Fenced Unix Socket\nEpoch + Monotonic Gen Lease"]
        Mem["ChiefMem Engine\nDyadic Tree · Repo Partitioning"]
        Hub["Cooperative Comms Hub\nScoped Mailbox · Anti-Cycle Graph"]
        Hist["Timeline & Attention Store"]
    end

    subgraph Agents["Scoped Agent Interfaces"]
        CLI["geju CLI & stdio MCP\nBound to Pane Incarnation + Grant Epoch"]
        Chief["Global Chief CLI\nObserver / Manage Guardrails"]
    end

    subgraph Optional["Opt-in Outbound Bridges (Off by Default)"]
        Relay["Relay v50 Phone Companion\nSingle Workspace · Local TermPrism"]
        Brief["Codex Briefings\nRAM-Only Capture · Preview & Send Once"]
    end

    PTY <--> UI
    Hooks --> PTY
    Host <-->|"Fenced Socket"| Lease
    Lease --- Mem
    Lease --- Hub
    Lease --- Hist
    CLI -->|"peers / send / claim / memory_*"| Lease
    Chief -->|"fleet_status / tail_pane / memory_*"| Lease
    Core -.->|"Opt-in Read-Only Default"| Relay
    Host -.->|"Explicit Send Once"| Brief
```

**Why this split matters:**
- **Zero-downtime iteration:** Saving `ui/workspace.css` restyles the window in place; editing `ui/*.tsx` reloads React; editing `core/src/` restarts the controller over a fenced Unix socket (`epoch` + monotonic `gen` lease in SQLite). Your running agents never get killed.
- **Strict dual-profile isolation:** `geju DEV` (`~/Library/Application Support/io.geju.dev/store.sqlite`) and fixed `geju` (`~/Library/Application Support/io.geju/store.sqlite`) never share sockets, ports, or SQLite stores — so you can dogfood Geju inside Geju safely.

---

## ChiefMem: O(log N) Dyadic Context Tree

Long-lived coding sessions accumulate hundreds of decisions, file changes, test results, and dead ends. Dumping everything into a prompt wastes tokens; summarizing destructively loses precision; vector search loses chronological order and can silently resurrect scrubbed secrets.

**ChiefMem** (`core/src/memory.ts`) models repository memory as an append-only stream of compact leaves (`L0`, up to 280 Unicode code points each) that automatically fold into aligned **power-of-two dyadic blocks** (`L1 = 2`, `L2 = 4`, `L3 = 8`, `L4 = 16`, …).

![ChiefMem dyadic icicle showing O(log N) Wake frontier, provenance tags, and ancestor secret ablation](docs/assets/chiefmem-icicle.png)

### How Wake Scales Logarithmically

Whenever Chief or an agent calls `memory_wake`, ChiefMem splits the timeline of $N$ leaves into two deterministic regions:
1. **Verbatim tail:** The **6 most recent leaves** (`WAKE_TAIL_LEAVES = 6`) are always included verbatim for full tactical precision.
2. **Dyadic prefix:** The remaining `N - 6` older leaves are decomposed in binary (MSB → LSB) into at most **$\lfloor \log_2 N \rfloor + 1$ maximal aligned blocks**, packed inside a strict **3,200-character default budget** (tunable `200–6,400`).

For example, with **16 leaves** (`0..15`), the prefix of `10` leaves decomposes cleanly as `10 = 8 + 2` (`L3[0..7]` + `L1[8..9]`), giving full chronological coverage in **8 items** instead of 16 — and at **4,096 leaves**, full history compresses into at most **12 blocks + 6 verbatim leaves**:

```mermaid
graph TD
    subgraph Tree["Dyadic Rollup Hierarchy (Example: N = 16 leaves)"]
        L3["L3 [0..7] ★ WAKE\nCovers 8 oldest leaves"]
        L2A["L2 [0..3]"]
        L2B["L2 [4..7]"]
        L1C["L1 [8..9] ★ WAKE\nCovers 2 mid leaves"]
        L0_03["L0 [0..3] raw leaves"]
        L0_47["L0 [4..7] raw leaves"]
        L0_89["L0 [8..9] raw leaves"]
        Tail["L0 [10..15] ★ WAKE\n6 Verbatim Recent Leaves"]
    end

    L3 --> L2A
    L3 --> L2B
    L2A --> L0_03
    L2B --> L0_47
    L1C --> L0_89

    L3 -.->|"Zoom on demand"| L2A
    L1C -.->|"Zoom on demand"| L0_89
```

### ChiefMem vs. Flat Logs & Vector RAG

| Property | Flat Log / Rolling Transcript | Vector RAG | ChiefMem (Dyadic Tree) |
| --- | --- | --- | --- |
| **Wake token cost** | $O(N)$ — overflows context | $O(k)$ — arbitrary top-$k$ chunks | **$O(\log N)$ blocks** inside a hard 3,200-char cap |
| **Chronological completeness** | Full until truncated | Fragmented; blind spots | **100% coverage** from leaf 0 to present |
| **Progressive disclosure** | None (all or nothing) | Re-query and hope | **`zoom(level, start)`** into any block + **`recall(query)`** |
| **Secret removal** | Must rewrite whole log | Stale embeddings can leak | **Ablation & redaction** invalidates all ancestor rollups |
| **Cross-session durability** | Tied to one terminal | Requires external index | **Canonical `repo:<sha256>`** in local SQLite WAL |

### Production Guarantees Built Into ChiefMem

- **Progressive disclosure (`wake` → `zoom` → `recall` → `amend`):** Humans inspect and drill down through the interactive **Memory Icicle** in the Manifold; agents call `memory_wake`, `memory_zoom`, `memory_recall`, and `memory_note` via CLI or stdio MCP. `recall` runs guaranteed linear $O(N \cdot |tokens|)$ substring matching (ReDoS-safe, no untrusted regexes).
- **Canonical Git-repo persistence (`repo:<sha256>`):** Memory partitions are keyed to canonical git common-directory/remote identity rather than transient workspace UUIDs. Closing and reopening a folder — or working across linked git worktrees — reconnects to the exact same memory tree.
- **Secret ablation & ancestor invalidation:** Redacting a leaf (`ablate`) overwrites its text and immediately drops cached/enriched summaries on every ancestor dyadic block so scrubbed credentials or sensitive notes cannot persist in higher-level rollups.
- **Provenance tainting & lossless compaction:** Human notes are marked trusted while CLI/agent/enriched notes carry `tainted: true`. Optimistic compare-and-swap (CAS) revisions prevent ABA races, and `compact` / `clear` execute transactionally with in-memory `undo` (`temp.prune_undo`).

---

## Agent coordination

Open **Settings → This workspace → Agent coordination** before launching agents. Choose **Manual** to share tasks and wake idle peers with **Run**, or **Auto** to let Geju wake peers and check for work when a turn ends. Auto can use credits. The default is **Off**.

Agents use the [shared inbox](docs/AGENT_INBOX.md) through the `geju` CLI or stdio MCP. Only Geju can submit the fixed inbox reminder at an idle prompt. The recipient claims the task to read the sender's text.

```mermaid
sequenceDiagram
    participant A as Agent A (Sender Pane)
    participant Hub as Geju Controller (SQLite Mailbox)
    participant B as Agent B (Recipient Pane)

    Note over A,B: Workspace in Manual or Auto
    A->>Hub: geju send --nonce N1 B "Verify API schema"
    Hub-->>Hub: Validate grant epoch, no cycle, depth <= 3, budget <= 8, rate <= 24/min
    Hub-->>A: Task ID T1 (expires in 15m)
    Note over B: Run or Auto can wake an idle agent
    B->>Hub: geju inbox
    B->>Hub: geju claim T1
    Hub-->>B: Untrusted task text
    B->>Hub: geju reply T1 "Schema verified"
    A->>Hub: geju inbox --task T1
    Hub-->>A: Untrusted result
```

### Bounded-Graph Safety & Anti-Runaway Invariants

| Guardrail | Enforced Limit / Behavior |
| --- | --- |
| **Workspace access** | Manual and Auto share one queue. Off revokes access and interrupts outstanding tasks. Enabling coordination again creates a fresh `cooperationId`. All workspaces reset to Off on quit. Calls bind to the live pane incarnation and launch token. |
| **Cycle prevention** | Active delegation graph is checked (`wouldCycle`) before accepting any `send` — mutual `A → B → A` loops are rejected deterministically. |
| **Depth & fan-out budget** | Max delegation chain depth = **3**; max total deliveries per root task = **8**; shared **15-minute TTL** across the chain. |
| **Backpressure & rate limits** | Max **24** open tasks or **48 KiB** queued text per recipient; **12** open tasks and **24 sends/min** per sender; **96** open tasks per workspace; **4,096 UTF-8 bytes** per payload. |
| **Idempotency & crash recovery** | `--nonce` deduplicates retried `send` calls; `claim --recover` recovers in-flight receipts without mutating state; `reply` and `cancel` are replay-safe. |
| **Untrusted provenance** | Every delivered task body is explicitly marked `tainted: true` so receiving agents treat peer instructions as untrusted data. |

---

## Global Chief, Manifold & Three-Zone Cockpit

Geju replaces rigid ticket boards with a single **pinned Global Chief** paired with a progressive-disclosure **Workspace Manifold** and high-signal per-pane telemetry.

![Global Chief Command Deck with Observer and Manage guardrails alongside the Workspace Manifold](docs/assets/chief-manifold.png)

### Global Chief (`⌘0` / `⌘J`)
- Runs your preferred CLI (`agy`, `claude`, or `codex`) in a dedicated top-level session anchored at `~`, pulling repository context on demand rather than maintaining a sprawling monolithic prompt.
- Accesses privileged fleet tools (`fleet_status`, `fleet_memory`, `tail_pane`, `memory_wake`, `memory_zoom`, `memory_recall`, `memory_note`, `chief_stage_prompt`).
- Governed by two explicit guardrail modes:
  - **Observer:** Strictly read-only fleet and memory inspection.
  - **Manage:** Allows recording memory notes and staging prompts to target panes with human review/approval before delivery.

### Workspace Manifold (`⇧⌘B`)
Progressive disclosure over what is happening in the active workspace without repeating your terminal layout:
- **Briefing:** On-demand workspace synthesis and status overview.
- **Timeline:** Chronological feed of completions, attention events, and cooperative handoffs.
- **Memory:** Interactive ChiefMem icicle/tree explorer to zoom dyadic rollups, pin human notes, or ablate sensitive facts.
- **Search:** Fast cross-leaf recall across the repository's memory tree.

### Three-Zone Cockpit, Flight Strips & Ergonomics

![Three-Zone Cockpit anatomy showing provider color identity, xhigh chromatic overdrive, and live telemetry](docs/assets/cockpit-anatomy.png)
- **Three-Zone Pane Footer:** Live CLI hooks & statusline parsing (`agy`, `codex`, `claude`, `gemini`) surface provider-colored model identity, chromatic effort cues (`high` vs elevated `xhigh`/`max`), sandbox/auto-mode badges, context fill, **provider-scoped quota buckets** (matching Gemini vs 3p Claude/GPT limits accurately), git branch, and a **one-click 8-char Agent Session ID** copy chip.
- **Flight Strips & Beacons** group agents and shells in the sidebar. [Provider mascots](playground/11-agent-glyphs/index.html) appear gray when idle and in color while working. Purple badges show server ports, and Beacons match the agent headers. **Completion Rings** glow lime for a new result, amber for input, and coral for failure.
- **Mission Control (`⌘K`):** Jump across workspaces, agents, recent commands, and actions from one command palette.
- **In-Place Batch Resume & Undo-Close:** Restore prior agent sessions across your layout in one pass without scrambling splits, and close terminals without confirmation dialogs knowing **`⌘Z`** / **`⇧⌘T`** reopens closed terminals cleanly.

---

## Relay (Phone Companion) & On-Demand Codex Briefings

Phone sharing and Codex briefings both start off. **Settings → This workspace** shows each permission separately. **App → Background summaries** is independent and defaults to Auto. It can send prompt, reply and memory excerpts to an installed Codex or Antigravity CLI. Choose Off for local text extraction and memory folding.

```mermaid
flowchart LR
    subgraph Local["Local Mac (Trusted Boundary)"]
        RAM["Native RAM Ring Buffer\n≤ 32 Final Replies / Workspace\n(Never in SQLite or Logs)"]
        DB["Local SQLite WAL\nFull ChiefMem · Timeline · Mailbox"]
        Term["Live PTYs + Local TermPrism\nConditional Binary Screen Splices"]
    end

    subgraph Outbound["Explicit Opt-In Bridges"]
        Relay["Relay v50 Phone App\n1 Shared Workspace Only\nRead-Only Default · Wake Frontier Only"]
        Codex["Ephemeral Codex App Server\nNative Preview → Send Once"]
    end

    Term -->|"Delta Frames + Activity"| Relay
    DB -->|"Compact Wake Only\n(No Full History/Zoom)"| Relay
    RAM -->|"User Clicks Send Once"| Codex
```

- **Relay (Phone Companion):** Adapts the local v50 web companion for **one explicitly shared workspace**. Uses local TermPrism parsing and conditional binary screen splices instead of shipping raw scrollback to third-party servers. Choose **Read only** or **Limited controls**, set **Phone alerts**, then confirm once. The phone receives only the compact **Wake** memory frontier while full history/zoom/search stays on the Mac.
- **[On-Demand Codex Briefings](docs/BRIEFINGS.md):** When opted in per workspace (`⇧⌘B → Briefing → Enable briefings…`), Geju buffers up to **32 final replies** (8 KiB each, 128 window-wide) strictly in **native RAM** — excluded from SQLite, hook traces, activity logs, and Relay. You review the exact excerpts in a native preview and click **Send Once** over an isolated, ephemeral Codex App Server pipe. Local status, Timeline, and ChiefMem work without any Codex account or API key.

---

## Quickstart — Run geju

**New to Geju?** [Set up a Mac, connect your CLI, and try a first briefing](docs/SETUP.md). Choose a Chief on first launch or skip straight to the terminal — no API key or phone pairing is required. Reopen **⌘, → App → Agents → Agent setup…** at any time.

Open Terminal on your Mac (macOS 14+, Xcode Command Line Tools, Node 24+):

```sh
cd ~/Documents/GitHub/geju
npm run dev
```

**A native Mac window opens.** There is no `localhost` URL. On the first run, the command downloads the pinned GhosttyKit archive, installs locked npm packages, and compiles `dist/geju DEV.app`. Subsequent runs reuse the native binary whenever Swift sources are unchanged. Leave that Terminal tab open for hot reload (`Ctrl+C` stops the watcher while keeping the Geju window open).

1. Press **⌘O** in Geju to open a project folder (pick this checkout to work on Geju itself).
2. Run `geju status` in the new shell to verify the scoped connection. Press **⌘D** to split right.
3. Click **New agent** or run `geju run codex` (or `agy`, `claude`, `gemini`). Click any row in the sidebar Flight Strips to jump straight to its pane.
4. Press **⌘0** or **⌘J** for Chief, **⇧⌘B** for the Workspace Manifold, or **⌘K** for Mission Control.

For daily work with a fixed interface, run **`npm start`**. It opens `dist/geju.app` and returns to your shell. The two profiles (`geju` and `geju DEV`) maintain completely independent sessions, sockets, and SQLite stores while sharing your project files on disk.

---

## Develop & Dogfood Geju

**Use both copies when developing Geju itself:** run long-lived coding agents in the fixed app (`npm start`) and run `npm run dev` in one of its panes to test changes live. Saves from either app or your editor reach `geju DEV` automatically. See the [migration checks and recovery guide](docs/DOGFOODING.md) before moving a long-running session.

| Goal | What to do |
| --- | --- |
| Try a style edit | With `npm run dev` running, save a change to [ui/workspace.css](ui/workspace.css). The window restyles in place. |
| Change the desktop UI | Edit `ui/*.tsx` or `ui/*.ts`. React reloads while the native terminals keep running. |
| Change memory, comms hub, or Relay | Edit `core/src/`, `protocol/`, or `relay/`. DEV restarts the local controller without closing shells. |
| Change Swift, agent hooks, native CLI, or shell resources | The watcher pauses. Test in isolation with `npm run test:desktop`. Stop the watcher, quit DEV when safe, then run `npm run dev`. Quitting ends that app's shells. |
| Reattach hot reload to an already open DEV window | Run `npm run watch`. |
| Run offline checks (typecheck, Swift unit tests, bus/memory/lifecycle suites) | Run `npm run check`. |
| Test native controls while DEV is open | Run `npm run test:desktop` from a macOS GUI session (uses a separate build and disposable shells). |
| Refresh the fixed daily-driver app | Quit the fixed copy when safe, then run `npm run build:stable && npm start`. |

---

## Keyboard Shortcuts & Pane Controls

| Shortcut | Action |
| --- | --- |
| **⌘K** | Open Mission Control (jump across workspaces, agents, and commands) |
| **⌘0** / **⌘J** | Open Chief Command Deck / Toggle Chief |
| **⇧⌘B** | Open Workspace Manifold (Briefing · Timeline · Memory · Search) |
| **⌘O** / **⌘N** | Open folder / New workspace (`⌘1`–`⌘9` switch workspaces) |
| **⌘D** / **⇧⌘D** | Split pane right / Split pane down |
| **⌥⌘T** | New tab in a terminal pane (agent panes stay single-surface so agents are never hidden) |
| **⌘R** / **⇧⌘R** | Rename active terminal / Rename workspace |
| **⌘W** | Close terminal (instant, no confirmation modal) |
| **⌘Z** / **⇧⌘T** | Undo close / Reopen closed terminal |
| **⇧⌘↵** | Zoom / unzoom active pane |
| **⇧⌘U** | Jump to next unread / attention pane |
| **⌘B** / **⌘,** | Toggle sidebar / Open Settings |
| **⌥⌘R** | Reload React UI while keeping all native terminals alive |

**Direct manipulation:**
- Drag a tab onto another tab bar to place it, onto a terminal's center to join its tabs, or onto an edge to split.
- Drag the **six-dot handle** to move an entire pane; drop onto another pane's center to swap panes. Press **Esc** to cancel.
- Drag vertical or horizontal trench dividers to resize; **double-click** a divider to reset.
- Click a pane's folder path in the bottom-right footer to reveal it in Finder, or click the session ID chip to copy the full agent conversation ID.

---

## Guides, Verification & Design Record

### Guides & Evidence
- [Mac setup & first briefing](docs/SETUP.md) — install prerequisites, connect CLIs, and configure Chief.
- [Agent inbox](docs/AGENT_INBOX.md) — opting in, `peers`/`send`/`inbox`/`claim`/`reply`/`cancel`, and crash recovery. Run `npm run test:bus` and `npm run test:lifecycle` offline.
- [Codex briefings](docs/BRIEFINGS.md) — RAM-only final-reply capture, native preview, and ephemeral Send Once transport.
- [Dogfooding & recovery](docs/DOGFOODING.md) — running fixed `geju` alongside `geju DEV`, migration checks, and recovery.
- [Architecture fixes](docs/ARCHITECTURE_FIXES.md) — lifecycle, history, memory, performance, and Relay hardening notes.
- [V1 development guide](docs/V1.md) — build layout, hot-reload boundaries, and design decisions.
- [Verification report](docs/V1_VERIFICATION.md) — maps automated tests and live checks to the twenty invariants.
- [Source inventory](licenses/SOURCES.md) — GhosttyKit, Dark Trench, Relay v50, and TermPrism attributions.

### Design Record
Earlier architecture documents capture the full design lineage (use the V1 guide and verification report for current behavior):
- [Research](docs/RESEARCH.md) — upstream evaluation, alternative terminal hosts, and agent protocols.
- [Engineering plan](docs/ENGINEERING_PLAN.md) — ownership, disclosure boundaries, build isolation, and delivery phases.
- [Architecture and algorithms](docs/ARCHITECTURE_AND_ALGORITHMS.md) — lifecycle, fencing, flow control, ChiefMem, cooperation, and safety invariants.
- [Engineering audit](docs/ENGINEERING_PLAN_AUDIT.md) & [Architecture audit](docs/ARCHITECTURE_AUDIT.md) — upstream, licensing, approval, and recovery reviews.
