# geju Architecture, Functional Design & Algorithms Specification

> This specification describes the target design. See the [V1 verification report](V1_VERIFICATION.md) for implementation evidence, differences and open G01–G20 checks.

*Companion to [ENGINEERING_PLAN.md](ENGINEERING_PLAN.md), [ENGINEERING_PLAN_AUDIT.md](ENGINEERING_PLAN_AUDIT.md), and [RESEARCH.md](RESEARCH.md)*
*Date: December 25, 2026*

---

## 1. Architectural Thesis & Five Non-Negotiable Laws

**geju** splits a native macOS terminal host (**Plane 1: `geju.app`**, Swift/AppKit + `GhosttyKit`) from a hot-reloadable agent orchestration & mobile gateway service (**Plane 2: `geju-core`**, Node 22.18+ TypeScript).

To make a dual-plane terminal + multi-agent orchestrator rock-solid under crashes, hot-reloads, concurrent human typing, untrusted repository data, and slow mobile networks, every module must obey five laws:

1. **Swift owns terminal truth and final input authority:** `geju.app` is the single writer for pane existence, PTY lifecycle, input permit consumption, and approval consumption. `geju-core` advises, routes, projects, and enriches—it never writes raw unguarded bytes to a PTY.
2. **Readiness is evidence, never permission by itself:** Observing an `idle` row across an IPC boundary is subject to Time-of-Check to Time-of-Use (TOCTOU) races. Every automated action requires an atomic compare-and-consume check at the host's serialization point.
3. **Every side effect carries identity, authorization, freshness, and idempotency:** Commands and approvals bind to explicit `(hostEpoch, controllerGen, surfaceId, incarnation, expectedRev, commandId)` tuples. Uncertain PTY writes are never automatically retried.
4. **Agent-generated content is data, never authority (privilege monotonicity):** Terminal output, repository text, git metadata, board notes, and LLM summaries cannot mint capabilities or escalate execution permissions across workspaces.
5. **Independent desktop operation.** When `geju-core` stops, native terminals, keyboard shortcuts and bundled React Flight Strips continue to work. With the service running, the deterministic Ticket Board needs no provider key or network.

---

## 2. Functional Core, Imperative Shell (Pure Mealy Machines)

Building directly on `cmux-dark-trench`'s proven `bridge_fsm.py` design, every stateful subsystem in **geju** is modeled as a **deterministic, zero-I/O Mealy machine**:

$$\text{step} : \text{Readonly}\langle S \rangle \times \text{Readonly}\langle E \rangle \longrightarrow \text{Readonly}\langle S \rangle \times \text{ReadonlyArray}\langle F \rangle$$

```ts
export type Transition<S, E, F> = (
  state: Readonly<S>,
  event: Readonly<E>
) => {
  readonly state: S;
  readonly effects: readonly F[];
};
```

### Purity Contract for All Reducers
Reducers (`SurfaceReducer` in Swift; `TicketReducer`, `MailboxReducer`, and `DelegationGraphReducer` in TypeScript) **must never**:
- Perform disk, SQLite, socket, network, or PTY I/O.
- Read wall-clock time (`Date.now()`, `DispatchTime.now()`) or generate random IDs (`UUID()`, `Math.random()`).
- Read or mutate globals, environment variables, or process tables (`kill(pid, 0)`).
- Call an LLM directly.

Instead, the **Imperative Shell** captures external facts (monotonic timestamps, pre-generated nonces, foreground `pgid` snapshots, hook payloads, LLM responses) and feeds them into the reducer as immutable, typed `Event` values. The reducer emits declarative `Effect` values (`EmitSocketEvent`, `ScheduleObserverJob`, `PersistOutboxRow`, `RenderStripUpdate`), which the shell validates against policy and executes.

### Single-Writer Domain Ownership (Eliminating Split-Brain)

Never maintain two independently authoritative copies of the same FSM across Swift and TypeScript:

| State Domain | Authoritative Single Writer | Consumer Projections |
| :--- | :--- | :--- |
| **Pane Tree, PTY Master & Foreground PGID** | `Plane 1` (`geju.app` Swift) | `geju-core`, Desktop UI, Relay |
| **Surface Lifecycle & Flight Strip State** | `Plane 1` (`geju.app` Swift) | Desktop React sidebar, `geju-core` read-only mirror, Relay |
| **Input Permit Issuance & Atomic Consumption** | `Plane 1` (`geju.app` Swift) | `geju-core` dispatcher |
| **Single-Use Approval Consumption (CAS)** | `Plane 1` (`geju.app` Swift) | Chief Drawer, Relay PWA |
| **CLI Adapter Parsing & Normalization** | `Plane 2` (`geju-core` TS) | Emits normalized evidence events to `Plane 1` |
| **Durable Agent Mailboxes & Task Graph** | `Plane 2` (`geju-core` TS + SQLite) | `geju-mcp` tools |
| **Ticket Board State & Async Enrichment** | `Plane 2` (`geju-core` TS + SQLite) | Desktop Ticket View, Relay PWA |

### Desktop view ownership and recovery

