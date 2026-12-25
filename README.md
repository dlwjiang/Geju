# geju 格局

A native macOS terminal workspace for parallel coding agents. You can keep the terminals running while you edit the React interface and local controller.

## Run geju

Open Terminal on your Mac. From this checkout, run

```sh
cd ~/Documents/GitHub/geju
npm run dev
```

**A Mac window opens.** There is no localhost URL. On the first run, the command prepares missing dependencies and compiles `dist/geju DEV.app`. Later runs reuse the native build when possible. Leave that Terminal tab running while you edit. Ctrl+C stops hot reload. The Geju window stays open.

1. Press **⌘O** in Geju to pick a project folder. Pick this checkout to work on Geju itself.
2. Run `geju status` in the new shell to check the connection. Press **⌘D** for a second pane.
3. Choose **New agent** or type `geju run codex` if Codex is installed. Click the agent in the sidebar to return to its terminal.
4. Press **⇧⌘B** for the ticket board or **⌘J** for Chief. The first session needs no phone pairing or Chief API key.

For daily work with a fixed interface, run **`npm start`**. It opens `dist/geju.app` and returns to your shell. The two profiles have independent sessions and settings. Projects opened in both still share their files.

## Develop it

**When developing Geju itself, use both copies.** Run long-lived coding agents in the fixed app and use DEV to try the changes. Open this same checkout in both. A save from either app or your editor reaches DEV through the watcher. You can run `npm run dev` in a dedicated pane of the fixed app so quitting DEV leaves your development tools running.

Use macOS 14 or newer, Xcode command-line tools and Node 24 with npm. A fresh checkout downloads the pinned GhosttyKit archive and locked npm packages on the first build. Both apps are locally signed dogfood builds.

| Goal | What to do |
| --- | --- |
| Try a style edit | With `npm run dev` running, save a change to [ui/workspace.css](ui/workspace.css). The window restyles in place. |
| Change the desktop UI | Edit `ui/*.tsx` or `ui/*.ts`. React reloads while the native terminals keep running. |
| Change agent logic or Relay | Edit `core/src/`, `protocol/` or `relay/`. DEV restarts the local controller with the new code. |
| Change Swift or native resources | Save your work, stop the watcher, quit DEV with ⌘Q, then run `npm run dev` again. Quitting ends that app's shells. |
| Reattach hot reload to an already open DEV window | Run `npm run watch`. This command only watches files. |
| Run the offline checks | Run `npm run check`. |
| Check the native controls while DEV is open | Run `npm run test:desktop` from a macOS GUI session. It builds a separate copy and uses disposable shells. |
| Refresh the fixed copy | Quit the fixed copy when safe, then run `npm run build:stable && npm start`. |

## What works

- **Terminals** use native GhosttyKit surfaces in a Swift/AppKit window. One bundled React and TypeScript workspace in WKWebView draws the sidebar, tabs, split headers, Board, Chief and settings. No Electron or xterm.js. Keystrokes, IME, scrollback and rendering stay native.
- **Flight Strips** group agents and shells with attention, activity, Git branch, port and resume indicators. Integrated zsh launches support `agy`, `codex`, `claude` and `gemini`. CLI version and hook support affect how much state appears.
- **Board and Chief** store tickets and conversation history in local SQLite. Use the early UI to review progress, pin decisions and delegate to visible sessions. Tool reviews, cooperative messaging and reviewed OpenAI requests are opt-in.
- **Relay** adapts the local v50 phone app for one explicitly shared workspace. Read-only pairing, local TermPrism parsing, Board, Chief, limited controls and Web Push have separate controls. Sharing is off by default.

Use **⌘O** for a folder, **⌘N** or **⌘T** for another workspace, **⌥⌘T** for a tab, **⌘D** or **⇧⌘D** to split, **⇧⌘B** for Board, **⌘J** for Chief and **⌘,** for settings. Quit ends shells. Reload the UI with **⌥⌘R** to keep them alive.

Drag a vertical divider left or right, or a horizontal divider up or down. Double-click a divider to reset it. Drag open space in the top bar to move the window. In the sidebar, click a status to jump to a terminal, drag a card to reorder it, or right-click for workspace actions.

## Guides and evidence

- [V1 development and dogfooding guide](docs/V1.md) covers the build, hot reload boundaries, features, decisions and first work session.
- [Verification report](docs/V1_VERIFICATION.md) maps tests and remaining live checks to the engineering plan and its twenty invariants.
- [Source inventory](licenses/SOURCES.md) identifies classic cmux, GhosttyKit, Dark Trench, the actual Relay v50 working tree and TermPrism inputs.

## Design record

The earlier plans describe the full target. Use the V1 guide and verification report for current behavior.

- [Research](docs/RESEARCH.md) evaluates the upstream direction, alternative hosts and agent protocols.
- [Engineering plan](docs/ENGINEERING_PLAN.md) sets ownership, disclosure, build isolation and delivery phases.
- [Architecture and algorithms](docs/ARCHITECTURE_AND_ALGORITHMS.md) specifies lifecycle, fencing, flow control, collaboration and safety invariants.
- [Engineering audit](docs/ENGINEERING_PLAN_AUDIT.md) covers upstream selection, build prerequisites, shared state, licensing, approvals and recovery risks.
