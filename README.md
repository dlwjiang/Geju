# geju 格局

A macOS terminal workspace for parallel coding agents. The first dogfood build is in `dist/`. You can use the terminal while editing the workspace UI and the local controller.

## Start here

```sh
open "dist/geju DEV.app"
npm run watch
```

Run the watcher in a terminal and leave it running. It writes local files. There is no development web server. For a separate copy that stays on its bundled version, open `dist/geju.app`. Use separate working directories or Git worktrees when agents should edit different files.

From a fresh checkout on macOS 14 or newer with Xcode command-line tools and Node 24 available, use the following steps. The bootstrap downloads the pinned GhosttyKit artifact and locked npm packages. Subsequent builds use local dependencies.

```sh
bash scripts/bootstrap.sh
npm run check
npm run build
npm run build:stable
bash scripts/verify-build.sh
```

Both builds are signed locally for this Mac. `build:stable` means fixed assets in an independent profile. Both contain the same v1 dogfood code.

## What works

- **Terminals** use native GhosttyKit surfaces in a Swift/AppKit window. One bundled React and TypeScript workspace in WKWebView draws the sidebar, tabs, split headers, Board, Chief and settings. No Electron or xterm.js. Keystrokes, IME, scrollback and rendering stay native.
- **Flight Strips** group agents and shells with attention, activity, Git branch, port and resume indicators. Integrated zsh launches support `agy`, `codex`, `claude` and `gemini`. CLI version and hook support affect how much state appears.
- **Board and Chief** store tickets and conversation history in local SQLite. Use the early UI to review progress, pin decisions and delegate to visible sessions. Tool reviews, cooperative messaging and reviewed OpenAI requests are opt-in.
- **Relay** adapts the local v50 phone app for one explicitly shared workspace. Read-only pairing, local TermPrism parsing, Board, Chief, limited controls and Web Push have separate controls. Sharing is off by default.

Use **⌘O** for a folder, **⌘T** for another workspace, **⌘D** or **⇧⌘D** to split, **⇧⌘B** for Board, **⌘J** for Chief and **⌘,** for settings. Quit ends shells. Reload the UI with **⌥⌘R** to keep them alive.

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
