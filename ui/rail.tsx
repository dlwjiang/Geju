import * as React from 'react'
import type { DesktopSnapshot, Space } from '../protocol/types.ts'
import { act, agents, post, tilde, title } from './bridge'
import { Icon, Tool } from './icons'
import { card, statusLabel, stripName, type Row } from './strips'
import { RailMenu, type Menu } from './rail-menu'
import { useReorder } from './reorder'

// Keep both ends of a long path. The full string stays in the tooltip.
function Path({text}:{text:string}) {
  const edge=Math.max(1,Math.ceil(text.length*.55))
  return <span className="short-path" title={text}>
    <span className="truncate">{text.slice(0,edge)}</span><span><span>{text.slice(edge)}</span></span>
  </span>
}

function FlightStrip({row,root,now,active}:{row:Row;root:string;now:number;active:boolean}) {
  const {p,status,path}=row
  const name=stripName(p,root,agents[p.agent])
  const hint=[name,p.questions[0] || p.notice,tilde(p.cwd)].filter(Boolean).join('\n')
  return <div className={'strip '+status+(active?' current':'')} data-strip={p.id}>
    <button className="strip-body" onClick={()=>act('select',p)} onDoubleClick={()=>act('rename',p)}
      title={hint} aria-current={active?'true':undefined}>
      <i className="led"/>
      <span className={'strip-name truncate'+(p.agent==='shell'?' mono':'')}>{name}</span>
      {path && <Path text={path}/>}
      <span className="grow"/>
      <span className="pill">{statusLabel(row,now)}</span>
      <i className="focus-mark"/>
    </button>
    {p.resumable && <button className="resume" onClick={()=>act('resume',p)}
      title={'Resume '+p.resumable+' in a new tab'}><Icon name="retry" size={12}/>Resume</button>}
  </div>
}

type CardProps = {
  w:Space; index:number; now:number; active:boolean; modern:boolean; editing:boolean
  edit:(id:string)=>void; menu:(popup:Menu)=>void
}
function WorkspaceRow({w,index,now,active,modern,editing,edit,menu}:CardProps) {
  const m=React.useMemo(()=>card(w),[w])
  const [fold,setFold]=React.useState(false)
  React.useLayoutEffect(()=>{ if (active) setFold(false) },[active,w.active])
  const here=w.panes.find(p=>p.id===w.active)!
  const rename=()=>modern?edit(w.id):post('workspaceName',{target:w.id})
  const subtitle=[m.root,m.branch].filter(Boolean).join(' · ')
  const state=active?' selected':m.blocked?' blocked':m.unread?' attention':m.cold?' cold':''
  if (editing) return <section className="workspace selected editing">
    <input autoFocus aria-label="Workspace name" placeholder="Workspace name" maxLength={64}
      defaultValue={title(w)} onFocus={event=>event.currentTarget.select()} onBlur={()=>edit('')}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing) return
        if (e.key==='Enter') {
          post('workspaceName',{target:w.id,text:e.currentTarget.value.trim()})
          edit('')
        } else if (e.key==='Escape') edit('')
      }}/>
  </section>
  return <section className={'workspace'+state+(fold?' folded':'')} aria-label={title(w)} data-space={w.id} data-index={index} data-pinned={w.pinned}
    onClick={e=>{ if (!(e.target as HTMLElement).closest('button')) act('select',here) }}
    onContextMenu={e=>{
      e.preventDefault()
      menu({kind:'workspace',id:w.id,x:e.clientX,y:e.clientY})
    }}>
    <div className="project">
      <button className="project-index" aria-expanded={!fold} title={fold?'Expand workspace':'Collapse workspace'}
        aria-label={(fold?'Expand ':'Collapse ')+title(w)} onClick={()=>setFold(!fold)}>
        <span>{index+1}</span><Icon name={fold?'right':'down'} size={13}/>
      </button>
      <button className="project-heading" onClick={()=>act('select',here)} onDoubleClick={rename}
        title={title(w)+(index<9?'  ⌘'+(index+1):'')+'\n'+tilde(w.home)} aria-current={active?'true':undefined}>
        <span className="project-name">
          {w.pinned && <Icon name="pin" size={11}/>}
          <b className="truncate">{title(w)}</b>
          {!!m.blocked ? <span className="badge red">{m.blocked>1?m.blocked:'!'}</span> :
            !!m.unread && <span className="badge blue">{m.unread}</span>}
          {!m.root && m.branch && <span className="project-branch truncate">{m.branch}</span>}
        </span>
        {m.root && <span className="project-path"><Path text={subtitle}/></span>}
      </button>
      {modern && !w.pinned && <Tool name="close" size={13} label="Close workspace" hit={()=>post('closeWorkspace',{target:w.id})}/>}
    </div>
    {!fold && [m.agents,m.shells].map((list,i)=>list.length>0 && <div className="strip-group" key={i} aria-label={i?'Shells':'Agents'}>
      {list.map(row=><FlightStrip key={row.p.id} row={row} root={m.root} now={now} active={active&&row.p.id===here.id}/>)}
    </div>)}
  </section>
}

const MemoRow=React.memo(WorkspaceRow,(a,b)=>a.now===b.now && a.index===b.index && a.active===b.active &&
  a.editing===b.editing && a.modern===b.modern && JSON.stringify(a.w)===JSON.stringify(b.w))

