# Set up Geju on a Mac

**Start without an API key.** You can use the terminal, workspace timeline, local search and Memory immediately. Add Codex for a one-click workspace briefing. Bring your own OpenAI API key (BYOK) only if you want the optional memory compression button.

| What you want | What you need |
| --- | --- |
| Run an agent in a pane | Install and sign in to that agent's command-line tool (CLI). |
| Get a summary with **Brief me** | Codex CLI signed in with ChatGPT. Runs count toward your Codex limits. |
| Talk to a Chief across projects | Choose Codex, Claude Code or Antigravity in the Chief terminal. |
| Compress a block of Memory | OpenAI API key, API billing and workspace permission. |

## 1. Open Geju

If you already have a current build, open it and go to **⌘, → App → Agents → Agent setup…**. Existing profiles keep their current preferences.

To build from a fresh checkout, use macOS 14 or newer, [Node.js 24 with npm](https://nodejs.org/en/download) and [Apple's Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools). If the tools are missing, run `xcode-select --install` in Terminal and finish the installer.

In Terminal, open the Geju project folder containing `package.json` and run `npm start`. The first run downloads the pinned dependencies, builds Geju and opens a Mac window. Use `npm run dev` if you're developing Geju itself. [How to update an older build](../README.md#develop-it).

### Where settings live

- **This workspace** opens first. Use the workspace menu at the top to switch workspaces. Agent coordination, tool approvals, Codex briefings, reviewed OpenAI requests and phone sharing each need their own permission. These permissions expire when Geju quits.
- **App** holds persistent preferences, including agent setup, colors, notifications, history and keyboard shortcuts. **Background summaries** defaults to **Auto**. It can send prompt, reply and memory excerpts to an installed Codex or Antigravity CLI and use credits, even when reviewed OpenAI requests are off. Choose **Off** to use local text extraction and memory folding. Model overrides are saved separately for each CLI.
- **Advanced** shows controller status, DEV build information and the configuration file. After editing `config.json` outside Geju, choose **Reload file**. If the file is unreadable, Geju pauses edits to file-backed preferences until you repair it. On startup it also skips restoring and saving terminal history while the file is unreadable.

## 2. Choose a Chief or start with a terminal

A new profile opens **Choose your Chief**. Geju looks for four command-line tools and checks the local Codex login status. It does not check other accounts or make a model request. Pick **Skip for now** or **Continue to terminal** to get straight to work.

If Codex says **Signed in with ChatGPT**, select **Use Codex as Chief**. This saves your choice. The Chief terminal starts only when you open it. You can also choose Claude Code or Antigravity. Gemini CLI is available for worker panes.

### Connect Codex for briefings

In macOS Terminal, [install Codex](https://github.com/openai/codex#quickstart) if needed.

```sh
npm install -g @openai/codex
```

Run `codex login` and finish [signing in with ChatGPT](https://developers.openai.com/codex/auth/) in the browser. If the CLI already uses an API key, switching with `codex logout` followed by `codex login` clears the existing CLI credentials and affects other sessions using that login. Switch only if you want that change.

Click **Refresh** in Agent setup. Geju uses the result of `codex login status`. You can copy the install and login commands from setup and run them in Terminal. If you've already closed setup, reopen it with **⌘, → App → Agents → Agent setup…**.

## 3. Try a briefing before starting an agent

1. In Geju, press **⌘O** and pick a test folder. Press **⇧⌘B** to open the workspace overview.
2. In **Memory**, enter “Keep offline access working in the first release” and click **Pin context**.
3. Choose **Briefing → Enable briefings…** and confirm. **Status & memory only** is expected before the first supported agent reply.
4. Click **Brief me…** and check the workspace name and text. **Cancel** stops here without sending anything. **Send Once** uses Codex and should return a short report with a clickable Memory source.

Enabling briefings lets Geju keep new final replies locally until quit or **Turn off & clear**. It never schedules background summaries. [What gets sent](BRIEFINGS.md).

## 4. Add workers and an interactive Chief

- **Workers.** In a Geju terminal, run `geju run codex` or use **New agent**. Geju supplies its tracking hooks at launch. Review any hook trust prompt. After a supported final reply, the Briefing row shows a reply count.
- **Other CLIs.** Install and sign in to the tools you use. Geju supports [Claude Code](https://code.claude.com/docs/en/quickstart), [Gemini CLI](https://geminicli.com/docs/get-started/) and [Antigravity](https://antigravity.google/docs/cli). For Antigravity, also check **⌘, → App → Agents → Antigravity plugin** for plugin setup.
- **Interactive Chief.** Press **⌘J** from a terminal to start your chosen CLI. If you skip setup without choosing one, the fallback is `agy`. Changing the preference leaves a running Chief alone. To switch it immediately, click **Restart Chief** (↻) in the Chief header. This ends the current Chief shell. Chief can read across workspaces, including terminal output. Start with **Observe** to prevent Chief's Geju tools from drafting into worker panes or adding Memory notes. **Staged** requires approval before pasting a worker draft.
- **Collaboration.** Before launching participating agents, open **⌘, → This workspace → [Agent coordination](AGENT_INBOX.md)** and choose **Manual** or **Auto**. Tool approval prompts are a separate opt-in. Both are optional for briefings.

## 5. Optional OpenAI API key

1. Check [API billing](https://help.openai.com/en/articles/8156019) and [create a project key](https://platform.openai.com/api-keys). API charges are separate from ChatGPT usage.
2. In Geju, open **⌘, → App → OpenAI API key → Manage…**. Paste the key into the secure dialog and save. Geju stores it in macOS Keychain. DEV and the fixed app have separate entries.
3. Switch to **This workspace → Reviewed OpenAI requests** and choose **Ask every time**. Permission resets on quit. The key stays saved. To remove it, save an empty value in **Manage…** and confirm.
4. Open **⇧⌘B → Memory**, select an automatically grouped block, and click the lightning bolt **Compress block with OpenAI**. Review the text before **Send Once**. The button is hidden for individual notes, pinned or already compressed blocks, and fully redacted blocks.

## If something is missing

- **Codex works in Terminal but Geju cannot find it.** Compare `command -v codex` with `command -v node`. Installing Codex beside the Node used to build Geju is the simplest path. Geju also checks `~/.local/bin`, `~/.codex/bin` and standard Homebrew locations.
- **Codex cannot confirm isolation.** Update the CLI with `npm install -g @openai/codex@latest` if you installed via npm. Geju stops before sharing workspace data when it cannot verify the required capabilities.
- **No briefing controls.** Check that you opened a current build. The fixed app keeps its installed version until you explicitly rebuild it. Quitting Geju ends its shells, so finish or save work first.
