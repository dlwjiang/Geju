import * as React from 'react'
import type { Approval, DesktopSnapshot, Space, Ticket, TicketStatus, Task } from '../protocol/types.ts'
import { act, agents, post, title } from './bridge'
import { Icon, Tool } from './icons'

type Props = {s:DesktopSnapshot; w:Space}
const statuses:TicketStatus[] = ['Todo','Live','Needs You','Review','Done','Interrupted']
const columns = [
  {label:'Needs you',list:['Needs You']},
  {label:'Live',list:['Live','Todo']},
  {label:'Review',list:['Review','Interrupted']},
  {label:'Done',list:['Done']},
]
const nonce = ()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('')
function Offline({s}:Pick<Props,'s'>) {
  if(s.controller.status==='ready')return null
  return <div className="warning"><Icon name="alert"/><span>{s.controller.hint||'Connecting to the controller. Your terminals are available.'}</span>
    <button onClick={()=>post('restart')}>Retry</button></div>
}
function Reviews({s,w}:Props) {
  return <>{s.reviews.map(item=><div className="approval-card" key={item.review}>
    <div className="eyebrow">Tool request</div>
    <p>{item.title} · {w.panes.find(p=>p.id===item.target)?.title}</p>
    <button className="plain" onClick={()=>post('reviewTool',{...item})}>Review arguments…</button>
  </div>)}</>
}
function ApprovalCard({item,w}:{item:Approval;w:Space}) {
  const p = w.panes.find(x=>x.id===item.target && x.incarnation===item.incarnation)
  const decide = (choice:string)=>post('resolve',{choice,approval:item.id,digest:item.digest,revision:item.revision})
  return <div className="approval-card">
    <div className="eyebrow">Review delivery</div><b>{p?.title || 'Agent unavailable'}</b>
    <p>{item.text}</p>
    <div className="row"><button className="plain" onClick={()=>decide('deny')}>Decline</button>
      <button className="primary" disabled={!p} onClick={()=>decide('allow')}>Send to inbox</button>
    </div>
  </div>
}

function TicketCard({ticket:t,w}:{ticket:Ticket;w:Space}) {
  const pane = w.panes.find(x=>x.id===t.surface && x.incarnation===t.incarnation)
  const id = {ticket:t.id,revision:t.revision}
  return <article className="ticket-card">
    <div className="row">
      <span className="ticket-id">{t.id.slice(0,6).toUpperCase()}</span>
      <span className="grow"/>
      {t.pinned && <Tool name="pin" on size={13} label="Resume automatic updates" hit={()=>post('resetTicket',id)}/>}
      <Tool name="pencil" size={13} label="Rename ticket" hit={()=>post('ticketName',{...id,text:t.title})}/>
    </div>
    <button className="ticket-title" disabled={!pane} onClick={()=>pane && act('select',pane)}>{t.title}</button>
    {t.message && <p>{t.message}</p>}{t.summary && <p className="summary">{t.summary}</p>}
    <div className="row ticket-labels">
      <span>{t.agent==='shell'?'Manual':agents[t.agent]}</span>
      {pane && <Tool name="pop" label="Open terminal" size={13} hit={()=>act('select',pane)}/>}
      {w.disclose && <Tool name="bolt" label="Review a summary request" size={13} hit={()=>post('enrich',id)}/>}
    </div>
    <select aria-label={'Status of '+t.title} value={t.status} onChange={e=>post('moveTicket',{...id,status:e.target.value})}>
      {statuses.map(status=><option key={status}>{status}</option>)}
    </select>
  </article>
}
export function BoardView({s,w}:Props) {
  const tickets = (s.board.tickets || []).filter(t=>t.workspace===w.id)
  const approvals = (s.board.approvals || []).filter(x=>x.workspace===w.id)
  const [history,setHistory] = React.useState(false)
  return <div className="board panel">
    <div className="panel-heading"><div><div className="eyebrow">{title(w)}</div><h1>Ticket board</h1></div>
      <div className="grow"/><button className="plain" aria-pressed={history} onClick={()=>setHistory(!history)}>
        {history?'Hide history':'Show history'}</button>
      <button className="primary" onClick={()=>post('createTicket',{nonce:nonce()})} disabled={s.controller.status!=='ready'}><Icon name="plus" size={14}/>New ticket</button>
    </div>
    <Offline s={s}/>
    <Reviews s={s} w={w}/>
    {approvals.map(item=><ApprovalCard key={item.id} item={item} w={w}/>)}
    {!tickets.length && <div className="empty">
      <Icon name="board" size={22}/><b>No tickets in this workspace</b>
      <p>Start an agent or create a ticket. Completed turns move to Review until you mark them Done.</p>
    </div>}
    <div className="columns">{columns.map(({label,list})=>{
      const matches = tickets.filter(t=>list.includes(t.status) && (history||t.status!=='Interrupted'))
      return <section key={label} className="lane">
        <h3><i className="dot"/>{label}<span>{matches.length}</span></h3>
        {matches.map(t=><TicketCard key={t.id} w={w} ticket={t}/>)}
        {!matches.length && <div className="lane-empty">No tickets</div>}
      </section>
    })}</div>
  </div>
}
function TaskRow({task,w}:{task:Task;w:Space}) {
  const pane = w.panes.find(p=>p.id===task.target)
  const live = ['Pending','Claimed'].includes(task.state)
  return <div className="task"><div className="row"><b className="truncate">{pane?.title||'Former session'}</b>
    <span className="grow"/><span>{task.state}</span>
    {live && <Tool name="close" size={12} label="Cancel task" hit={()=>post('cancelTask',{task:task.id})}/>}</div>
    <p>{task.text}</p>{task.result && <p>{task.result}</p>}
  </div>
}

