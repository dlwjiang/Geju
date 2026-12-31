# Geju local build inputs

Recorded 2026-12-25. Paths are relative to this checkout. This inventory describes the local dogfood build. Keep the notices with each copy.

## Terminal host

- The selected macOS source comes from [manaflow-ai/cmux v0.65.2.2](https://github.com/manaflow-ai/cmux/tree/12023d89feb5425c766ba05e8d8e4cfc176e3991) at `12023d89feb5425c766ba05e8d8e4cfc176e3991`. The source archive inspected here has SHA-256 `452a0d5c5d0da2ead73ececbaefe0df68be8cc4c992d297c0e888ba3d7e0a89b`. Keep `app/LICENSE` and `app/THIRD_PARTY_LICENSES.md`. The upstream notice lists additional components of the full cmux distribution.
- `app/Upstream` retains the keyboard, modifier, text input, accessibility and C interop helpers from `Sources` and `Packages/macOS/CmuxTerminalCore`. Geju adapted the accessibility and C interop files. `app/Sources/GhosttyNSView.swift` and `GhosttyRuntime.swift` adapt the terminal host to Geju's own AppKit window, lifecycle, callbacks and geometry. Renderer detachment in `GhosttyNSView.swift` is adapted from `Packages/macOS/CmuxTerminal/Sources/CmuxTerminal/Lifecycle/TerminalSurfaceRuntimeDisplayLayer.swift`. The native host follows the upstream GPL-3.0-or-later license. We excluded all BUSL directories listed in the upstream license, the updater, upstream network clients and other app targets.
- [manaflow-ai/ghostty](https://github.com/manaflow-ai/ghostty/tree/cb1ef7091cdef0b581ee2cbd83742b653253523e) at `cb1ef7091cdef0b581ee2cbd83742b653253523e` provides the macOS GhosttyKit library. The release URL and archive checksum are in `scripts/bootstrap.sh`. `scripts/ghostty.sha256` pins the linked archive, header and module map. See `Ghostty-MIT.txt`.
- `app/Resources/ghostty` contains 463 themes and the compiled xterm-ghostty entry, compared byte for byte against the local cmux 0.65.2 resources. Inventory individual theme notices before sharing a binary.
- `../cmux-dark-trench` at `14a49ef59921d3f3a71d04261b88262744381131` supplied the pane configuration, Flight Strips layout and interaction logic adapted in `ui/rail.tsx`, `ui/strips.ts` and `ui/workspace.css`, state-machine cases and behavioral requirements. See `Dark-Trench-MIT.txt`. Its installer, shell patches, Python bridge and global hooks are absent.

## Phone and UI

- The local `../cmux` working tree is Relay **v50**. Its Git HEAD `e24dd13196bd943ac39b6a19eb0e6e22a5a855dd` alone points to an earlier revision. `relay-v50.sha256` identifies the actual input files before adaptation, relative to that sibling. To compare the original snapshot, run `(cd ../cmux && shasum -a 256 -c ../geju/licenses/relay-v50.sha256)`. A changed input is a review signal. Geju builds directly from its local `relay/` sources without reading siblings.
- `relay/LICENSE` covers the sibling Relay sources. Geju retained the PWA, parsing, delta, scheduling, notification and stream components. The client, authentication, policy checks, pairing, phone actions, and service worker were adapted to Geju. The sibling macOS menu bar host and its cmux command transport are excluded.
- `relay/scripts/setup-termprism.mjs` pins all six TermPrism runtime, tokenizer, model and ONNX Runtime files in `relay/vendor/termprism`. The runtime and tokenizer came from Relay, with the model and ORT assets sourced from the local TermPrism materials. See `ONNX-Runtime-MIT.txt`. Confirm distribution rights for the model, tokenizer and runtime separately.
- React, React DOM and Scheduler are pinned in `package-lock.json`. Their MIT notices are copied from the locked packages into the app. Node is a local prerequisite. The compiler and type declarations are build tools.

Before external distribution, review the complete linked and bundled dependency inventory, rights to assets, license scope and corresponding source including build instructions. The local ad-hoc signature is for use on this Mac.
