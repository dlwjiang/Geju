import * as React from 'react'
import type { DesktopSnapshot, Pane, Space } from '../protocol/types.ts'
import { act, age, agents, leaf, post, states, tilde, title } from './bridge'
import { Icon, Mark, Tool } from './icons'

function FlightStrip({p,now,active}:{p:Pane;now:number;active:boolean}) {
  const agent = p.agent !== 'shell'
  const first = p.questions[0] || p.notice
  const name = p.alias || (agent && (p.title === p.agent || !p.title) ? agents[p.agent] : p.title || leaf(p.cwd))
  const sub = first || (p.resumable ? 'Resume '+agents[p.resumable as keyof typeof agents] : tilde(p.cwd))
  return <div className={'strip '+p.status+(active?' current':'')} data-strip={p.id}>
    <button className="strip-body" onClick={()=>act('select',p)} onDoubleClick={()=>act('rename',p)}
      title={name+'\n'+tilde(p.cwd)+(first?'\n'+first:'')} aria-current={active?'true':undefined}>
      <span className="strip-glyph"><Icon name={agent?'agent':'terminal'} size={15}/></span>
      <span className="strip-label">
        <span className="strip-primary"><b className="truncate">{name}</b>
          {p.workers>0 && <span className="count">×{p.workers}</span>}
          {p.unread && <i className="unread"/>}
        </span>
        <span className={'strip-secondary truncate'+(first?' highlight':'')}>{sub}</span>
      </span>
      <span className="strip-end">
        <span className="strip-current"><i className="dot"/>
          {p.stale ? 'Paused' : p.status === 'serving' ? ':'+p.ports[0] : states[p.status]}</span>
        <span className="strip-go">Open <Icon name="arrow" size={11}/></span>
        <span className="elapsed">{age(p.changedAt||p.created,now)}</span>
      </span>
    </button>
    {p.resumable && <button className="resume" onClick={()=>act('resume',p)}><Icon name="retry" size={12}/>Resume</button>}
    {(p.ports.length>1 || p.ports.length===1 && p.status!=='serving') &&
      <div className="ports">{p.ports.map(port=><span key={port}>:{port}</span>)}</div>}
  </div>
}

const priority = {approve:0,swarm:1,running:2,done:3,ready:4,unknown:5,serving:6,shell:7}
function WorkspaceRow({w,active,index,now,focused}:{w:Space;active:boolean;index:number;now:number;focused:string}) {
  const [fold,setFold] = React.useState(false)
  const [over,setOver] = React.useState(false)
  const here = w.panes.find(p=>p.id===w.active)!
  const blocked = w.panes.filter(p=>p.status==='approve').length
  const unread = w.panes.filter(p=>p.unread).length
  const groups = [w.panes.filter(p=>p.agent!=='shell').sort((a,b)=>priority[a.status]-priority[b.status]),
    w.panes.filter(p=>p.agent==='shell')]
  React.useLayoutEffect(()=>{ if (active) setFold(false) },[active,focused])
  return <section className={'workspace'+(active?' selected':'')+(over?' drop':'')} aria-label={title(w)}
    onDragOver={e=>{ if(e.dataTransfer.types.includes('text/geju-workspace')){e.preventDefault();setOver(true)} }}
    onDragLeave={e=>{ if(!e.currentTarget.contains(e.relatedTarget as Node|null)) setOver(false) }}
    onDrop={e=>{
      e.preventDefault();setOver(false)
      const target = e.dataTransfer.getData('text/geju-workspace')
      if (target) post('reorder',{target,index})
    }}>
    <div className="project">
      <button title={fold?'Expand':'Collapse'} className="fold" onClick={()=>setFold(!fold)}><Icon name={fold?'right':'down'} size={13}/></button>
      <button className="project-name" draggable onClick={()=>act('select',here)} onDoubleClick={()=>post('workspaceName',{target:w.id})}
        title={w.home} onDragStart={e=>e.dataTransfer.setData('text/geju-workspace',w.id)}>
        {w.pinned ? <Icon name="pin" size={14}/> : <Icon name="folder" size={15}/>}
        <b className="truncate">{title(w)}</b>
      </button>
      <span className="project-meta">{blocked>0?<span className="badge red">{blocked}</span>:unread>0?<span className="badge blue">{unread}</span>:
        index<9?<kbd>⌘{index+1}</kbd>:w.panes.length}</span>
      <div className="project-tools">
        <Tool name="pencil" label="Rename workspace" size={14} hit={()=>post('workspaceName',{target:w.id})}/>
        <Tool name="pin" label={w.pinned?'Unpin':'Pin'} size={14} on={w.pinned} hit={()=>post('pin',{target:w.id})}/>
      </div>
    </div>
    {!fold && <>
      <div className="project-path">
        {here.branch && <span className="branch"><Icon name="branch" size={12}/><span className="truncate">{here.branch}</span></span>}
        <span className="truncate" title={w.home}>{tilde(w.home)}</span>
      </div>
      {groups.map((list,i)=>list.length>0 && <div className="strip-group" key={i}>
        {groups[0].length>0 && <div className="eyebrow group-heading">{i===0?'Agents':'Shells'} <span>{list.length}</span></div>}
        {list.map(p=><FlightStrip key={p.id} p={p} now={now} active={p.id===focused}/>)}
      </div>)}
    </>}
  </section>
}
const MemoRow = React.memo(WorkspaceRow,(a,b)=>a.now===b.now && a.index===b.index && a.active===b.active &&
  a.focused===b.focused && JSON.stringify(a.w)===JSON.stringify(b.w))
