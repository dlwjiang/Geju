# Manifold

[Open the private dashboard](index.html) on the machine where it was built. The file contains session excerpts. The generator and tests are shareable. The HTML, local data and screenshots are deliberately ignored by Git.

From the Geju directory, open the snapshot already on this machine.

```sh
open playground/05-manifold/index.html
```

To capture the latest local history and open the result, run this once.

```sh
node playground/05-manifold/build.mjs && open playground/05-manifold/index.html
```

The generator uses the project's installed packages and the same Node version as Geju. It expects the cmux session and agent journal in the current user's macOS Application Support folder. The resulting HTML works offline by itself. No preview server, terminal attachment, provider request or app restart is involved.

## Try this in two minutes

1. **Briefing** opens across the saved workspaces. Compare **Highlights** with **Most recent**. A short discussion about a change can be newer than the change itself. Select an update for its original prompt and last visible reply. Select a workspace heading for the report from each pane.
2. **Timeline** places the panes on one clock. The upper histogram counts distinct panes signaling in each slice of time. Slide the outlined window, pull either edge, or drag directly across a lane to zoom. Use the gear to include quiet panes or former panes. Click a cluster to choose an exchange. The small project charts in Briefing lead here.
3. **Rewind** positions a cursor across every lane. Select an empty point or move the slider. The arrows step between changes. Each row shows the latest available signal as of that time. Future replies stay out of the historical row. **Brief to here** ends a briefing at the selected time. Opening an exchange always shows its full captured excerpt.
4. **Panes** uses the pane arrangement and tabs in the saved layout. Click a tab or update for its history. Resize a divider or double-click it to restore its saved position. A pane with multiple sessions has a searchable session list above the exchange.
5. **Memory** opens a workspace's ChiefMem history. Inspect a large block, zoom to one of its halves, then select an entry to return to the exchange. **Wake** shows the compact context for a returning agent. **Recall** matches all supplied words, or use quotes for a phrase. The layers icon on a result takes you to its position in the tree.

Use **⌘K** or **/** to search prompts and replies across projects and former panes. **Esc** closes the topmost view. **⌘B** toggles the sidebar. Use the sidebar arrows to go back or forward. The lock icon shows the capture date and coverage.

## What the data means

The captured layout supplies the current workspace and pane names, directories, branches, tabs and split ratios. The layout is a snapshot. Rewind changes the timeline, leaving the saved layout and sidebar in place. A historical session on a reused pane can have a different title. Shells have no captured terminal text.

- The reader joins journal events through workspace and surface IDs, following recorded aliases. It limits the scope to the saved workspaces and keeps former panes discoverable. It excludes marked subagents and Antigravity conversations identified as nested. A pane, an agent conversation and a period within a conversation are distinct.
- A mark means observed activity. It is not an estimate of effort, productive time, or successful delivery. Repeated hook events are grouped using turn identity, human messages, stop signals and gaps. Long pauses can split a conversation into several periods. The chart samples signals and breaks the line across gaps longer than five minutes. A recent open period is labeled in progress for up to five minutes after its last signal, relative to the capture time.
- The optional local Antigravity conversation index and Codex rollout files supply brief visible messages for matching IDs. For an unindexed Antigravity tail, the reader requires a matching display field in the same conversation first. Codex uses visible user, commentary and final answer messages. There is no terminal scrollback, raw tool result or hidden reasoning feed. Journal-only sessions are explicitly distinguishable.
- This first capture includes short editorial summaries keyed to the source exchange and its observed message time in the private `.local/briefs.json`. Highlights can elevate an earlier change over a later explanation in the same session. Most recent uses chronological order. New work and changed replies fall back to clipped excerpts. No summarization service runs during refresh. Treat outcomes as reports from the conversation.
- For saved Geju memory, the generator calls the actual ChiefMem readers through a read-only adapter. Saved Geju trees appear separately in the source picker if present. The initial Geju stores had no saved leaves. The **ChiefMem replay** source builds a new temporary tree from historical exchanges using Geju's own `ChiefMem.append`, `zoom` and `wake`. It never imports those entries into the app. Timing-only periods stay out of the tree. Replay positions can change on refresh.
- All local stores are opened read-only. The temporary replay ledger exists only in memory. Captures span several independent stores and may miss an exchange written during the capture. A fresh capture picks up later changes.

## Privacy and maintenance

The generated HTML and `.local/` contain private content. The generator strips common identifiers, URLs and credential-like text on a best-effort basis. The surviving excerpts can still contain personal and business information. Do not publish them. Regenerate or remove old copies after deleting or redacting source material. The HTML embeds data as escaped JSON and disallows external resources and network connections.

The app's [stylesheet](../../ui/workspace.css), [icons](../../ui/icons.tsx) and [sidebar grouping](../../ui/strips.ts) are shared at build time. The inspector, time controls, summaries, tree map and shell of the playground live in [src](src). The prototype has no live host bridge or terminal controls.

For UI edits, `--render` reuses the last cmux capture. It still reads saved ChiefMem data from disk.

```sh
node playground/05-manifold/build.mjs --render
node node_modules/typescript/bin/tsc -p playground/05-manifold/tsconfig.json
node playground/05-manifold/checks/data.mjs
```

The optional native checks load the local file in a transparent, nonpersistent WebKit window. They exercise the interactions on a populated development snapshot. The pointer path dispatches AppKit events only to that window. Use `--shots` for private visual inspection.

```sh
mkdir -p .build/check .build/swift-cache
swiftc -swift-version 5 -module-cache-path .build/swift-cache -parse-as-library playground/05-manifold/checks/WebKit.swift -o .build/check/manifold-tests
.build/check/manifold-tests
.build/check/manifold-tests --pointer
```
