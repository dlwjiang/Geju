# Geju architecture review

29–30 December 2026 · Baseline `732f4aa` · Apple M3 Pro · arm64 · Node 24.21.0 · Swift 6.4 in Swift 5 mode

**Keep the native terminal, the WebKit interface and the supervised controller.** The highest-value changes remove repeated work on their boundaries. A slow transcript lookup saved about **80 ms** per call. A 64-pane beacon lookup got **146× faster** and saved just under **1 ms**. For a person using Geju, the first change can matter more.

**The controller now bounds the wait for a database writer.** The follow-up also made a board with 65,536 ended tickets **24.7× faster** in memory. The results are for individual operations. Whole-app performance depends on the workload.

## What changed

### 30 December · Controller follow-up

These measurements compare the 29 December working tree with the follow-up. Times are **median / p95 in milliseconds**, using three runs of the same synthetic controller probe. The ticket fixtures have 64 live panes. The last two ticket tests reopen the entire history to check that the board stays fast even when little can be skipped.

| Operation | Before | After | Median gain |
| --- | ---: | ---: | ---: |
| Apply one snapshot with 65,536 ended tickets | 2.671 / 3.140 | 0.187 / 0.323 | 14.3× |
| Build the board with 65,536 ended tickets | 10.070 / 10.789 | 0.407 / 0.594 | 24.7× |
| Apply one snapshot with 65,536 reopened tickets | 2.877 / 3.307 | 0.192 / 0.324 | 15.0× |
| Build the board with 65,536 reopened tickets | 9.669 / 10.437 | 0.435 / 0.683 | 22.2× |
| Search 64 notes for a common term | 0.125 / 0.218 | 0.083 / 0.206 | 1.5× |
| Search 4,096 notes for a common term | 7.033 / 8.968 | 4.522 / 5.695 | 1.6× |

**Writer contention.** [Controller requests](../core/src/controller.ts) now carry their remaining time through snapshot installation and [writer acquisition](../core/src/database.ts). With an independent writer holding the lock, the median wait fell from 1,578 to 1,314 ms. All three requests returned `busy` within the host’s 1,400 ms reply window. A lock released after 1,090 ms allowed the request to complete. A lock held for 1,450 ms left no note. The connection’s normal 1,500 ms wait is restored before any operation runs. Scheduling, an earlier in-flight refresh and work after admission still affect reply time.

**Tickets.** A [partial index](../core/src/schema.ts) covers live and open work. For a single workspace with more than 128 tickets, the [board](../core/src/store.ts) ranks up to 128 priority rows and 128 recent rows, removing overlap. An old open ticket can still outrank a recent closed one. Chief counts both live and inactive open tickets. A normal status change skips rewriting the session and binding indexes. On temporary SQLite files the board with 65,536 ended tickets took 18.00 → 0.49 ms. A separate two-workspace Chief fixture with 16 old tickets reopened took 17.57 → 0.46 ms in memory.

**Index and write costs.** The index is created once on the next controller startup. A two-workspace database with 65 live panes, 16 older open tickets and 65,520 archived tickets used 12 KiB extra. Opening it took 6.79 ms versus 0.95 ms before the upgrade. With all 65,536 historical tickets reopened, the index used 3.14 MiB and first open took 38.3 ms. The ticket rows, board contents and database version survived an old → new → old → new round trip. In the single-workspace disk test a four-pane board went from 27.4 to 28.7 µs, an inbox request from 17.3 to 18.5 µs, and inserting 100 archived rows from 319 to 346 µs. A four-pane title update improved from 54.5 to 47.5 µs.

**Memory.** [Direct recall](../core/src/memory.ts) reads the fields it needs in one statement. Only matches on the visible page need full result objects and decoded ticket, pane and agent tags. The full scan still counts every match. No additional search data is stored. Printable ASCII within the text limit skips normalization, while other input retains the existing Unicode and control handling.

### 29 December · Original changes

