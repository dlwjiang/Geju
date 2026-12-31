import * as React from 'react'
import type { CoordinationMode, DesktopSnapshot, Space, UserConfigShortcut } from '../protocol/types.ts'
import { post, tilde, title } from './bridge'
import { Tool } from './icons'
import { CompletionSettings } from './completion'
import { BriefSettings } from './codex-brief'
import { AgentSetup } from './agent-setup'
import { configIssue, notificationMode, providerNames, summaryStatus } from './settings'

type Props = { s:DesktopSnapshot; w:Space }

function ShortcutSettings({shortcuts}:{shortcuts:UserConfigShortcut[]}) {
  const [filter, setFilter] = React.useState('')
  const [editing, setEditing] = React.useState<string|null>(null)
  const [draft, setDraft] = React.useState('')
  const query = filter.trim().toLowerCase()
  const customCount = shortcuts.filter(item=>item.custom).length
  const visible = query
    ? shortcuts.filter(item=>
        item.label.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query) ||
        item.binding.toLowerCase().includes(query) ||
        item.id.toLowerCase().includes(query))
    : shortcuts

  const groups:Array<{category:string; items:UserConfigShortcut[]}> = []
  for (const item of visible) {
    let group = groups.find(g=>g.category===item.category)
    if (!group) { group = {category:item.category, items:[]}; groups.push(group) }
    group.items.push(item)
  }

  const startEdit = (item:UserConfigShortcut) => {
    setEditing(item.id)
    setDraft(item.binding)
  }
  const commitEdit = (item:UserConfigShortcut) => {
    const next = draft.trim()
    setEditing(null)
    if (next !== item.binding) {
      post('setShortcut', {shortcutAction:item.id, binding:next})
    }
  }

  return <>
    <div className="shortcut-toolbar">
      <input
        className="setting-input shortcut-search"
        aria-label="Filter keyboard shortcuts"
        placeholder="Filter shortcuts (e.g. split, chief, cmd+d)…"
        value={filter}
        onChange={e=>setFilter(e.currentTarget.value)}
      />
      <div className="grow"/>
      {customCount>0 && <span className="setting-tag on">{customCount} custom</span>}
      <button className="plain" disabled={customCount===0} onClick={()=>post('resetShortcuts')}>
        Reset all defaults
      </button>
    </div>
    <p className="settings-scope-note">
      Use chord syntax like <code>cmd+shift+d</code>, <code>ctrl+alt+1</code>, or leave blank to unbind. Saved immediately to <code>config.json</code>.
    </p>
    {groups.length===0 && <p className="setting-meta">No shortcuts match “{filter}”.</p>}
    {groups.map(group=><div key={group.category} className="shortcut-group">
      <div className="shortcut-group-title">{group.category}</div>
      {group.items.map(item=>{
        const isEditing = editing===item.id
        return <div key={item.id} className="shortcut-row">
          <div className="shortcut-label">
            <span>{item.label}</span>
            {item.custom && <span className="setting-tag on">Custom</span>}
          </div>
          <div className="shortcut-controls">
            {isEditing ? <>
              <input
                autoFocus
                className="setting-input shortcut-edit-input"
                aria-label={`Shortcut for ${item.label}`}
                placeholder="e.g. cmd+shift+d (empty = unbind)"
                value={draft}
                maxLength={48}
                onChange={e=>setDraft(e.currentTarget.value)}
                onKeyDown={e=>{
                  if (e.key==='Enter') { e.preventDefault(); commitEdit(item) }
                  else if (e.key==='Escape') { e.preventDefault(); setEditing(null) }
                }}
              />
              <button className="primary" onClick={()=>commitEdit(item)}>Save</button>
              <button className="plain" onClick={()=>setEditing(null)}>Cancel</button>
            </> : <>
              <kbd className={'shortcut-kbd'+(item.binding?'':' unbound')}>{item.display}</kbd>
              <button className="plain" onClick={()=>startEdit(item)}>Edit</button>
              {item.custom && <button className="plain" onClick={()=>post('setShortcut',{shortcutAction:item.id,binding:item.defaultBinding})}>Reset</button>}
            </>}
          </div>
        </div>
      })}
    </div>)}
  </>
}

const coordinationModes:Record<CoordinationMode,{label:string; help:string}> = {
  off: { label:'Off', help:'Task sharing is off. Choose Manual to wake agents yourself or Auto to let Geju wake them.' },
  manual: { label:'Manual', help:'Agents can share tasks. Click Run on a waiting pane to wake the agent.' },
  auto: { label:'Auto', help:'Geju wakes idle agents and checks for tasks at the end of a turn. This can use credits.' },
}