The desktop React UI runs in a bundled `WKWebView` and consumes Swift snapshots and updates directly. Its lifetime is independent of the terminal processes and the Node service. Keep the existing [cmux text composition](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/Sources/GhosttyNSView%2BIMEComposition.swift) and [terminal accessibility](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/Sources/GhosttyNSView%2BAccessibility.swift) implementations.

- **Layout.** React sends a single batch of visible pane rectangles per changed frame. Bind each batch to the window, current document generation, pane tree revision and surface incarnations. Swift discards stale batches, converts coordinates to AppKit points, clips to window bounds and updates the native views together. A missing rectangle or component unmount never closes a pane.
- **Focus.** AppKit routes keys to the current [first responder](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/EventOverview/EventArchitecture/EventArchitecture.html). Keep terminal keystrokes and marked text in the native view. Web fields handle their own editing. Restore focus to the last live pane when a web panel closes. Never synthesize terminal input from a web key event.
- **Trust.** Restrict the desktop bridge to the bundled main document. Allow typed, validated requests such as focus, split and open approval review. Exclude raw PTY writes, arbitrary command execution and direct approval consumption. Swift presents the exact pending action in a native confirmation and revalidates it on acceptance. External browsing has no desktop bridge.
- **Recovery.** On reload or [WebKit content process termination](https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate(_:)), invalidate the old document generation. Keep the last valid native layout, pending approvals and keyboard navigation. Restore the sidebar from a fresh snapshot and discard pending UI actions. Defer delegated launches until the new view can display their rows (`G17`). If restoration fails, expose the host’s pane list and approval status in a native menu.

---

## 3. Orthogonal Product-State Algebra & Semilattice Projections

### Why a Flat 5-State Enum Fails Under Concurrency
A flat mutually-exclusive state enum (`none | working | blocked | idle | ended`) conflates orthogonal dimensions. A single pane can simultaneously be waiting on 3 background swarm workers, displaying a Ruby approval prompt, holding unread completion badges, and serving port `:3000`. If an unread event overwrites `blocked` with `idle+unread`, a pending permission prompt disappears from the UI or mistakenly unlocks input eligibility.

### Product-State Representation (`SurfaceState`)
Model each surface as a **product type** of orthogonal components, accompanied by a distinct **7-tuple identity hierarchy** (`workspaceId`, `surfaceId`, `incarnation`, `conversationId`, `turnId`, `taskId`, `ticketId` — never treating ephemeral OS PIDs as durable session identity):

```ts
export interface SessionIdentity {
  readonly workspaceId: string;
  readonly surfaceId: string;
  readonly incarnation: bigint;       // Monotonic per pane process/respawn lifetime
  readonly adapterKind: "agy" | "codex" | "claude" | "gemini" | "acp" | "shell";
  readonly conversationId: string | null;
  readonly foregroundPgid: number | null;
}

export interface SurfaceState {
  readonly identity: SessionIdentity;
  readonly lifecycle: "starting" | "active" | "exited" | "unknown";
  readonly execution: "idle" | "running" | "swarm_waiting" | "unknown";
  readonly activeTurnId: string | null;
  readonly approval: ApprovalResource | null;
  readonly activeChildren: ReadonlyMap<string, ChildSpan>; // Keyed by childId, NEVER +/- counters
  readonly attentionRev: bigint;      // Incremented on noteworthy turn-end / alert
  readonly ackedRev: bigint;          // Monotonic watermark: max(ackedRev, targetRev)
  readonly ports: ReadonlySet<number>;
  readonly evidenceFreshness: "fresh" | "stale" | "unknown";
  readonly inputRev: bigint;          // Incremented on EVERY human key/IME/paste event
  readonly lastHumanInputMonoNs: bigint;
}
```

### Join-Semilattice Laws for Idempotent Convergence
- **Unread Attention Watermark (Max-Register Join-Semilattice):**
  $$\text{unread}(s) \iff s.\text{attentionRev} > s.\text{ackedRev}, \qquad \text{ack}(s, r) \implies s.\text{ackedRev}' = \max(s.\text{ackedRev}, \min(r, s.\text{attentionRev}))$$
  Duplicate, delayed, or out-of-order `mark-read` acknowledgements from desktop and mobile converge deterministically and can **never** clear a newer notification (`r' > r`) or leave orphaned `[1]` ghost badges.
- **Swarm Child Membership (Idempotent Map State):**
  Track active subagents/workers via `ReadonlyMap<ChildId, ChildSpan>` with explicit `Spawned`/`Finished` transitions and TTL expiry—never integer increment/decrement counters, which drift permanently under duplicate CLI hook invocations.

### Pure Projections (Preserving the 6 Canonical Flight Strip Semantics)
The beloved Flight Strips visual language remains a pure total projection `projectFlightStrip(state: SurfaceState) -> StripVisual`:
1. **Primary Status Priority Order:**
   `Ruby (approval != null)` $\succ$ `Solar (activeChildren.size > 0)` $\succ$ `Amber (execution == "running")` $\succ$ `Blue (attentionRev > ackedRev)` $\succ$ `Emerald (lifecycle == "active" && execution == "idle" && adapterKind != "shell")` $\succ$ `Dim Grey (shell / exited)`.
