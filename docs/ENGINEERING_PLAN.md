# geju Engineering Plan (Hardened v2)

> This is the long-term roadmap. The [V1 guide](V1.md) records the implemented subset and the [verification report](V1_VERIFICATION.md) tracks remaining gates. The local build uses swiftc and a selective import of the pinned terminal host. Follow the guide for build commands.

*Target start base: `manaflow-ai/cmux` pinned at **`v0.65.2.2`** (`12023d89feb5425c766ba05e8d8e4cfc176e3991`, matching installed build `113` + Ghostty `cb1ef7091`)*
*Companion specs: [ARCHITECTURE_AND_ALGORITHMS.md](ARCHITECTURE_AND_ALGORITHMS.md) · [ENGINEERING_PLAN_AUDIT.md](ENGINEERING_PLAN_AUDIT.md) · [RESEARCH.md](RESEARCH.md)*
*Sibling assets to integrate: `../cmux-dark-trench` (`14a49ef`) and `../cmux` (**cmuxRelay**, pinned v50 snapshot)*

---

## 1. Architectural Blueprint & Ownership Contract

We split **geju** into **two cleanly bounded, single-writer planes** governed by **Functional Core / Imperative Shell** (pure zero-I/O Mealy machines) and the formal invariants `I1`–`I8` and `G01`–`G20` specified in [ARCHITECTURE_AND_ALGORITHMS.md](ARCHITECTURE_AND_ALGORITHMS.md).

### Plane 1: Authoritative Native macOS Host (`geju.app` — Swift/AppKit + `GhosttyKit`)
*Forked from `cmux v0.65.2.2` in `app/`; compiled via CLI (`xcodebuild` / `scripts/reload.sh --tag dev`), never requiring the Xcode GUI.*

**Authoritative Single-Writer Responsibilities:**
- **GPU terminal rendering & pane tree:** `GhosttyKit.xcframework` (`cb1ef7091`), workspaces, split panes, tabs, sacred native shortcuts (`Cmd+T`, `Cmd+D`, `Cmd+1–9`), and Ghostty config inheritance. **Zero dependency on `geju-core` availability (`0 ms` interruption during `geju-core` reloads or crashes).**
- **Dark Trench and Flight Strip state.** Both work offline with Node stopped.
  - Default Dark Trench seam styling (`#0b0908`), luminance dimming (`0.72`), `tabBarVisibility: "multiple-tabs"`, and live config-swappable presets (`calm-luminance`, `calm-stone-border`, `calm-sage-border`).
  - Swift computes `projectFlightStrip(SurfaceState)` from execution, approvals, swarm children, unread revisions and ports. React renders the result with Ruby Red (`approve`), Solar Yellow (`swarm×N`), cmux Blue (`done`/unread), Amber Gold (`running`), Emerald Green (`ready`), Amethyst (`:port`) and Dim Grey (`shell`).
- **Final Input & Approval Authority (Eliminating TOCTOU & Pastejacking):**
  - Exclusively issues and atomically consumes single-use **`InputPermit`** tokens `(hostEpoch, surfaceId, incarnation, expectedForegroundPgid, expectedReadinessRev, expectedInputRev, quietWindowNs, nonce)` serialized on the surface actor.
  - Preempts automation in $O(1)$ on any human keyboard/IME event (`inputRev++`), checks `tcgetpgrp(ptyMasterFd)` so exited agents never leak prompts into raw `zsh`, strips `ESC` (`\x1b[201~` bracketed-paste breakout) and unsafe control/BiDi characters, and performs atomic single-consumption CAS on **`ApprovalResource`** clicks.
- **Supervised `geju-core` Lifecycle & Monotonic Controller Fencing:**
  - Spawns and supervises `geju-core` with readiness handshakes, exponential backoff + crash-loop circuit breaker, and monotonic **`controllerGen: uint64`** fencing tokens so hot-reloads never cause split-brain duplicate side effects.