| Path | Before | After the first pass |
| --- | --- | --- |
| Terminal telemetry | Parsed every screen line and walked transcript bytes individually | Reads the last eight nonblank screen lines backwards. Searches raw transcript chunks for candidate records and validates the actual event, payload and UTF-8. Same 2 MiB ceiling |
| Layout and status | Rebuilt arrays of pane and group IDs for each pane. Built a presentation dictionary to get a question | Resolves beacons once per leaf in tab order for full snapshots, fleet status and Mission Control. Shares workspace lookup and the ordered question list |
| Terminal file menu | Retried the same directory walk for every plausible name | Reuses matching filenames within one click if both searches include the same normally skipped directories. Rechecks existence, ranking and case. Incomplete timed walks are discarded |
| Controller refresh | Hashed each live binding twice and queried the ticket again | Uses the live rows already read in the same transaction. Keeps database lookups for misses, inactive sessions and resumption. Preserves manual overrides |
| Memory synthesis | Read and decoded both full children for every partially redacted candidate | Checks pair availability in SQLite and loads the chosen two children. Preserves newest-ready ordering, skipped children, revisions, pinned notes and corruption checks |
| Desktop rendering | An update elsewhere retraversed the visible split tree | Reuses unchanged pane maps, size calculations and React subtrees. A changed visible pane still gets its own cockpit update |
| Request handling | Repeated the lock wait to audit a request that never began. Sampled expiry time before waiting | Shares dispatch for Chief and workspace requests. Checks the clock after acquiring the writer and lease. Logs admitted denials after rollback |

The two passes leave retention limits, provider configuration, relay permissions, terminal input and queue size limits unchanged. They require a new native build for the Swift changes. No running Geju instance was restarted for this review.

## Failure cases reproduced

| Reproduction | Observed failure | Recovery and evidence |
| --- | --- | --- |
| Cancel a turn with a waiting summary in the same workspace | Cancellation removed the completion callback and timer. Nothing drained the queue | [SummaryCoordinator](../app/Sources/SummaryWorker.swift) checks for work on the next main-queue turn, after closing panes are pruned. [Offline worker test](../verification/SummaryQueue.swift) also covers losing both workers and switching summaries off |
| Send a malformed patch counter or omit the questions array | An invalid counter threw. A missing array removed all 16 test pane views during render | [Publication guard](../ui/publication.ts) rejects the packet before render, allowing [Bridge](../app/Sources/Bridge.swift) to request a full snapshot. Subsequent valid patches worked in WebKit |
| Launch cleanup with a differently capitalized system prompt and a redacted note | SQLite selected a workspace that the case-sensitive removal rule would have left alone. A tombstone disappeared and two rows got new sequence numbers | [Cleanup](../core/src/memory.ts) uses the same exact marker for selection and removal. The fixture now records zero changes. Actual legacy matches still follow the existing compaction rules |
| Hold an independent SQLite writer lock through a desktop request | Two synchronous transaction attempts took 3.14 s. The reply deadline passed before either could complete | The first fix took 1.58 s with one attempt. The follow-up took 1.31 s. No note was written and a fresh request succeeded after release. [Store tests](../core/tests/store.test.ts) cover denied, expired and unadmitted requests |

A timeout after a mutation still means the outcome may be unknown. The absence of a reply is never proof that a retry is safe.

## Measurements

This table records the 29 December pass against `732f4aa`. Times are milliseconds per operation, rounded. Each cell shows **median / p95**. The gain uses unrounded medians. These are isolated calls on generated data with warm caches. They exclude provider latency and real terminal drawing.

| Operation | Before | After | Median gain |
| --- | ---: | ---: | ---: |
| Transcript, 1.96 MB, metadata absent | 81.817 / 88.570 | 2.079 / 2.353 | 39.3× |
| Transcript, metadata at the end | 0.069 / 0.119 | 0.062 / 0.084 | 1.1× |
| Transcript, metadata near the beginning | 88.770 / 105.047 | 2.178 / 2.680 | 40.8× |
| File menu, 4,000 entries, three misses | 58.020 / 61.465 | 17.242 / 18.001 | 3.4× |
| File menu, same directory, exact hit | 0.073 / 0.088 | 0.077 / 0.112 | 0.9× |
| Footer hit, 80 rows | 0.164 / 0.219 | 0.032 / 0.055 | 5.2× |
| Footer hit, 240 rows | 0.461 / 0.531 | 0.030 / 0.053 | 15.3× |
| Beacon lookup, one workspace with four groups | 0.0036 / 0.0050 | 0.00057 / 0.00072 | 6.3× |
| Beacon lookup, 16 workspaces with four groups each | 0.395 / 0.429 | 0.0096 / 0.0100 | 41.1× |
| Beacon lookup, one workspace with 64 groups | 0.984 / 1.053 | 0.0067 / 0.0073 | 146.3× |
| Validate and fold one telemetry change, four panes | 0.043 / 0.079 | 0.030 / 0.057 | 1.4× |
| Same change, 64 panes | 0.394 / 0.462 | 0.202 / 0.243 | 2.0× |
| Same change, 64 panes and 8,192 ended tickets | 0.619 / 0.711 | 0.427 / 0.522 | 1.4× |
| Next rollup, 4,096 notes, alternating redactions | 26.567 / 27.308 | 5.347 / 5.540 | 5.0× |
| Next rollup, all 4,096 notes pending | 3.218 / 3.903 | 3.151 / 3.372 | 1.0× |
| Warm board, 64 panes, 4,096 notes, Chinese search and 12 questions | 1.624 / 1.768 | 1.623 / 1.781 | 1.0× |