export function Rail({s,w}:{s:DesktopSnapshot;w:Space}) {
  const [now,setNow]=React.useState(Date.now)
  const [query,setQuery]=React.useState('')
  const [filtering,setFiltering]=React.useState(false)
  const [popup,menu]=React.useState<Menu|null>(null)
  const [editing,edit]=React.useState('')
  const scroll=React.useRef<HTMLDivElement>(null)
  const filter=query.trim().toLowerCase()
  const reorder=useReorder(!!filter || !!editing)
  const unread=s.workspaces.reduce((n,space)=>n+space.panes.filter(p=>p.unread).length,0)
  const modern=!!s.navigation
  const closeFilter=()=>{setFiltering(false);setQuery('')}
  const toggleMenu=(kind:'new'|'agents')=>menu(popup?.kind===kind?null:{kind})
  // Second precision is only visible for the first minute of a live turn.
  const seconds=s.workspaces.map(space=>space.panes.some(p=>
    ['running','swarm','approve','done'].includes(p.status) && now-(p.changedAt || p.created)<60_000))
  const fast=seconds.includes(true)
  React.useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),fast?1000:15000)
    return ()=>clearInterval(timer)
  },[fast])
  const shape=s.workspaces.map(space=>space.id+space.panes.map(p=>p.status+(p.resumable?'r':'')).join('')).join('/')
  React.useLayoutEffect(()=>{closeFilter();menu(null);edit('')},[s.active])
  React.useLayoutEffect(()=>{
    if (query) return
    const node=scroll.current?.querySelector('.strip.current')
    const row=node?.closest('.workspace')
    const item=row && row.clientHeight <= (scroll.current?.clientHeight || 0) ? row : node
    item?.scrollIntoView({block:'nearest'})
  },[s.active,shape,query])
  return <aside className="rail" aria-label="Workspaces">
    <div className={'rail-tools'+(modern?'':' legacy')} data-titlebar>
      {modern && <Tool name="sidebar" label="Hide sidebar  ⌘B" size={18} hit={()=>post('sidebar')}/>}
      {modern && <button title="Next unread  ⇧⌘U" aria-label="Next unread" onClick={()=>post('nextAttention')} className="tool bell">
        <Icon name="bell" size={17}/>{unread>0 && <i className="unread"/>}
      </button>}
      <Tool name="plus" size={18} label={modern?'New workspace  ⌘N or ⌘T':'New workspace  ⌘T'} hit={()=>post('workspace')}/>
      <button className="tool more" aria-label="Workspace actions" title="Workspace actions" aria-expanded={popup?.kind==='new'}
        onClick={()=>toggleMenu('new')}><Icon name="down" size={13}/></button>
      {s.navigation && <div className="history">
        <Tool name="back" size={17} label="Go back" disabled={!s.navigation.back} hit={()=>post('back')}/>
        <Tool name="arrow" size={17} label="Go forward" disabled={!s.navigation.forward} hit={()=>post('forward')}/>
      </div>}
      <div className="grow"/>
    </div>
    {filtering && <div className="rail-search"><Icon name="search" size={14}/><input autoFocus spellCheck={false}
      placeholder="Filter workspaces" aria-label="Filter workspaces" value={query} onChange={e=>setQuery(e.target.value)}
      onKeyDown={e=>{
        if (e.key==='Escape') { closeFilter();act('select',w.panes.find(p=>p.id===w.active)!) }
        if (e.key==='Enter' && !e.nativeEvent.isComposing) scroll.current?.querySelector<HTMLButtonElement>('.project-heading')?.click()
      }}/>
      <Tool name="close" size={13} label="Close filter" hit={closeFilter}/>
    </div>}
    <div ref={scroll} className="spaces" {...reorder}>
      {s.workspaces.map((space,i)=>{
        if (filter) {
          const text=[title(space),space.home,...space.panes.flatMap(p=>[p.title,p.agent,p.branch,p.cwd,...p.ports])]
          if (!text.join(' ').toLowerCase().includes(filter)) return null
        }
        return <MemoRow key={space.id} w={space} index={i} active={space.id===s.current} modern={modern}
          now={now} editing={editing===space.id} edit={edit} menu={menu}/>
      })}
      {filter && <span className="no-matches">No matching workspaces</span>}
    </div>
    <div className="rail-footer">
      <button className="launch" onClick={()=>toggleMenu('agents')} aria-expanded={popup?.kind==='agents'}>
        <Icon name="plus" size={14}/>New agent<Icon name="up" size={11}/>
      </button>
      <div className="grow"/>
      {s.profile.endsWith('DEV') && <small>DEV</small>}
      {w.disclose && <span title="External requests require review">Review on</span>}
      {!modern && <>
        <Tool name="sidebar" label="Hide sidebar  ⌘B" hit={()=>post('sidebar')}/>
        <Tool name="bell" label="Next unread  ⇧⌘U" hit={()=>post('nextAttention')}/>
      </>}
      <Tool name="search" size={15} label="Filter workspaces" on={filtering} hit={()=>filtering?closeFilter():setFiltering(true)}/>
      <Tool name="phone" size={15} label={s.relay.running?'Relay online':'Phone relay'} on={s.relay.running} hit={()=>post('settings')}/>
      <Tool name="gear" size={15} label="Settings  ⌘," on={s.mode==='settings'} hit={()=>post('settings')}/>
    </div>
    {popup && <RailMenu popup={popup} s={s} close={()=>menu(null)} edit={edit}/>}
  </aside>
}