function CoordinationSettings({s,w}:Props) {
  const mode = w.coordination
  const inbox = s.board.inbox?.workspace===w.id && s.board.inbox.policy===w.cooperationId ? s.board.inbox : null
  return <div className="setting">
    <div className="setting-copy">
      <div className="setting-head">
        <b>Agent coordination</b>
      </div>
      <p id="coordination-help">{mode ? coordinationModes[mode].help : 'Rebuild and reopen Geju to configure agent coordination.'}</p>
      {mode && mode!=='off' && <p className="setting-status" role="status">
        {s.controller.status!=='ready' ? 'Controller offline' : !inbox ? 'Checking inbox…' : <>
          {inbox.pending} waiting · {inbox.claimed} claimed
          {inbox.pending+inbox.claimed>0 && <> · Switching to <b>Off</b> closes open requests.</>}
        </>}
      </p>}
      <details className="setting-more">
        <summary>How it works</summary>
        <ul>
          <li>After enabling, start fresh Claude, Codex or local Antigravity sessions in <b>{title(w)}</b>. Install the Antigravity plugin once under App → Agents.</li>
          <li>Ask an agent to delegate a task to a peer. Geju sends a fixed inbox reminder only at an empty prompt. The peer claims the task to read it.</li>
          <li>Switching between Manual and Auto keeps the queue. Off ends outstanding tasks.</li>
        </ul>
      </details>
    </div>
    {mode && <div className="setting-actions">
      <div className="m-segments coordination-modes" role="group" aria-label="Agent coordination" aria-describedby="coordination-help">
        {(['off','manual','auto'] as const).map(option=>
          <button type="button" key={option} aria-pressed={mode===option}
            title={option==='off' ? 'Stop sharing tasks and close open requests.' : coordinationModes[option].help}
            onClick={()=>{ if (mode!==option) post('setCoordination',{workspace:w.id, policy:w.cooperationId??'', from:mode, mode:option}) }}>
            {coordinationModes[option].label}
          </button>)}
      </div>
    </div>}
  </div>
}

function Setting({label, tag, children, actions}:{
  label:string; tag?:React.ReactNode; children?:React.ReactNode; actions?:React.ReactNode
}) {
  return <div className="setting">
    <div className="setting-copy">
      <div className="setting-head"><b>{label}</b>{tag}</div>
      {children}
    </div>
    {actions && <div className="setting-actions">{actions}</div>}
  </div>
}

function Choices<T extends string>({label, options, value, change, disabled}:{
  label:string; options:Record<T,string>; value:T; change:(key:T)=>void; disabled?:boolean
}) {
  return <div className="m-segments" role="group" aria-label={label}>
    {(Object.keys(options) as T[]).map(key=><button type="button" key={key} disabled={disabled}
      aria-pressed={value===key} onClick={()=>{ if(key!==value) change(key) }}>{options[key]}</button>)}
  </div>
}

function Switch({label, on, change, disabled}:{label:string;on:boolean;change:(value:boolean)=>void;disabled?:boolean}) {
  return <button className="settings-switch" type="button" role="switch" aria-label={label} aria-checked={on}
    disabled={disabled} onClick={()=>change(!on)}><span/></button>
}

