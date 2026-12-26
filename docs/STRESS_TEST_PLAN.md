# Geju stress tests for running, read and done

26 December 2026 · [V1 checks](V1_VERIFICATION.md) · [Session model](../app/Shared/Model.swift) · [Event handling](../app/Shared/Session.swift)

**First priority** is catching a false finish, a missed finish or a read applied to the wrong pane. Check the state after each event. Two runs can end at `ready` even though one skipped the only notification.

Run the [offline replay](../verification/attention/run.sh) with `bash verification/attention/run.sh`. It runs the [native callback permutations](../verification/AuditLifecycle.swift) and prints the state after each cross-platform checkpoint. All expectations fail the command on a regression.

For a visual comparison, open [Completion signals](../playground/01-completion-ring/index.html) locally. The simulator lets you finish several agents, read just one result and compare how easily you can spot the others.

## What should change when I read something?

The [sidebar](../ui/strips.ts) tracks activity and unread attention separately. The [Board](../core/src/domain.ts) tracks tickets. The [Relay](../core/src/relay-client.ts) tracks workspace activity and individual alerts. These are the observed results for a fresh, single-agent workspace with no manual Board override.

| Event | Sidebar | Unread panes | Board | Relay |
| --- | --- | ---: | --- | --- |
| Session starts idle | ready | 0 | Review | idle |
| Submit a turn | running | 0 | Live | working |
| Agent requests permission | approve | 1 | Needs You | needs_input |
| Read the request | approve | 0 | Needs You | needs_input |
| Agent resumes after an answer | running | 0 | Live | working |
| Turn finishes in the background | done | 1 | Review | idle |
| Read the result | ready | 0 | Review | idle |

Reading acknowledges the alert you saw. It cannot grant permission. The native strip state `done` can carry a result or an error. Check the separate reason before announcing success. Board `Done` is a manual choice.

Test the **meaning** of an alert in addition to its count.

| Input | Required visible behavior |
| --- | --- |
| Worker stops, agent bells or ordinary notifications while working | Quiet status or dot, no comet, no increase in actionable unread, no Relay completion |
| Anonymous Stop or idle, followed by fresh work within 750 ms | Keep working. A stale timer has no effect on the new turn or a replacement agent. |
| Terminal root evidence with a worker belonging to that request | Wait for the participant to finish. Raise one result when it settles. |
| A detached or pre-existing worker remains while the root answer arrives | Show the result and the worker count together. After read, continue showing the worker. Its eventual exit stays quiet. |
| Explicit error, permission prompt, manual mark | Steady coral, amber and blue respectively. No completion animation. |
| Interrupted or cancelled request | No success animation. Silence by itself cannot settle a request. |

## Three high-value replays

All three failures were reproduced offline before the lifecycle fix. Each is now a required regression check. Live CLI frequency is unknown.

| Order of events | Previous behavior | Required behavior |
| --- | --- | --- |
| Start A → spawn worker → parent stops → read while `swarm×1` → worker stops | The parent raises the only alert. The pane ends at `ready`, with zero Relay alerts. Skipping that read produces `done`. | Raise the completion alert once, when the last participant finishes. Reading during `swarm` cannot consume it early. |
| Begin A at stamp 1 → begin B at 3 → deliver A’s stop stamped 2 without a turn ID | B becomes `done` and the Board moves to Review. Including A’s ID keeps B running. | Known older evidence cannot settle B. Also test a genuine current stop without an ID so B can still finish. |
| Observe idle at 1 → begin at 3 → receive delayed idle at 2 | A mixed stream of hooks and status lines shows a false `done`. Delivering 2 before 3 keeps it running. | Reject the older status update. Repeat with a fresh idle at 4, which should settle the turn. Verify which integrations actually emit both sources. |

## Scale checks run locally

- **Reordered callbacks.** The native probe checks 120 orderings of five callbacks following a root submit, all six completion orders for two workers and their parent, and both delivery orders for a named submit and Stop. A read while workers are active cannot clear the eventual completion.
- **Completion burst.** In 100 rounds, 64 synthetic sessions began work and finished in reverse order. Each received a duplicate stop with the same turn ID, a stale read and a current read. Every round produced 64 unread panes, then zero. Each turn advanced attention once.
- **Same-title sessions.** Across 100 snapshots, eight workspaces each contained two approvals (one read), one swarm, two running agents, two unread completions and one ready agent. Roles rotated. All 6,400 pane states matched the expected sidebar status, SQLite ticket and Relay activity and recipient. All 64 ticket IDs stayed distinct and stable. Each workspace had two blocked panes and three unread panes. The red blocked badge takes precedence over the blue count.

The replay uses the Swift session code, sidebar data functions, in-memory SQLite and Relay projection. It does not measure rendering, network behavior or real CLI hook delivery. Both control cases passed. A newer stop without a turn ID and a fresh idle status each settled the active turn.

The CLI records a monotonic timestamp before it reads a hook or status payload. The host checks the launch, conversation, turn and capture time, using independent clocks for workers, requests and telemetry. An unstamped anonymous Stop cannot settle a turn. An unknown event or malformed identity cannot become an anonymous update. A late model or context sample cannot authorize input. Missing task counts preserve known background work. Capture time orders the start of CLI callbacks only. If a provider launches an old anonymous Stop after a new submit, the host has no provider identity or earlier source timestamp to distinguish it from a genuine current Stop.

## Next stress scenarios

| Test | Action | Pass condition |
| --- | --- | --- |
| Read race | Read alert 7 on a simulated phone, deliver 8 on the Mac, then deliver the read for 7 twice. Repeat with another pane finishing at the same time. | Alert 8 and the other pane remain unread. Check recipient IDs as well as counts. |
| Two questions | Give the parent and two children the same request ID. Read them, answer one, deny another and send an early root stop. | Each response affects only its owner. The outstanding question stays visible and actionable. |
| Rapid restart | Repeat submit → yield → resume → stop → submit with delays of 0, 10, 100 and 1,000 ms. Duplicate and reorder callbacks. | No completion on yield. No old callback can end the new turn. |
| Recovery | Exit during an approval, reuse that pane for another launch, then replay the old stop, read and approval. | The new session keeps its state. Old approvals cannot act. An interrupted task never becomes a successful result. |
| Interaction under load | While one pane streams output, complete several quiet panes, drag a tab, resize both axes and reload the interface with ⌥⌘R. Repeat with a controller restart in an isolated test window. | Same shell PIDs, scrollback, focus and pending prompts. No lost or duplicate input. A cancelled drag leaves the layout unchanged. |
| Sustained load | Compare 1, 8, 32 and 64 synthetic panes for 30 minutes. Repeatedly open, move and close groups, with a slow Relay reader. | Record p50/p95/p99 time to visible status and input echo, peak and resting memory, CPU, missed events and duplicate alerts. Investigate memory that keeps rising after each identical cycle. |

### Quick manual check without an agent

In a disposable DEV workspace, make two shell tabs with ⌥⌘T. Run `sleep 8 && printf '\a'` in each, then switch to another workspace. After both ring, expect two unread panes. Press ⇧⌘U once, reload with ⌥⌘R, then press ⇧⌘U again. Each jump should reach a different shell and clear only its alert, giving **2 → 1 → 1 → 0**. The shell label is `unread`. This checks attention and focus independently of vendor hooks.

For failures, save a short trace with relative times, synthetic workspace and pane IDs, launch generation, turn and worker IDs, event order, attention and read counters, and expected versus observed state. Omit terminal contents, credentials and real conversation IDs.