**Work avoided.** The 64-pane update used zero extra live binding lookups, down from 64. In the alternating-redaction stress case, individual child reads dropped from 8,192 to two alongside one candidate query. SQLite still checks candidate ranges internally. The figures measure calls across the JavaScript boundary.

**Unchanged or slower in the first pass.** Direct recall of 4,096 notes stayed around 6.1 ms until the follow-up. The small four-pane board projection measured 0.127 → 0.156 ms, with p95 rising from 0.149 to 0.235 ms. Small differences vary across runs. The large board stayed flat. Incremental board packing, conditional terminal frames and the activity buffer already existed in the baseline.

### Desktop render check

An isolated WebKit view loaded the compiled UI from disk with 16 visible terminal leaves. Temporary counters recorded function calls. Counts are independent of display refresh rate and do not indicate frame time.

| One patch | Split renders | Cockpit renders | Tree sizing calls |
| --- | ---: | ---: | ---: |
| Different workspace | 31 → 0 | 16 → 0 | 1 → 0 |
| Selected visible pane | 31 → 31 | 16 → 1 | 1 → 0 |

The sidebar reflected the other workspace's title. The current pane updated on a foreground patch. Zooming to a pane, changing its incarnation, restoring the splits and checking rail geometry also passed. The root app still renders, and a foreground change still traverses the splits. Profile this path before adding more memoization.

## Request and data flow

### Architecture decision · Ask for current state once

**Keep the process boundary.** Swift owns the terminals, input permissions and live pane identities. The controller owns durable tickets, messages, memory and delivery receipts. The desktop remains usable during a controller restart. Combining these processes would give a controller failure a much larger effect.

**Simplify the read between them.** The [host](../app/Sources/HostSocket.swift) can return up to 256 entries from a [16,384-entry journal](../app/Shared/Flow.swift). The [mirror](../core/src/link.ts) checks sequence continuity but never applies the entries to its state. Even one valid change triggers another request for a full snapshot. After a missed notification, a [heartbeat](../core/src/controller.ts) can first ask for the revision, then ask for the journal, then request the snapshot.

**Prototype only.** A host that advertises support accepts the last known revision with the snapshot request. It responds with either a matching epoch and unchanged revision, or one full snapshot. A wrong epoch, missing revision or stale snapshot suspends the mirror. Recovery requires an unconditional snapshot. Existing hosts keep the original read path. This experiment is in a separate patch and has no effect on the running protocol.

| Scenario | Current state reads | Prototype state reads | Extra activity pages in both |
| --- | ---: | ---: | ---: |
| Quiet command | 1 | 1 | 0 |
| One changed pane | 2 | 1 | 0 |
| Missed notification caught by heartbeat | 3 | 1 | 0 |
| Burst of 256 changes | 2 | 1 | 0 |
| Missed notification with activity overflow | 3 | 1 | 22 |
| All 11 simulated scenarios | 21 | 11 | 27 |

The model used a 64-pane fake host with the actual controller and SQLite store. All four old/new combinations preserved the same 1,191 activity rows. The new pair used 38 reads including history, down from 48. An old cooperation grant was rejected and retrying a request after a lost reply produced one task. Swift and TypeScript checks passed. The measurement counts requests. It excludes live UI and socket latency. A one-pane change still returned about 26 KiB in this fixture. The quiet heartbeat reply grew from 11 to 45 bytes.

**Safe rollout.** Keep the capability optional. Exercise a live controller reload during continued output, permission revocation, a stalled heartbeat and an activity gap. Verify stable ticket IDs, no missing activity within retention, no duplicate sends, no stale authorization, and normal host responsiveness. Remove the compatibility branch and consider retiring the invalidation ring only after every supported reader has moved. The separate 1,024-event [activity history](../core/src/activity.ts) must stay. Otherwise a turn can begin and finish between reads without leaving a trace.

**A smaller simplification already applied.** The [board](../core/src/store.ts) now chooses workspaces once for approvals, tasks and activity. In Chief, those follow the selected scope. Tickets and chat stay on the requested board. Relay can see only the shared workspace. The [scope regression test](../core/tests/store.test.ts) exercises each audience with Chief on another workspace, on the whole fleet and off.