- **Typed Local Socket (`geju.sock` / Protocol v2) with Kernel Peer Auth:**
  - **Control Channel:** Bounded NDJSON RPC + consistent-cut snapshot & bounded ring-journal (`16,384` sequenced events) replay.
  - **Data Channel:** Length-prefixed binary `StreamFrame` backed by a fixed-memory per-surface SPMC circular byte buffer + per-subscriber credit flow control and snapshot resync on overflow.
  - **Authentication:** Darwin `AF_UNIX` kernel peer credentials (`getpeereid` + `LOCAL_PEERPID`/`LOCAL_PEERTOKEN`) inside a `0700` runtime directory paired with audience-scoped per-principal capability tokens (`ShellHook`, `CliAdapter`, `AgentMcp`, `Observer`, `RelayReader`, `RelayOperator`, `ActiveCore`).

#### React workspace and native terminals

Bundle React, TypeScript and CSS as local assets in `geju.app`. Start with one workspace `WKWebView` per window. React renders Flight Strips, tabs, pane headers, split controls, settings, the optional Ticket Board and Chief Drawer. Share components with Relay through separate desktop and mobile entry points. Desktop startup and Flight Strips require neither a web server nor `geju-core`.

Swift retains the pane tree and long-lived Ghostty views. React requests layout changes and reserves a rectangle for each terminal. AppKit positions the native views over these rectangles, following the [existing cmux placeholder pattern](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/Sources/GhosttyTerminalView%2BRepresentable.swift#L49-L57). Ghostty renders terminal cells and handles scrollback. Keep terminal output and keystrokes out of React. Exclude xterm.js.

Keep existing SwiftUI and AppKit code where it provides macOS behavior. AppKit handles window management, menu shortcuts, terminal focus, text composition, selection, accessibility and native approval dialogs. A web menu cannot cover a native terminal through CSS alone. Use a native menu or panel for controls that overlap a terminal. See the [desktop bridge contract](ARCHITECTURE_AND_ALGORITHMS.md#desktop-view-ownership-and-recovery).

### Plane 2: Hot-Reloadable Intelligence & Coordination Service (`geju-core` — Node ≥22.18 TS)
*Independently authored in `core/`, evolving proven primitives from `../cmux` (`ConcurrencyLimiter` interactive priority lanes, `computeScreenDelta` rolling-window splice diffs, `TermPrism v6-tiny`). Warm controller handover `<200ms` p95 with `0 ms` terminal disruption.*

**Authoritative Single-Writer Responsibilities:**
- **Normalized CLI Adapter Layer (`agy`, `codex`, `claude`, `gemini`, `acp`, `shell`):**
  - Normalizes vendor hooks/streams, titles, explicit `conversationId`, foreground ownership, and resume evidence into typed host observations—ready for **ACP (Agent Client Protocol)** structured turns alongside classic PTY+Hooks.
- **Durable SQLite WAL Store (Tickets, Mailboxes & Transactional Outbox):**
  - Single-writer SQLite WAL database (`leases` fenced by `controllerGen`), storing durable `ticketId` records, bounded per-agent mailboxes, idempotency keys, and the at-most-once dispatch outbox (`Pending -> Reserved -> Submitted -> Confirmed | OutcomeUnknown`).
- **Capability-Scoped Local MCP Server (`geju-mcp`):**
  - Exposes `session.list`, `session.read_summary`, `session.send` (async receipt), `inbox.check` / `inbox.claim`, and `board.*`.
  - Enforces **3-Tier Delivery**:
    1. **Tier A (Structured ACP / CLI RPC)** — *L2 eligible, primary target where supported.*
    2. **Tier B (Cooperative MCP Mailbox pull/claim)** — *L2 eligible, primary universal cross-vendor path; claiming atomically cancels any pending PTY push.*
    3. **Tier C (Fenced Host PTY Paste via `InputPermit`)** — *Compatibility path; L1-confirmed by default.*
  - Enforces **Root-Scoped Delegation Budgets** (`maxDepth`, `maxTotalMessages`, `maxActiveChildren`, `maxSpend`, `deadline`), **Wait-For Graph DFS cycle detection**, **Deficit Round Robin** mailbox fairness, and **Confused-Deputy Capability Attenuation + Taint Tracking**.
- **Deterministic Ticket Reducer + Optional BYOK Chief:**
  - **Pure Ticket Reducer (Zero-LLM Baseline):** Maintains the live Kanban board (`Backlog`, `In Progress`, `Needs You`, `In Review`, `Done`) offline from deterministic FSM, Git worktree/branch/PR, and human events (`HumanOverride > DeterministicFact > ModelEnrichment`).
  - **Async BYOK Observer (Optional, Version-Checked CAS):** Keyed-debounced, content-hash deduplicated enrichment updating summaries/titles via `WHERE enrichment_source_rev < :sourceRev` without ever overwriting deterministic facts or re-triggering itself.
  - **BYOK Chief Strategist & Dyadic Memory (`ChiefMem`):** Conversational meta-manager on desktop and iPhone backed by a per-workspace OptMem-style append-only milestone log + dyadic binary summary tree ($O(\log_2 N)$ `wake` frontier, `zoom` drill-down, linear-time `recall`, inline edit/redact with ancestor summary invalidation, compaction, and scoped `geju memory` CLI/MCP tools).
- **Relay v2 Mobile Gateway (Tailscale PWA):**
  - Reconnect-safe read-only Flight Strips + Ticket Board + TermPrism v6-tiny / ANSI drill-down first, upgraded with single-consumption bound L1 approvals and Chief Chat.

---

## 2. Two-Dimensional Policy Model: Execution × Data Disclosure

Every writer (`Owner`, `RelayOperator`, `Chief`, and each `AgentMcp` session) is governed by deterministic host/core policy enforcement points—never by model self-policing:

### Axis A: Execution Autonomy Tiers
| Tier | Mode | Permitted Actions |
| :---: | :--- | :--- |
| **L0** | **Observe & Organize** *(default)* | Deterministic Ticket Board + optional summary enrichment. Zero inbox sends or PTY writes. |
| **L1** | **Draft & Single-Use Confirm** | Stages exact `InputIntent` (`StageDraft` or `ResolveApproval` bound to `actionDigest` + `promptRev`); requires 1-click human confirmation (desktop or Relay). |
| **L2** | **Scoped Cooperative Delegation** | Can spawn **visible** Flight Strip panes and deliver tasks via **Tier A (ACP/structured)** or **Tier B (MCP mailbox)** within an explicit `RootDelegationBudget` and same-workspace `Capability` grant. Escalates tainted inputs, Tier C generic PTY prompts, cross-workspace hops, and Ruby tool approvals to **L1**. |

### Axis B: Workspace Data-Disclosure Policy (BYOK Privacy Boundary)
| Policy | Outbound Provider Traffic |
| :--- | :--- |
| **`LocalOnly`** *(default on new workspaces)* | **Zero external LLM calls.** Deterministic Ticket Board, local Flight Strips, MCP bus, and local TermPrism only. |
| **`RedactedMetadata`** | High-entropy secret/token scrubbing applied to titles, branch names, and turn digests before Observer egress. |
| **`SelectedSummaries`** | Explicit turn summaries and diff stats sent to allowlisted workspace BYOK provider. |
| **`ExplicitFullContext`** | User-initiated Chief conversations with explicitly attached context. |

All BYOK credentials reside in **macOS Keychain** (never environment variables inherited by agent PTYs). Every dispatch, denial, and egress event (metadata + digests, redacting raw secrets by default) is logged to `~/.local/share/geju/audit.jsonl`.

---

## 3. Repository Structure & Isolated Dogfooding Workflow

### Monorepo Layout (Resolved)
```text
geju/
├── app/             # Forked Swift/AppKit + GhosttyKit host (GPL-3.0-or-later; BUSL dirs stripped)
├── core/            # Independently authored Node ≥22.18 TS service (Tickets, MCP, Chief, Relay driver)
├── protocol/        # Canonical JSON Schemas, wire types, and cross-language golden trace fixtures
├── ui/              # React desktop entry point and shared TypeScript components
├── relay/           # Mobile PWA entry point and Relay transport, using ui/ components
├── verification/    # Exhaustive BFS models, fast-check stateful PBT, 16-case CLI stress suite, TLA+ spec
├── docs/            # Research, architecture, algorithm specs, and audit reports
└── licenses/        # Per-component license inventory & GPL-3.0 Corresponding Source manifest
```

### Zero-Disruption Side-by-Side Isolation (`G20`)
- **CLI-only builds:** Compile `app/` strictly via `xcodebuild` / `./scripts/reload.sh --tag dev` (never opening Xcode GUI).
- **Complete DEV vs. Stable Namespace Separation:** `cmux.app`, `geju.app`, and `geju DEV.app` must run simultaneously with **zero shared mutable state**—separate bundle IDs, `0700` socket dirs, SQLite paths, Keychain namespaces, Relay ports, per-launch agent hook configs (never mutating global `~/.gemini/config/hooks.json` or hijacking global `/usr/local/bin` CLI symlinks on `--tag dev`).
- **Explicit Hot-Reload Matrix:**
  - *Config swap (`<100ms` p95):* Dark Trench colors, seams, luminance presets.
  - **UI reload.** Rebuild and reload local React assets independently of the host and controller. Reattach to existing panes from a host snapshot.
  - **Warm controller handover.** Target `<200ms` p95 and zero terminal stalls for CLI adapters, ticket reduction and Chief prompts. Pin prompt versions for active approvals.
  - **Swift rebuild.** Compile changes to native view placement, input handling, Ghostty integration, host permissions and socket authentication in the separate DEV app.

---

## 4. Hardened Phased Implementation Roadmap

### Phase 0A — Upstream Baseline Pinning, Toolchain & License Audit
- [ ] Import `manaflow-ai/cmux` pinned at exact commit **`12023d89feb5425c766ba05e8d8e4cfc176e3991` (`v0.65.2.2`)** (includes the OS trust-store TLS fix matching local build `113` and Ghostty `cb1ef7091` checksums) into `app/`.
- [ ] **Strip BUSL-1.1 & Bloat Targets Immediately:** Remove upstream BUSL-1.1 cloud/server directories (`web/`, cloud workers, `relay-minter`, Cloudflare relay) and audit/prune unused native build phases (`cmux-cua`, release tunnel Go extension; decide whether to keep `Native/DiffSidecar` with pinned `rustup 1.88.0` or disable it) so `scripts/setup.sh` runs cleanly with prebuilt `GhosttyKit.xcframework` on `Xcode 27.1` without requiring Zig or Chromium/cloud toolchains.
- [ ] **GhosttyKit FFI Spike:** Verify `GhosttyKit.xcframework` (`cb1ef7091`) C headers for passive PTY output tee callbacks, terminal mode query (`?2004h` bracketed paste), and state-aware paste entrypoints.
- [ ] **Rebrand & Full Namespace Isolation:** Separate bundle ID, CLI binary, socket runtime dir, hook store, Keychain service, and disable Sparkle auto-updates + outbound cloud telemetry (verify zero outbound network connections on first launch in local mode, across both Debug and Release builds).
- [ ] Verify concurrent side-by-side execution of `cmux.app`, `geju.app`, and `geju DEV.app` (`G20`).

### Phase 0B — Desktop prototype, contracts, reference reducers and fake host
- [ ] Prototype one bundled React workspace with four live native Ghostty panes before replacing existing cmux controls. Compare typing latency, frame times during split drags and memory with the same workload in unmodified cmux. Repeat with 20 active sessions before expanding the rollout.
- [ ] Exercise Chinese IME composition, VoiceOver traversal, keyboard shortcuts with a web text field focused, copy/paste, file drops, overlapping menus, full screen and moves between displays of different scale. Check for wrong-pane input, duplicate shortcuts, clipping and stale click targets.
- [ ] With Node stopped, reload React and separately simulate WebKit content process termination. Verify terminal processes, scrollback, selection, pending approvals and native keyboard control survive. Reject stale layout messages and restore Flight Strips from the host without replaying actions.
- [ ] Author `protocol/` schemas for the 7-tuple identity model, `EventEnvelope` (`decimal-string uint64` sequences), `SurfaceState` product type, `InputPermit`, `ApprovalResource`, and `Capability`.
- [ ] Build the executable pure reference model + shared `protocol/fixtures/*.jsonl` trace runner and a deterministic in-memory Fake Host so `core/` and `verification/` can be stateful-property-tested independently of AppKit.

### Phase 1 — Native Core Correctness, Product-State Registry & Zero-Hack Parity
- [ ] Connect the React sidebar to Swift’s `SurfaceReducer` and `projectFlightStrip()`. Apply Dark Trench defaults (`#0b0908` seams, `0.72` luminance, `calm-*` presets). Verify rendering and pane navigation with `geju-core` stopped (`G08`).
- [ ] Implement Darwin `AF_UNIX` kernel peer authentication (`getpeereid` + `LOCAL_PEERPID`/`LOCAL_PEERTOKEN`) + scoped `ShellHook` / `CliAdapter` tokens (retiring password-mode zsh workarounds).
- [ ] Fix all 6 classic `0.65.2` lifecycle defects natively (authenticated `:port` reporting, `incarnation`-based resume binding instead of stale PIDs, `ReadonlyMap` swarm/subagent `fullyIdle: false` tracking without global hook duplication, native Ruby `ApprovalResource` capture, max-register `attentionRev > ackedRev` unread clearing, and NVM-safe Codex PATH resolution).
- [ ] Port `I1`–`I8` (including `ShellReclaim`) + UI projection tests (`I6`–`I7`) and pass **16/16** Dark Trench CLI stress cases through the real single-writer host queue before retiring legacy shims.

### Phase 2 — Fenced Socket v2, SPMC Ring Streaming & Read-Only Relay
- [ ] Implement `Plane 1` supervision of `geju-core` (backoff, circuit breaker, monotonic `controllerGen` fencing, consistent-cut `snapshot_and_subscribe` + `16,384`-event ring replay).
- [ ] Implement the bounded per-surface SPMC byte ring + credit-based binary `StreamFrame` channel + snapshot fallback on gap/overflow (`G09`, `G10`).
- [ ] Pin and extract a clean reproducible **cmuxRelay v50** baseline (Node `>=22.18.0`, `TermPrism v6-tiny`) onto `geju.sock` in **read-only mode** first; pass crash-isolation, slow-consumer flood, and `<200ms` p95 warm controller handover benchmarks.

### Phase 3 — Durable SQLite Store, Cooperative MCP Bus & Fenced Input Gate
- [ ] Build `core/`'s single-writer SQLite WAL store (`leases` generation fence, durable `tickets` baseline store, bounded agent `mailboxes`, and `outbox` at-most-once state machine) **before** exposing `board.*` or `session.send`.
- [ ] Ship `geju-mcp` with attenuated per-session `Capability` tokens, `RootDelegationBudget`, Wait-For Graph DFS cycle rejection (`G14`), Deficit Round Robin scheduling, and taint propagation.
- [ ] Make **Tier B (Cooperative MCP inbox pull/claim)** and **Tier A (structured adapter RPC where available)** the default cross-vendor collaboration path across `agy`, `codex`, `claude`, and `gemini`.
- [ ] Implement `Plane 1`'s atomic **`InputPermit` Compare-and-Inject** gate (`inputRev` human preemption, `tcgetpgrp` shell guard, `\x1b[201~` & control/BiDi sanitizer), keeping Tier C PTY paste confirmation-gated (`L1`) by default and verified against all race tests (`G03`–`G05`, `G07`).

### Phase 4 — Deterministic Auto-Ticket Board, BYOK Chief & Bound L1 Approvals
- [ ] Ship the **Zero-LLM Deterministic Ticket Reducer** (`HumanOverride > DeterministicFact > ModelEnrichment`, explicit completion evidence for `Done`) + shared Desktop Ticket Board & Relay v2 Board UI (`100%` usable in `LocalOnly` mode).
- [ ] Add workspace `DisclosureTier` controls, Keychain secret storage, redaction filters, and **one direct BYOK API adapter + deterministic fake provider** for version-checked CAS Observer enrichment (`G15`, `G16`, `G19`).
- [ ] Ship atomic single-use **`ResolveApproval` CAS** (`G06`) across Desktop Chief Drawer and iPhone Relay (concurrent phone + desktop click stress-tested).
- [ ] Enable narrowly scoped **L2 Cooperative Delegation** in Chief only after the full stateful property-based and adversarial acceptance test suite passes.

### Phase 5 — Evidence-Driven Extensions
- [ ] **First-Class ACP Adapter (`Agent Client Protocol`):** Promote structured ACP sessions (`codex-acp`, `gemini --experimental-acp`, Claude ACP) to native Tier A panes with structured diffs, plans, and exact approval IDs.
- [ ] **Tailscale Multi-Principal Session Sharing:** Capability-scoped read-only or `L1`-propose tokens across your Tailnet with instant revocation.
- [ ] **Empirical Evaluation of Optional Additional BYOK Providers & PTY Persistence:** Expand BYOK adapters (deferring CLI-subprocess-backed Chief until recursion/accounting isolation is justified) and evaluate an invisible PTY crash-survival helper *only* if real dogfooding recovery telemetry justifies the complexity.

---

## 5. Licensing & Compliance Boundaries

- **Upstream Mixed-License Cleansing (Phase 0A Gate):** `manaflow-ai/cmux` `v0.65.2.2` is `GPL-3.0-or-later` *with explicit BUSL-1.1 exclusions* on cloud/server directories (`web/`, workers, `relay-minter`, Cloudflare relay). All BUSL-1.1 directories must be excluded/deleted upon import and recorded in `licenses/THIRD_PARTY_MANIFEST.md`.
- **Clean Modularity & GPLv3 §§5–6 Discipline:** `app/` retains `GPL-3.0-or-later` (preserving upstream copyright notices, Ghostty/MIT notices, and Corresponding Source build scripts). `protocol/` and `core/` are authored independently from scratch/MIT sibling code without copying GPL host implementation code, and `app/` remains a complete, standalone terminal + Flight Strips app without `core/`. Obtain formal legal review of packaging (aggregate vs. combined work under GPLv3 §§5–6) prior to any public binary redistribution claiming separate MIT licensing for bundled components.

---

## 6. Resolved Architectural Decisions (Formerly Open Questions)

| Question | Resolved Decision |
| :--- | :--- |
| **1. Exact Fork Pin & Toolchains?** | Pin **`v0.65.2.2` (`12023d89feb5425c766ba05e8d8e4cfc176e3991`)** (matches local `0.65.2` build `113` TLS fix + Ghostty `cb1ef7091`). Strip BUSL/cloud/`cmux-cua`/Go targets in Phase 0A; document remaining toolchain closure explicitly. |
| **2. Monorepo vs. Dual-Repo?** | **Monorepo** (`app/`, `core/`, `protocol/`, `ui/`, `relay/`, `verification/`, `licenses/`) with strict independent build/test targets and zero GPL imports into `core/`. |
| **3. Native UI vs. Web UI?** | **React and native Ghostty.** Bundled React in `WKWebView` renders the workspace UI. Swift/AppKit owns terminal surfaces, pane state, macOS integration and trusted desktop confirmations. |
| **4. Primary Cross-Agent Delivery?** | **Cooperative MCP Mailbox (`Tier B`) + Structured ACP (`Tier A`) first**; generic PTY paste (`Tier C`) is strictly host-fenced (`InputPermit`) and `L1`-gated by default. |
| **5. Initial BYOK & Privacy Default?** | Default workspaces to **`LocalOnly`** (deterministic SQLite Ticket Board works with zero keys/traffic). Ship **one direct BYOK API adapter + deterministic fake provider** first; **defer CLI-backed Chief** to avoid recursive supervision/authority loops. |
| **6. Node/TS vs. Rust for `geju-core`?** | **Keep Node ≥22.18 TypeScript.** Architectural risks are concurrency ownership, fencing, and capability boundaries—all solved cleanly via pure Mealy reducers, SQLite WAL, and host fencing tokens while keeping `<200ms` hot-reload ergonomics. |