function PhoneSettings({s,w}:Props) {
  const relay=s.relay
  const sharing=s.workspaces.find(workspace=>workspace.id===relay.workspace)
  const current=relay.enabled ? relay.control?'control':'read' : 'off'
  const [access,setAccess]=React.useState<'off'|'read'|'control'>(current)
  const [push,setPush]=React.useState(relay.push)
  const dirty=access!==current || push!==relay.push
  const pairing=React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(()=>{
    if(dirty) pairing.current?.scrollIntoView({block:'nearest'})
  },[access,dirty])
  const scope={workspace:w.id,revision:relay.revision}
  function apply(next:typeof access) {
    post('configureRelay',{...scope,access:next,push:next!=='off' && push})
  }
  if(relay.enabled && relay.workspace!==w.id) return <Setting label="Phone relay" actions={sharing &&
    <button className="plain" onClick={()=>post('settingsWorkspace',{text:sharing.id,phone:true})}>View sharing</button>}>
    <p>Sharing {sharing?title(sharing):'another workspace'}. Only one workspace can be shared at a time.</p>
  </Setting>
  return <div className="phone-settings">
    <Setting label="Phone relay" actions={
      <Choices label="Phone access" options={{off:'Off',read:'Read only',control:'Limited controls'}}
        value={access} change={next=>{
          if(next==='off' && relay.enabled) apply(next)
          else { setAccess(next); if(next==='off') setPush(false) }
        }}/>}>
      <p>{relay.enabled ? (relay.running?'Sharing ':'Connecting to ')+title(w)+' · '+(relay.control?'Limited controls':'Read only')+(relay.push?' · Alerts on':' · Alerts off') :
        'Check on this workspace from your phone. Start with read-only access.'}</p>
      {access==='control' && <p>Controls include interrupting work and staging replies. {s.toolReview?
        'This phone can also approve supported tool requests.':'Enable tool approvals above to review requests on your phone.'}</p>}
    </Setting>
    {access!=='off' && <div ref={pairing} className="phone-pair">
      <label><input type="checkbox" checked={push} onChange={e=>setPush(e.currentTarget.checked)}/> Phone alerts</label>
      <p>{dirty ? relay.enabled?'Applying changes disconnects paired devices. Pair again with a new link.':
        'Use a Tailscale Serve address for your phone or the loopback address for this Mac.' :
        'Each pairing link works once and expires in two minutes.'}</p>
      <div className="setting-actions">
        {dirty ? <>
          <button className="plain" onClick={()=>{setAccess(current);setPush(relay.push)}}>Cancel</button>
          <button className="primary" onClick={()=>apply(access)}>{relay.enabled?'Apply and re-pair…':'Start sharing…'}</button>
        </> : <button className="primary" disabled={!relay.running} onClick={()=>post('copyLink',scope)}>Copy pairing link</button>}
      </div>
    </div>}
  </div>
}

function WorkspaceSettings({s,w}:Props) {
  const unsupported=w.panes.filter(p=>p.agent!=='shell' && p.unsupportedCallbacks)
  const status=s.summary && summaryStatus(s.summary)
  return <>
    <div className="settings-context">
      <select aria-label="Workspace" value={w.id} onChange={e=>post('settingsWorkspace',{text:e.target.value})}>
        {s.workspaces.map(space=><option key={space.id} value={space.id}>{title(space)}</option>)}
      </select>
      <span>Permissions reset when Geju quits.</span>
    </div>
    {unsupported.length>0 && <div className="settings-alert" role="status">
      Check agent tracking in {unsupported.map(p=>p.alias||p.title||p.agent).join(', ')}. Some callbacks were unrecognized.
    </div>}
    <CoordinationSettings s={s} w={w}/>
    <Setting label="Tool approvals" actions={<Switch label="Tool approvals" on={s.toolReview}
      change={value=>post('toolReview',{workspace:w.id,value})}/>}>
      <p>Review supported requests from new Claude and Codex sessions in Geju. A phone with controls can approve them too.</p>
      <details className="setting-more">
        <summary>How it works</summary>
        <ul><li>After 45 seconds, unanswered requests return to the terminal. Other prompts stay there.</li></ul>
      </details>
    </Setting>
    <BriefSettings s={s}/>
    <Setting label="Reviewed OpenAI requests" actions={
      <Choices label="Reviewed OpenAI requests" options={{off:'Off',review:'Ask every time'}}
        value={w.disclose?'review':'off'} change={choice=>post('disclose',{workspace:w.id,value:choice==='review'})}/>}>
      <p>Preview and approve each API request, including selected memory blocks. Uses the API key in App settings.</p>
      {status && <button className="settings-link" onClick={()=>post('openSettings',{text:'app'})}>
        Background summaries · {status.label} <span aria-hidden="true">→</span>
      </button>}
    </Setting>
    <section id="settings-phone" tabIndex={-1} aria-label="Phone relay">
      <PhoneSettings key={w.id+'-'+s.relay.revision} s={s} w={w}/>
    </section>
  </>
}

