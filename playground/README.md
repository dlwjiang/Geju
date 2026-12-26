# Geju playground

Each idea is a single HTML file with embedded CSS, JavaScript and icons. Copy just the HTML file anywhere and open it in a browser. It works offline with no build step, server or running Geju instance.

## 05 · [Manifold · your workspace history](05-manifold/README.md)

[Open the private snapshot](05-manifold/index.html) on the Mac where it was built. It contains personal conversation excerpts. Keep it local.

Compare workspace highlights with the latest messages, rewind all panes on one timeline, explore the saved split layout, and browse the ChiefMem tree. Select a summary to follow it to the source exchange.

To build or refresh this Git-ignored file, run `node playground/05-manifold/build.mjs && open playground/05-manifold/index.html` from the Geju directory. The [guide](05-manifold/README.md) explains what was captured and how the replay differs from saved app memory.

## 01 · [Completion signals](01-completion-ring/index.html)

From the Geju directory, run `open playground/01-completion-ring/index.html`.

- **Compare** shows 12 ways to mark an unread result. Try Aurora, Radar, Ribbon, Comet, Starlight, Ticket, Equalizer or Eclipse alongside Glow, Outline, Corners and Tab only.
- Pick a solid color or a gradient to see it across all 12 designs. **Mix colors** shuffles the combinations. The rainbow swatch restores the original palette. Use the eyedropper or enter a three- or six-digit hex color for a custom shade.
- Choose **Pulse** or **Slow**, then **Replay pulse** to watch the arrival again. **Still** shows the mark that remains until you read the result. System reduced motion keeps the previews still.
- Select a design to open **Workspace**. Try **9 panes** and **Finish all**. Click a finished pane or press ⇧⌘U to read one result. Switch designs and colors to compare the same unread results. Escape returns to the gallery.
- **Run again** restarts ready agents once all runs finish. Switching between 1, 4 and 9 panes loads a new sample. **Reset** restores Aurora, four panes, the original palette and the default pulse.

The preview uses simulated output. The thin outline uses the [cmux reference geometry and pulse timing](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/Sources/Panels/Panel.swift#L175-L279) as a starting point. None of these controls writes app settings or acknowledges real notifications.

## 02 · [Status bar & visual heft](02-status-bar/index.html)

From the Geju directory, run `open playground/02-status-bar/index.html`.

- **Compare (8)** tests eight Dark Trench status bar grammars (Thermal Forge, Precision Vernier, Density Blocks, Effort VU Meter, Exception-Only Quiet, Foundry Nameplate, Horizon Surface Wash, and Three-Zone Cockpit) using strictly real telemetry (literal model name, real reasoning effort, `200k+`, context %, quota %, posture, and actual session `$`).
- Toggle **Ghostty ANSI** vs **Native Chrome** and cycle width (`120c / 88c / 64c`) to inspect exact monospace cell rendering and priority shedding.
- **Fleet Cockpit (6 panes)** shows six simultaneous sessions from `Helium · low` to `Astra · xhigh · 200k+` and `Opus · max · blocked` so you can judge peripheral contrast across a real multi-pane layout.
- **Questions & Implementation** documents the contrast-budget matrix and provides a live **Model & Signal Parser** using two simple user-overridable styling lists (`watchModels` / `quietModels`) with zero synthetic multipliers or parallel tier labels.

## 04 · [Three-Zone Cockpit: Provider identity & overdrive](04-three-zone-cockpit/index.html)

From the Geju directory, run `open playground/04-three-zone-cockpit/index.html`.

- **Provider color identity**: Google Gemini (sapphire / iris), OpenAI (emerald / jade), and Anthropic Claude (terracotta / copper) each own a distinct Dark Trench hue family with subtle intra-provider progression and optional provider glyphs (`✦`, `◎`, `✳`).
- **Calm `high` default vs "extra" `xhigh` / `max` / `ultra`**: `high` stays grounded and completely still; rare overdrive modes trigger one of 8 distinct treatments (Prismatic Iridescence, Specular Foil Shimmer, Chromatic Plasma Wave, Chromatic Top Hairline, Prismatic Elapsed Clock, Breathing Ember Rim, Kinetic Prism Star, and Holographic Foil Badge) so you don't accidentally leave them running.
- **Fleet Cockpit (6 panes)** compares 2 Gemini + 2 OpenAI + 2 Claude panes simultaneously (4 calm daily `high`/`med` vs 2 armed `xhigh`/`max`), with live **Native Chrome** vs **Ghostty ANSI** and **Pause motion** toggles.

## 03 · [One person, many agents](03-one-operator/index.html)

From the Geju directory, run `open playground/03-one-operator/index.html`.

- [Take a shift](03-one-operator/desk.html) with 18 simulated sessions. Compare a chronological feed with fixed workspaces while reconciling a receipt of your own.
- Try [42 individual studies](03-one-operator/README.md#individual-studies) across attention, evidence, decisions, delegation, motion, learning and company operations. Six measure accuracy and elapsed time. Bookmark studies to compare them side by side.
- Read the [research and recommendations](03-one-operator/RESEARCH.md) or use the [field-test protocol](03-one-operator/FIELD_TESTS.md). Export notes and results before closing the tab.

The gallery is self-contained. Every study and the integrated desk also have a standalone file. Everything runs locally with fictional events.