2. **Orthogonal Badges:** Amethyst `:port` chips (`ports`), worker count (`×N` from `activeChildren.size`), and interrupted/stale indicators render orthogonally without mutating underlying execution or approval facts.

---

## 4. Safe Terminal Input Algebra, Single-Use Permits & Pastejacking Defense

### The Three-Tier Delivery Hierarchy
Autonomous terminal byte injection is inherently lossy compared to structured protocols because a foreground TUI can change state asynchronously without notifying the host. **geju** prioritizes cooperative structured channels first:

| Tier | Delivery Mechanism | Semantics | Max Autonomy |
| :---: | :--- | :--- | :---: |
| **Tier A** | **Structured Agent Protocol** (`ACP`, CLI JSON-RPC/HTTP) | Turn-bound, schema-typed, explicit recipient ACK | **L2 eligible** |
| **Tier B** | **Cooperative MCP Mailbox** (`inbox.check` / `inbox.claim`) | Recipient agent pulls safely at turn boundaries; claiming atomically cancels any queued PTY push | **L2 eligible** |
| **Tier C** | **Fenced Host PTY Paste Injection** | Compatibility fallback for PTY-only CLIs; guarded by atomic host `InputPermit` + bracketed-paste sanitization | **L1 default** *(L2 only for verified idle adapters)* |

### Eliminating the `ready -> inject` TOCTOU Race (`InputPermit`)
When `geju-core` wants to deliver a Tier C prompt to an idle pane, it cannot simply check `execution == "idle"` in Node and send `surface.send_text` over the socket. In that 2–10 ms window, the user may press a key, an agent approval modal may open, or the agent may exit back to raw `zsh`.

Instead, `Plane 1` serializes all key events, process-exit callbacks, lifecycle hooks, and socket mutations on a single per-surface actor queue and enforces **Atomic Compare-and-Inject**:

```ts
export interface InputPermit {
  readonly hostEpoch: string;
  readonly surfaceId: string;
  readonly incarnation: bigint;
  readonly expectedAdapterKind: Exclude<SessionIdentity["adapterKind"], "shell">;
  readonly expectedForegroundPgid: number;
  readonly expectedReadinessRev: bigint;
  readonly expectedInputRev: bigint;
  readonly quietWindowNs: bigint;     // e.g., 1_500_000_000n (1.5s since last human keystroke)
  readonly expiresMonoNs: bigint;
  readonly nonce: string;             // Single-use consumption token
}
```

At the exact instant of dispatch inside `Plane 1`, the host checks **atomically** (with zero `await` points between check and paste):
1. `hostEpoch`, `surfaceId`, and `incarnation` match the live pane.
2. `nonce` has never been consumed, and `nowMonoNs < expiresMonoNs`.
3. `state.execution == "idle"`, `state.approval == null`, and `state.evidenceFreshness == "fresh"`.
4. `state.inputRev == expectedInputRev` and `nowMonoNs - state.lastHumanInputMonoNs >= quietWindowNs` (every `NSEvent` keyDown or `NSTextInputClient` IME composition immediately increments `inputRev` on `@MainActor`, invalidating queued permits in $O(1)$).
5. Live kernel check `tcgetpgrp(ptyMasterFd) == expectedForegroundPgid` confirms the agent process—**not** the parent `zsh` shell after an abrupt exit—still owns the terminal foreground!
6. No partial human-typed draft is sitting uncommitted on the prompt line.

If **any** predicate fails, `Plane 1` aborts with **zero bytes written**, marks the permit rejected, and keeps the message safely in the durable mailbox / L1 draft queue.

### Typed Input Intent Algebra & Pastejacking Sanitization
Never expose raw `writeBytes(Uint8Array)` to Chief, MCP tools, or Relay automation. All programmatic input uses a closed algebraic type:

```ts
export type InputIntent =
  | { readonly kind: "StageDraft"; readonly draftId: string; readonly text: string }
  | { readonly kind: "SubmitStagedDraft"; readonly draftId: string; readonly expectedDigest: string }
  | { readonly kind: "ResolveApproval"; readonly approvalId: string; readonly choiceId: string };
```

Before `Plane 1` delivers text to `GhosttyKit`:
1. **Escape & Bracketed-Paste Breakout Stripping:** Reject or strip all `ESC` (`\x1b`) bytes and C0/C1 control bytes (`0x00–0x1F`, `0x7F–0x9F`, allowing only `\n` and `\t`). Without stripping `\x1b`, untrusted text containing `\x1b[201~rm -rf /\n\x1b[200~` breaks out of xterm Bracketed Paste Mode (`DECSET 2004`) and executes arbitrary shell commands (**Pastejacking**).
2. **Unicode BiDi / Trojan-Source Detection:** Strip or require explicit highlighted L1 human confirmation when text contains Unicode directional overrides (`U+202A–U+202E`, `U+2066–U+2069`) or zero-width joiners.
3. **Ghostty State-Aware Paste Path:** Invoke `libghostty`'s native surface paste facility (verifying bracketed-paste mode state where supported by the pinned `GhosttyKit` C ABI) and separate text staging from carriage-return submission.