function SummarySettings({sum}:{sum:NonNullable<DesktopSnapshot['summary']>}) {
  const {target,label,tone}=summaryStatus(sum)
  const name=providerNames[target]
  return <Setting label="Background summaries" tag={<span role="status" className={'setting-tag '+tone}>{label}</span>}
    actions={<select aria-label="Summary provider" value={sum.provider} onChange={e=>post('summaryProvider',{text:e.target.value})}>
      <option value="off">Off</option>
      <option value="auto">Auto</option>
      <option value="codex" disabled={!sum.available.includes('codex')}>Codex</option>
      <option value="agy" disabled={!sum.available.includes('agy')}>Antigravity</option>
    </select>}>
    <p>{sum.disabled ? 'GEJU_SUMMARY_DISABLE is set. Geju uses text extraction.' :
      sum.provider==='off' ? 'Use text extraction for titles and local folding for memory.' :
      'Across all workspaces, Geju may send prompt, reply and memory excerpts to the selected CLI automatically. This can use credits.'}</p>
    {sum.provider==='auto' && !sum.disabled && <p>Auto prefers an installed Codex, then Antigravity.</p>}
    {name && <details key={target} className="setting-more model-override">
      <summary>{sum.model ? name+' model · '+sum.model : 'Customize '+name+' model'}</summary>
      <input className="setting-input" aria-label="Summary model override" placeholder="Provider default"
        key={sum.model} defaultValue={sum.model} maxLength={80}
        onBlur={e=>{const v=e.currentTarget.value.trim(); if(v!==sum.model) post('summaryModel',{text:v,provider:target})}}
        onKeyDown={e=>{
          if(e.key==='Escape'){e.stopPropagation(); e.currentTarget.value=sum.model; e.currentTarget.blur()}
          if(e.key==='Enter') e.currentTarget.blur()
        }}/>
      <p>Leave blank for automatic selection. Each provider remembers its own model.</p>
    </details>}
  </Setting>
}

function AgentSettings({s,locked}:{s:DesktopSnapshot;locked:boolean}) {
  const setup=s.setup, agy=s.agyIntegration, config=s.userConfig
  const found=setup?.installed.map(id=>providerNames[id] || id)
  return <>
    <h3>Agents</h3>
    {setup && <Setting label="Preferred Chief" actions={<>
      <select aria-label="Preferred Chief" value={setup.preferred} onChange={e=>post('chiefCli',{text:e.target.value})}>
        {['codex','claude','agy'].map(id=><option key={id} value={id} disabled={!setup.installed.includes(id)}>
          {providerNames[id]}{setup.installed.includes(id)?'':' (missing)'}
        </option>)}
      </select>
      <button className="plain setup-open" onClick={()=>post('agentSetupOpen')}>Agent setup…</button>
    </>}>
      <p>{found?.length ? 'Detected '+found.join(', ')+'.' : 'No supported CLI detected.'}
        {setup.running && ' Restart Chief to change the running agent.'}</p>
    </Setting>}
    {agy && <Setting label="Antigravity plugin"
      tag={<span className={'setting-tag'+(agy.health==='ready'?' on':'')}>{agy.summary}</span>}
      actions={agy.health==='ready' ?
        <button className="plain" onClick={()=>post('agySetup',{text:'uninstall'})}>Uninstall…</button> :
        <button className="plain" disabled={agy.health==='invalid_config'} onClick={()=>post('agySetup',{text:'install'})}>
          {agy.health==='conflict'?'Clean up & install…':agy.health==='disabled'?'Enable…':agy.health==='needs_update'?'Update…':'Install…'}
        </button>}>
      <p>{agy.detail}</p>
    </Setting>}
    {config && <Setting label="Claude Teams splits"
      actions={<Switch label="Claude Teams splits" disabled={locked} on={config.claudeTeamsSplits}
        change={value=>post('userConfigToggle',{field:'claudeTeamsSplits',value})}/>}>
      <p>Open Claude Code teammates in native Geju panes for new sessions.</p>
    </Setting>}
  </>
}

function MacNotifications({n}:{n:NonNullable<DesktopSnapshot['desktopNotifications']>}) {
  const denied=n.permission==='denied', unsupported=n.permission==='unsupported'
  return <Setting label="Mac notifications" tag={(denied || unsupported) &&
    <span className="setting-tag warn">{denied?'Blocked by macOS':'Unavailable'}</span>}
    actions={<Choices label="Mac notifications" value={notificationMode(n)} options={{off:'Off',silent:'Silent',sound:'Sound'}}
      change={text=>post('notificationMode',{text})}/>}>
    <p>Show banners and a Dock badge when another pane finishes, fails or needs you. Silent skips the chime.</p>
    {denied ? <button className="settings-link" onClick={()=>post('desktopNotificationSettings')}>Open System Settings…</button> :
      unsupported ? <p>Available in the signed app.</p> :
      n.enabled && <button className="settings-link" onClick={()=>post('desktopNotificationTest')}>
        {n.permission==='notDetermined'?'Request permission and test…':'Send test notification'}
      </button>}
  </Setting>
}

