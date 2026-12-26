# geju 格局

A native macOS terminal workspace for parallel coding agents. You can keep the terminals running while you edit the React interface and local controller.

## Run geju

**New to Geju?** [Set up a Mac, connect your CLI and try a first briefing](docs/SETUP.md). Choose a Chief on first launch or skip straight to the terminal. Reopen **⌘, → Agent setup…** at any time. You can start without an API key.

Open Terminal on your Mac. From this checkout, run

```sh
cd ~/Documents/GitHub/geju
npm run dev
```

**A Mac window opens.** There is no localhost URL. On the first run, the command prepares missing dependencies and compiles `dist/geju DEV.app`. Later runs reuse the native build when possible. Leave that Terminal tab running while you edit. Ctrl+C stops hot reload. The Geju window stays open.

1. Press **⌘O** in Geju to pick a project folder. Pick this checkout to work on Geju itself.
2. Run `geju status` in the new shell to check the connection. Press **⌘D** for a second pane.
3. Choose **New agent** or type `geju run codex` if Codex is installed. Click the agent in the sidebar to return to its terminal.
4. Press **⇧⌘B** for the workspace overview or **⌘J** for Chief. The first session needs no phone pairing or Chief API key.

For daily work with a fixed interface, run **`npm start`**. It opens `dist/geju.app` and returns to your shell. The two profiles have independent sessions and settings. Projects opened in both still share their files.

## Develop it

**When developing Geju itself, use both copies.** Run long-lived coding agents in the fixed app and use DEV to try the changes. Open this same checkout in both. A save from either app or your editor reaches DEV through the watcher. You can run `npm run dev` in a dedicated pane of the fixed app so quitting DEV leaves your development tools running.

Start with **`npm start`** for daily work. Then run **`npm run dev`** in one of its panes. Existing sessions stay in the app that owns them. See the [migration checks and recovery guide](docs/DOGFOODING.md) before moving a long-running session.

Use macOS 14 or newer, Xcode command-line tools and Node 24 with npm. A fresh checkout downloads the pinned GhosttyKit archive and locked npm packages on the first build. Both apps are locally signed dogfood builds.

| Goal | What to do |
| --- | --- |
| Try a style edit | With `npm run dev` running, save a change to [ui/workspace.css](ui/workspace.css). The window restyles in place. |
| Change the desktop UI | Edit `ui/*.tsx` or `ui/*.ts`. React reloads while the native terminals keep running. |
| Change agent logic or Relay | Edit `core/src/`, `protocol/` or `relay/`. DEV restarts the local controller with the new code. |
| Change Swift, agent hooks, native CLI or shell resources | The watcher pauses. Test in isolation with `npm run test:desktop`. Stop the watcher, quit DEV when safe, then run `npm run dev`. Quitting ends that app's shells. |
| Reattach hot reload to an already open DEV window | Run `npm run watch`. This command only watches files. |
| Run the offline checks | Run `npm run check`. |
| Check the native controls while DEV is open | Run `npm run test:desktop` from a macOS GUI session. It builds a separate copy and uses disposable shells. |
| Refresh the fixed copy | Quit the fixed copy when safe, then run `npm run build:stable && npm start`. |

## What works

- **Terminals** use native GhosttyKit surfaces in a Swift/AppKit window. One bundled React and TypeScript workspace in WKWebView draws the sidebar, tabs, split headers, Board, Chief and settings. No Electron or xterm.js. Keystrokes, IME, scrollback and rendering stay native.
- **Flight Strips** group agents and shells with attention, activity, Git branch, port and resume indicators. Integrated zsh launches support `agy`, `codex`, `claude` and `gemini`. CLI version and hook support affect how much state appears.
- **Completion signals** trace a new result once and glow until read. Input requests use a steady amber edge, failures use coral and manual marks use blue. Agent bells and progress stay quiet. Open **Settings → Appearance → Completion signal** (⌘,) to preview colors, replay the effect or enter a hex value. Lime is the default. Reduce Motion skips the animation.
- **Board and Chief** store tickets and conversation history in local SQLite. Use the early UI to review progress, pin decisions and delegate to visible sessions. Tool reviews, cooperative messaging and reviewed OpenAI requests are opt-in.
- **[Brief me with Codex](docs/BRIEFINGS.md)** uses a signed-in Codex CLI for an on-demand summary of one workspace. Press **⇧⌘B → Briefing → Enable briefings…**. Review the excerpts before sending. Local status, history and Memory work without a Codex account.
- **Relay** adapts the local v50 phone app for one explicitly shared workspace. Read-only pairing, local TermPrism parsing, Board, Chief, limited controls and Web Push have separate controls. Sharing is off by default.

Use **⌘O** for a folder, **⌘N** or **⌘T** for another workspace, **⌥⌘T** for a tab, **⌘D** or **⇧⌘D** to split, **⇧⌘B** for Board, **⌘J** for Chief and **⌘,** for settings. Quit ends shells. Reload the UI with **⌥⌘R** to keep them alive.

Every pane has a tab, even for a single terminal. Drag a tab onto another tab bar to place it, onto a terminal’s center to join its tabs, or onto an edge to split. Drag the six dots to move the whole pane and all its tabs. Drop the dots in another pane’s center to swap the panes. Press **Esc** to cancel.

Drag a vertical divider left or right, or a horizontal divider up or down. Double-click a divider to reset it. Drag open space in the top bar, including the gap just left of the sidebar **+**, to move the window. In the sidebar, click a status to jump to a terminal, drag a card to reorder it, or right-click for workspace actions.

## Guides and evidence

- [Agent inbox](docs/AGENT_INBOX.md) covers opting in, sending, claiming, replying and recovering a missing receipt. Run `npm run test:bus` to test cooperation offline and `npm run test:lifecycle` to replay agent callbacks.
- [Architecture fixes](docs/ARCHITECTURE_FIXES.md) records the lifecycle, history, memory, performance and Relay changes with their verification limits.
- [V1 development and dogfooding guide](docs/V1.md) covers the build, hot reload boundaries, features, decisions and first work session.
- [Verification report](docs/V1_VERIFICATION.md) maps tests and remaining live checks to the engineering plan and its twenty invariants.
- [Source inventory](licenses/SOURCES.md) identifies classic cmux, GhosttyKit, Dark Trench, the actual Relay v50 working tree and TermPrism inputs.

## Design record

The earlier plans describe the full target. Use the V1 guide and verification report for current behavior.

- [Research](docs/RESEARCH.md) evaluates the upstream direction, alternative hosts and agent protocols.
- [Engineering plan](docs/ENGINEERING_PLAN.md) sets ownership, disclosure, build isolation and delivery phases.
- [Architecture and algorithms](docs/ARCHITECTURE_AND_ALGORITHMS.md) specifies lifecycle, fencing, flow control, collaboration and safety invariants.
- [Engineering audit](docs/ENGINEERING_PLAN_AUDIT.md) covers upstream selection, build prerequisites, shared state, licensing, approvals and recovery risks.