### Single-Use Atomic Approvals (`ResolveApproval` CAS)
Desktop Chief Drawer and iPhone Relay approvals race against local keyboard interaction. Approvals are modeled as immutable, single-consumption resources `(approvalId, incarnation, promptRev, actionDigest, allowedChoices, policyRev, expiresMonoNs)`. `Plane 1` executes an atomic Compare-And-Swap (`CAS`): the first valid response matching `actionDigest` wins; concurrent duplicate clicks return `AlreadyResolved`, and late mobile taps arriving after the prompt changed return `StaleApproval` without touching the new prompt.

---

## 5. Dual-Plane IPC, Controller Fencing & Zero-Loss `<200ms` Hot-Reload

### Kleppmann Fencing Tokens Across Hot-Reloads
During a `<200ms` `geju-core` hot-reload (or crash recovery), an older Node process (`Core Gen 17`) might pause mid-GC or mid-LLM-await while the replacement process (`Core Gen 18`) boots. PID files cannot prevent `Core Gen 17` from waking up 50 ms later and emitting duplicate instructions or stale SQLite writes.

**Solution — Monotonic Controller Generations:**
- `Plane 1` maintains `(hostEpoch: UUID, activeControllerGen: uint64)`.
- Every mutating socket RPC from `geju-core` carries `(hostEpoch, controllerGen, commandId, expectedRev)`. `Plane 1` immediately rejects any frame with `controllerGen != activeControllerGen` (`FencedOffError`).
- For SQLite writes inside `geju-core`, a single `leases` table stores `active_gen`; every transaction updates/asserts `WHERE active_gen = ?`, fencing off zombie processes from mutating durable ticket/mailbox state before exit.

### Consistent-Cut Snapshot + Bounded Ring-Journal Replay
1. `Plane 1` stamps every lifecycle event with a strictly monotonic `seq: uint64` (encoded as decimal strings on JSON wire transports so numbers $> 2^{53}-1$ never lose precision in JS) and stores recent events in a fixed-capacity in-memory circular replay journal (`N = 16,384` events; raw PTY bytes are **never** stored here).
2. **Atomic Hot-Reload Handshake:**
   - Spawn `Core Gen G+1` in **read-only standby** mode.
   - Negotiate protocol version and capabilities.
   - Request `session.snapshot_and_subscribe()`, which executes atomically on the host registry actor to return `{ snapshot, cutSeq }` from a **consistent cut** (zero events lost or duplicated between snapshot and live stream).
   - If reconnecting from a prior cursor `lastSeq` within the ring window, replay `events[lastSeq + 1 .. currentSeq]`; if `lastSeq < oldestSeq`, emit `ResyncRequired` and rebuild from `{ snapshot, cutSeq }`.
   - Atomically bump `activeControllerGen = G + 1` in `Plane 1`, revoking `Gen G`, then drain and `SIGTERM` `Gen G`.

### At-Most-Once PTY Dispatch & Transactional Outbox
Because a process can crash after `Plane 1` writes to a PTY but before `geju-core` persists the ACK, **geju** explicitly forbids blind retries of terminal writes:

$$\texttt{Pending} \longrightarrow \texttt{Reserved} \longrightarrow \texttt{Submitted} \longrightarrow \texttt{Confirmed} \;\lor\; \texttt{OutcomeUnknown}$$

Using SQLite's **Transactional Outbox** pattern, `geju-core` persists `Submitted(commandId, permitNonce)` *before* sending the RPC. On restart, any item stuck in `Submitted` is queried against `Plane 1`'s recent consumed-nonce ring: if consumed (or if `Plane 1` restarted with a new `hostEpoch`), it transitions to `OutcomeUnknown` and surfaces a calm status chip for human inspection—never auto-replaying potentially destructive commands.

### Darwin Kernel Peer-Credential Auth & Scoped Principals
`cmux 0.65.2`'s password-mode broke zsh port/TTY hooks because shell snippets piped unauthenticated lines to `nc -U`, while exporting a master password into child environments would hand every untrusted npm script full control over every terminal pane.

**geju** replaces single-password auth with **Darwin Kernel Peer Verification + Audience-Scoped Capability Grants**:
1. Bind `geju.sock` (`AF_UNIX`, `SOCK_STREAM`) inside a `0700` user-owned runtime directory (`~/Library/Application Support/geju/run/`).
2. On `accept()`, explicitly verify the fd belongs to `AF_UNIX` (avoiding the Darwin TCP `SOL_LOCAL` no-op pitfall), then invoke `getpeereid(fd, &euid, &egid)` and `getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID / LOCAL_PEERTOKEN, ...)` to verify `euid == geteuid()` and capture the kernel-unforgeable `audit_token_t` / PID.
3. Enforce **Least-Privilege Principal Isolation** via short-lived per-surface capability tokens (passed via fd or redeemed once at startup, never left as global master credentials):