export function Rail({s,w}:{s:DesktopSnapshot;w:Space}) {
  const [now,setNow] = React.useState(Date.now)
  const [query,setQuery] = React.useState('')
  const [picker,setPicker] = React.useState(false)
  const scroll = React.useRef<HTMLDivElement>(null)
  const unread = s.workspaces.flatMap(x=>x.panes).filter(p=>p.unread).length
  React.useEffect(()=>{
    const timer = setInterval(()=>setNow(Date.now()),30000)
    return ()=>clearInterval(timer)
  },[])
  // Group headers can grow above the current strip as sessions attach.
  // Leave an intentional scroll alone during ordinary title/output updates.
  const shape=s.workspaces.map(workspace=>workspace.id+workspace.panes.map(p=>
    (p.agent==='shell'?'s':'a')+(p.resumable?'r':'')+(p.ports.length?'p':'')).join('')).join('/')
  React.useLayoutEffect(()=>{setQuery('');setPicker(false)},[s.active])
  React.useLayoutEffect(()=>{
    if (query) return
    const node = scroll.current?.querySelector('[data-strip="'+s.active+'"]')
    const row=node?.closest('.workspace')
    const item=row && row.clientHeight <= (scroll.current?.clientHeight || 0) ? row : node
    item?.scrollIntoView({block:'nearest'})
  },[s.active,shape,query])
  const filter = query.trim().toLowerCase()
  return <aside className="rail" aria-label="Workspaces">
    <div className="brand"><Mark/><span>geju</span>{s.profile.endsWith('DEV') && <small>DEV</small>}
      <div className="grow"/><Tool name="sidebar" label="Hide sidebar  ⌘B" hit={()=>post('sidebar')}/>
    </div>
    <div className="rail-actions">
      <button className="new-space" onClick={()=>post('workspace')}><Icon name="plus" size={15}/>New workspace <kbd>⌘T</kbd></button>
      <Tool name="open" label="Open folder  ⌘O" hit={()=>post('open')}/>
    </div>
    <div className="rail-search"><Icon name="search" size={14}/><input spellCheck={false} type="text"
      placeholder="Filter workspaces" aria-label="Filter workspaces" value={query} onChange={e=>setQuery(e.target.value)}
      onKeyDown={e=>{ if(e.key==='Escape'){setQuery('');act('select',w.panes.find(p=>p.id===w.active)!)} }}/>
      {query && <Tool name="close" size={13} label="Reset filter" hit={()=>setQuery('')}/>}
    </div>
    <div className="list-heading"><div className="eyebrow">Workspaces <span>{s.workspaces.length}</span></div>
      <button title="Next unread  ⇧⌘U" onClick={()=>post('nextAttention')} className={unread?'has-unread':''}><Icon name="bell" size={13}/>{unread||''}</button>
    </div>
    <div ref={scroll} className="spaces">
      {s.workspaces.map((space,i)=>{
        const haystack = [title(space),space.home,...space.panes.flatMap(p=>[p.title,p.agent,p.branch,p.cwd,...p.ports])].join(' ')
        if(filter && !haystack.toLowerCase().includes(filter)) return null
        return <MemoRow key={space.id} w={space} index={i} active={space.id===s.current} focused={space.id===s.current?s.active:''} now={now}/>
      })}
      {filter && <span className="no-matches">No matching workspaces</span>}
    </div>
    <div className="launcher">
      {picker && <div className="agents" onKeyDown={e=>{if(e.key==='Escape')setPicker(false)}}>
        <div className="eyebrow">New tab in {title(w)}</div>
        {(['codex','claude','agy','gemini'] as const).map(agent=>
          <button key={agent} onClick={()=>{post('newAgent',{text:agent});setPicker(false)}}>
            <Icon name="agent"/>{agents[agent]}<code>{agent}</code>
          </button>)}
      </div>}
      <button className="launch" onClick={()=>setPicker(!picker)} aria-expanded={picker}><Icon name="plus"/>New agent
        <div className="grow"/><Icon name={picker?'down':'up'} size={13}/></button>
    </div>
    <div className="rail-footer">
      <button title="Workspace settings" onClick={()=>post('settings')}>
        <i className={'dot status-'+s.controller.status}/>{w.disclose?'Review before sending':'Local only'}
      </button><span className="grow"/>
      <Tool name="phone" label={s.relay.running?'Relay online':'Phone relay'} on={s.relay.running} hit={()=>post('settings')}/>
      <Tool name="gear" label="Settings  ⌘," on={s.mode==='settings'} hit={()=>post('settings')}/>
    </div>
  </aside>
}
