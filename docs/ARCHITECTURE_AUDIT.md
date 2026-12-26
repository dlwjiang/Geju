# Geju architecture audit

> **Historical baseline.** The findings, timings, line references and test failures below were recorded before the fixes. See [implementation and verification](ARCHITECTURE_FIXES.md) for current behavior, remaining limits and the live checks. The probes in this checkout now enforce the corrected behavior.

26 December 2026 · Working tree based on `53ae48f`, including local and untracked source files · macOS arm64, Apple M3 Pro, Node 24.21.0

**Keep the native Ghostty surfaces, Swift host, React UI and supervised Node controller. Fix the boundaries first.** The strongest reason to choose Geju would be confidence that, with 20 agents running, a glance tells you exactly who needs you and where you can safely resume work. Today an agent can appear finished too early, a pending decision can disappear when switching scope, and a search left open can consume controller time during unrelated updates.

The biggest measured opportunity is reducing repeated work. A loaded projection serialized **32.67 MB to produce 223 KB**. A candidate UI message for one changed pane was **155× smaller** in a JSON model. These results concern different paths. Neither measures key-to-screen latency.

## What I would ship first

| Order | Failure or opportunity | Evidence | First change |
| --- | --- | --- | --- |
| 1 | A late callback ends a newer turn | Reproduced in Swift | Order lifecycle evidence, preserve pending work and test permutations |
| 2 | Memory writes silently lose text or follow the wrong workspace | Store reproduced, UI traced | Scope drafts, acknowledge writes, confirm pruning |
| 3 | Chief hides work in other projects and drops history | Reproduced in controller data, UI traced | Separate fleet counts, selected detail and historical events |
| 4 | Busy agents can delay writes past expiry of the caller’s wait or starve replies | Delayed write reproduced, socket saturation traced | Guarantee a control channel and bounded command progress |
| 5 | Missed claim responses and late task results become inaccessible | Reproduced in SQLite | Recover by operation ID and page by completion order |
| 6 | Projection, search and UI work scale with unchanged data | Measured, plus a payload model | Linear packing, revision caches, subscriptions and patches |

Orders 1–5 are correctness or availability fixes. Start the local packing change in parallel because it has a small surface area and an exact parity check. Reserve claims about relative speed for a matched hardware comparison.

## Where state goes wrong

### 1. A false finish survives the real Stop