| Principal | Allowed Operations |
| :--- | :--- |
| `ShellHook(surfaceId, incarnation)` | Report `cwd`, `tty`, `ports_kick`, and `shell-reclaim` **only** for its own `(surfaceId, incarnation)` |
| `CliAdapter(surfaceId, incarnation)` | Emit normalized lifecycle events for its own `(surfaceId, incarnation)` |
| `AgentMcp(principalId, capability)` | Call `session.list/read/send`, `inbox.*`, and `board.*` strictly within its attenuated `Capability` grant |
| `RelayReader` / `RelayOperator` | Read authorized workspace projections; submit single-use `ResolveApproval` or owner-authenticated interactive input |
| `ActiveCore(controllerGen)` | Submit fenced, permit-checked orchestration requests |

---

## 6. Data-Plane PTY Streaming: SPMC Byte Ring & Credit Flow Control

Streaming raw terminal output (for Relay v2 ANSI/Ghostty fidelity or live inspection) over the same unbounded JSON-RPC socket as lifecycle events causes head-of-line blocking, OOM spikes when a pane runs `yes` while an iPhone enters an elevator, and torn multi-byte UTF-8 / ANSI CSI sequences.

### Control/Data Plane Separation & Bounded Circular Buffer
- **Control Channel (NDJSON):** Bounded frames (`<= 256 KiB`), sequenced lifecycle events, RPC commands, and `InputPermit` handshakes. Prioritized via `ConcurrencyLimiter` interactive lanes (`reservedInteractive`, proven in `cmuxRelay`).
- **Data Channel (Length-Prefixed Binary `StreamFrame`):**
  - Each opted-in surface maintains a **fixed-size Single-Producer Multi-Consumer (SPMC) circular byte buffer** (e.g., `1 MiB` cap per active streamed surface, bounded global pool).
  - Frames carry `(streamEpoch, surfaceId, incarnation, byteOffset, byteLength, resizeRev, flags)`.
  - Each subscriber maintains an independent `cursorOffset: uint64` and **credit window** (`grantedBytes`). `Plane 1` never allocates unbounded per-client queues and never blocks the PTY reader or Metal `@MainActor` render loop (`0 ms` backpressure coupling to local typing).
- **Gap Detection, UTF-8/VT State Safety & Snapshot Resync:**
  - Consumers run an incremental stateful UTF-8 decoder and Paul Williams-style VT parser across frame boundaries so multi-byte codepoints or `\x1b[...` sequences split across chunks decode cleanly.
  - If a slow client's cursor falls behind `ringHeadOffset - ringCapacity`, `Plane 1` stops streaming raw bytes to that client, sends `StreamGapDetected(latestOffset)`, and resynchronizes from an authoritative **screen/grid snapshot** (falling back to `computeScreenDelta` rolling-window line-splice diffs in text/TermPrism mode). Resuming raw ANSI mid-stream after dropped bytes is forbidden because dropped escape prefixes corrupt parser state (e.g., leaving alternate-screen or palette modes desynchronized).

---

## 7. Deterministic Ticket Engine, Precedence Semilattice & Disclosure Policy

### Zero-LLM Event-Sourced Baseline + Precedence Semilattice
The Automatic Jira/Linear-style Ticket Board must never thrash under LLM non-determinism, fail without internet, or enter a **self-exciting feedback loop** (`Turn ends -> Observer summarizes -> Ticket event fires -> Observer summarizes again -> Chief prompts agent -> Repeat`).

**geju** separates deterministic ground truth from asynchronous stochastic enrichment using a **3-Layer Precedence Lattice** per field:

$$\texttt{HumanOverride (Rank 3)} \;\succ\; \texttt{DeterministicFact (Rank 2)} \;\succ\; \texttt{ModelEnrichment (Rank 1)}$$

1. **Deterministic Ticket Reducer (Immediate, Offline, Free):**
   Pure reducer folding `SurfaceLifecycleEvent`, `GitWorktreeEvent` (branch, dirty diff stats, commit SHA, PR state), `ApprovalEvent`, and `HumanBoardEdit` into authoritative ticket rows (`ticketId` durable across pane restarts and branch switches):
   - `Needs You` $\leftarrow$ `approval != null` or explicit blocker question.
   - `In Progress` $\leftarrow$ `execution in ("running", "swarm_waiting")`.
   - `In Review` $\leftarrow$ PR opened / review handoff active.
   - `Done` $\leftarrow$ **Requires explicit completion evidence** (human mark-done, merged PR, or verified task-completion receipt)—never merely an idle turn!
2. **Version-Checked Asynchronous BYOK Enrichment (Optimistic CAS):**
   - Triggered only on **primary lifecycle milestones** (debounced per `ticketId`, deduplicated via SHA-256 of normalized semantic inputs; **derived observer/ticket events are strictly excluded** from observer triggers).
   - Every inference job captures `sourceRev`. Upon return, SQLite executes an optimistic CAS update:
     ```sql
     UPDATE tickets
        SET summary = :summary,
            suggested_title = :title,
            enrichment_source_rev = :sourceRev
      WHERE ticket_id = :ticketId
        AND enrichment_source_rev < :sourceRev
        AND human_pinned_summary = 0;
     ```
     Stale responses arriving out of order are discarded cleanly.
