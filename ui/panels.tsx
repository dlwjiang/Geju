import * as React from 'react'
import type { DesktopSnapshot, Space } from '../protocol/types.ts'
import { post, title } from './bridge'
import { Tool } from './icons'
import { CompletionSettings } from './completion'
import { BriefSettings } from './codex-brief'
import { AgentSetup } from './agent-setup'

type Props = { s:DesktopSnapshot; w:Space }

export function Preferences({s,w}:Props) {
  if (s.setup?.open) return <AgentSetup setup={s.setup}/>
  const relayHere = s.relay.workspace===w.id
  const ws = {workspace:w.id}
  const inbox = s.board.inbox?.workspace===w.id && s.board.inbox.policy===w.cooperationId ? s.board.inbox : null
  const unsupported = w.panes.filter(p=>p.agent!=='shell' && p.unsupportedCallbacks)
  const toolReviewOn = w.id===s.current && s.toolReview
  return <div className="panel settings">
    <div className="panel-heading">
      <h1>Settings</h1><div className="grow"/>
      {s.setup && <button className="plain setup-open" onClick={()=>post('agentSetupOpen')}>Agent setup…</button>}
      <Tool name="close" label="Back to terminal" hit={()=>post('terminal')}/>
    </div>

    <h3>Appearance</h3>
    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head"><b>Workspace palette</b></div>
        <p>Changes the chrome around your terminals. Terminal colors stay controlled by Ghostty.</p>
      </div>
      <div className="setting-actions">
        <select aria-label="Palette" value={s.theme} onChange={e=>post('theme',{text:e.target.value})}>
          <option value="luminance">Dark Trench</option><option value="stone">Stone</option><option value="sage">Sage</option>
        </select>
      </div>
    </div>
    {s.completionColor && s.completionPalette ?
      <CompletionSettings selected={s.completionColor} palette={s.completionPalette}/> :
      <div className="setting"><div className="setting-copy"><div className="setting-head"><b>Completion signal</b></div><p>Rebuild and reopen Geju to enable completion colors.</p></div></div>}

    <h3>Notifications</h3>
    {s.desktopNotifications ? <>
      <div className="setting">
        <div className="setting-copy">
          <div className="setting-head">
            <b>macOS notifications</b>
            {s.desktopNotifications.enabled && s.desktopNotifications.permission==='authorized' && <span className="setting-tag on">Allowed</span>}
            {s.desktopNotifications.permission==='denied' && <span className="setting-tag">Blocked in macOS</span>}
            {s.desktopNotifications.enabled && s.desktopNotifications.permission==='notDetermined' && <span className="setting-tag">Permission needed</span>}
          </div>
          <p>Sends a macOS banner and updates the Dock badge when an agent finishes, fails, or needs input while you’re in another pane or app. Click a banner to jump straight to that session.</p>
        </div>
        <div className="setting-actions">
          {s.desktopNotifications.permission==='denied' && <button className="plain" onClick={()=>post('desktopNotificationSettings')}>System Settings…</button>}
          {s.desktopNotifications.enabled && s.desktopNotifications.permission!=='denied' && <button className="plain" onClick={()=>post('desktopNotificationTest')}>Test</button>}
          <button className={s.desktopNotifications.enabled?'plain':'primary'} onClick={()=>post('desktopNotifications',{value:!s.desktopNotifications!.enabled})}>
            {s.desktopNotifications.enabled?'Disable':'Enable'}
          </button>
        </div>
      </div>
      {s.desktopNotifications.enabled && <div className="setting">
        <div className="setting-copy">
          <div className="setting-head">
            <b>Notification sound</b>
            {s.desktopNotifications.sound && <span className="setting-tag on">On</span>}
          </div>
          <p>Plays the default macOS alert chime alongside desktop banners.</p>
        </div>
        <div className="setting-actions">
          <button className="plain" onClick={()=>post('desktopNotificationSound',{value:!s.desktopNotifications!.sound})}>
            {s.desktopNotifications.sound?'Mute':'Enable'}
          </button>
        </div>
      </div>}
    </> :
      <div className="setting"><div className="setting-copy"><div className="setting-head"><b>macOS notifications</b></div><p>Rebuild and reopen Geju to enable native macOS notifications.</p></div></div>}

    <h3>Agent integrations</h3>
    {s.agyIntegration && <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Antigravity CLI (<code>agy</code>)</b>
          <span className={'setting-tag'+(s.agyIntegration.health==='ready'?' on':'')}>{s.agyIntegration.summary}</span>
        </div>
        <p>{s.agyIntegration.detail}</p>
      </div>
      <div className="setting-actions">
        {s.agyIntegration.health==='ready' ?
          <button className="plain" onClick={()=>post('agySetup',{text:'uninstall'})}>Uninstall</button> :
          <button className="primary" disabled={s.agyIntegration.health==='invalid_config'} onClick={()=>post('agySetup',{text:'install'})}>
            {s.agyIntegration.health==='conflict' ? 'Clean up & install' :
             s.agyIntegration.health==='disabled' ? 'Enable' :
             s.agyIntegration.health==='needs_update' ? 'Update' : 'Install'}
          </button>}
      </div>
    </div>}
    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Claude Code · Codex · Gemini CLI</b>
          <span className="setting-tag on">Automatic</span>
        </div>
        <p>Lifecycle hooks and statusline telemetry inject per launch inside Geju — no global config files needed.</p>
      </div>
    </div>

    <h3>AI titles &amp; memory</h3>
    {s.summary ? (() => {
      const sum = s.summary
      const providerLabel = (p:string) => p==='codex' ? 'Codex CLI' : p==='agy' ? 'Antigravity' : p
      const effectiveProvider = sum.provider==='auto' ? (sum.activeProvider || sum.available[0] || '') : sum.provider
      const statusText = sum.provider==='off' ? 'Text-only'
        : !effectiveProvider ? 'No CLI found'
        : sum.activeModel ? `${providerLabel(effectiveProvider)} · ${sum.activeModel}`
        : `${providerLabel(effectiveProvider)} · auto-fast`
      return <>
        <div className="setting">
          <div className="setting-copy">
            <div className="setting-head">
              <b>Background CLI summarizer</b>
              <span className={'setting-tag'+(sum.provider!=='off' && effectiveProvider?' on':'')}>{statusText}</span>
            </div>
            <p>Runs an invisible ephemeral CLI worker after each completed turn to keep sidebar titles current when topics shift, fill the pane header summary, and sharpen ChiefMem entries.</p>
            <details className="setting-more">
              <summary>How it works</summary>
              <ul>
                <li>Uses your existing CLI login — no separate API key required.</li>
                <li>Runs in an isolated, read-only, tool-less background thread so it never steals focus or clutters session history.</li>
                <li>Never overwrites panes you manually renamed or ChiefMem entries you edited.</li>
                <li>Falls back cleanly to instant zero-LLM text extraction when offline or set to <b>Off</b>.</li>
              </ul>
            </details>
          </div>
          <div className="setting-actions">
            <select aria-label="Summary provider" value={sum.provider} onChange={e=>post('summaryProvider',{text:e.target.value})}>
              <option value="auto">Auto (fastest CLI)</option>
              <option value="codex" disabled={!sum.available.includes('codex')}>Codex CLI</option>
              <option value="agy" disabled={!sum.available.includes('agy')}>Antigravity (agy)</option>
              <option value="off">Off (text-only)</option>
            </select>
          </div>
        </div>
        {sum.provider!=='off' && <div className="setting">
          <div className="setting-copy">
            <div className="setting-head">
              <b>Summary model</b>
              {!sum.model && <span className="setting-tag">Auto (fast)</span>}
            </div>
            <p>Leave blank to automatically pick the fastest lightweight model available (e.g. Luna / mini / Sol with minimal reasoning), or enter a model slug to pin one.</p>
          </div>
          <div className="setting-actions">
            <input className="setting-input" aria-label="Summary model override" placeholder="Auto (fast)"
              key={sum.model} defaultValue={sum.model} maxLength={80}
              onBlur={e=>{ const v=e.currentTarget.value.trim(); if (v!==sum.model) post('summaryModel',{text:v}) }}
              onKeyDown={e=>{ if (e.key==='Enter') e.currentTarget.blur() }}/>
          </div>
        </div>}
      </>
    })() :
      <div className="setting"><div className="setting-copy"><div className="setting-head"><b>Background CLI summarizer</b></div><p>Rebuild and reopen Geju to enable background AI titles and memory summaries.</p></div></div>}

    <h3>Workspace · {title(w)}</h3>
    <p className="settings-scope-note">
      Per-workspace policies for <b>{title(w)}</b>.
      {s.workspaces.length > 1 ? ' Select another workspace in the sidebar to configure its settings.' : ' Policies reset cleanly when you quit Geju.'}
    </p>
    <BriefSettings s={s}/>

    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Approve tool prompts in UI &amp; phone</b>
          <span className="setting-tag">Claude · Codex</span>
          {toolReviewOn && <span className="setting-tag on">On</span>}
        </div>
        <p>Intercepts agent permission prompts (like shell commands or file edits) so you can approve or deny them in Geju or on a paired phone instead of hunting for the terminal.</p>
        <details className="setting-more">
          <summary>How it works</summary>
          <ul>
            <li>Holds supported prompts for up to <b>45 seconds</b> before falling back cleanly to the terminal.</li>
            <li>Applies only to Claude and Codex sessions launched <i>after</i> enabling; unsupported prompts stay in the terminal.</li>
          </ul>
        </details>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('toolReview',ws)}>{toolReviewOn?'Disable':'Enable'}</button>
      </div>
    </div>

    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Shared agent inbox</b>
          <span className="setting-tag">Claude · Codex MCP</span>
          <span className="setting-tag">CLI</span>
          {w.cooperate && <span className="setting-tag on">On</span>}
        </div>
        <p>Gives agents in this workspace a shared task queue so Chief or one agent can hand off work to another without typing into each other’s terminals.</p>
        {w.cooperate && <p className="setting-status" role="status">{s.controller.status!=='ready' ? 'Controller offline' :
          inbox ? inbox.pending+' waiting · '+inbox.claimed+' claimed' : 'Checking inbox…'}
          {' · '}Agents check for work with <code>geju inbox</code>.</p>}
        <details className="setting-more">
          <summary>How it works</summary>
          <ul>
            <li>Scoped to <b>{title(w)}</b> for this session only (resets on quit).</li>
            <li>Newly launched Claude and Codex sessions automatically receive MCP inbox tools; <code>agy</code> and shell sessions can use <code>geju inbox</code> directly.</li>
            <li>Messages are queued and claimed cooperatively — never keystroke-injected into a live terminal.</li>
          </ul>
        </details>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('cooperate',ws)}>{w.cooperate?'Disable':'Enable'}</button>
      </div>
    </div>

    {unsupported.length>0 && <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Agent tracking</b>
          <span className="setting-tag">Warning</span>
        </div>
        <p>Some callbacks had an unfamiliar format. Check these agents in their terminals before relying on status:</p>
        {unsupported.map(p=><p key={p.id}>{p.alias||p.title||p.agent} · {p.unsupportedCallbacks} unrecognized</p>)}
      </div>
    </div>}

    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>OptMem memory compression</b>
          <span className={'setting-tag'+(w.disclose?' on':'')}>{w.disclose?'OpenAI · reviewed':'Local only'}</span>
        </div>
        <p>Compacts long memory trees in Chief and Manifold. Defaults to deterministic local folding so nothing leaves your Mac.</p>
        <details className="setting-more">
          <summary>How it works</summary>
          <ul>
            <li><b>Local only:</b> Compresses memory locally with zero external API calls.</li>
            <li><b>Allow review:</b> Lets you send selected memory entries to OpenAI for semantic summarization — you inspect and approve every request first. Independent of Codex briefings.</li>
          </ul>
        </details>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('disclose',ws)}>{w.disclose?'Use local only':'Allow review'}</button>
      </div>
    </div>

    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>OpenAI API key</b>
          <span className="setting-tag">macOS Keychain</span>
        </div>
        <p>Optional API key stored in your Keychain, used only when OpenAI memory compression is enabled above.</p>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('apiKey')}>Manage…</button>
      </div>
    </div>

    <h3>Phone relay</h3>
    <p className="settings-scope-note">
      Monitor one workspace and optionally approve prompts or stage replies from your phone while away from your desk.
    </p>
    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Mobile companion</b>
          <span className={'setting-tag'+(s.relay.running?' on':'')}>
            {s.relay.running?'Sharing '+(relayHere?'this workspace':'another workspace'):s.relay.enabled?'Connecting…':'Off'}
          </span>
        </div>
        <p>Mirrors this workspace to a private mobile web app over Tailscale Serve or local port <code>{s.relay.port}</code>.</p>
        <details className="setting-more">
          <summary>How it works</summary>
          <ul>
            <li>Generates a one-time pairing link that expires after 2 minutes.</li>
            <li>Starts <b>read-only</b>; once running you can turn on limited controls (draft replies &amp; tool approvals) and Web Push notifications.</li>
          </ul>
        </details>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('relay',ws)}>{s.relay.enabled?'Stop relay':'Start relay'}</button>
      </div>
    </div>
    {s.relay.enabled && relayHere && <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Phone permissions</b>
          <span className={'setting-tag'+(s.relay.control?' on':'')}>{s.relay.control?'Limited controls':'Read only'}</span>
        </div>
        <p>Allow your paired phone to stage replies and approve tool prompts. Changing permissions issues a fresh pairing link.</p>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('relayControl',ws)}>{s.relay.control?'Read only':'Controls…'}</button>
        <button className="primary" disabled={!s.relay.running} onClick={()=>post('copyLink',ws)}>Copy link</button>
      </div>
    </div>}
    {s.relay.enabled && relayHere && <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Web Push notifications</b>
          <span className={'setting-tag'+(s.relay.push?' on':'')}>{s.relay.push?'Allowed':'Off'}</span>
        </div>
        <p>Send mobile push alerts when an agent finishes or needs input. Changing this resets pairing.</p>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('relayPush',ws)}>{s.relay.push?'Disable':'Allow…'}</button>
      </div>
    </div>}

    <h3>System · {s.profile}</h3>
    {s.devStatus && <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Hot reload (DEV)</b>
          <span className={'setting-tag'+(s.devStatus.state==='live'?' on':s.devStatus.state==='rebuild'?' warn':(s.devStatus.state==='paused'||s.devStatus.state==='error')?' err':'')}>
            {s.devStatus.state==='live'?'Live':s.devStatus.state==='rebuild'?'Rebuild DEV':s.devStatus.state==='paused'?'Rebuild required':s.devStatus.state==='error'?'Build error':'Watcher off'}
          </span>
        </div>
        <p>{s.devStatus.reason || 'CSS, React UI, and controller edits hot-reload automatically while npm run dev is running.'}</p>
        {s.devStatus.files.length>0 && <p className="setting-meta">Native edits pending rebuild: {s.devStatus.files.join(', ')}</p>}
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('reload')}>Reload UI</button>
      </div>
    </div>}
    <div className="setting">
      <div className="setting-copy">
        <div className="setting-head">
          <b>Background controller</b>
          <span className={'setting-tag'+(s.controller.status==='ready'?' on':'')}>{s.controller.status}</span>
        </div>
        <p>Local sidecar process powering OptMem memory, the agent inbox, standup briefings, and Phone Relay. Restarting it or reloading the UI never closes your terminals.</p>
        <p className="setting-meta">{s.controller.hint||'Generation '+s.controller.gen+' · '+s.controller.startup+' ms to connect'}</p>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('restart')}>Restart</button>
        {!s.devStatus && <button className="plain" onClick={()=>post('reload')}>Reload UI</button>}
      </div>
    </div>
  </div>
}
