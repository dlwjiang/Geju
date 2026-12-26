# Developing Geju from Geju

26 December 2026 · [V1 guide](V1.md) · [Attention replays](STRESS_TEST_PLAN.md) · [Agent inbox](AGENT_INBOX.md)

**Use the fixed app for work you need to keep. Use DEV to see changes immediately.** Both windows can open this checkout. Each owns separate terminals, layout, settings, local database, sockets and Relay port. They share the files you edit and your usual shell environment. Avoid running two agents against the same files unless they are coordinating.

## Move one session first

1. From the checkout run `npm start`. It opens **geju** and returns. Press **⌘O** and choose this checkout. Run `geju status` and `echo $$`. Confirm your normal tools are on PATH.
2. Start one small real task with your usual integrated agent, for example `geju run codex`. Ask it to inspect a file, use one tool and report back. Check that the correct pane shows activity. Expect one result when it hands back the turn. Confirm typing, text composition and scrollback feel right with your shell configuration.
3. In a separate pane of **geju**, run `npm run dev`. Leave that command running. If an older **geju DEV** is already running and needs a new host, finish its work before quitting it. Rerun the same command. Existing processes stay in the host that created them.
4. In **geju DEV**, start a disposable shell. Record its PID with `echo $$`. Save and undo a style change, press **⌥⌘R**, then choose **Window → Restart Controller**. Confirm the PID, scrollback and input still work. The fixed window should stay unchanged.
5. Once the real agent check passes, start the next project in **geju**. Let existing cmux jobs finish in place. For collaboration, try the [two-agent round trip](AGENT_INBOX.md) before depending on it. Inbox delivery requires the receiving agent to check for work.

## What survives a save

| Files or action | What happens in DEV |
| --- | --- |
| `ui/workspace.css` | Applies the stylesheet in place. Focus and text selection stay in the same page. |
| React, other UI TypeScript or HTML | WebKit reloads the document. The host keeps terminals, layout and pending tool reviews. Reopen the Memory tab to see a mirrored note or edit. Focus, menus, scroll position and other local component state can reset. |
| `core/src/`, Relay sources or public assets | The supervised Node controller restarts. Shells and hooked agents continue. Chief, inbox and Relay can be briefly unavailable. Refresh the phone after changing its assets. Check uncertain writes before retrying. |
| `protocol/` | UI and controller publish together. Keep the wire format compatible with the running native host. A Swift protocol change needs a rebuild. |
| Swift, native CLI, hook adapters, shell startup, native resources or GhosttyKit | The current native process stays unchanged. Rebuild to run those changes. Use `npm run test:desktop` for a separate native build while DEV remains open. |
| Quit, crash or replace a native host | Its processes and unsaved drafts can be lost. Layout restoration starts new shells. Provider resume depends on the CLI and session ID. |

**Stop only the watcher** with Ctrl+C. Use `npm run watch` to reconnect to an existing, matching DEV build. Run `npm run dev` to build if needed, open and watch. Run `npm run build:stable && npm start` only after finishing work in the fixed app and quitting it. The fixed app stays on the previous build until you choose to update it.

## Recover from a bad edit

- A failed check leaves the last published files active. Fix the reported error and save. The watcher checks runtime sources separately from test files. Run `npm run check` before promoting a build.
- Native edits pause publication. Revert the edits or rebuild DEV when safe. For a compatible UI change while Swift work is unfinished, stop the watcher and use `npm run watch -- --keep-host`. This keeps the installed native behavior and checks the protocol against the installed copy. It cannot verify semantic compatibility.
- A broken WebKit page falls back to native terminal views and then the bundled UI after repeated failures. Fix the edit and save. **Window → Reload Interface** retries the current files manually.
- A controller revision that fails to start rolls back to the last ready code or the bundled code. **Previous controller** in the footer indicates recovery. Reverting to the running revision clears the warning. **Window → Restart Controller** retries the published version. Code rollback leaves the database in place. Keep schema migrations backward-compatible.
- UI and controller files publish through one manifest under `.build/live/<native revision>/`. Native builds stage and sign privately. A failed build leaves the installed copy alone. A full native quit still ends shells.
- Memory drafts stay in the window and restore up to 32 KiB of serialized draft data per workspace. A save interrupted by a reload remains available for explicit retry with the same operation ID. Geju never sends it again automatically.

## When Geju should get your attention

A new result plays the chosen comet once, then glows until read. The default is lime. A question or approval gets a steady amber outline, a failure gets coral, and a manual unread mark gets blue. Reading a question acknowledges the notification and leaves the decision open. Agent bells, generic notifications and worker progress stay quiet.

An ambiguous idle report or anonymous Stop must survive 750 ms without contradictory evidence. A named terminal hook or explicit final idle can settle immediately. A worker participating in the request delays the result. Detached or pre-existing work can continue alongside a new result. Providers that omit turn, parent or worker identity leave room for misclassification. A result means the agent handed back its turn. Geju cannot verify the quality or completeness of its answer.

## Local verification

On 26 December 2026 the shared Swift suite, 105 Node tests, 128 lifecycle orderings and 24 cross-platform checkpoints passed. The macOS test passed twice after the compact layout fix. Both the fixed and isolated DEV bundles passed strict signature and resource checks.

| Last isolated run | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Injected text to observable PTY echo during reload | 25 | 2.20 ms | 3.10 ms |
| WebKit reload to accepted native layout | 25 | 42.37 ms | 63.63 ms |
| Published CSS change to computed style | 20 | 8.76 ms | 9.59 ms |
| Controller restart to ready with temporary SQLite | 20 | 96.76 ms | 109.92 ms |

The reload measurements start after compilation. They exclude editor save latency, type checking, provider traffic and display scanout.

- `npm run check` covers Swift and TypeScript, lifecycle permutations, offline projections, SQLite, inbox behavior, packaging and the watcher. `npm run test:lifecycle` and `npm run test:bus` are focused subsets.
- `npm run test:desktop` builds in `.build/check/desktop/`. The hidden AppKit test uses real Ghostty terminals, WKWebView, SQLite, isolated shell startup and an inert CLI. It exercises drags, narrow layouts, alarms, 25 WebKit reloads with 20 workspace terminals, 20 stylesheet updates, a draft remount, 20 controller restarts, broken publications and recovery.
- `bash scripts/verify-build.sh --test` checks the fixed app and isolated DEV bundle. Omit `--test` to check the installed pair after upgrading DEV.
- The isolated controller uses inherited pipes. These checks leave real provider settings, live sockets, external pairing, long-running load and personal shell plugins to the first-session checks above.
