# Agent Skills & Generic CLI Integration

Geju ships a portable [Agent Skill](../app/Resources/skills/geju/SKILL.md) and a safe structural CLI so **any** coding agent — Claude Code, Codex, Antigravity CLI (`agy`), Gemini CLI, OpenCode, Aider, `pi`, Goose, or custom scripts — can work natively with Geju workspaces.

## Antigravity CLI

1. In Geju **Settings → App → Agents → Antigravity plugin**, choose **Install** or **Update**. This registers the hooks, [skill and MCP server](https://antigravity.google/docs/build-plugins/) together in the Geju plugin. You can check the installation from a Geju shell with `geju setup --status`.
2. For peer handoffs, choose **Manual** or **Auto** under **Settings → This workspace → Agent coordination**. This resets to Off when Geju quits. Workspace memory is available in all three modes.
3. Launch a fresh local `agy` in the workspace. Check `/plugin` for Geju and `/mcp` for the tools. Ask the agent to use `memory_wake` or, with the inbox enabled, `peers` and `inbox`.

AgY's terminal sandbox may block the app executable or socket. Keep the sandbox enabled and use the Geju MCP tools for those operations. The plugin stores the executable path. The running pane provides the session identity. Geju uses `--no-server` for a local integrated AgY launch so a shared server cannot carry one pane's identity into another. Explicit shared or remote launches do not receive these tools.

## Inspect the portable skill

```bash
# Print the bundled SKILL.md path
geju skill --path

# Print the full skill contents (pipe into any agent prompt or skill registry)
geju skill
```

## Generic Agent Wrapper (`geju wrap`)

First-class agents (`claude`, `codex`, `agy`, `gemini`) receive automatic lifecycle hooks and statusline telemetry when started inside Geju. For any other CLI agent or long-running command, use `geju wrap`:

```bash
geju wrap --title "Aider" -- aider --model sonnet
geju wrap --title "OpenCode" -- opencode
geju wrap --title "Goose" -- goose session
geju wrap --title "Integration tests" -- pytest tests/integration
```

`geju wrap` forwards your controlling TTY directly to the child process, tracks exit status, and automatically sends a Geju notification when the command finishes or fails while you are in another pane or app.

### Sending Status & Notifications from Hooks

Agents that support custom shell hooks or status scripts can report directly to Geju:

```bash
# Desktop notification + pane attention badge
geju notify --title "Aider" "Applied edits to 3 files — ready for review"

# List panes in the current workspace
geju panes --json

# Open a native split pane in the current workspace
geju split --right --title "Logs" -- tail -f server.log

# Focus a pane in the current workspace
geju focus SURFACE_ID
```

## Claude Code Agent Teams Native Splits

When **Claude Teams splits** is enabled in **Settings → App → Agents** (or `"claudeTeamsSplits": true` in `~/.config/geju/config.json`), launching Claude Code inside Geju automatically exposes a scoped `tmux` shim (`geju tmux-shim`) to that session when you are not already inside real `tmux`.

- `tmux split-window` and `tmux new-window` open native Geju split panes in the same workspace.
- `tmux send-keys` is **strictly limited** to a single-use, 10-second, creator-bound launch bootstrap on freshly spawned idle shell panes. Arbitrary keystroke injection into live or unrelated panes is hard-denied (`pty_injection_denied`) to preserve Geju's isolation model.

## Declarative Configuration (`~/.config/geju/config.json`)

```bash
# Print current config path
geju config path

# Print resolved config JSON
geju config
```

Example `~/.config/geju/config.json`:

```json
{
  "claudeTeamsSplits": true,
  "ghosttyTheme": false,
  "scrollbackRestore": true,
  "shortcuts": {
    "x": "cmd+d",
    "y": "cmd+shift+d",
    "chief": "cmd+shift+m"
  }
}
```