3. **SQLite WAL Discipline:** Single logical writer inside `geju-core`, `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`, short synchronous transactions (`better-sqlite3` / `node:sqlite`), **zero network/LLM awaits inside transactions**, and periodic WAL checkpoint monitoring.

### Orthogonal Execution vs. Data-Disclosure Policy
Granting Chief `L0 (Observe & Organize)` does not automatically authorize uploading proprietary branch names, error traces, or secrets from every local repo to a cloud LLM API. Every workspace configures two independent axes:

- **Execution Tier:** `L0 (Observe Only)` | `L1 (Draft & Confirm)` | `L2 (Scoped Delegation)`
- **Disclosure Tier:** `LocalOnly` *(default for newly opened workspaces; 100% deterministic local board, zero external API traffic)* | `RedactedMetadata` *(high-entropy secret/token scrubbing)* | `SelectedSummaries` | `ExplicitFullContext`

BYOK API keys live exclusively in **macOS Keychain** (namespaced separately for `geju` vs. `geju-dev`) and are never exported into child PTY environments.

### Logarithmic Dyadic Workspace Memory (`ChiefMem`)
Inspired by Victor Taelin's `OptMem` (`memo`), each workspace maintains a bounded append-only milestone/note log (`memory_leaves`, 0-indexed `seq`) paired with a bottom-up **dyadic binary summary tree** (`memory_tree`, where level $L \ge 1$ covers aligned spans $[lo, lo + 2^L - 1]$ with $lo \bmod 2^L = 0$):
1. **$O(\log_2 N)$ `wake` Context Frontier:** For $N$ total leaves and a verbatim tail of $K$ recent leaves ($M = \max(0, N - K)$), the prefix $[0, M)$ decomposes uniquely by the set bits of $M$ (MSB to LSB) into at most $\lfloor \log_2 M \rfloor + 1$ disjoint complete dyadic summary blocks plus up to $K$ verbatim tail leaves—giving Chief complete historical coverage in $O(\log_2 N)$ bounded tokens without vector DBs or background daemon churn.
2. **Offline-First Rollups & Optional Reviewed Compression:** Completed power-of-two blocks immediately compute deterministic anchor-preserving rollups (`<= 280` chars, unioning `tickets`, `surfaces`, and `agents`) so `LocalOnly` workspaces need zero LLM calls. When `workspace.disclose` is enabled, a human-reviewed `gpt-5-mini` compression updates `summary` only under strict `subtree_rev` CAS (`G15`) without triggering follow-up turns (`G16`).
3. **Contagious Taint & Ancestor Purge on Edit/Redact:** Taint propagates upward via an OR-semilattice ($\text{tainted}(P) = \text{tainted}(L) \lor \text{tainted}(R)$, `G12`). Editing or redacting any leaf `seq` keeps `seq` immutable (preserving interval coordinates) while atomically invalidating cached model/pinned summaries and recomputing every ancestor node $(L, \lfloor seq / 2^L \rfloor \cdot 2^L)$ bottom-up so redacted secrets or corrected facts never linger in parent summaries. Explicit compaction repacks live leaves into $[0, M - 1]$, rebuilds the dyadic tree atomically, and advances a never-resetting monotonic workspace revision epoch.
4. **Linear-Time `recall`:** Searches over `memory_leaves` execute via tokenized case-insensitive substring matching in guaranteed $O(N)$ time (never unvalidated backtracking regular expressions), skipping redacted tombstones.

---

## 8. Multi-Agent Coordination Graph: Budgets, Cycle Detection & Taint Isolation

When live panes across `agy`, `codex`, `claude`, and `gemini` collaborate over `geju-mcp`, peer messaging introduces distributed-systems hazards (ping-pong infinite loops, exponential sub-task fan-out, mutual wait deadlocks, and cross-workspace prompt-injection escalation).

### 1. Root-Scoped Hierarchical Budgets (Stopping Loops & Fan-Out Amplification)
A per-message `hop_count` stops a linear cycle `A -> B -> A`, but fails if 4 agents each delegate to 3 agents per turn ($3^5 = 243$ turns). Every causal workflow tree shares an atomic **Root Budget** (`rootTaskId`):

```ts
export interface RootDelegationBudget {
  readonly rootTaskId: string;
  readonly maxDepth: number;              // Default: 4 hops
  readonly maxTotalMessages: number;      // Default: 16 inter-agent messages without human turn
  readonly maxActiveChildren: number;     // Default: 4 concurrent delegated sessions
  readonly maxEstimatedSpendUsd: number;  // Hard financial circuit breaker
  readonly deadlineMonoMs: number;        // Hard wall-clock expiry
}
```
Every `session.send` or Chief delegation decrements the shared `rootTaskId` budget atomically and carries `idempotencyKey` + `lineage: readonly SurfaceId[]`. Exhausting any dimension halts autonomous forwarding and escalates to `Needs You` (`L1`).