function RootDirectorySetting({value, disabled}:{value:string; disabled:boolean}) {
  const display = value ? tilde(value) : ''
  const [draft, setDraft] = React.useState(display)
  React.useEffect(() => { setDraft(display) }, [display])
  const commit = (raw:string) => {
    const next = raw.trim()
    // Use the saved path until the host accepts and publishes a change.
    setDraft(display)
    if (next === display || next === value) return
    post('setRootDirectory', {text: next})
  }
  return <Setting label="Root directory" actions={<>
    <input
      className="setting-input root-dir-input"
      aria-label="Root directory"
      placeholder="~ (default)"
      disabled={disabled}
      value={draft}
      maxLength={512}
      onChange={e => setDraft(e.currentTarget.value)}
      onBlur={e => commit(e.currentTarget.value)}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value=display; e.currentTarget.blur() }
        else if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
      }}
    />
    <button type="button" className="plain" disabled={disabled} onClick={() => post('chooseRootDirectory')}>Choose…</button>
    {value && <button type="button" className="plain" disabled={disabled} onClick={() => post('setRootDirectory', {text: ''})}>Reset</button>}
  </>}>
    <p>Starting folder for new default workspaces and all new terminals. Leave blank to start in your home folder and inherit the active pane’s directory.</p>
  </Setting>
}

function AppSettings({s}:{s:DesktopSnapshot}) {
  const cfg=s.userConfig, issue=configIssue(cfg), color=s.completionColor
  const [editingKeys,setEditingKeys]=React.useState(false)
  const [editingColor,setEditingColor]=React.useState(false)
  const count=cfg?.shortcuts.filter(item=>item.custom).length ?? 0
  return <>
    <AgentSettings s={s} locked={!!issue}/>
    <h3>Summaries and API access</h3>
    {s.summary && <SummarySettings sum={s.summary}/>}
    <Setting label="OpenAI API key" actions={<button className="plain" onClick={()=>post('apiKey')}>Manage…</button>}>
      <p>Stored in Keychain for {s.profile}. Only reviewed API requests use this key.</p>
    </Setting>
    <h3>Appearance and alerts</h3>
    <Setting label="App colors" actions={
      <select aria-label="App colors" value={s.theme} onChange={e=>post('theme',{text:e.target.value})}>
        <option value="luminance">Dark Trench</option><option value="stone">Stone</option><option value="sage">Sage</option>
      </select>}/>
    {cfg && <Setting label="Terminal colors" actions={
      <Choices label="Terminal colors" options={{geju:'Geju',ghostty:'Ghostty'}} disabled={!!issue}
        value={cfg.ghosttyTheme?'ghostty':'geju'} change={v=>post('userConfigToggle',{field:'ghosttyTheme',value:v==='ghostty'})}/>}>
      <p>Use Dark Trench or your Ghostty palette. Applies on relaunch.</p>
    </Setting>}
    {color && s.completionPalette && <>
      <Setting label="Completion color" actions={
        <button className="plain settings-swatch" aria-expanded={editingColor} onClick={()=>setEditingColor(v=>!v)}>
          <i style={{background:'linear-gradient(125deg,'+color.start+','+color.end+')'}}/>{color.name} · {editingColor?'Done':'Customize'}
        </button>}/>
      {editingColor && <CompletionSettings selected={color} palette={s.completionPalette}/>}
    </>}
    {s.petsEnabled!==undefined && <Setting label="Workspace pets" actions={
      <Switch label="Workspace pets" on={s.petsEnabled} change={value=>post('petsEnabled',{value})}/>}>
      <p>Hover in a background pane to play. Hold over another pet to switch toys. Shake side to side to drop kibble. The jar holds nine pieces and refills as pets eat. Click or enter the active pane to get back to work.</p>
    </Setting>}
    {s.desktopNotifications && <MacNotifications n={s.desktopNotifications}/>}
    {cfg && <>
      <h3>Terminal and keyboard</h3>
      <RootDirectorySetting value={cfg.rootDirectory ?? ''} disabled={!!issue}/>
      <Setting label="Restore scrollback and prompts" actions={<Switch label="Restore scrollback and prompts" disabled={!!issue}
        on={cfg.scrollbackRestore} change={value=>post('userConfigToggle',{field:'scrollbackRestore',value})}/>}>
        <p>Save recent terminal output and up to 48 prompts per resumable pane on this Mac. Turning this off clears saved copies.</p>
      </Setting>
      <Setting label="Keyboard shortcuts" tag={<span className="setting-tag">{cfg.shortcuts.length} bindings · {count} custom</span>}
        actions={<button className="plain edit-keys" aria-expanded={editingKeys} onClick={()=>setEditingKeys(v=>!v)}>
          {editingKeys?'Done':'Edit shortcuts'}</button>}/>
      {editingKeys && <fieldset className="shortcut-editor" aria-label="Keyboard shortcuts" disabled={!!issue}>
        <ShortcutSettings shortcuts={cfg.shortcuts}/>
      </fieldset>}
    </>}
  </>
}