**Reproduced.** The [CLI stamps events before reading input](../app/CLI/main.swift#L74). [Session.observe](../app/Shared/Session.swift#L67) checks the stamp for status lines. Ordinary hooks take a different path. [The reducer](../app/Shared/Model.swift#L182) compares status lines only with previous status lines. An older idle report can therefore close the active turn and put its ID in the [finished-turn list](../app/Shared/Model.swift#L368).

In the [native probe](../verification/AuditLifecycle.swift), idle at 10, submit T at 30, then late idle at 20 produced `done` with attention 1. The genuine Stop for T at 40 returned `accepted=false`. A second case with two anonymous submissions and a delayed Stop also ended the newer turn. Ordered controls and a model-only update passed. The mixed case requires a status payload carrying lifecycle information. Provider frequency is unknown.

**Fix and test.** Track root lifecycle ordering per launch and conversation. Prefer provider turn IDs, then source ordering, with local capture time as a fallback. Telemetry can update independently. Preserve separate child and permission identities so a late child exit still settles that child. When anonymous evidence is ambiguous, retain the last defensible state and reconcile. Exercise all short permutations, duplicate deliveries, reused pane IDs and the last worker exiting after the parent was read. Gate on zero false finishes and one completion per eligible turn.

### 2. A successful save can lose content

**Reproduced.** The [note input](../ui/memory-icicle.tsx#L446) accepts 560 UTF-16 units. [The memory writer](../core/src/memory.ts#L374) validates bytes and then [clips code points](../core/src/domain.ts#L39). A 500-character ASCII note returned success with **280 characters saved**. The [edit path](../core/src/memory.ts#L408) also clips text.

**Code trace.** [MemoryIcicle](../ui/memory-icicle.tsx#L210) clears edits on scope change but carries the note draft across scopes. The send closure targets the new workspace. Both save paths clear local text immediately. [Chief reuses the component](../ui/chief-deck.tsx#L412) and [the host accepts a specified memory workspace](../app/Sources/Preferences.swift#L123). Type in A, switch to B and pin to check this in the UI. The same issue can expose private context to the wrong project.

[Keep latest 64](../ui/memory-icicle.tsx#L769) sends a compact operation. The [host confirms only a full reset](../app/Sources/Preferences.swift#L160) in this branch. [Compaction](../core/src/memory.ts#L565) deletes and rebuilds the tables. The probe retained 64 of 100 live notes. Pinned summaries can also disappear when their ranges lose alignment. This action intentionally prunes data, but the user gets no affected count or recovery step.

**Fix and test.** Share an explicit Unicode limit, reject oversized writes visibly and preserve the entire draft. Bind each draft and receipt to workspace, item, revision and operation ID. Only clear the version that was acknowledged. Separate tombstone cleanup from pruning, show the workspace and affected counts, and provide a reversible retention step for live notes. Keep deliberate redactions out of recovery data.

### 3. The fleet view can hide outstanding work

**Reproduced.** Stage an approval in B, activate A and scope Chief to B. B held one pending decision. The published board contained B’s memory and **zero B approvals**. [Scope selection](../app/Sources/Commands.swift#L284) changes the [memory target](../app/Sources/Desktop.swift#L215). [Controller.publish](../core/src/controller.ts#L90) still requests the current workspace. [Store.project](../core/src/store.ts#L118) applies that workspace to approvals, tasks, tickets and chat. [Chief](../ui/chief-deck.tsx#L31) filters a list that already excludes B. Native tool reviews are also [current-workspace only](../app/Sources/Bridge.swift#L251). A similar mismatch affects [briefing ticket counts](../ui/manifold-views.tsx#L251).

**Fix and test.** Give the desktop a small fleet summary keyed by workspace, with pending counts, oldest waiting time, latest change and a revision. Fetch details for the selected scope explicitly. Show incomplete or stale data as such. Bind decisions to the original workspace, ID, digest, incarnation and revision, and keep native confirmation. Test A → B → All while a decision arrives and while it expires. Keep the phone restricted to its shared workspace. Broadening every board query would leak unrelated chat and displace relevant rows.

### 4. The timeline cannot reconstruct what happened

Four independent problems affect the same display.

- **Capture.** [The host journal](../app/Shared/Flow.swift#L66) contains invalidations. [Mirror](../core/src/link.ts#L109) fetches the latest snapshot after a change. [Store.fold](../core/src/store.ts#L34) infers activity from ticket facts. The probe played idle → running → done between two snapshots with contiguous sequence numbers, zero gaps and unread true at the end. SQLite contained only the initial `Review` mark. Faster polling reduces the window but cannot guarantee capture.
- **Meaning.** [Ticket facts](../core/src/domain.ts#L89) produce `Live`, `Needs You` and `Review`. [ActivityMark](../protocol/types.ts#L78) accepts any string. [The UI](../ui/manifold-views.tsx#L87) suppresses a live sample in the same 15-second bucket and [classifies bars](../ui/manifold-views.tsx#L175) using pane states such as `running` and `approve`. In a focused function check, running → approval → ready at 15-second intervals merged into one normal bar. The five-minute interpolation rule also turns long runs into isolated dots.
- **Coverage.** [Retention](../core/src/store.ts#L101) is global, capped at roughly 2,048 marks or 14 days. [Publication](../core/src/store.ts#L135) starts with the newest 240 across open workspaces, then trims by bytes. After 240 changes in A, B had one stored mark and zero published. After 2,100 changes over 35 simulated minutes, B’s mark was gone from storage. [Lane construction](../ui/manifold-views.tsx#L813) also omits closed panes. A synthetic latest sample can mask missing history.
- **Navigation.** [Latest](../ui/manifold-views.tsx#L500) sets the upper bound to earliest plus at least three hours. With ten minutes of history this lands 170 minutes in the future. [Activity search](../ui/manifold-views.tsx#L1333) takes the tail of newest-first results and reverses it, hiding newer matches when more than 24 qualify.

**Fix and test.** Emit small, typed lifecycle transitions at the Swift reducer, carrying epoch, sequence, workspace, surface, incarnation, turn, source time and event type. Preserve the independent unread counter. Batch and deduplicate events in SQLite, backfill from the host on controller restart and mark gaps if retention was exceeded. Keep snapshots for current state. Page history by workspace and time with a stable tie-breaker, explicit coverage, closed lanes and a per-workspace minimum retention allocation. Anchor Latest at now. Test a sub-35 ms turn, an hour-long turn, a busy neighbor, a closed pane and a restart. Never infer successful completion from idle alone.

## Why commands can stall

### 5. A write can commit after the caller gives up

**Reproduced with injected latency.** [The scheduler](../core/src/scheduler.ts#L25) awaits one command at a time. [Each command](../core/src/controller.ts#L113) waits for [the entire refresh loop](../core/src/controller.ts#L65) to become quiet. [Swift](../app/Sources/Supervisor.swift#L177) coalesces invalidations at 35 ms and removes the reply callback at 1.4 s. That timeout reports `outcome_unknown`, which accurately describes uncertainty. It does not cancel queued work.

With a fake host taking about 40 ms per replay and a fresh invalidation during each of the first 39 replays, the real controller had neither replied nor saved the note at 1.4 s. It committed successfully after **1.72 s** on the recorded run. One blocked command delays every other lane. This is a controlled failure condition, with no claim about typical native round-trip times.

**Fix and test.** Give each request a deadline and a specific authoritative snapshot to await. Schedule later invalidations independently. Preserve the authority refresh, recheck revocation and target identity, and reject expired work immediately before mutation. Once a commit starts, use a stable receipt to resolve uncertainty. Test sustained changes, revocation mid-wait, a lost response and a second unrelated caller.

### 6. The controller can be denied the connection it needs to reply

**Static failure path.** [LocalListener](../app/Shared/LocalSocket.swift#L146) has 24 slots and closes excess connections. [Each bus worker](../app/Sources/HostSocket.swift#L18) can occupy one for 1.85 s awaiting the controller. [Supervisor](../app/Sources/Supervisor.swift#L188) admits 32 requests. The controller opens [new connections to that listener](../core/src/link.ts#L65) for refresh and replies, with its own shared limit of 12. If 24 calls are already waiting, the required return connection can be refused. [Failed receive or heartbeat](../core/src/main.ts#L39) can exit the Node child. [Five failures within a minute](../app/Sources/Supervisor.swift#L132) stop automatic recovery. Native terminals remain available.

**Fix and test.** Give the authenticated controller a dedicated duplex connection or independent listener, with reserved capacity for replies and health checks. Bound ordinary callers before they occupy all workers. Distinguish transient pressure from a broken protocol or lost authority. Coalesce safe reads and never blindly retry mutations. Barrier-test 24, 32 and 64 simultaneous callers with Relay active. Require zero restarts, explicit overload results and recoverable receipts for every admitted mutation.

### 7. A single-use claim needs a recoverable response

**Reproduced.** [Mailbox.handle](../core/src/mailbox.ts#L146) commits the claim and returns the payload once. Drop that response and the same recipient gets `already_claimed` on retry. Inbox includes metadata without task text. Separately, let the first task stay open, finish twelve newer tasks, then finish the first. The sender received twelve results and missed the most recent completion because the query orders by creation time. SQLite still held the records.

**Fix and test.** Keep one state transition. Allow receipt lookup by the same authorized recipient and incarnation while the task remains valid. Scope it to the cooperation epoch and enforce revocation and expiry. Add a completion sequence, cursor and lookup by task ID. Verify payload recovery after a lost reply and rejection after pane replacement. Repeated receipt reads must never dispatch new work.

## Performance and the 100× question

### 8. A byte limit turns into repeated full serialization

[Store.project](../core/src/store.ts#L118) builds the board, encodes it, drops one row and repeats until it fits 218 KiB or runs out of trim options. When a fixed fraction of similar-sized rows must be removed, the loop does quadratic work. [Controller.publish](../core/src/controller.ts#L90) serializes again to check equality. The controller also services timers, commands and Relay. A long synchronous projection blocks that process even if the board is hidden. Native PTY rendering has a separate path.

The [offline benchmark](../verification/architecture-audit.mjs) uses the real Store and in-memory SQLite. Each timed operation has four warmups and 30 samples. Times below are milliseconds from one complete run. Loaded cases generate at least 240 marks, 200-character memory entries and UUID anchors. Search leaves a matching query active. The last row adds twelve local Chief questions. English and Chinese fixtures have different byte distributions. Crossing the byte threshold drives the extra passes.

| Panes | Memory entries | Fixture | Fold p50 | Project p50 | Project p95 | Full encodes | Marks sent |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 4 | 0 | Fresh | 0.042 | 0.039 | 0.085 | 1 | 4 |
| 20 | 1,024 | English | 0.164 | 1.54 | 5.30 | 1 | 240 |
| 64 | 4,096 | English | 0.746 | 2.88 | 9.26 | 1 | 240 |
| 64 | 4,096 | English + search | 0.554 | 11.09 | 17.57 | 1 | 240 |
| 64 | 4,096 | Chinese + search | 0.569 | 136.83 | 259.42 | 115 | 126 |
| 64 | 4,096 | Chinese + search + chat | 0.566 | 98.79 | 163.76 | 133 | 108 |

Fold includes snapshot validation and a new sequence with unchanged pane facts. Projection excludes host IO, React and display time. Tail timings varied between runs. Repeated runs changed the ordering of the last two rows. The deterministic signal is the work count.

- **Measured.** The last row encoded 32,673,909 bytes inside the size loop for a 223,050-byte board, about **146×** the final payload. No network transfer is implied.
- **Prototype.** On already loaded rows, recomputing the whole byte count after each removal took 49.65 ms median. Subtracting the encoded removed row and its comma took 0.678 ms, about **73×** faster for this isolated step. Both include final encoding. Output equaled the production board byte for byte on all six fixtures. The prototype covers only the branches exercised here. It is unsuitable as a drop-in replacement.
- **Production change.** Keep a cheap single-encode fast path. On overflow, budget sections and rows once, preserve removal priorities and account for JSON escaping, commas, flags and keyed objects. Reuse final bytes for equality and delivery. Enforce a final hard bound with an explicit paged fallback and section-level truncation counts. Test the unexercised inspector, approvals, tasks, emoji and escaped text combinations against the existing implementation.
- **Bigger win.** Avoid calling the builder on unchanged or hidden detail. [Memory.project](../core/src/memory.ts#L845) reconstructs counts, wake, nodes and inspector state. [Recall](../core/src/memory.ts#L808) materializes all live leaves on each active query. Cache immutable results by workspace, memory revision, audience and inspector state. Invalidate immediately on edit, redaction, compaction and scope changes. Never trim shared cached arrays in place. Split expiration scheduling from publishing and skip repeat projections on pure reads. Measure residual cost before adding an index or worker.

### 9. One changing pane still sends the fleet

**Code trace and size model.** [Swift](../app/Sources/Bridge.swift#L220) already coalesces sends and limits WebKit to one outstanding evaluation. Each flush still constructs every workspace, pane, board and Chief detail on the main queue. [The rail](../ui/rail.tsx#L90) scans the fleet and serializes workspace pairs for equality. Its shared clock also invalidates every row once per second during fresh activity. [The desktop](../ui/desktop.tsx#L219) requests [DOM measurements](../ui/bridge.ts#L32) for every snapshot before deduplication.

A synthetic 16-workspace × 4-pane fleet with 240 activity marks changed only one pane’s context percentage and revision. The projected board was unchanged. UTF-8 JSON for the modeled snapshot was about **92,177 bytes** versus **593 bytes** for a replacement pane and base revision, about **155× smaller**. The model omits other chrome and uses JSON as a size proxy. WebKit’s actual transport, CPU and responsiveness need instrumenting.

**Change.** Start with hot pane updates and lazy board detail. Retain a full snapshot on document start, structural change, version mismatch or missed base. Give each UI publication its own sequence because board changes can occur without a host journal increment. Include document generation, layout and incarnation. Preserve unchanged object references in React. Measure geometry after committed layout changes and resize, isolate clocks and timeline hover, and test dragging during rapid changes.

Two related interaction problems merit regression cases. [The rail](../ui/rail.tsx#L121) scrolls to the active row on background status changes, which can pull a user away from another project. [The bridge](../ui/desktop.tsx#L275) records the incoming layout before React commits, while [post](../ui/bridge.ts#L15) reads that global value. An old frame or toolbar split could be labeled as current. This race remains unconfirmed. Stamp actions from the committed view, send the intended active pane, and [validate it before splitting](../app/Sources/Commands.swift#L128).

### 10. Relay pays for full screens before it can send deltas

**Measured with a fake host.** After warming a 100,000-byte screen, 100 one-byte advances produced **200 local RPCs and 10,000,000 screen bytes** through the real [GejuClient](../core/src/relay-client.ts#L71). This counts host-to-Node payload before phone encoding. The fake host models successful polling and omits native throttling. The actual [host](../app/Sources/HostSocket.swift#L329) limits captures to one per 40 ms per pane and [caps the VT tail](../app/Sources/GhosttyNSView.swift#L156) at 128 KiB.

The head probe asks for zero bytes, yet renews a [512 KiB output ring](../app/Shared/Flow.swift#L22) and enables subsequent output copying. [Every mirror update](../core/src/relay-client.ts#L57) also announces a shared workspace change, including changes outside that workspace. [Relay](../relay/src/server.ts#L2017) splits and samples returned screens even on cache hits.

**Change.** Send a single conditional screen request with cursor, geometry and permit state. Use an offset-only check for readers that never consume the byte ring. Scope wakeups to changed shared surfaces. Reuse unchanged classification. Only then consider changed-row transport with full resets on gaps, resize or uncertain rendering. Preserve canonical VT rendering and single-use input authority. Test alternate screens, scrolling, wide characters, reconnect and slow phones.

### 11. Restoring hidden terminals delays the first usable window

**Code trace.** [Startup](../app/Sources/Desktop.swift#L247) calls [mount](../app/Sources/Desktop.swift#L311) before loading the UI or ordering the window front. It walks all tabs, creating [process-backed Ghostty surfaces](../app/Sources/GhosttyNSView.swift#L41) even for hidden restored shells. [The layout limit](../app/Shared/Workspace.swift#L125) permits 64. In a one-visible-tab layout this puts up to 64 attachments on the first-window path.

**Change.** Restore descriptors immediately, attach visible shells first, then prewarm cold hidden shells with a bounded queue or on first access. Keep already running sessions alive. Never advertise a deferred pane as running, and check shell startup side effects before changing defaults. Measure first usable echo, first hidden-tab activation, process count and peak memory.

## What would make Geju competitive

[Rex documents](https://www.superlogical.com/rex/docs/what-is-rex) a server that keeps sessions running across client disconnects, plus program-reported status. [cmux documents](https://github.com/manaflow-ai/cmux#readme) supported agent resume and optional local tmux or Zellij ownership for live reattachment. These are published capabilities. No competitor was timed here.

Geju already puts terminal rendering and input outside the UI and controller restart paths. [Host shutdown](../app/Sources/Desktop.swift#L582) tears down the surfaces. [ResumePoint](../app/Shared/Session.swift#L12) restores an exact conversation reference. A running build, unsaved terminal state and a live remote connection have different recovery needs. Treat [the earlier 85% estimate](RESEARCH.md#L45) as a hypothesis.

**Product decision.** If uninterrupted long-running work through native updates or app crashes is a requirement, prototype opt-in persistent ownership for a visible workspace. Keep one size authority, one input owner, explicit reattachment and fresh permissions. Compare recovery of a build, an interactive TUI and an agent conversation before committing to a separate host. UI hot reload and Node replacement should remain cheap independently. There is no evidence here that a language rewrite would address the measured problems.

### A scorecard for the next builds

These are proposed gates. Run the same recorded workloads on the same Mac, display, font, geometry and power mode, using fixed production builds. Repeat with 1, 4, 20 and 64 panes where supported. Report unsupported configurations separately. Compare default and persistent modes separately. Record p50, p95, p99 and worst stalls, plus CPU, resident memory, energy and bytes per update. Keep labels and raw terminal content out of diagnostic traces.

| Workload | Measure and proposed gate |
| --- | --- |
| Type in one pane while background agents stream and finish | Physical key to displayed echo, plus app-internal timestamps. Target p95 within one display refresh of an isolated Ghostty baseline, with no lost input. |
| Drag dividers, move tabs and switch workspaces under load | Missed frames, wrong targets, resize-to-render delay. Zero wrong-pane actions. Track main-thread stalls over 50 ms. |
| Finish, interrupt, request input, read and resume out of order | Time from accepted evidence to the correct visible signal, false finishes, missing prompts and incorrect acknowledgements. Zero semantic errors on deterministic traces. |
| Leave memory search open and change one background pane | Projection time, bytes, event-loop lag and geometry reads. Zero repeat scans of an unchanged query and zero geometry sweeps on telemetry-only updates. |
| Burst 24–64 commands with Relay enabled | Queue delay, deadline misses, restarts, lost receipts and duplicates. Every operation must have a recoverable outcome. |
| Reload UI, replace Node, disconnect phone, quit or kill native host | Separately record PID continuity, history, selection, callback authority and time to first usable input. Check the [existing 200 ms controller handover target](ENGINEERING_PLAN.md#L109). |

Instrument the boundaries first. Use a correlation ID from native observation through journal, mirror, SQLite, publication, WebKit commit and visible indication. Track input-to-echo separately. Existing [verification notes](V1_VERIFICATION.md#L87) leave real rendering latency open. Treat [the planning claim about controller latency](ARCHITECTURE_AND_ALGORITHMS.md#L380) as unverified under load.

## Reproduction and limits

Run from the project root with the existing macOS toolchain and Node 24. These checks use local synthetic fixtures. No development server, preview server, live agent session, user database or phone is required.

```sh
node --disable-warning=ExperimentalWarning verification/architecture-audit.mjs
bash verification/attention/run.sh
swiftc -swift-version 5 -module-cache-path .build/swift-cache -parse-as-library \
  app/Shared/*.swift verification/AuditLifecycle.swift -o .build/check/audit-lifecycle
.build/check/audit-lifecycle
```

The JavaScript diagnostic reports observations and checks packing parity. It can succeed while displaying the defects. The Swift probe deliberately returns nonzero when its expectations fail. Four controls passed and three checks failed. The existing [attention replay](../verification/attention/run.sh) needed `StatusLine.swift` added to its compile list. Its 6,400 pane states passed and its three advisory checks remain open, including a final worker completion after an earlier read. Two advisory cases overlap the new ordering probe.

The shared Swift suite passed, including 16 lifecycle traces and the 4,088-state protocol search. The following 42 Node tests passed after generating the native trace fixture.

```sh
mkdir -p .build/swift-cache .build/check
swiftc -swift-version 5 -module-cache-path .build/swift-cache -parse-as-library \
  app/Shared/*.swift app/Tests/{Traces,ProtocolExplorer,SharedTests}.swift -o .build/check/audit-shared
.build/check/audit-shared
node --disable-warning=ExperimentalWarning --test --test-reporter=spec \
  core/tests/{control,memory,store}.test.ts verification/{desktop,projection}.test.ts
```

**Scope limits.** This is a source audit with targeted reproductions. Live AppKit, WKWebView, GPU, phone and competitor timings remain unmeasured. The GUI checks most likely to change prioritization are draft switching across workspaces, background scroll jumps, split targeting during a switch and first echo with 63 hidden tabs. No production behavior changed in this audit.