### 2. Wait-For Graph (WFG) Cycle Detection & Non-Blocking Receipts
- `session.send` is **asynchronous by contract**: it validates policy, enqueues into the target's bounded durable mailbox, and immediately returns `{ receiptId, deliveryMode }` so the caller does not hold an open MCP tool call blocking its process.
- Whenever a task declares a logical blocking dependency (`Task A awaits Task B`), `DelegationGraphReducer` runs **incremental Depth-First Search (DFS) cycle detection** ($O(V + E)$, where $V \le 64$ active panes) over the directed Wait-For Graph. Any edge closing a cycle (`A -> ... -> A`) is rejected immediately with `DependencyCycleError`.
- Per-agent mailboxes are scheduled via **Deficit Round Robin (DRR)** so one chatty pane cannot starve sibling panes.

### 3. Confused-Deputy Prevention: Capability Attenuation & Taint Lattice
If Pane A (`agy` inspecting an untrusted third-party PR) writes a malicious instruction into a shared board note or sends a message to Pane B (`codex` in an infrastructure repo), `geju-mcp` must prevent horizontal privilege escalation:
- **Capability Attenuation ($\text{Cap}_{\text{child}} \subseteq \text{Cap}_{\text{parent}}$):** Each session receives an explicit `Capability` scoping `workspaceId`, `allowedTargetSurfaces` (defaulting to **same workspace only**; cross-workspace edges require explicit user grant), and `allowedActions`. Chief and peers can only **attenuate** (narrow) capabilities when delegating—never widen them.
- **Provenance & Taint Propagation Lattice (`TrustedHuman < LocalWorkspace < UntrustedExternal`):**
  Every message and board note carries `provenance: { origin, workspaceId, tainted }`. Taint is contagious across transformations (`tainted_out = tainted_in`). Tainted payloads are wrapped in structural data envelopes (strict Control/Data plane separation) and **automatically strip `L2` autonomous execution eligibility** downstream, forcing `L1` human confirmation for side effects.
- **Deterministic Policy Enforcement Point (PEP):** `L2` boundaries (allowed target panes, Tier A/B vs. Tier C delivery, workspace confinement, budget limits) are enforced by deterministic TypeScript/Swift policy code—**never** by asking an LLM whether its own planned action is safe.

---

## 9. Formal System Invariants (`I1`–`I8` & `G01`–`G20`)

### Surface & Flight Strip Invariants (Inherited & Extended from Dark Trench)
- **`I1`–`I5` (Lifecycle & Swarm Continuity):** Subagent/swarm `Stop(fullyIdle: false)` yields never prematurely drop a surface to `idle`; stale `conv_id` events never clobber active sessions; unread watermarks never regress.
- **`I6`–`I7` (Flight Strip Visual Totality):** Across all reachable product-state combinations, `projectFlightStrip()` is total, deterministic, and strictly preserves Ruby `approve` visibility above all lower-priority indicators.
- **`I8` (Shell Reclaim Safety):** Ungraceful agent exit (`Ctrl+C`, `SIGKILL`, crash without `SessionEnd`) reclaimed by interactive shell `precmd` transitions cleanly to shell/exited state (`ownerAlive == false`) and invalidates all outstanding agent permits.

