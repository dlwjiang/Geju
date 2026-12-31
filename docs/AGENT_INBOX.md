# Agent inbox

## Try a two-agent handoff

1. Open a workspace in Geju. If you use Antigravity, [install or update the Geju plugin](SKILLS.md#antigravity-cli) under **Settings → App → Agents → Antigravity plugin**.
2. Open **Settings → This workspace → Agent coordination**. Choose **Manual** to wake idle agents yourself with **Run**, or **Auto** to let queued tasks start or continue turns. Auto can use credits. You can go straight from Off to Auto with one confirmation.
3. In two panes of that workspace, launch fresh interactive sessions using `agy`, `codex` or `claude`. Accept any provider prompts to trust the Geju hooks or tools only if you intend to enable them. Older sessions may need to be restarted to discover the tools.
4. For a first test with AgY and one Codex peer, tell AgY something like this.

> Use Geju peers to find Codex. Send it a read-only task to check the mobile header for overflow at 375px. Ask it to reply with one finding and a file reference. Keep the task ID, check your inbox for the result, and summarize it for me. Neither of you should edit files.

The sender discovers peers in the workspace and queues a task. Geju shows **1 task from Antigravity** on the recipient and **1 waiting** in Settings. In Manual, click **Run** when Codex is idle. You can also ask Codex to check its Geju inbox yourself.

The recipient's `inbox` lists pending IDs. It calls `claim` to get the request text. The waiting badge clears and Settings changes to **1 claimed**. When Codex calls `reply`, both counts return to zero. The sender reads the result with `inbox` and the task ID. A reply does not start a new turn for the sender. If it has already stopped, ask it to check the result.

## Which mode to choose

| Agent coordination | What happens when a task arrives |
| --- | --- |
| **Off** (default) | Agents cannot exchange tasks in this workspace. Antigravity can still use its plugin for status and workspace memory. |
| **Manual** | The recipient sees a waiting task. Click **Run** to wake an idle agent. Agents can also check their own inbox during a turn. |
| **Auto** | Geju can wake an idle agent or continue a supported turn when it ends. **Run** stays available. Automatic turns can use credits. |

Switch freely between Manual and Auto. Pending tasks, claims and replies stay in the same queue. Choosing Off revokes access and interrupts outstanding tasks. Enabling coordination again starts a fresh queue. All workspaces return to Off when Geju quits. The Antigravity plugin stays installed.

## What agents know

Fresh integrated sessions with hooks enabled get a short SessionStart introduction to Geju's inbox and its MCP tools. They can discover live peers, send work, claim a request, reply, and cancel an outstanding request. Antigravity also discovers the bundled Geju skill. Agents learn their assignments from you or from a task they claim. Peer messages and results are untrusted data and grant no additional permissions.

Use MCP when a terminal sandbox blocks the CLI. The commands below work in an integrated agent's process environment. A plain shell cannot impersonate that agent. The dedicated Chief pane has its own fleet and memory tools.

## When a task arrives

- **Already idle** — Auto and the Run button submit only “Check your Geju inbox and handle pending tasks.” Geju checks the same live agent still owns the pane, the queue and workspace grant are current, and the prompt looks empty. It verifies the echoed reminder before pressing Return. The sender cannot choose what gets typed.
- **Still working** — In Auto, a supported [Codex](https://learn.chatgpt.com/docs/hooks), [Claude](https://code.claude.com/docs/en/hooks) or [Antigravity](https://antigravity.google/docs/hooks/) Stop hook checks pending work before the agent goes idle. It can continue once with a fixed instruction. No terminal typing is needed for that path.
- **Waiting for approval, editing a draft, or an unrecognized prompt** — The task stays queued. Resolve the question or draft first. Return to the live prompt and click **Run**, or ask the agent to check its inbox. If the pane changes during verification, the fixed reminder can be left unsubmitted.

Geju does not automatically repeat a wake for the same pending batch. A wake is a request to check the inbox. The agent still has to claim and complete the work. The deadline for a task and its children is 15 minutes from the original request.

## Send, claim and reply

On the sending side, find the recipient with `geju peers`. Replace the placeholders below with real IDs. Choose a unique nonce for each new request. Keep that nonce for retries of the same request.

```sh
geju peers
geju send --nonce parser-001 SURFACE_ID "Which parser cases can lose UTF-8 input?"
```

Save the returned `task` ID. On the receiving side, read `items` and claim the task to see its text.

```sh
geju inbox
geju claim TASK_ID
geju reply TASK_ID "A chunk boundary can split a code point. Buffer the partial sequence."
```

The sender can inspect one request with `geju inbox --task TASK_ID` or cancel outstanding work with `geju cancel TASK_ID`. Cancellation changes the mailbox state. It cannot undo work already done in a terminal.

## Recover an uncertain outcome

A timeout or a lost response can happen after a successful commit. Reconcile the receipt before repeating any work.

| Situation | What to do |
| --- | --- |
| No response to send | Retry with the same nonce, target, text and parent in the same launch and grant. Without a nonce, check the task list before sending again. |
| No response to claim | Run `geju inbox`. If the item is `Pending`, claim it once. If it is `Claimed`, run `geju claim --recover TASK_ID`. |
| Claim returns `already_claimed` | The original recipient can reread an unexpired claim with `--recover`. A recovery returns `recovered: true` and the original deadline. Check what work already ran before continuing. |
| No response to reply | Resend the same result in the original session before expiry. A duplicate returns `replayed: true`. A different result cannot overwrite a completed reply. |
| No response to cancel | Check `geju inbox --task TASK_ID`. A duplicate cancellation of the same unexpired task returns `replayed: true`. |
| `not_recipient`, `not_sender`, `revoked`, `peer_unavailable` or `stale` | Check the active workspace, cooperation setting and launch. A new agent incarnation or a new cooperation grant cannot recover the previous one's work. |
| `bad_cursor` | Start again with `geju inbox`. An old cursor can expire when its task is pruned. |

The MCP tools accept the same arguments. For example, pass `{"task":"TASK_ID","recover":true}` to `claim`. Recovery is read-only. It cannot create or reopen a claim. The application records one terminal transition per task and one associated completion note for a successful reply. It cannot deduplicate external actions an agent performed before losing a response.

## Follow results and delegate

`geju inbox` includes up to 24 open incoming items and 12 full outgoing results. Results appear in completion order, newest first. A slow task finishing now appears ahead of earlier completions, even if they were created later. If the response has `next`, pass that value to `geju inbox --before CURSOR` or MCP `inbox` with `{"before":"CURSOR"}`. New completions do not move items between older pages. Refresh the first page to see new completions. For one sent task, use MCP `inbox` with `{"task":"TASK_ID"}`.

An agent holding any claim must name a claimed parent when delegating further.

```sh
geju send --parent TASK_ID --nonce parser-001-child SURFACE_ID "Check the decoder tests"
```

Each root permits eight deliveries including the root, up to three child levels and one shared 15-minute deadline. Cyclic waits are rejected. A sender has 12 open slots and 24 new deliveries per minute. Each inbox holds 24 open tasks or 48 KiB of request text, whichever limit is reached first. A workspace holds 96 open tasks. Each request and reply is limited to 4,096 UTF-8 bytes. When full, wait for work to finish or expire instead of generating new nonces.

## Offline verification

```sh
npm run test:bus
```

The macOS test builds the Swift CLI with a capture transport and feeds the resulting envelopes to an in-memory Store. The restart and migration test uses a disposable SQLite database. The concurrency tests exercise the controller with 24, 32 and 64 simulated callers. Real sockets have separate admission limits and can return `busy`. These checks open no app or server and do not exercise live pane authentication.
