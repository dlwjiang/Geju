# Brief me with Codex

**⇧⌘B → Briefing** opens the current workspace. If you use **⌘J**, choose a workspace from the scope menu. In the all-workspaces view, the Codex row names the one workspace that will be briefed. It defaults to the current workspace.

1. Choose **Enable briefings…**. This starts local collection for that workspace until you quit or turn it off. No model runs yet.
2. Continue working normally. Geju uses supported final-reply hooks. You don't have to change what you ask the agents. You can also start with status and Memory alone.
3. Choose **Brief me…**. Review the instructions and the exact workspace excerpts in the native dialog. Cancel if anything is missing or too sensitive to share.
4. **Send Once** starts one temporary Codex thread. The result highlights progress, risks and decisions. Use a source label to visit the original pane or open Memory. If a pane has closed or a different agent has taken over, the link becomes unavailable.

## What stays local

The live dashboard, history and OptMem remain usable without Codex. The feature is off by default. Geju keeps up to 32 new final replies per enabled workspace, 8 KiB each, with a window-wide limit of 128. A reply needs an explicit final field and a settled top-level completion. Older conversations, child completions, cancelled turns and terminal scrollback are not imported. Coverage depends on the agent and hook version.

Captured replies and the latest report stay in the native window's memory through UI and controller reloads. Geju excludes these copies from its database, activity logs, hook traces and Relay. **⌘, → This workspace → Codex briefings → Turn off & clear** cancels an active request and clears the local copies. Closing the workspace or quitting Geju also clears them. Existing OptMem entries and the agent's own history are independent.

## What goes to Codex

The preview can include up to 12 recent reply excerpts, six OptMem entries and 20 agent statuses with their labels. It is limited to the selected workspace. Secret filtering is best effort. A title, answer or memory entry may still contain private information. A source link shows what the model cited and does not verify its conclusion.

Geju looks for the Codex CLI beside its Node executable, in `~/.local/bin`, `~/.codex/bin` and standard Homebrew and system locations. Use a CLI signed in with ChatGPT. The existing API-key feature is separate. Briefings count toward Codex usage. Cancelling after sending cannot recall data or undo usage.

Each confirmed briefing starts a separate [Codex App Server](https://developers.openai.com/codex/app-server/) over private pipes. Geju requires confirmation of an ephemeral, isolated thread with no selected environments, inherited instruction files or available dynamic tools before supplying the workspace data. The CLI still uses its own account and configuration. If it cannot confirm the required capabilities, Geju stops. It does not switch to an API key or send prompts to your other sessions.

A failed refresh leaves the last good, timestamped report visible. Geju makes no automatic follow-up requests. The desktop tests use a stand-in CLI and disposable sessions, so testing real sign-in and model output requires a separate **Send Once** on a workspace you are willing to share.
