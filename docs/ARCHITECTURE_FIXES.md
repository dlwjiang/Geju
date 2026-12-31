# Architecture fixes and verification

26 December 2026 · [Original audit](ARCHITECTURE_AUDIT.md) · [Lifecycle stress cases](STRESS_TEST_PLAN.md) · [Agent inbox walkthrough](AGENT_INBOX.md)

See the [29 December architecture review](ARCHITECTURE_REVIEW_2026-12-29.md) for the next round of failure reproductions, performance measurements and remaining risks.

## What changed for agents

A parent can finish while its children are still running. Geju keeps it in `swarm` and raises the completion alert when the last known worker finishes. Reading the parent early cannot consume that later result. Acknowledging an alert clears only the attention you saw. It grants no permissions and makes no assertion about whether the task succeeded.

[Session](../app/Shared/Session.swift) and [SurfaceState](../app/Shared/Model.swift) now order root transitions, individual child events, permissions and passive telemetry independently. Named turns and duplicate event IDs take priority over anonymous guesses. A terminal hook for a named turn with outstanding background tasks can settle on a later matching idle report with zero tasks. A missing count preserves the last known count. A model update alone cannot mark a pane ready for input. Chief checks live ownership, worker state, prompt contents and recent human input before pasting. A staged draft that cannot be pasted stays available until dismissed, invalidated or expired. A full queue rejects new drafts.

**Provider changes.** Settings → Agent tracking appears for an active launch with unrecognized callback types, invalid identity fields or unfamiliar status names. The counter records no callback contents. It cannot detect a provider that stops invoking hooks entirely. A provider that launches a genuinely old Stop after the next submit, with no turn ID or earlier timestamp, leaves no way to establish its original order. Verify the pane if the signal is suspect. When supporting a new format, add a minimal synthetic callback to [the replay](../verification/AuditLifecycle.swift), test both arrival orders and duplicate delivery, then update the field filter and reducer together.

**Collaboration.** The [inbox](AGENT_INBOX.md) is opt-in per workspace and pull-based. It does not wake an agent or type into a terminal. Settings shows waiting and claimed counts for the current grant. A sender can retry with the same nonce, page results in completion order, or query one task. The original recipient can recover a lost claim with `geju claim --recover TASK_ID`. Recovery does not change the deadline. Normal double claims fail. Duplicate replies and cancellations return the existing outcome. Mailbox guarantees stop at the task boundary. Inspect any external work before repeating it.

## Other audit findings

| Area | Implemented behavior |
| --- | --- |
| Memory writes and retention | Desktop notes and edits use a 280-code-point NFC limit. Drafts follow their workspace and clear on a matching receipt. The native window keeps an in-memory copy across WebKit reloads. An uncertain write can be retried with its original nonce. Quitting the app discards unsaved drafts. |
| Pruning | The native prompt names the workspace and counts the affected entries. Maintenance can restore the most recent live-entry prune, including pinned summaries. The single recovery point stays in controller memory until the next memory change in that workspace, another prune or a controller restart. Restore advances revisions. Redactions, reset and tombstone-only compaction have no undo. |
| Chief scope | Fleet counts are separate from the bounded lists of approvals and tasks. Selecting a project requests that project's inbox, activity and memory. Stale responses cannot replace another scope. |
| History | A 1,024-event host buffer carries transitions between snapshots. The controller commits events and replay position together. History uses host lifetime, workspace, pane and incarnation to distinguish closed sessions. It keeps up to 2,048 entries per workspace or 14 days, with periodic cleanup. Older pages use a timestamp and row ID. Gaps and trimmed views indicate partial history. |
| Controller progress | Each queued command waits for a fresh snapshot. Later invalidations share the next read. The controller checks the deadline before work and after acquiring the write lock. A lost receipt can still mean a write committed. The controller has a separate socket and reserved request capacity for replies. The CLI retries launch and hook requests only on explicit busy refusals. |
| Projection and UI | Board packing subtracts the encoded size of removed rows and verifies a hard byte limit. Memory views are cached by revision, inspector state and audience. Terminal mode sends changed pane rows when the document, layout and previous publication match. Other cases get a full refresh. |
| Relay | The controller negotiates conditional reads with the host. Small localized changes can use a binary splice. A missing base, changed geometry or large redraw can require a full frame. Old hosts keep the original path. |
| Restore | Hidden restored shells attach on first reveal. Switching away leaves running terminals alive. Quitting the native app still ends its shells. |

## Offline results

`npm run check` passed the TypeScript check, Swift host typecheck, shared Swift suite, CLI and UI fixtures, 89 core and verification tests and 16 Relay tests. The gateway tests send synthetic requests directly to the handler. No listener, live window, agent account or user database was needed.

- `npm run test:lifecycle` exercises 128 callback orders, 24 required attention checks and 6,400 pane states across the sidebar, SQLite and Relay. The shared suite also ran 30,000 randomized transitions.
- `npm run test:bus` exercises the actual Swift CLI and MCP envelopes against a capture transport, SQLite migration and restart, dropped replies, grant rotation, limits and 24, 32 and 64 concurrent in-process callers. Native socket admission is separately bounded. The concurrency tests do not promise 64 simultaneous socket connections.
- `node --disable-warning=ExperimentalWarning verification/architecture-audit.mjs` checks scope, short turns, quiet history, claim recovery, pruning and byte parity. Its legacy Relay row is the comparison path. The [Swift screen fixture](../verification/relay-screens.test.mjs) measures the new wire format.

One run on an Apple M3 Pro with Node 24.21.0, compared with the [recorded baseline](ARCHITECTURE_AUDIT.md). Projection timings use 30 warmed samples with in-memory SQLite. The loaded case has 64 panes, 4,096 Chinese notes, an active search and twelve Chief questions.

| Measurement | Baseline | After |
| --- | ---: | ---: |
| Loaded board projection median | 98.79 ms | 1.52 ms |
| Loaded board projection p95 | 163.76 ms | 1.57 ms |
| Whole-board encodes during packing | 133 | 2 |
| Bytes serialized by those encodes | 32,673,909 | 491,615 |
| Write latency with 40 simulated refreshes of about 40 ms each | 1.72 s | 43.83 ms |
| Host screen reads for 100 localized one-byte changes | 200 RPCs, 10,000,000 payload bytes | 100 RPCs, 21,294 response bytes including headers |

The terminal JSON model estimates 625 bytes for one pane update versus 35,719 for the equivalent full snapshot. Real WebKit traffic, typing latency, rendering, startup time and comparisons with other apps remain unmeasured.

## Live checks still needed

After saving work, stop the watcher, quit **DEV** and run `npm run dev` again to pick up the native changes. Use disposable sessions.

1. Run the two-agent [inbox walkthrough](AGENT_INBOX.md). Check that a revoked task stays inaccessible after re-enabling cooperation.
2. Start a parent with a background worker. Read the pane before the worker exits, switch away and check for one new alert on completion. Verify that an unrelated read leaves it intact.
3. In Chief, switch between two workspaces with similarly named agents. Check that an unsaved note, pending approval and timeline all follow the right workspace. Try pruning and restoring only on synthetic notes.
4. Check first input after restoring hidden tabs, continuous typing while other panes stream, and scrolling during background updates. On a paired phone, test a resize and reconnect during output. Check the active screen and pending permissions before interacting.
