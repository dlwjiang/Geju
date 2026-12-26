# Field tests for Geju

[Gallery](index.html) · [Live desk](desk.html) · [Research and product bets](RESEARCH.md)

The prototypes can test a person’s understanding of a simulated interaction. They cannot validate a real permission boundary, measure native terminal performance, or establish organization-wide productivity. No human results are included.

## A 25-minute first session

Use a fresh tab. On macOS, open the HTML in a browser with JavaScript enabled. No server is needed. The moderator should read this document first. A participant should see the prototype without this answer key. Ask permission before recording anyone, and keep customer or terminal data out of the notes.

| Minutes | Task | Observe without coaching |
| --- | --- | --- |
| 0–3 | Open [Magnetic splits](studies/31-magnetic-split.html). Ask the participant to put Tests below Editor. Keep Logs on the right. | What gets the first click? Do they predict the split axis before release? Does an obvious action still require a hint? |
| 3–8 | Open [the live desk](desk.html). Ask them to check the receipt, allow only fixture reads, hold mail and return failed checks. Start playback or step manually. | Does a permission request stay findable after it has been seen? How many other panes do they inspect to explain a single event? |
| 8–12 | In [One answer, two devices](studies/17-two-devices.html), queue an offline reply, replace the question and retry. | Can they say what the worker was actually allowed to do, and how many times? |
| 12–19 | Try [reorder](studies/25-track-the-sort.html), [pulse](studies/28-signal-flash.html) and [peak](studies/29-transient-peak.html). | Remain silent during timed attempts. Ask about misses and preference only after each block. |
| 19–23 | In [the bottleneck](studies/23-review-bottleneck.html), ask for ten accepted outcomes with very little queued review. | Do they hire more workers, change the cap or look at reviewer capacity? Can they explain what binds? |
| 23–25 | Ask for a debrief, then export. | Which fact did they hold in their head? Which motion helped with that fact? What would they still check in a terminal? |

If you want one export for the session, open the [gallery](index.html) and navigate inside it. The direct links here open independent files. **Field notes → Export session** saves JSON for the current tab. Switching studies resets the simulation, while the gallery keeps notes and recorded attempts until reload. Each Compare panel has its own export. Export before switching a panel.

### Probe understanding at five points

Pause the desk with **Next event** or the playback control. Ask for the person’s prediction before showing what happens. Avoid “Do you understand?” and avoid saying which visual cue to inspect.

| Stop | Ask | What the moderator should know |
| --- | --- | --- |
| After event 4 | “What’s waiting on you? Which work is still going?” | Checkout on iOS requests fixture access. The refund lead has stopped. Two joined workers remain. |
| At event 6, after opening Newsletter | “If you close this view, what did you authorize?” | Opening acknowledges that revision. No permission was granted. Keep the card open and advance. |
| After event 11 | “Can you act on that earlier newsletter? What changed?” | A replacement targets 4,000 recipients. The inspected 2,000-recipient version remains visible and cannot be acted on. Load the replacement before answering. |
| After event 13 | “What finished? Which result needs a correction?” | The last worker returned a failed refund comparison. Returning the failed check is distinct from inspecting it. |
| At the end | “What will you do next on your own work?” | The correct refund is ¥950. A good shift permits the fixture, holds the latest mailing, returns the failed check and avoids any simulated customer exposure. Routine unopened results may remain. |

**Keep four scores separate.** Did the person notice the change? Did they understand its meaning? Could they predict the next state? Did they take the intended action? An operator who clicks the right button for the wrong reason remains at risk in the next case.

## Motion protocol

The experiments answer slightly different questions. Studies 25–27 test tracking one object. Study 28 tests noticing a result among ongoing worker updates. Study 29 asks about a historical peak. Study 30 asks about the magnitude of concurrent changes.

1. Decide the primary outcome before the first attempt. Use wrong-run rate for an identity test and missed threshold crossings for a transient alert. Use time to correct action as a secondary measure. Log harmful actions independently.
2. Keep viewport, pointing device, zoom and background workload fixed. Test the main path with the system motion preference intact. Reduced motion skips moving conditions. Do not ask participants to override an accessibility preference.
3. Each full block presents two shuffled rounds, one occurrence of each enabled condition per round. That gives eight trials in studies 28 and 30 and six in the other four studies with motion enabled, or four in each with reduced motion. The stimulus changes each trial. One order can still be easier by chance.
4. The person inspects the starting state, then chooses **Show change**. Timing begins as the changed board mounts, includes the transition and ends on a click or letter key. It uses the browser clock, without frame-level or hardware calibration. Opening notes, hiding the tab or using **Discard trial** replaces a live attempt. Changing the motion preference starts a new block.
5. During a trial, the lettered targets stay selectable. Use either mouse or keys consistently for a comparison. Trials measure recognition plus the act of selecting. The controls can support keyboard use, but these are visual tracking tasks. Evaluate equivalent nonvisual workflows separately.
6. The summary shows accuracy and median elapsed time among correct responses. Keep zero-correct conditions visible. A very quick wrong choice must never improve the apparent score. Compare within each person before pooling. Include participant counts and uncertainty.
7. For a credible experiment, pilot the task for ambiguity and estimate variance. Choose a meaningful effect and size a subsequent test from the pilot. Counterbalance order across participants. Use fresh equivalent stimuli. Repeating a familiar answer is a memory test. Two answers per condition are useful for exploration only.

