# Geju v1 verification

For the 26 December migration decision, updated test results and failure recovery steps, see [Developing Geju from Geju](DOGFOODING.md). The original baseline follows.

25 December 2026 · [Dogfooding guide](V1.md) · [Pre-build audit](ENGINEERING_PLAN_AUDIT.md) · [Target invariants](ARCHITECTURE_AND_ALGORITHMS.md#system-level-safety--liveness-invariants-g01g20)

**Decision**  Start a supervised dogfood session in DEV. Keep a known working terminal available until the first live checks pass. Both local app bundles build and verify. The isolated tests establish a baseline for lifecycle, window, reload and controller behavior. They do not establish full cmux equivalence or production readiness.

## What ran locally

The build machine used arm64 macOS 27.0.1, Xcode 27.1, Apple Swift 6.4 in Swift 5 language mode and Node 24.21.0. The app deployment target is macOS 14. Native tests used an invisible AppKit window, a temporary home, real Ghostty PTYs, synthetic lifecycle data, real WebKit and a temporary SQLite database. The host and phone fixtures started no development or preview server. No real agent, API key, provider request, external pairing or Tailscale configuration was used.

| Check | Evidence |
| --- | --- |
| `npm run check` | TypeScript, Swift shared tests, CLI build, shell syntax, packaged model checksums, host type checking with the pinned SDK and 62 Node tests passed. The 46 project tests and 16 Relay tests had zero failures and zero skips. |
| Memory and Relay | [Memory tests](../core/tests/memory.test.ts) check totals for empty, redacted and capped searches. Stale revisions cannot clear memory or reset a newer summary. Relay receives the selected workspace’s Wake summary. The desktop search query, results, open blocks and recent history stay local. A missing or invalid Relay scope returns an empty board. |
| Launch commands | `npm run dev -- --prepare` and `npm start -- --prepare` verified existing builds and compiled both profiles from a Git archive with no prebuilt app. This used cached GhosttyKit and npm packages offline in a directory containing spaces. Both signatures passed. [Launcher tests](../verification/launch.test.mjs) also exercise first use, repeat use, a native rebuild, a running app, a file reader holding the binary open after quit and a mismatched bundle with inert replacements for the compiler, installer, opener and watcher. GUI launch remains a user check. |
| Swift reference tests | 16 lifecycle traces, 30,000 randomized state events, 5,000 randomized layout operations, 12,000 ring reads, full 64-pane snapshot, unnamed Unix socket pair with peer PID and UID checks, replay and duplicate approval checks. The 139 native projections across the 16 traces agreed with the desktop labels, SQLite ticket reducer, phone status and unread recipient after every step. |
| Shell and resume | Original zsh startup chain, existing functions and aliases, NVM-style PATH, argv quoting, credential removal, stdio MCP tools, separate conversation IDs in the same folder, cold restore without tokens and rejection of ambiguous selectors. |
| Controller | Actual SQLite WAL lease fencing, gap recovery, at-most-once task claim, stale enrichment rejection, ticket history, explicit status overrides, duplicate requests, deadlines and all directed graphs on four vertices for wait-cycle detection. |
| Native interactions | [AppKit and WebKit tests](../app/Tests/Interactions.swift) used ⌘N and ⌘T menu events, verified focused PTYs and hit-tested title bars with both sidebar states. A real WebKit drag changed only the intended native frame dimension, first by 55 points in width and then by 45 points in height. The positions survived a UI reload. A 53-point sidebar drag crossed into compact mode and back while held without changing the focused terminal or saved split ratios. Workspace reorder, history, direct session jumps, inline rename and sidebar resizing passed. |
| Pane moves | [Native gestures](../app/Tests/Interactions.swift) exercise single-tab focus, insertion, merging, all four edges, group swaps, and cancellation with Escape, outside the window and on a blocked edge. Eight resize cycles between 840 and 900 points verify that a selected tab with a long title still receives the drag. A mid-drag WebKit reload clears the preview and ignores the old mouse release. The PTYs, terminal text, focus and tab order survive. [Layout tests](../app/Tests/SharedTests.swift) cover 3,000 seeded attempts, checking identity, active tabs, names, directories, resume links and serialization. |
| Sidebar | A [synthetic fixture](../app/Tests/FlightStrips.fixture.js) renders five workspaces with 28 sessions. At 448 points wide the first six-session card measures roughly 183 points tall. The check covers one-line rows, focus, title cleanup, elapsed time and port filtering. [Offline tests](../verification/desktop.test.ts) also exercise nested layout constraints and the sidebar model. |
| Native integration | Real macOS PTYs, layout and selection of panes, marked text, native input during reload, WebKit termination callback recovery, one-use tool reviews through a remount, local preemption, restart, child exit and stale-generation rejection. Twenty synthetic agent identities across 17 workspaces were checked by switching the selected Board. A separate Ghostty zsh launch invoked a disposable stand-in CLI after the first valid frame. |
| Relay | Tested the real HTTP handler without listening, one-use pairing, origin checks, read-only denials, scoped drafts and approvals, stream recovery, login clearing, deltas, no blind retry, and the bundled TermPrism model running locally. An offline 390 × 844 WKWebView rendered the roster, Board, Chief, review arguments and terminal text. Permission changes disabled input. Locking cleared terminal content. |
| `npm run build` and `npm run build:stable` | Both optimized bundles passed deep, strict ad-hoc signature verification. Each was about 40 MiB on disk. The fixed build has no DEV checkout key. The DEV UI and controller revision markers were unchanged by packaging the fixed build. |

### Timing sample

One successful run of `npm run test:desktop` on this Mac with the interaction regressions included. These are wall-clock observations from the harness, including its polling interval. The app bundles are optimized. The fixture host is a separately compiled test executable.

| Measurement | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Injected PTY text to screen text observable during a UI reload | 25 | 2.09 ms | 3.35 ms |
| UI reload request to accepted layout with 20 PTYs | 25 | 37.79 ms | 40.38 ms |
| Atomic CSS revision change to computed style in WebKit | 20 | 6.18 ms | 7.35 ms |
| Supervised warm restart to first SQLite-backed Board | 20 | 83.19 ms | 98.74 ms |

The first native pane and accepted layout took 230 ms from the test's UI load call. The separate four-pane reload took 25 ms. The twenty-terminal run checked foreground process identities and all twenty initial echoes. Echo timings use injected text and a synchronous text read. They exclude the physical keyboard, display presentation and human perception. Reload polling can add about 10 ms. The CSS sample starts with prepared assets and excludes editor saves, watcher debounce and compilation. The child uses inherited pipes in the test. The shipping controller uses the host’s private Unix socket for requests. This sample falls inside the proposed 200 ms controller target for the fixture. The live workload and a comparison with classic cmux remain open.

### Interaction regression

The initial fixture called split commands directly, only split the newest right-hand child and tested window size changes. That missed a CSS dependency on the first child's own ratio, a missing ⌘N binding and a hard-coded drag area above the sidebar. The old build received a 55-point drag and left the first pane at 499 points wide. The regression now splits the first child, tests native hit targets, sends mouse events through WKWebView and checks Ghostty frames before and after mouse-up. A second regression reproduced a 448-point sidebar hot-loaded over a native host that still used the old 268-point width. The fixture now checks the legacy button alignment and samples the rebuilt native hit region up to the left edge of the sidebar plus. The invisible test does not physically move an onscreen window.

### Reproduce

Run these in a macOS GUI session. The desktop test uses a signed copy in `.build/check/desktop` and its own assets. It can run alongside an active DEV app without replacing the bundle or changing the watcher markers. Local WebKit screenshots under `.build/screens` include `flight-strips.png`, `single-tab-panes.png` and `moved-tabs.png`. They omit the native traffic lights and terminal views.

```sh
npm run check
npm run test:desktop
```

To check the normal distribution bundles separately, quit the affected apps when safe to end their shells, then run `npm run build`, `npm run build:stable` and `bash scripts/verify-build.sh`.

The native smoke test uses [NativeSmoke.swift](../app/Tests/NativeSmoke.swift), [FixtureChannel.swift](../app/Tests/FixtureChannel.swift), [the test-only pipe client](../verification/pipe-client.mjs) and [a phone fixture](../verification/phone-fixture.mjs). The phone fixture disables networking, supplies synthetic state and schedules the DOM commit callback with a timer because the invisible window has no reliable display clock. It does not exercise iOS Safari’s frame scheduler or service worker lifecycle.

## Comparison with the plans

| Plan milestone | V1 implementation | Outstanding evidence or change |
| --- | --- | --- |
| 0A · Base and packaging | Selected source at `12023d89f` with the pinned GhosttyKit. Imported terminal support and implemented the AppKit host directly. Local profile IDs, resources, CLI signatures and DEV asset isolation checked. | No full upstream Xcode project, updater, BUSL services, DiffSidecar or cloud toolchain. Simultaneous operation with installed cmux, first-launch network observations and distribution review remain open. |
| 0B · Native and React prototype | One WKWebView, native terminal views, generation and layout validation, Swift reducer, shared traces, TypeScript protocol and fake host. Four- and twenty-session functional tests passed. | Manual hardware, accessibility, memory and frame pacing comparisons remain open. The target schema and formal model suite are broader than the runtime validators and bounded searches here. |
| 1 · Dark Trench parity | The native queue replays all 16 adapted case sequences. Local shell/agent binding, foreground checks, targeted port discovery, worker tracking, per-pane attention and exact resume are present. | Legacy-only depth bookkeeping is omitted. These synthetic events test host behavior, not delivery by each installed CLI. The real service port badge, abrupt exits and background workers need live checks. |
| 2 · Host and phone | Geju protocol version 1, a bounded invalidation journal, on-demand binary reads and consistent snapshots. Relay v50 is integrated against that host interface. | The specification’s complete streaming v2 wire format is deferred. Live socket peer checks, slow consumers, Tailscale, iOS reconnect and push still need a real session. |
| 3 · Collaboration | SQLite leases and receipts, bounded inboxes, fair scheduling, claim/reply/cancel and manual approval gates. | Cooperative pull is the default supported mechanism once enabled. No autonomous PTY submission, general ACP adapter or distributed capability infrastructure. |
| 4 · Board and Chief | Deterministic tickets, human overrides, local chat, mediated delivery, optional reviewed OpenAI context and bound CLI decisions. | UI is provisional. Provider response fixtures and disclosure tests ran locally. No live BYOK call or general background enrichment. |
| 5 · Extensions | Deferred by design. | ACP, multi-principal sharing, detached survival and broader provider support need their own evidence and decisions. |

### Bounded interleaving search

[ProtocolExplorer.swift](../app/Tests/ProtocolExplorer.swift) runs a breadth-first search against the production Swift draft gate and tool review. Two independent fixtures start with a pending draft and a waiting tool, respectively. One-way changes include human typing, replacement of the process, foreground loss, expiry, controller swap, output, revocation of tool-review policy and a nonempty prompt. Decisions and delivery can arrive in either order or repeat. An acknowledgement may be lost after application.

The search explored **4,088 distinct abstract states and 36,764 transitions**. An independent eligibility rule checked the outcome at every edge. A consumed draft could never dispatch again, including after a lost acknowledgement. A decision could never be replaced. A controller restart by itself left an eligible native tool request pending, while invalidating the old draft. The search merges equivalent event masks and outcomes. It does not model real network timing, unlimited reissues or multiple simultaneous hooks. Separate native integration tests cover controller authentication.

### Invariant coverage

“Exercised” means the listed code path or property has an executable check. It is not a proof for all event interleavings. “Partial” identifies a narrower contract or missing integration check. The high-risk autonomous paths are disabled.

| ID | Coverage | Implementation and evidence |
| --- | --- | --- |
| G01 | Exercised | Controller process, epoch, generation and token must match. The supervisor and SQLite lease reject stale writers. The test replays an old request after restart. |
| G02 | Exercised | Launch tokens and pane incarnations scope hooks, decisions and phone operations. Resuming starts fresh. Synthetic cross-workspace selection and stale launch inputs fail. |
| G03 | Restricted | No autonomous terminal submission. The host checks foreground group, recent evidence, human inactivity and matching input/output positions. Text requires a verified empty primary prompt. |
| G04 | Exercised | A native draft nonce is consumed once. Reusing a phone permit fails. An intervening state change requires a new snapshot. |
| G05 | Partial | Native input, focus, marked text and paste revoke pending authority before dispatch. Real IME switch, accessibility input and composition across displays remain manual. |
| G06 | Exercised | Bound delivery and tool decisions verify the digest, target, revision, policy and expiry. Tests cover 80 competing delivery decisions and 100 duplicate native decisions. An actual Mac and phone race is pending. |
| G07 | Exercised | A failed acknowledgement leaves delivery uncertain. Tests check timeouts, disconnects, newer draft edits and no automatic second send. |
| G08 | Partial | Shell echo during WebKit reload, simulated content-process termination callback and actual Node exit are covered. Full rendering latency, real WebKit process death and macOS window transitions still need observation. |
| G09 | Exercised | 512 KiB per watched ring, released after ten seconds without renewal. A 256 KiB JSON ceiling, 64 KiB stream reads, 128 KiB binary ceiling, bounded queues and inbox limits are exercised. No long-duration RSS guarantee. |
| G10 | Exercised | The host keeps 16,384 compact invalidations. The mirror suspends writes during refresh, rejects malformed selections and obtains a new snapshot on gaps. Missed terminal bytes require a fresh grid. |
| G11 | Partial | The host suppresses recently seen event IDs, closed turns and retired launches. Receipts and unique nonces suppress duplicate store operations. Vendors without stable event IDs prevent a universal replay guarantee. |
| G12 | Partial | Only six scoped mailbox operations are exposed. Workspace policy and active incarnation are checked. Task content is marked untrusted. No generalized capability lattice or transitive information-flow proof. |
| G13 | Partial | Task budgets, depth, parent linkage and expiry are transactional. Persisted deadlines use wall-clock time. Monotonic timing is used for native review and input gates. Clock jumps need further work. |
| G14 | Exercised | Cycle detection is compared against exhaustive reachability on every four-vertex directed graph. Integration tests also reject reciprocal waits. |
| G15 | Exercised | Outdated or duplicate provider summaries cannot overwrite newer revisions or explicit human decisions. |
| G16 | Restricted | Only an explicit reviewed action can start provider work. Derived ticket or reply updates cannot request another model turn. |
| G17 | Restricted | No unattended Chief launches. New agent and manual resume wait for the pane to be mounted and measured. The real zsh launch test checks the display barrier. |
| G18 | Partial | The host revokes on reclaim or close. Bound tasks reconcile to Interrupted in the controller. While the controller is down the terminal remains usable and durable task state catches up on recovery. |
| G19 | Partial | Local-only refusal, redaction examples, mocked Responses JSON and revision checks pass. Optional external requests require a native prompt and local audit receipt. No live Keychain, packet capture or provider exercise. |
| G20 | Partial | Bundle, CLI signature, asset source, storage, socket, cookie name, port and Keychain namespaces differ. Shared project files, user shell history and vendor configuration remain user-owned. Run all three apps side by side to finish this check. |

Task expiry uses the next deadline from SQLite and reconciliation after restart. Delivery liveness under a permanently failed controller, a full disk, a system clock change or a prolonged suspend remains unproved. Full BFS over the combined system, TLA+ verification and sustained slow-reader tests are follow-up work.

## First live checks

Use a disposable project and harmless prompts. These steps intentionally require an actual user session. Stop before granting a permission you do not want to test.

1. **Start with local terminals.** Open DEV alongside cmux and the fixed copy. In each Geju shell run `geju status` and `printf '%s\n' "$GEJU_SOCK"`. Expect distinct paths, the correct surface and a ready controller. Avoid sharing the contents of launch or shell credential variables. Check your usual shell configuration, one existing listening service’s port, and a linked Git worktree branch.
2. **Check real input.** Drag the empty space immediately left of the sidebar plus, repeat in the main title bar with the sidebar hidden and confirm that the window follows the pointer. Drag a tab onto another pane’s edge and swap the panes using the six-dot grip. Confirm that the highlight appears over the terminal and that typing reaches the moved session. Compose Chinese text with the system IME, select and copy a multiline string, paste into a safe text field, drag a file, move the window between displays and run VoiceOver across the sidebar and terminal. Resize splits and try shortcuts with a web text field focused. Look for duplicate input, wrong-pane actions, clipped views or lost focus.
3. **Try each installed CLI.** Use a simple question, a tool that requests permission, a local denial, a background worker and a normal exit. Check the correct strip, pending badge and ticket. Reopen DEV after a safe quit. Confirm it shows a fresh shell and offers only the correct saved conversation. An old prompt must never be sent. Record missed events per CLI version.
4. **Edit during work.** Keep `npm run dev` running, or attach `npm run watch` to a DEV window opened directly. Save and undo CSS, TSX and controller edits separately. Confirm the original shell PID, scrollback and unfinished Chief draft. Test a deliberate local TypeScript error and undo it. The watcher should leave the previous checked build in use. Keep the fixed build and original cmux session open during the check.
5. **Pair read only first.** Share a non-sensitive workspace using an existing private route. Try a second use of the link, confirm terminal controls are disabled, switch between Classic and Prism and sleep and wake the phone. Stop sharing and verify access is gone. If enabling controls, re-pair and test one scoped action with a harmless target. A simultaneous local answer must prevent a second decision. Web Push needs a separate opt-in and device test.
6. **Optional model check.** Keep local-only enabled while checking deterministic tickets and Chief. Only if you choose to use a key, allow reviewed requests, inspect one small preview and cancel. A paid request is optional. Review the exact text and verify there is no automatic follow-up. Return to local-only afterward.

Keep any reproduction free of tokens, private commands and terminal text. Record the app profile, CLI version, workspace and pane labels, foreground change, visible status before and after, and the shortest sequence that reproduced the issue.

## Test entry points

- [Completion stress plan](STRESS_TEST_PLAN.md), [offline replay](../verification/attention/run.sh) and [visual playground](../playground/README.md)
- [Swift properties](../app/Tests/SharedTests.swift), [shared trace interpreter](../app/Tests/Traces.swift) and [16 fixtures](../protocol/fixtures/turns.jsonl)
- [Controller and transport tests](../core/tests/control.test.ts), [SQLite and messaging](../core/tests/store.test.ts) and [offline gateway](../core/tests/gateway.test.ts)
- [Shell and CLI tests](../verification/shell.test.ts), [asset publication](../verification/assets.test.mjs), [cross-language projections](../verification/projection.test.ts) and [phone recovery](../relay/tests/pwa-recovery.test.ts)
- [Bundle validation](../scripts/verify-build.sh) and [agent and UI integration](../scripts/native-smoke.sh)