export function Chief({w,s}:Props) {
  const [text,changeText] = React.useState(s.composition || '')
  const setText = (value:string)=>{
    changeText(value)
    post('compose',{workspace:w.id,text:value})
  }
  const [mode,setMode] = React.useState('askChief')
  const chat = (s.board.chat||[]).filter(x=>x.workspace===w.id)
  const approvals = (s.board.approvals||[]).filter(x=>x.workspace===w.id)
  const tasks = (s.board.tasks||[]).filter(x=>x.workspace===w.id)
  const [target,setTarget] = React.useState(s.active)
  const choices = w.panes.filter(p=>p.agent!=='shell')
  const selected = choices.find(p=>p.id===target) || choices[0]
  const busy = s.controller.status!=='ready' || s.asking
  const [tab,setTab] = React.useState('chat')
  const end = React.useRef<HTMLDivElement>(null)
  React.useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[chat.at(-1)?.id,tab])
  const submit = ()=>{
    const body = text.trim()
    if (!body || busy) return
    if (mode==='delegate') {
      if (!w.cooperate || !selected) return
      act('delegate',selected,{text:body,nonce:nonce()})
    } else post(mode,{text:body,nonce:nonce()})
    if (mode==='askChief') setText('')
    setTab('chat')
  }
  return <aside className="chief panel">
    <div className="row chief-top"><Icon name="chief" size={17}/><b>Chief</b><span className="grow"/>
      <Tool name="close" label="Close Chief" hit={()=>post('chief')}/></div>
    <div className="switch">
      <button aria-pressed={tab==='chat'} onClick={()=>setTab('chat')}>Conversation</button>
      <button aria-pressed={tab==='inbox'} onClick={()=>setTab('inbox')}>Tasks · {tasks.length}</button></div>
    <Offline s={s}/>
    <div className="chat-scroll">
      <Reviews s={s} w={w}/>
    {approvals.map(item=><ApprovalCard key={item.id} item={item} w={w}/>)}
      {tab==='inbox' ? <>
        {!tasks.length && <p>No delegated tasks yet.</p>}
        {tasks.map(t=><TaskRow key={t.id} task={t} w={w}/>)}
      </> : <>
        {!chat.length && <div className="intro">
          <h2>What needs attention?</h2>
          <p>Local Chief reads the workspace status and tickets. Try a quick summary or draft a task for an agent.</p>
          {['Summarize this workspace','What needs me?','Show pending tasks'].map(q=>
            <button key={q} disabled={busy} onClick={()=>post('askChief',{text:q,nonce:nonce()})}>{q}<Icon name="arrow" size={14}/></button>)}
        </div>}
        {chat.map(line=><div key={line.id} className={'chat '+line.role}>
          <div className="row"><b>{line.role==='you'?'You':line.role==='provider'?'Chief · OpenAI':'Chief · Local'}</b>
            <span className="grow"/><Tool name="copy" size={13} label="Copy" hit={()=>post('copyText',{text:line.text})}/></div>
          <p>{line.text}</p>
        </div>)}
        {s.asking && <p aria-live="polite">Waiting for OpenAI…</p>}
        {chat.length>0 && <button className="subtle" onClick={()=>post('clearChat')}>Clear conversation</button>}
        <div ref={end}/>
      </>}
    </div>
    <div className="compose">
      <div className="row">
        <select value={mode} aria-label="Chief action" onChange={e=>setMode(e.target.value)}>
          <option value="askChief">Ask locally</option>
          <option value="delegate" disabled={!w.cooperate}>Send a task</option>
          <option value="askProvider" disabled={!w.disclose}>Review with OpenAI</option>
        </select>
        <span className="grow"/><Tool name="gear" label="Workspace settings" hit={()=>post('settings')}/>
      </div>
      {(mode==='delegate'||choices.length>0) && <select aria-label="Target agent" value={selected?.id??''} onChange={e=>setTarget(e.target.value)}>
        {choices.length ? choices.map(p=><option key={p.id} value={p.id}>{agents[p.agent]} · {p.title}</option>) : <option>No agents connected</option>}
      </select>}
      <textarea aria-label="Message" placeholder={mode==='delegate'?'Describe a task for this agent…':mode==='askProvider'?'Question for review…':'Ask about blockers, work or tasks…'}
        value={text} maxLength={1200} onChange={e=>setText(e.target.value)} onKeyDown={e=>{
          if (e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {e.preventDefault();submit()}
        }}/>
      <div className="row">
        <Tool name="copy" label="Copy draft" disabled={!text} hit={()=>post('copyText',{text})}/>
        {selected && <button className="subtle" disabled={!text} onClick={()=>act('draft',selected,{text})}>Review paste</button>}
        <span className="grow"/>
        <button className="primary" disabled={busy||!text.trim()||mode==='delegate'&&!selected} onClick={submit}>
          {mode==='askChief'?'Ask':'Review'}<Icon name="send" size={13}/></button>
      </div>
    </div>
  </aside>
}