### Runtime responsibilities

Read each row from left to right. The inventory covers 179 tracked source, style, test and verification files, about 62,800 lines across the app, controller, protocol, desktop, relay and scripts. The review followed the paths below. Vendored binaries, package internals, themes, image assets and design playgrounds were outside the runtime review.

| Path | Owners and flow | Invariant to protect |
| --- | --- | --- |
| Launch and reload | [Revision checks](../scripts/revision.mjs) → [asset monitor](../app/Sources/LiveAssets.swift) → [supervisor](../app/Sources/Supervisor.swift) | Publish compatible immutable revisions. Keep terminals alive on controller failure. Retain rollback and the repeated-failure cutoff |
| Input and observation | [CLI](../app/CLI/main.swift) and hooks → [local framing](../app/Shared/LocalSocket.swift) → [host routes](../app/Sources/HostSocket.swift) → [session](../app/Shared/Session.swift) → [surface state](../app/Shared/Model.swift) | The Swift host owns live terminal identity. Passive telemetry cannot resolve a prompt or settle a worker |
| Native rendering | [Ghostty view](../app/Sources/GhosttyNSView.swift) → [bounded output ring](../app/Shared/Flow.swift) → [desktop tick](../app/Sources/Desktop.swift) | Cursor gaps trigger recovery. The footer optimization still pays for reading the active viewport. Context-menu inference still runs on the UI thread |
| Desktop publication | [Bridge](../app/Sources/Bridge.swift) → [patch acceptance](../ui/publication.ts) → [split tree](../ui/desktop.tsx) → native frame placement | Coalesce for 12 ms, keep one send outstanding and reject stale generations and layouts. Geometry and input authority stay native |
| Controller mirror | [Supervisor](../app/Sources/Supervisor.swift) → [host link and mirror](../core/src/link.ts) → [ticket fold](../core/src/store.ts) | A quiet replay can skip a snapshot. A nonempty replay still fetches a full snapshot. The separate 1,024-entry activity buffer preserves transitions between snapshots |
| Commands and delivery | [Scheduler](../core/src/scheduler.ts) → [controller](../core/src/controller.ts) → [ledger](../core/src/database.ts) → [mailbox](../core/src/mailbox.ts) | Recheck current authority. Cap queued work at 64 overall, eight per caller and 32 KiB per request. Preserve lease checks, receipts, scope and single-delivery rules |
| Board and memory | [Memory tree](../core/src/memory.ts) → [projection](../core/src/store.ts) → [packing](../core/src/packing.ts) → [board UI](../ui/manifold-views.tsx) | Keep workspace and audience boundaries. Trim copies to the 218 KiB budget. Preserve Unicode, redactions, human edits and stale-revision rejection |
| Summaries and briefings | [Turn handling](../app/Sources/ToolDecisions.swift) → [worker pool](../app/Sources/SummaryWorker.swift) → [summary adapter](../core/src/turn-summary.ts). [Briefings](../app/Sources/Briefing.swift) and [provider](../app/Sources/Provider.swift) have separate lifecycles | Two summary workers, latest turn per pane, dependent work waits. Revalidate launch, conversation, ownership and revision before applying output. Preserve consent and revocation |
| Remote screen and input | [Host frames](../app/Shared/RelayScreens.swift) → [relay client](../core/src/relay-client.ts) → [watchers](../relay/src/server.ts) → [phone](../relay/public/app.js) | Keep conditional reads, per-surface coalescing, full recovery on a gap, single-use permits and no automatic resend of uncertain input. Relay stays opt-in |

## Priorities for the next pass

These changes need further evidence from live use or a separate migration design.

| Order | Impact and risk | Next change and acceptance check |
| --- | --- | --- |
| 1. Native menu latency | Visible during slow filesystem access. Medium integration risk | [Path lookup](../app/Shared/PathResolver.swift) still lists directories synchronously. The 30 ms bound is checked between directories. One slow listing can exceed it. Keep exact matches immediate, move suffix inference to cancellable work if live traces confirm stalls, and discard stale results when the pane or selection changes |
| 2. Repeated full snapshots | Potentially high impact during sustained output. High correctness risk | Evaluate the conditional snapshot prototype first. Count full snapshot bytes, replay hits, activity gaps and main-thread viewport reads by pane count. The [existing probe](../verification/architecture-audit.mjs) models 35,719 bytes versus 625 for one change. It does not measure live traffic. Only pursue controller deltas with an exact base and full fallback on gaps, permission changes, reload and layout changes |
| 3. Startup cleanup | Occurs at controller startup. Medium migration risk | Exact matching now prevents spurious compaction. Genuine legacy matches still rebuild a workspace and can renumber notes. Measure affected workspaces on synthetic old stores before considering a migration marker. Test pins, undo state, redactions and a second launch |

