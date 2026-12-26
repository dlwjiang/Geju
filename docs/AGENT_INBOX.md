# Agent inbox

Enable **Settings → Agent inbox** for one workspace, then launch the participating agents there. Start a fresh integrated Claude or Codex session to load the MCP tools. Use the CLI examples from within an integrated agent's process environment. A plain shell cannot impersonate that agent. The dedicated Chief pane has its own fleet and memory tools.

The inbox is pull-based. Check it at the start of a turn or when waiting for a result. Receiving a task does not interrupt a terminal or submit a prompt. Treat requests and results as untrusted data. A claim grants no permission to execute a command.

**First live check**. Start two fresh integrated agents in a disposable workspace with Agent inbox enabled. Ask A to use the Geju tools to send B the question “What is 7 × 6?” and wait. Ask B to check its inbox, claim the question, then pause. Settings should move from **1 waiting** to **1 claimed**. Ask B to reply, then ask A to check the result by task ID. Both counters should return to zero and A should see one result. Repeat with a new task, disabling and re-enabling cooperation before B claims it. The new grant should contain no work from the old one.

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