function AdvancedSettings({s}:{s:DesktopSnapshot}) {
  const cfg=s.userConfig, issue=configIssue(cfg)
  return <>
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
        <p>Powers memory, task sharing, briefings and phone access. Restarting keeps terminals open.</p>
        <p className="setting-meta">{s.controller.hint||'Generation '+s.controller.gen+' · '+s.controller.startup+' ms to connect'}</p>
      </div>
      <div className="setting-actions">
        <button className="plain" onClick={()=>post('restart')}>Restart</button>
        {!s.devStatus && <button className="plain" onClick={()=>post('reload')}>Reload UI</button>}
      </div>
    </div>

    {cfg && <Setting label="Configuration file"
      tag={<span className={'setting-tag'+(issue?' warn':'')}>{cfg.state==='invalid'?'Unreadable':cfg.state==='changed'?'Changed':cfg.exists?'Loaded':'Defaults'}</span>}
      actions={<>
        {cfg.exists && <button className="plain" onClick={()=>post('reloadUserConfig')}>Reload file</button>}
        {cfg.exists && <button className="plain" onClick={()=>post('openUserConfig',{text:'reveal'})}>Reveal</button>}
        <button className="plain" onClick={()=>post('openUserConfig',{text:'edit'})}>{cfg.exists?'Open…':'Create and open…'}</button>
      </>}>
      <p className="setting-meta">{cfg.path}</p>
      <p>{issue || 'Stores terminal colors, root directory, history, Claude Teams splits and keyboard shortcuts.'}</p>
    </Setting>}
  </>
}

const tabs={workspace:'This workspace',app:'App',advanced:'Advanced'}
type Tab=keyof typeof tabs
function SettingsPanel({s,w}:Props) {
  const [tab,setTab]=React.useState<Tab>(s.settingsDestination==='advanced'?'advanced':s.settingsDestination==='app'?'app':'workspace')
  const panel=React.useRef<HTMLDivElement>(null)
  const focusPhone=React.useRef(s.settingsDestination==='phone')
  const issue=configIssue(s.userConfig)
  const trouble=s.controller.status==='failed' || s.controller.status==='retrying' ||
    s.devStatus?.state==='error' || s.devStatus?.state==='paused'
  React.useLayoutEffect(()=>{
    const el=panel.current
    if(!el) return
    el.scrollTop=0
    if(tab==='workspace' && focusPhone.current) {
      focusPhone.current=false
      const dest=el.querySelector<HTMLElement>('#settings-phone')
      dest?.focus({preventScroll:true})
      dest?.scrollIntoView({block:'nearest'})
    }
  },[tab,s.settingsVisit])
  return <div ref={panel} className="panel settings">
    <header className="settings-header">
      <div className="settings-title"><h1>Settings</h1><div className="grow"/>
        <Tool name="close" label="Back to terminal" hit={()=>post('terminal')}/>
      </div>
      <nav aria-label="Settings sections">
        {(Object.keys(tabs) as Tab[]).map(key=><button type="button" key={key} data-section={key}
          aria-pressed={tab===key} onClick={()=>setTab(key)}>{tabs[key]}</button>)}
      </nav>
    </header>
    {tab!=='advanced' && (issue || trouble) && <button className="settings-alert" onClick={()=>setTab('advanced')}>
      {issue || 'Check the background controller or developer build.'} <b>Advanced →</b>
    </button>}
    {tab==='workspace' ? <WorkspaceSettings s={s} w={w}/> :
      tab==='app' ? <AppSettings s={s}/> : <AdvancedSettings s={s}/>}
  </div>
}

export function Preferences({s,w}:Props) {
  if (s.setup?.open) return <AgentSetup setup={s.setup}/>
  return <SettingsPanel key={s.settingsVisit} s={s} w={w}/>
}