### Code organization

The largest maintenance risks sit where one file owns several lifecycles. Size indicates where to look. Split these one behavior at a time, behind tests, without changing the wire format.

- **Phone and relay.** [Phone client](../relay/public/app.js) has 7,773 lines and [relay server](../relay/src/server.ts) has 4,092. Start with reconnect and draft acknowledgement on the client, and watcher scheduling on the server. Preserve cancellation during reconnect, permit consumption, queue limits and late-ack handling. Keep [offline asset packaging](../scripts/watch.mjs) and [service worker](../relay/public/sw.js) revision tests together.
- **Native orchestration.** [Mission Control](../app/Sources/MissionControl.swift) has 1,608 lines. Extract the action catalog and result formatting from AppKit view construction. [Desktop](../app/Sources/Desktop.swift) owns terminal lifecycle, polling and invalidation. Measure those separately before moving timers or changing queue ownership.
- **Controller and UI contracts.** [Memory](../core/src/memory.ts) had 1,156 lines at baseline. Separate read-only search and projection from tree mutations before touching compaction. Keep [wire types](../protocol/types.ts), Swift status, ticket facts and displayed status tied together by [attention traces](../verification/attention/verify.mjs). A result can coexist with background work. A single status enum would lose information.

## Reproduce and verify

Run from the repository root with the existing toolchain. These checks use generated data. The optional file search creates and removes 4,000 empty files in a private temporary directory. The lock probe creates and removes a separate temporary SQLite database. No application server is required.

```sh
npm run check
mkdir -p .build/check .build/swift-cache
swiftc -O -whole-module-optimization -swift-version 5 -parse-as-library \
  -module-cache-path .build/swift-cache app/Shared/*.swift verification/HostPaths.swift \
  -o .build/check/host-paths
.build/check/host-paths
.build/check/host-paths --files
node --disable-warning=ExperimentalWarning verification/controller-paths.mjs --stress --lock
node --disable-warning=ExperimentalWarning verification/architecture-audit.mjs
```

For the original A/B comparison, use a separate source copy at `732f4aa` with the same two new probes. Add `-D GEJU_AUDIT_BASELINE` only when compiling the old Swift sources. [Host probe](../verification/HostPaths.swift) prints microseconds. [Controller probe](../verification/controller-paths.mjs) prints milliseconds. Each uses five warm-ups and 31 timed samples, batching small operations. The existing architecture probe takes 30 samples after four warm-ups. Tables report the median of three runs for each statistic, alternating run order. For the 30 December comparison, both copies ran the expanded controller probe, with the 29 December source snapshot as the baseline. The file-backed checks used separate temporary ledgers, six warm-ups and 31 samples per case, alternating implementations. The lock test is a separate deliberately blocked request. Timings vary with machine load. Test invariants and work counts are more reliable than strict timing gates.

**Verification on this checkout**

- Swift shared tests, compiled CLI, offline summary fixture and native host type check against GhosttyKit passed. The bounded explorer visited 4,088 states and 36,764 transitions.
- TypeScript and all 131 controller and integration tests plus 16 relay tests passed. The attention replay covered 64 sessions over 100 rounds. The screen fixture transferred 21,294 response bytes with headers for 100 localized changes to 100,000-byte grids.
- Independent tests cover all 256 redaction patterns across eight leaves. Temporary comparisons against the baseline matched 2,163 rollup selections, 5,000 terminal footers, 420 generated transcript tails and 648 multi-candidate filesystem lookups.
- The follow-up compared 40,000 text inputs, 2,400 memory queries and 1,500 board projections across desktop and relay against the previous implementation. All values matched, including persisted ticket rows after 19 conversation changes. The [writer test](../core/tests/resilience.test.ts) covers a busy lock while refreshing the mirror, recovery and a repeated nonce.
- The offline WebKit check used an instrumented local bundle. Temporary counters and comparison harnesses are outside the product. No live PTY, external agent, phone connection, provider, personal database or local development server was used.

**Live check after a normal rebuild.** Use a disposable workspace with one active split and one background workspace. While output runs, switch panes, zoom, reopen a tab and open a file menu. Check input latency and stale geometry. A separate device check should cover reconnecting with an unsent draft. These are the outstanding integration checks before claiming an end-to-end improvement.