### System-Level Safety & Liveness Invariants (`G01`–`G20`)
| ID | Formal Invariant |
| :---: | :--- |
| **G01** | **Single Active Controller:** At most one `controllerGen` holds write authority per `hostEpoch` ($\Box(\text{Accepted}(c) \Rightarrow c.\text{gen} = \text{activeGen})$). |
| **G02** | **Incarnation Binding:** Every privileged mutation targets a live `(surfaceId, incarnation)` pair. |
| **G03** | **Fresh Evidence Gate:** Zero autonomous Tier C input is accepted when `evidenceFreshness != "fresh"` or `foregroundPgid != expectedPgid`. |
| **G04** | **Single-Use Input Permits:** Each `InputPermit.nonce` is consumed at most once. |
| **G05** | **Human Preemption:** Any human keystroke/IME event increments `inputRev` synchronously before key dispatch, invalidating all outstanding permits. |
| **G06** | **Single-Use Bound Approvals:** Each `approvalId` transitions from `Pending` at most once and requires matching `actionDigest` and `promptRev` ($\Box(\text{Consumed}(a) \Rightarrow \bigcirc\Box\neg\text{Consumed}(a))$). |
| **G07** | **No Blind PTY Retries:** Any dispatch entering `OutcomeUnknown` is never automatically re-sent. |
| **G08** | **Host independence.** Terminal rendering, keyboard input and Flight Strip updates never wait for `geju-core`. Target zero stall attributable to service failure. Web view reloads preserve native sessions and keyboard control. |
| **G09** | **Bounded Memory Budgets:** Every PTY stream ring, RPC frame, and agent mailbox enforces a hard finite byte/item cap. |
| **G10** | **Gap-Safe Fencing:** Any sequence gap (`seq > lastAppliedSeq + 1`) suspends automated actions until consistent-cut snapshot resync completes. |
| **G11** | **Idempotent Lifecycle Folding:** Replaying duplicate lifecycle events (`eventId` / semilattice watermarks) produces zero duplicate logical side effects. |
| **G12** | **Privilege Monotonicity:** Delegation and messaging never increase effective capability ($\text{Cap}_{\text{effective}} \subseteq \text{Cap}_{\text{caller}} \cap \text{Policy}_{\text{target}}$). |
| **G13** | **Bounded Root Budgets:** Every autonomous delegation tree is bounded by an atomic `RootDelegationBudget` and monotonic deadline. |
| **G14** | **Acyclic Blocking Dependencies:** The task Wait-For Graph remains a strict DAG at all times. |
| **G15** | **Monotonic Enrichment CAS:** An Observer response referencing `sourceRev < currentEnrichmentRev` never overwrites newer ticket state or human pins. |
| **G16** | **No Self-Exciting Observer Loops:** Derived ticket/observer events cannot trigger new Observer or autonomous Chief turns. |
| **G17** | **Zero Invisible Ghosts:** Every Chief-spawned or delegated agent session creates a visible Flight Strip **before** its process begins execution. |
| **G18** | **Clean Teardown & Revocation:** Closing or reclaiming a surface immediately revokes its tokens/permits and marks bound tasks `Interrupted`. |
| **G19** | **Disclosure Enforcement:** Zero external provider egress occurs in `LocalOnly` workspaces, or beyond the workspace's configured `DisclosureTier`. |
| **G20** | **Strict DEV / Prod Isolation:** `geju.app` and `geju DEV.app` share zero mutable sockets, SQLite files, hook registries, Keychain items, or CLI symlinks. |
| **Liveness** | **Eventual Task Resolution:** $\Box(\text{AcceptedTask}(t) \Rightarrow \Diamond(\text{Completed}(t) \lor \text{Failed}(t) \lor \text{Cancelled}(t) \lor \text{Interrupted}(t)))$ via min-heap deadline timers. |

---

## 10. Verification & Model-Checking Pyramid

To ensure collaborating agents ship verifiable guarantees rather than "works on my machine" heuristics, **geju** uses a 4-layer verification pyramid in `verification/`:

1. **Exhaustive Finite-State BFS Model Checking (`<1s` in CI):**
   Extend `test_bridge_fsm.py` and `test_flight_strips.mjs` to exhaustively explore reachable product-state transitions and UI projections, plus replay all **16 Dark Trench CLI reliability stress cases** (including delayed stops, overlapping anonymous/named turns, `ask_question`, and `ShellReclaim`) through the real single-writer host queue until **16/16 pass**.
2. **Cross-Language Golden Trace Fixtures (`protocol/fixtures/*.jsonl`):**
   Shared JSONL event traces + expected snapshots executed identically against Swift (`swift test`) and TypeScript (`node --test`) so `Plane 1` and `Plane 2` projections never drift.
3. **Stateful Property-Based Model Testing (`fast-check` `modelRun` + Swift PBT):**
   Generate thousands of chaotic command sequences (`Spawn`, `PromptSubmit`, `PartialIdle`, `ApprovalRequested`, `HumanTyped`, `AgentExitedToShell`, `CoreKilledMidSubmit`, `ControllerReplaced`, `MobileStaleApproval`, `SlowSubscriberOverflow`, `DelayedObserverResult`, `CyclicSend`), asserting `G01`–`G20` after every step with automatic minimal counterexample shrinking.
4. **Targeted Small-Scope Formal Protocol Check (TLA+ / Exhaustive Protocol Explorer):**
   Model *only* the highest-risk concurrent protocol: `{1 Host, 2 Competing Core Generations, 1 Replaceable Surface, 1 Human Typist, 1 Delayed Mobile Approval}` under message delay, duplication, and drop—proving `G01`, `G04`, `G05`, `G06`, and `G07`.

---

## 11. Deliberate Anti-Over-Engineering Boundaries (What We Refuse to Build)

Robustness comes from tight invariants and simple data structures—not heavyweight infrastructure. **geju explicitly rejects:**
- External message brokers or databases (no Kafka, Redis, NATS, Postgres, or vector DBs).
- Multi-node consensus (no Raft/Paxos; `Plane 1` is a single local OS process issuing monotonic `uint64` fencing integers).
- Generalized multi-master CRDTs for tickets or security policy (use simple join-semilattices *only* for monotonic watermarks like `ackedRev`, and authoritative CAS everywhere else).
- Full disk event-sourcing of raw terminal PTY bytes (keep PTY rings strictly in bounded volatile memory).
- A speculative Rust rewrite of `geju-core` (Node 22.18+ native TypeScript with pure reducers and SQLite WAL easily meets latency budgets; the real risks are ownership and fencing, not JS CPU speed).
- Using LLMs to classify routine terminal lifecycle transitions or enforce security boundaries.
- Premature invisible PTY persistence daemons prior to measuring real post-Phase-2 recovery needs.
