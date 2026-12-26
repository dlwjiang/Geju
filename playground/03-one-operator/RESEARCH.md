# One person, many agents

Geju design research · 25 December 2026 · [Open the offline gallery](index.html) · [Play a shift](desk.html) · [Field test protocol](FIELD_TESTS.md)

**Design for the moment the person returns to work.** They should be able to see what changed, why it matters, what authority is needed, and how to resume what they were doing. An operator who has to keep asking agents for updates has acquired another job.

My first product bet is a **stable place for each run, a small queue of unanswered requests and a receipt attached to every consequential claim**. A single motion can connect a change to its place. The place, the evidence and the action should still be there when the person looks back.

These are design recommendations informed by prior work, Geju’s existing state model and 43 local prototypes. No participants have been tested. Numbers labeled as simulations are outputs of the bundled rules. They cannot tell us whether people work faster.

## Try the argument in ten minutes

1. Open [The live desk](desk.html). Keep your own receipt review in progress. Play the shift or step to event six. Inspect the newsletter, leave it open and skip ahead. Watch what happens to the old decision.
2. Finish the job and open the debrief. Repeat with the other layout. Look at the number of panes you opened and whether you had to memorize any names or numbers. Expect a learning effect.
3. Try [Pulse or presence?](studies/28-signal-flash.html) and [The spike that vanished](studies/29-transient-peak.html). A fleeting signal that helps you find a target can be a poor way to carry evidence.
4. In the [gallery](index.html), open **Compare** before bookmarking anything. Keep six workers on both sides of study 23. Change only the open-work cap on the right from 16 to 3. Compare accepted work and backlog.
5. Finish with [A day in twelve decisions](studies/42-one-operator.html). Earlier work changes the cost and availability of later choices. A shared acceptance test can be more valuable than another parallel session.

## What the person is trying to do