export function Preferences({s,w}:Props) {
  const relayHere = s.relay.workspace===w.id
  return <div className="panel settings">
    <div className="panel-heading"><h1>Settings</h1><div className="grow"/><Tool name="close" label="Back to terminal" hit={()=>post('terminal')}/></div>
    <h3>Workspace · {title(w)}</h3>
    <div className="setting"><div><b>Review tool requests</b>
      <p>New Claude and Codex sessions can wait 45 seconds for a decision here or on a paired phone with controls. Unsupported requests stay in the terminal.</p></div>
      <button className="plain" onClick={()=>post('toolReview')}>{w.id===s.current && s.toolReview?'Disable':'Enable'}</button></div>
    <div className="setting"><div><b>Agent inbox</b>
      <p>Allow cooperative messages and tasks within this workspace for this session. Relaunch agents to pick up MCP tools.</p></div>
      <button className="plain" onClick={()=>post('cooperate')}>{w.cooperate?'Disable':'Enable'}</button></div>
    <div className="setting"><div><b>{w.disclose?'Reviewed requests':'Local only'}</b>
      <p>Chief uses local status and tickets. Optional OpenAI requests require review every time. Terminal contents stay out of provider prompts.</p></div>
      <button className="plain" onClick={()=>post('disclose')}>{w.disclose?'Use local only':'Allow review'}</button></div>
    <div className="setting"><div><b>OpenAI key</b><p>Manage the key in this app’s macOS Keychain entry.</p></div>
      <button className="plain" onClick={()=>post('apiKey')}>Manage…</button></div>
    <h3>Phone relay</h3>
    <div className="setting"><div><b>{s.relay.running?'Sharing '+(relayHere?'this workspace':'another workspace'):s.relay.enabled?'Connecting…':'Sharing off'}</b>
      <p>Use a private Tailscale Serve address or local port {s.relay.port}. Pairing links expire in two minutes.</p></div>
      <button className="plain" onClick={()=>post('relay')}>{s.relay.enabled?'Stop relay':'Start relay'}</button></div>
    {s.relay.enabled && relayHere && <div className="setting"><div><b>{s.relay.control?'Limited controls':'Read only'}</b>
      <p>Changing control permissions requires a new pairing link.</p></div>
      <button className="plain" onClick={()=>post('relayControl')}>{s.relay.control?'Read only':'Controls…'}</button>
      <button className="primary" disabled={!s.relay.running} onClick={()=>post('copyLink')}>Copy link</button></div>}
    {s.relay.enabled && relayHere && <div className="setting"><div><b>Web Push</b>
      <p>Allow paired devices to subscribe through their push service. Changing this option resets pairing.</p></div>
      <button className="plain" onClick={()=>post('relayPush')}>{s.relay.push?'Disable':'Allow…'}</button></div>}
    <h3>Appearance</h3>
    <div className="setting"><div><b>Workspace palette</b><p>Changes the workspace chrome. Terminal colors follow Ghostty.</p></div>
      <select aria-label="Palette" value={s.theme} onChange={e=>post('theme',{text:e.target.value})}>
        <option value="luminance">Dark Trench</option><option value="stone">Stone</option><option value="sage">Sage</option>
      </select></div>
    <h3>{s.profile}</h3>
    <div className="setting"><div><b>Controller · {s.controller.status}</b>
      <p>{s.controller.hint||'Generation '+s.controller.gen+' · '+s.controller.startup+' ms to connect'}</p></div>
      <button className="plain" onClick={()=>post('restart')}>Restart</button>
      <button className="plain" onClick={()=>post('reload')}>Reload UI</button></div>
  </div>
}