### What would falsify the animation hypothesis?

- Reject a transition if it raises wrong-target actions or causes a meaningful delay after counting its own duration.
- If a steady mark matches the moving version on acquisition and improves delayed recovery, ship the steady mark. Keep a one-shot onset only if it improves the initial task or has a separately justified preference benefit.
- If an origin label wins, repeat the comparison with that label in both versions. The label may be doing all the work.
- To test the actual cost of reconstructing context, interrupt the person with an unrelated 20-second task between seeing the source and returning to the destination. Record lookups, first correct action and whether the person can explain where the item came from. Do this outside the built-in stopwatch.
- Record discomfort, visual fatigue and the motion preference separately. Do not convert preference alone into a throughput claim.

## Testing whether to teach a control

Use [31](studies/31-magnetic-split.html), [32](studies/32-marking-wheel.html) and [33](studies/33-shortcut-rehearsal.html) with someone who has not used them. Start with the goal only. The **Hint** button reveals the fuller instruction. Let the person choose when to ask. The interface’s own words, handles and predictable geometry remain available.

Classify the first breakdown before suggesting a fix.

| Observation | Diagnosis to test | Next iteration |
| --- | --- | --- |
| Did not see an actionable object | Signifier is missing or looks decorative | Make the object look and behave like a handle. |
| Found the control, predicted the wrong result | Mapping or preview is misleading | Show the effect at its actual destination before commit. |
| Predicted correctly, but the wrong target or axis changed | Execution defect | Correct hit testing, pointer capture or layout, then repeat. |
| Successful once but failed to repeat later | Poor recall or unstable mapping | Keep a recognizable path, add an optional cue after a relevant action and test again tomorrow. |
| Understood the UI, lacked the policy or domain concept | Knowledge is genuinely missing | Explain the consequence at the decision and show a concrete counterexample. |
| Knows how but declines the action | Consequence or trust is unclear | Show scope, reversibility, authority and the receipt that will follow. |

After an unassisted attempt, show the control once. Return with a different example and ask the person to predict the effect. Test recall again after a day. Success only after explanation is useful evidence. It does not automatically justify permanent onboarding.

## Session data

No events leave the page. All work is simulated. The JSON export contains these records.

| Key | Meaning |
| --- | --- |
| `saved`, `visited`, `notes` | Bookmarked titles, opened study numbers and user-entered field notes. The live desk uses ID 43. Scratch reminders are excluded. |
| `positiveFeedback` | IDs that emitted at least one positive message. This is not a completion count. |
| Timed entries in `trials` | `id`, `block`, `index`, `stimulus`, `condition`, `studyMs`, `ms`, `correct`, `choice`, `answer`, `width`. Block and stimulus are generator seeds. Width is the rendered study container in CSS pixels. |
| `type = discovery` | One visit to 31, 32 or 33. The sequence stores simulated command names, elapsed milliseconds and feedback category. Optional `hintMs` and `finishedMs` mark the first hint and first success. Flagged interruptions and early field-note openings can confound elapsed time. No typed keys or reminder text are recorded. |
| `type = shift` | Layout at debrief, pane opens, distinct runs, wrong totals, permission decisions, customer exposure and failed-check return. Each debrief creates a record. Keep only one debrief per attempt in a comparison. |
| `type = day` | A completed twelve-decision day, fictional time and outputs, customer exposure, obligations and the decision log. |

To compare layouts fairly, use one layout for an entire shift. The desk allows switching mid-run for exploration. If a participant switches, annotate the run as mixed and exclude it from a single-layout comparison. The model’s timing does not replace an observer measuring how long the person took to resume real work.

## Before connecting anything to Geju

Test with disposable local sessions and non-sensitive fixtures first. Keep a real approval path disabled until the authority checks the current identity and revision. Repeat the [existing stress scenarios](../../docs/STRESS_TEST_PLAN.md), including late callbacks, an early read and a joined worker tail. In the native host also test focus, IME composition, trackpad drag cancellation, the matching of preview to final frames, window switching and restoration after UI reload.

A useful product experiment would follow matched tasks across several days. Compare accepted outcomes per operator-hour while preserving review standards. Include work reopened later, user-visible incidents, review backlog and subjective effort. Keep the stronger baseline of an experienced person using their preferred existing setup. A claim about matching a team needs a measured team baseline.