A useful starting point is Cooper’s distinction between the goal and the tasks software makes a person perform. The goal here is to ship work the operator can stand behind while still doing work of their own. Opening a log, checking a color or switching terminals is an intermediate cost. [Cooper, Designing for Power](https://www.oreilly.com/library/view/inmates-are-running/0672326140/ch10.html).

I use *ready-to-hand* in a practical design sense. In fluent use, attention can stay on the work the tool makes possible. A breakdown makes the tool itself prominent. That is a philosophical lens. The measurable product question is how often a person must reconstruct the software’s internal model to act. [Stanford Encyclopedia of Philosophy on equipment and availability](https://plato.stanford.edu/entries/heidegger/).

Endsley distinguishes noticing, understanding and anticipating in dynamic environments. Geju has to support a fourth practical step, intervention. A notification can succeed at the first and fail at every later step. [Endsley’s situation-awareness model](https://journals.sagepub.com/doi/abs/10.1518/001872095779049543).

| Operator question | Weak answer | Better object to put under the hand | Test |
| --- | --- | --- | --- |
| What changed while I was out? | 37 unread | A net change since my cursor, with recoveries and source events one level down | [03 · Handover](studies/03-shift-report.html) |
| Is this really finished? | A green row | Which workers still own the turn, the last artifact and its verification outcome | [07 · Worker tail](studies/07-worker-relay.html) |
| Who needs my judgment? | Most recent output | An unanswered request, its precise scope and the consequence of waiting | [13 · Review order](studies/13-decision-desk.html) |
| Why should I believe this? | A confident paragraph | A claim with a receipt and one local way to return a discrepancy | [09 · Evidence](studies/09-proof-stack.html) |
| What would happen if I did this? | An action verb | The destination, affected objects, exceptions and expiry before committing | [14 · Scope](studies/14-scope-gate.html) |
| What was I about to do? | The last window | My next check, the object I left and what changed since | [34 · Bookmark](studies/34-human-bookmark.html) |
| Is the company getting more done? | Agents online | Accepted outcomes, work aging in review, reopened work, incidents and time I spent intervening | [23 · Bottleneck](studies/23-review-bottleneck.html) |

### A concrete interaction

> A newsletter request arrives for 2,000 recipients. You read it while reconciling a one-yen receipt discrepancy. A new request replaces it with 4,000 recipients. The old card stays where your hand left it. It now says “New version” and offers “Load latest version.” The old send action is gone. Your unfinished calculation is still visible. Elsewhere a lead has stopped, but one joined worker is running.

The [live desk](desk.html) makes this sequence playable. The key design decision is **which fact is allowed to change beneath a finger**. Counters can update. The proposed effect under a commit button cannot silently change. A request can become seen and remain unresolved. A later revision can be newly unread. A finished execution can carry a failed check. Each of those distinctions changes the next safe action.

## What looks Lindy and what remains a bet

“Durable” is a claim about a pattern’s history and repeated use. Age alone cannot establish suitability for an agent interface. “Adaptation” identifies a transfer that needs testing. “Open bet” identifies a new combination or product hypothesis. It does not assert that nobody has tried it before.

| Pattern | Grounding | Proposed adaptation | What would make me drop it |
| --- | --- | --- | --- |
| Stable strips, movable marks | Air-traffic controllers used location, marks and shared strips in coordination. [Mackay](https://www.lri.fr/~mackay/pdffiles/TOCHI2000.SaferPaper.pdf) | Keep a run anchored. Add a personal watch mark. Sort an auxiliary queue separately. [01](studies/01-flight-strips.html) | Stable places cause more missed distant requests even with an exception queue. |
| External memory | Cockpit instruments distribute knowledge across people, time and physical arrangements. [Hutchins](https://www.sciencedirect.com/science/article/pii/0364021395900209) | Leave a versioned return card attached to the operator’s next action. [34](studies/34-human-bookmark.html) | The card takes longer to maintain than the work it saves, or leads people to resume stale work. |
| Direct manipulation | Visible objects and small reversible steps have a long history in interactive systems. [Shneiderman](https://www.cl.cam.ac.uk/~pr10/iui/shneiderman83.pdf) | Show a moving tab copy, a retained source slot and the actual destination before release. [31](studies/31-magnetic-split.html) | The ghost or preview covers the destination, or the landing geometry differs from the preview. |
| Grouped alarms | Alertmanager groups related notifications and can inhibit other alerts. [Prometheus](https://prometheus.io/docs/alerting/latest/alertmanager/) | Group by a shared failed prerequisite, show every member and keep unlinked events visible. [06](studies/06-incident-braid.html) | An unrelated customer problem disappears into an incident. |
| Directional menus | Experienced users of marking menus could make a gesture and occasionally return to the visible menu. [Kurtenbach and Buxton](https://billbuxton.com/MMUserLearn.html) | A slow path teaches the same motion as a quick path. Use four stable, reversible actions. [32](studies/32-marking-wheel.html) | Directions change by context, or the first-use and recall costs exceed the savings. |
| Deliberate independent judgment | A study of decision aids found that some interventions reduced overreliance but were less liked. [Buçinca and colleagues](https://arxiv.org/abs/2102.09692) | On a high-impact release, show the user’s criteria before revealing the agent’s preferred plan. [15](studies/15-independent-judgment.html) | The same delay spreads to routine work, or users learn to click through. |
| Application-specific handover | A study of task interruption found faster resumption with time to prepare. [Trafton and colleagues](https://www.sciencedirect.com/science/article/pii/S1071581903000235) | Keep the operator’s note distinct from an agent’s recap. Offer the next check before switching away. [34](studies/34-human-bookmark.html) | Returning users must reconcile two conflicting stories without evidence. |

### Contemporary precedents

Current products already expose much of the raw material. [GitHub’s agent sessions](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents) give cross-repository visibility and access to session logs. [Linear’s assignment model](https://linear.app/docs/assigning-issues) distinguishes delegating the work from keeping ownership. [The Codex app](https://openai.com/index/introducing-the-codex-app/) puts parallel work and isolated changes in one place. [VS Code’s session management](https://code.visualstudio.com/docs/agents/run/sessions/manage-sessions) distinguishes work still waiting for input. These are product precedents. They establish neither usability nor comparative performance.

A particularly relevant recent preprint, [ParallelPilot](https://arxiv.org/abs/2609.33113), reports a 16-person comparison of parallel coding work. Its planning and monitoring tools improved some short-task outcomes, but the authors did not find significant gains in perceived control or ability to redirect work. That gap matters here. A beautiful map of the wrong plan is still the wrong plan. Every proposed signal in Geju should have a path to evidence, correction or safe deferral.

### Six primitives worth taking further

1. **A request that survives reading.** Keep the decision visible without maintaining a fake unread badge. Once read, the symbol can quiet down. The action stays pending until the host acknowledges an answer. [02](studies/02-attention-field.html) and [17](studies/17-two-devices.html).
2. **A receipt that survives a revision.** Keep the exact version someone inspected. A later update invalidates its action and exposes a short difference. A generic “mark all” cannot eat future events. [03](studies/03-shift-report.html) and [the desk](desk.html).
3. **A return address for intent.** Pin “check yen rounding on order 81” alongside a location and revision. Restore the view. Require a fresh decision if the work changed. [34](studies/34-human-bookmark.html).
4. **A visible complement to bulk actions.** If a rule accepts six edits, immediately show the two held back and why. Check each version at commit. A silent skip is a new obligation. [16](studies/16-batch-exceptions.html).
5. **An authority preview with counterexamples.** Show a free external email next to an expensive private test. Price and consequence need independent controls. Challenge a new rule with a case it must reject. [22](studies/22-autonomy-envelope.html) and [36](studies/36-teach-an-exception.html).
6. **An obligation that outlives undo.** Reversing a source change can invalidate a preview. It cannot retrieve a customer’s email. Keep the unresolved repair visible until a person deals with it. [24](studies/24-release-rehearsal.html) and [35](studies/35-selective-undo.html).

These are hypotheses about the smallest useful objects in this product. Prefer adding one where the person already works. A permanent second dashboard introduces a second place to supervise.

## When does motion pay for itself?

**Use movement to answer “where did that go?” Keep a mark to answer “what happened?”** A path may save the mental work of matching two representations across a change. A disappearing alert creates a new obligation to watch at the right instant.

- [Heer and Robertson](https://idl.uw.edu/papers/animated-transitions) found benefits for some animated transformations of statistical charts. [Bederson and Boltman](https://ieeexplore.ieee.org/document/801854) investigated navigating a fixed spatial representation. Both motivate testing continuity when a known object moves. Neither settles the question for a changing fleet of agents.
- In a trend-reading experiment, static representations outperformed animated analysis. People could still find animation engaging. [Robertson and colleagues](https://pubmed.ncbi.nlm.nih.gov/18988980/). An operator may need to compare nonadjacent points long after an event.
- Visual change can escape notice when attention is elsewhere. [Rensink’s change-detection demonstrations](https://www2.psych.ubc.ca/~rensink/flicker/). Treat any signal that disappears before it has been read as a possible missed event.
- When two presentations expose different information, a measured difference cannot be credited entirely to animation. [Tversky, Morrison and Bétrancourt](https://www.tc.columbia.edu/faculty/bt2158/faculty-profile/files/_Morrison_Betrancourt_AnimationCanitfacilitate.pdf). The trade-off between motion and extra information is itself a useful product question.

| Study | Memory the interface might replace | Comparison | Watch for |
| --- | --- | --- | --- |
| [25 · Reorder](studies/25-track-the-sort.html) | Which similar run was mine? | Instant change, glide, original slot numbers | Time from the first change and wrong-run selections |
| [26 · Split](studies/26-split-lineage.html) | Which child belongs to the original pane? | Cut, common-origin trajectories, parent labels | Selecting the right family but wrong child |
| [27 · Dock](studies/27-return-dock.html) | Where can I reopen a collapsed pane? | Cut, contraction, origin numbers | Recovery during motion and after a delay |
| [28 · Pulse](studies/28-signal-flash.html) | Which of several arrivals actually finished? | Symbol, pulse, lime glow, Geju’s comet into the same glow | Correct first choice and capture by irrelevant alerts |
| [29 · Spike](studies/29-transient-peak.html) | Which load crossed the threshold in the past? | Static samples, one playback, peak tick | Events missed when looking away |
| [30 · Concurrent changes](studies/30-parallel-deltas.html) | How large was each increase? | Cut, parallel interpolation, stagger, signed differences | The largest final value winning over the largest change |

The studies deliberately exaggerate differences. The 540 ms glide and 700 ms pulse are experimental stimuli. Study 28 also adapts the two 1.2-second paths in [Geju’s preview](../../ui/completion.tsx), its [timing envelope](../../ui/workspace.css) and the [default lime](../../app/Shared/CompletionColor.swift). Compare that condition with its own steady glow. The physical scale of a real terminal and peripheral viewing still need a separate test. Signed changes, origin tags and peak marks add information. Treat those as competing designs. To isolate motion, hold the start, end, labels, evidence and task constant.

**A useful test for a fancy animation** is whether it wins after charging the full cost of waiting, recovering the wrong context and resuming the previous task. Start the clock before the transition, accept input immediately, and measure a correct next action. Track consequential mistakes separately. A faster wrong approval fails regardless of the average time. A short and pleasant effect may still be worth shipping for orientation or preference. Describe that benefit honestly.

For Geju I would keep the completion mark after the comet ends, use one path from a tab to a real drop destination, and animate the return of a hidden pane only if its handle stays put. I would avoid replaying a pulse on focus, continuously moving completed items to the top, or animating through intermediate progress states that nobody can inspect later. A new event should cancel or replace an obsolete animation. A still equivalent needs the same identity, state and action. See [W3C guidance on interaction-triggered motion](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions).

## What should feel obvious and what deserves teaching?

People recognize some operations because other tools taught them. Treat “intuitive” as a hypothesis about a particular audience. Ask a newcomer to predict the result before letting the interface explain itself. A control can exist and still have no visible cue. [Norman on signifiers](https://jnd.org/signifiers-not-affordances/). A useful preview also depicts the outcome of the proposed action, a form of feedforward explored by [Vermeulen and colleagues](https://jovermeulen.com/Research/FeedforwardCHI2013).

| Symptom | Designer’s first response | Test |
| --- | --- | --- |
| Nobody touches a tab because it looks like a heading | Show the handle, separate it from the close control, add a grab cursor and immediate lift | First attempt without instructions, [31](studies/31-magnetic-split.html) |
| People find the handle but choose the wrong axis | Paint the future footprint using the same geometry that executes the drop | Ask where Tests will land before release. A wrong-axis drop is an implementation defect. |
| The preview works but the source disappears | Leave the old slot in place. Carry a readable miniature with the pointer. Escape restores the original. | Count aborted drags and unexpected moves. Test a single-pointer alternative as well. [W3C on dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements) |
| People need a faster repeat action | Offer a stable visible command first. Teach a shortcut after success. Keep the menu reachable. | [32](studies/32-marking-wheel.html) and [33](studies/33-shortcut-rehearsal.html). Measure unprompted use later. [Hotkey learning research](https://www.dgp.toronto.edu/public_user/ravin/papers/chi2007_learninghotkeys.pdf) |
| People think reading permits a command | Explain the difference at the first consequential request. Keep the status and answer controls independent. | Ask who is waiting after inspection. [14](studies/14-scope-gate.html) and [the desk](desk.html) |
| People overestimate what rollback restores | Name irreversible effects before commit and keep a receipt after it. | Ask which customer effects remain. [24](studies/24-release-rehearsal.html) |
| The system inferred the wrong rule | Expose the rule, a counterexample, the correction and a way to revoke it. | Predict a fresh case. [36](studies/36-teach-an-exception.html) and [human-AI interaction guidelines](https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/) |

An invisible drag handle is a poor candidate for onboarding. An organization’s authority model is a good candidate for teaching. A shortcut is optional learned acceleration. A broken shortcut or axis is a correctness bug. Keeping those four diagnoses distinct avoids shipping a tutorial as a repair for an implementation mistake.

## How one person could direct more work

The strongest claim the evidence supports here is local. A field experiment with 776 professionals at Procter & Gamble found that individuals using AI could match unaided teams on a product-innovation task. [Dell’Acqua and colleagues](https://www.nber.org/papers/w33641). A broader [meta-analysis of human–AI combinations](https://www.nature.com/articles/s41562-024-02024-1) found that results varied by task and comparison baseline. A successful idea-generation task cannot establish that one person can operate a whole company.

The product opportunity is to **reduce repeated coordination per accepted outcome**. A person sets scope once, lets independent specialists produce inspectable artifacts in parallel and sees the narrow set of decisions only they can make. Independent checks, customer trust, judgment under uncertainty and repair remain real work. Automation can make exceptional recovery harder precisely because the human has less routine involvement. [Bainbridge on the ironies of automation](https://www.sciencedirect.com/science/article/pii/0005109883900468).

### The arithmetic of a review bottleneck

In [study 23](studies/23-review-bottleneck.html) each item takes eight minutes to build, then five minutes with the sole reviewer. The first review starts at minute eight. The tenth acceptance is at minute 58. An eleventh would land at minute 63. Even an unlimited supply of workers cannot beat ten accepted items within this hour under these rules.

| Workers | Maximum open | Accepted in 60 min | Peak waiting | Median start to acceptance |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 16 | 6 | 0 | 13 min |
| 2 | 16 | 10 | 4 | 19.5 min |
| 6 | 16 | 10 | 14 | 34 min |
| 6 | 3 | 10 | 2 | 15 min |
| 2 | 3 | 10 | 1 | 15 min |
| 8 | 2 | 8 | 1 | 13 min |

The cap includes building, waiting and reviewing. The last row matters. A cap that is too tight starves the reviewer. These are deterministic model outputs, with identical jobs, no breaks, no rework and unlimited demand. A real product should derive recommendations from observed service rates and job types. The distinction between flow measures follows [the Kanban Guide](https://kanbanguides.org/the-kanban-guide/2025.5/pdf/kanban-guide.v2025.5.en.pdf).

In [study 05](studies/05-notification-budget.html) 12 arrivals cause 12 immediate interruptions. A 45-minute bundle causes one in-block interruption and misses one deadline. Bypassing the bundle for expiring requests produces two interruptions and zero misses. The digest at minute 90 falls outside the focus block. Those assumptions omit reading and decision time. Actual notification research has found benefits from delivery at task boundaries in particular settings. [Iqbal and Bailey](https://experts.illinois.edu/en/publications/effects-of-intelligent-notification-management-on-users-and-their/).

In [study 10](studies/10-critical-path.html), adding help to Copy saves three hours on that task and zero hours on the launch. Adding help to Build brings the launch from 17 hours to 13. The operator needs to see what actually unlocks the goal.

Reproduce these examples from the Geju directory with `node playground/03-one-operator/checks/model.mjs`. Every value above comes from the fixture and its checks. The field tests below are still outstanding.

## What I would try in Geju first

**Keep the terminal as the work surface. Give the sidebar two jobs.** Stable, recognizable locations support return. A small, independently ordered queue exposes unresolved requests and significant exceptions. Selecting an item should reveal enough evidence to act without abandoning the current terminal. Keep the active terminal, selection, scroll position and draft intact. Restore focus deliberately when the inspector closes.

### Use the state that already exists

The [protocol](../../protocol/types.ts), [flight-strip projection](../../ui/strips.ts) and [stress scenarios](../../docs/STRESS_TEST_PLAN.md) already distinguish activity and attention. The following is a proposed presentation contract. It describes how to use those distinctions and identifies extra evidence the product would need.

| Fact | Available starting point | Presentation rule |
| --- | --- | --- |
| Which run | Workspace, surface, incarnation, conversation and turn identity | Anchor a row to its run. A title, folder or screen position can change. |
| Execution | Pane execution, status, stale flag and worker count | Keep live workers visible after a lead returns. Show stale observations as uncertain. A quiet process can still be healthy. |
| Attention | Pane unread and attention revision | Acknowledge only the observed receipt. Keep a new revision unread even if the prior revision was open. |
| Permission | Approval ID, target, incarnation, digest, revision and expiry | Reading never grants access. Before applying, revalidate the precise request at the authority. On mismatch, retire the old action and reveal the change. |
| Outcome | Tickets, results, questions and source references | A returned turn and an accepted deliverable are different milestones. Add explicit verification claims and references where they are missing. |
| Personal intention | Local view state is a suitable first prototype | Keep a private next action with an object and revision. Make sharing explicit. Retire it on completion or manual dismissal. |

The stress plan distinguishes sidebar `done` from a manual Board `Done`. Preserve that distinction in copy. Potential labels include **Result ready**, **Waiting for permission**, **Running · 2 workers** and **Last signal 7m ago**. Use a symbol or text along with color. Clear the glow when its receipt is acknowledged. Keep a failed check discoverable until it is resolved, returned or explicitly deferred.

### Three small experiments in order

1. **A stable sidebar with an answer queue.** Compare the current priority ordering in [strips.ts](../../ui/strips.ts) with stable positions and a compact jump list. Test duplicate titles, long off-screen lists, early reads and an update during inspection. Reuse the existing [completion treatment](../../ui/completion.tsx) and trigger it once per attention revision. The deciding metrics are missed answers, wrong-run openings and time back to the original task.
2. **A read-only inspector with versioned actions.** Start with one existing permission type. Show exactly what would change, why the request is pending, the action’s extent and the originating run. Simulate stale delivery and a second device before enabling any new authority. Measure intent-to-confirmation errors. Never let a recommendation act as authorization.
3. **A place to resume and a limit on interruptions.** Attach a return note to one pane and keep a since-last-look difference. Offer a user-chosen digest for routine receipts. Leave a visible escape for expiring requests. Compare resumption time and the number of log openings needed to reconstruct the next step.

In parallel, treat drag accuracy as a prerequisite. The [pane drag code](../../ui/pane-drag.ts) and [geometry helpers](../../ui/layout.ts) are natural places to compare the preview with the resulting frame. The playground uses simulated HTML panes. Verify pointer capture, window dragging, native terminal focus and split geometry separately on the actual app before drawing conclusions about the host.

**Defer speculative automation until the evidence exists.** A cost-of-delay sorter needs trustworthy deadlines. A causal alert cluster needs actual dependency IDs. Bulk delegation needs enforceable permissions, revision checks and receipts. Aggregate rates need matched definitions of a unit of accepted work. With weak evidence, keep the original records reachable and let the operator make the call.

## A practical definition of leverage

Pick a recurring real outcome such as resolving a customer report with a tested fix and a reviewed reply. Compare one operator using the proposed UI with their current workflow, and with an actual team if a team-level claim is intended. Hold the acceptance rubric, task mix and observation window constant. Credit work only after a reviewer accepts it. Track reopens and incidents in a later window, and include time spent briefing, reading, correcting, waiting and recovering.

The strongest design would let the person leave for an hour, return to fewer decisions than there were events, explain each consequential change and resume their own work without rebuilding the story. That is the point of [the field test protocol](FIELD_TESTS.md).
