# Geju Settings audit

31 December 2026 · macOS desktop · Implemented and measured

**Settings now opens on This workspace.** The App tab holds persistent preferences, including one Mac notifications control with Off, Silent and Sound. Advanced holds configuration and diagnostics. [Setup guide](SETUP.md#where-settings-live)

## Before the changes

I measured the original React panel in Geju's native WebKit view with two sample workspaces, standard preferences and no live agents. Heights are CSS pixels. Scroll depth varies with provider status, warnings and window width.

| Window | Visible height | Whole page | Shortcuts section | Start of workspace settings | With three editors folded |
| --- | ---: | ---: | ---: | ---: | ---: |
| 910 × 690 | 631 | 5,117 | 1,700 | 3,951 | 2,971 |
| 1,272 × 810 | 751 | 4,368 | 1,682 | 3,425 | 2,455 |
| 1,512 × 982 | 923 | 4,368 | 1,682 | 3,425 | 2,455 |

The last column is a layout estimate from a disposable copy. It kept the shortcuts toolbar and completion heading, folded the 30 bindings and color preview, and hid the model override. The result was **42–44% shorter**. No production preferences were changed.

## Fix misleading states first

| Finding | Recommended change |
| --- | --- |
| **“Local only” can coexist with automatic CLI summaries.** The workspace switch gates reviewed OpenAI API requests. The separate app-wide summarizer defaults to Auto and can pass excerpts of prompts, replies and memory blocks to Codex or Antigravity. | Call the permission **Reviewed OpenAI requests · Off / Ask every time**. Show the effective background provider nearby. Explain what each path processes and retain the per-request preview. Keep the saved API key under the app profile, since it survives quitting. |
| **The provider badge can report success for a missing CLI.** With Antigravity selected and no CLI available, the option was disabled while the badge stayed green. Auto prefers an installed Codex, then AgY. It measures no latency. The last successful model can also outlive a provider change. | Use **Auto**, show the priority in help, and distinguish the selected provider from the latest result. Surface unavailable, sign-in required and text fallback when known. Show a custom model inline when set and associate it with its provider. |
| **An invalid config file appears Active.** A malformed test file loaded defaults, including history restore. Saving a change replaced the malformed file with those defaults. A save failure can also leave the UI showing an unsaved change. | Represent missing, valid and unreadable files separately. Preserve invalid files until repaired or explicitly replaced. Save before applying changes or deleting history. Make config access a compact action under Advanced. |

Evidence comes from [settings labels](../ui/panels.tsx), [automatic summaries](../app/Sources/ToolDecisions.swift), [the excerpts passed to providers](../core/src/turn-summary.ts), [provider selection](../app/Sources/SummaryWorker.swift), [review and key management](../app/Sources/Preferences.swift), [config loading](../app/Shared/UserConfig.swift) and [preference writes](../app/Sources/Commands.swift).

## Which choices belong together

| Area | Recommendation | Reason |
| --- | --- | --- |
| Mac notifications | **Off / Silent / Sound** in a single row. Keep Test and show System Settings when blocked. | Sound has no effect when notifications are off. Silent keeps banners and the Dock badge. Preserve the existing default and the last sound preference when migrating. |
| Phone relay | **Off / Read only / Limited controls**, plus independent alerts. Choose both before creating the pairing link. | Five useful combinations exist. Read-only alerts and silent remote control both make sense. Changing either permission currently resets pairing. Confirm expanded access and invalidate old pairings on changes. |
| Agent setup | One **Agents** section with the preferred Chief, detected providers, AgY installation and Claude Teams splits. Keep the initial setup guide. | Detection, installation and Chief selection are related steps. An automatic integration needs a status in the provider list. Claude Teams splits affect how teammates open, independently of peer task sharing. |
| Titles and memory | A **Background summaries** row with the provider and effective status. Expand for a custom model. Put reviewed API access beside the relevant workspace action. | Background processing, manual Codex briefings and reviewed API requests differ in scope, data and timing. One master switch would remove useful choices. |
| Workspace permissions | Keep **Coordination**, **Tool approvals**, **Briefings** and **Reviewed OpenAI requests** independent. Show the workspace name and reset-on-quit rule once. | A user can delegate work while approving tools in the terminal. Enabling Auto should never grant tool approval or external API access. |
| Appearance and history | Rename Workspace palette to **App colors**, show **Terminal colors · Geju / Ghostty**, and fold the completion editor behind its selected swatch. Keep pets independent. Keep history as one setting. | App and terminal colors have different sources and application times. The existing history control already bundles scrollback and prompt history. Keep the warning that turning it off clears saved copies. |
| Shortcuts and diagnostics | Show **Keyboard shortcuts · 30 bindings** with a custom count and an editor. Put controller details and developer actions under **Advanced**, surfacing failures immediately. | The editor and diagnostics are occasional destinations. Read shortcut hints in menus, Mission Control and tooltips from the same resolved bindings so customization stays visible. |

See [notifications](../app/Sources/Commands.swift), [phone permissions](../app/Sources/Preferences.swift), [agent setup](../ui/agent-setup.tsx), [Chief selection](../ui/chief-deck.tsx), [shortcut definitions](../app/Shared/UserConfig.swift) and [Mission Control](../app/Sources/MissionControl.swift).

## Make the destination match the click

- **Settings** should open with **This workspace** and **App** easy to reach. Keep the user in Settings when switching workspaces through the workspace selector. In the test, following the sidebar instruction returned to the terminal.
- **Phone** should jump to pairing and show the name of the workspace being shared. In the test, the phone icon opened the top of Settings. Clicking it again closed Settings.
- **Rebuild DEV** should open the build status and explain which edits require a native rebuild. It currently triggers the same Settings toggle.

The relevant paths are [the sidebar](../ui/rail.tsx), [the DEV badge](../ui/desktop.tsx) and [native workspace selection](../app/Sources/Commands.swift).

## Verification after implementation

I measured the updated native WebKit view with disposable workspaces. All three tabs fit their available width. Heights include the tab header and are at least the visible height. The App tab includes the DEV agent plugin status. Warnings and installed providers affect its height.

| Window | Visible height | This workspace | App | Advanced |
| --- | ---: | ---: | ---: | ---: |
| 910 × 690 | 631 | 810 | 1,564 | 631 |
| 1,272 × 810 | 751 | 751 | 1,317 | 751 |

At the larger width, the five workspace controls fit without scrolling. The shortcut list starts closed and expands to 30 bindings. The test switched workspaces, opened Phone twice, staged alerts and limited controls, checked a stale relay action, changed a shortcut and reloaded a repaired file. Sharing remained off. Real device pairing, provider calls and macOS notification delivery were outside this offline check.
