import * as React from 'react'
import type { DesktopSnapshot, Space, Vendor } from '../protocol/types.ts'
import { AgentSprite } from './agent-sprite'
import { act, agents, post, tilde, title } from './bridge'
import { Icon, Tool } from './icons'
import { attentionSummary, card, effectiveStatus, paneLabel, paneSignal, quietActivity, statusLabel, stripName, type Row } from './strips'
import { AttentionDot, syncPulse, WorkerTick } from './attention'
import { RailMenu, type Menu } from './rail-menu'
import { useReorder } from './reorder'

// Keep both ends of a long path. The full string stays in the tooltip.
function Path({text}:{text:string}) {
  const edge=Math.max(1,Math.ceil(text.length*.55))
  return <span className="short-path" title={text}>
    <span className="truncate">{text.slice(0,edge)}</span><span><span>{text.slice(edge)}</span></span>
  </span>
}

function FlightStrip({row,root,now,active,workspaceId,menu}:{row:Row;root:string;now:number;active:boolean;workspaceId:string;menu:(popup:Menu)=>void}) {
  const {p,status}=row
  const stripRef=React.useRef<HTMLDivElement>(null)
  const pulsing=status==='running' || status==='swarm'
  React.useLayoutEffect(()=>{ if (pulsing) syncPulse(stripRef.current) },[pulsing])
  const name=stripName(p,root,agents[p.agent])
  const telem=[p.model,p.mode,p.contextPct!==undefined?`${p.contextPct}% ctx`:'',p.quotaPct!==undefined?`${p.quotaPct}% quota`:''].filter(Boolean).join(' · ')
  const signal=paneSignal(p)
  const hint=[paneLabel(p),quietActivity(p)?'New terminal activity':'',p.resumable?`Saved ${agents[p.resumable as Vendor] || p.resumable} session — right-click to resume, or use Resume all`:'',p.label?`#${p.label}`:'',name,telem,p.questions[0] || p.notice,tilde(p.cwd)].filter(Boolean).join('\n')
  const isAgent=p.agent!=='shell'
  return <div ref={stripRef} className={'strip '+status+(active?' current':'')} data-strip={p.id} data-signal={signal} data-hue={isAgent ? (p.hue || undefined) : undefined}
    onContextMenu={e=>{
      e.preventDefault()
      e.stopPropagation()
      menu({kind:'pane',workspaceId,paneId:p.id,x:e.clientX,y:e.clientY})
    }}>
    <button className="strip-body" onClick={()=>act('select',p,{preserveUnread:!active})} onDoubleClick={()=>act('rename',p)}
      title={hint} aria-current={active?'true':undefined}>
      <AgentSprite agent={p.agent} model={p.model} status={status} reason={p.attentionReason} stale={p.stale} size={14} calmIdle />
      <AttentionDot pane={p} quietOnly={signal!=='manual' || status==='done'}/>
      {isAgent && p.label && <span className="strip-beacon" data-hue={p.hue || undefined}>{p.label}</span>}
      <span className="strip-name truncate">{name}</span>
      <span className="grow"/>
      <span className="pill">{p.resumable && <Icon name="retry" size={10}/>}<WorkerTick count={p.workers}>
        {statusLabel(row,now)}{p.workers>0 && status!=='swarm' ? ' · '+p.workers+'w' : ''}{(p.tasks??0)>0 ? ' · '+p.tasks+'bg' : ''}
      </WorkerTick></span>
      <i className="focus-mark"/>
    </button>
  </div>
}

type CardProps = {
  w:Space; index:number; now:number; active:boolean; modern:boolean; editing:boolean
  edit:(id:string)=>void; menu:(popup:Menu)=>void; onLayout:()=>void
}
function WorkspaceRow({w,index,now,active,modern,editing,edit,menu,onLayout}:CardProps) {
  const m=React.useMemo(()=>card(w),[w])
  const [fold,setFold]=React.useState(false)
  React.useLayoutEffect(()=>{ if (active) setFold(false) },[active,w.active])
  React.useLayoutEffect(()=>{ onLayout() },[fold,onLayout])
  const here=w.panes.find(p=>p.id===w.active)!
  const wsResumable=w.panes.filter(p=>p.agent==='shell' && !!p.resumable).length
  const rename=()=>modern?edit(w.id):post('workspaceName',{target:w.id})
  const subtitle=[m.root,m.branch].filter(Boolean).join(' · ')
  const state=active?' selected':m.unread?' attention':m.cold?' cold':''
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
  return <section className={'workspace'+state+(fold?' folded':'')} data-signal={m.badge} aria-label={title(w)} data-space={w.id} data-index={index} data-pinned={w.pinned}
    onClick={e=>{ if (!(e.target as HTMLElement).closest('button')) act('select',here,{preserveUnread:true}) }}
    onContextMenu={e=>{
      e.preventDefault()
      menu({kind:'workspace',id:w.id,x:e.clientX,y:e.clientY})
    }}>
    <div className="project">
      <button className="project-index" aria-expanded={!fold} title={fold?'Expand workspace':'Collapse workspace'}
        aria-label={(fold?'Expand ':'Collapse ')+title(w)} onClick={()=>setFold(!fold)}>
        <span>{index+1}</span><Icon name={fold?'right':'down'} size={13}/>
      </button>
      <button className="project-heading" onClick={()=>act('select',here,{preserveUnread:true})} onDoubleClick={rename}
        title={title(w)+(index<9?'  ⌘'+(index+1):'')+'\n'+tilde(w.home)} aria-current={active?'true':undefined}>
        <span className="project-name">
          {w.pinned && <Icon name="pin" size={11}/>}
          <b className="truncate">{title(w)}</b>
          {!!m.unread && <span className="badge signal" title={m.summary} aria-label={m.summary}>{m.unread}</span>}
          {!m.unread && m.blocked>0 && (
            <span className="workspace-status" data-signal="input" title={m.summary}>input</span>
          )}
          {!m.root && m.branch && <span className="project-branch truncate">{m.branch}</span>}
        </span>
        {m.root && <span className="project-path"><Path text={subtitle}/></span>}
      </button>
      {wsResumable > 0 && <button className="resume ws-resume"
        onClick={e=>{ e.stopPropagation(); post('resumeWorkspace',{target:w.id}) }}
        title={`Resume ${wsResumable} saved ${wsResumable===1?'session':'sessions'} in ${title(w)} in place`}>
        <Icon name="retry" size={11}/><span>{wsResumable}</span>
      </button>}
      {modern && !w.pinned && <Tool name="close" size={13} label="Close workspace" hit={()=>post('closeWorkspace',{target:w.id})}/>}
    </div>
    {!fold && [m.agents,m.shells].map((list,i)=>list.length>0 && <div className="strip-group" key={i} aria-label={i?'Shells':'Agents'}>
      {list.map(row=><FlightStrip key={row.p.id} row={row} root={m.root} now={now} active={active&&row.p.id===here.id} workspaceId={w.id} menu={menu}/>)}
    </div>)}
  </section>
}

const MemoRow=React.memo(WorkspaceRow,(a,b)=>a.now===b.now && a.index===b.index && a.active===b.active &&
  a.editing===b.editing && a.modern===b.modern && a.w===b.w)

export function Rail({s,w}:{s:DesktopSnapshot;w:Space}) {
  const [now,setNow]=React.useState(Date.now)
  const [query,setQuery]=React.useState('')
  const [filtering,setFiltering]=React.useState(false)
  const [popup,menu]=React.useState<Menu|null>(null)
  const [editing,edit]=React.useState('')
  const scroll=React.useRef<HTMLDivElement>(null)
  const focusRail=React.useRef<HTMLElement>(null)
  const focusVisible=React.useRef(false)
  const lastSelection=React.useRef('')
  const lastPos=React.useRef({x:0,y:0,h:14})
  const dockRail=React.useRef<HTMLDivElement>(null)
  const dockVisible=React.useRef(false)
  const lastDockSpace=React.useRef('')
  const lastDockPos=React.useRef({y:0,h:0})
  const filter=query.trim().toLowerCase()
  const orderKey=s.workspaces.map(space=>space.id).join(',')
  const reorder=useReorder(!!filter || !!editing, orderKey)
  const fleet=s.workspaces.flatMap(space=>space.panes)
  const resumableTotal=fleet.filter(p=>p.agent==='shell' && !!p.resumable).length
  const {unread,blocked:fleetBlocked,summary,badge}=attentionSummary(fleet)
  const fleetRunning=fleet.filter(p=>{ const st=effectiveStatus(p); return st==='running'||st==='swarm' }).length
  const chiefDeck=s.chiefDeck
  const chiefSelected=s.mode==='chief'
  const chiefStaged=chiefDeck?.staged.length ?? 0
  const chiefCli=chiefDeck?.cli ?? 'agy'
  const chiefGuardrail=chiefDeck?.guardrail === 'observe' ? 'observer' : 'manage'
  const modern=!!s.navigation
  const closeFilter=()=>{setFiltering(false);setQuery('')}
  const toggleMenu=(kind:'new'|'agents')=>menu(popup?.kind===kind?null:{kind})
  // Second precision is only visible for the first minute of a live or blocked turn.
  const seconds=s.workspaces.map(space=>space.panes.some(p=>
    ['running','swarm','approve'].includes(effectiveStatus(p)) && now-(p.changedAt || p.created)<60_000))
  const fast=seconds.includes(true)
  React.useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),fast?1000:15000)
    return ()=>clearInterval(timer)
  },[fast])
  const syncFocusMark=React.useCallback((animate:boolean)=>{
    const container=scroll.current, el=focusRail.current
    if (!container || !el) return
    const mark=container.querySelector<HTMLElement>('.strip.current .focus-mark')
    if (!mark) {
      el.style.opacity='0'
      focusVisible.current=false
      return
    }
    const cRect=container.getBoundingClientRect()
    const mRect=mark.getBoundingClientRect()
    if (mRect.width===0 && mRect.height===0) {
      el.style.opacity='0'
      focusVisible.current=false
      return
    }
    const x=Math.round((mRect.left-cRect.left+container.scrollLeft)*2)/2
    const y=Math.round((mRect.top-cRect.top+container.scrollTop)*2)/2
    const h=Math.round(mRect.height) || 14
    const color=getComputedStyle(mark).color
    const posChanged=lastPos.current.x!==x || lastPos.current.y!==y || lastPos.current.h!==h
    if (!focusVisible.current || (posChanged && !animate)) {
      el.style.transition='none'
      el.style.transform=`translate3d(${x}px,${y}px,0)`
      el.style.height=`${h}px`
      el.style.backgroundColor=color
      void el.offsetWidth
      el.style.removeProperty('transition')
      el.style.opacity='1'
    } else {
      el.style.transform=`translate3d(${x}px,${y}px,0)`
      el.style.height=`${h}px`
      el.style.backgroundColor=color
      el.style.opacity='1'
    }
    lastPos.current={x,y,h}
    focusVisible.current=true
  },[])
  const syncWorkspaceDock=React.useCallback((animate:boolean)=>{
    const container=scroll.current, el=dockRail.current
    if (!container || !el) return
    const card=container.querySelector<HTMLElement>('.workspace.selected:not(.editing)')
    if (!card) {
      el.style.opacity='0'
      dockVisible.current=false
      return
    }
    const y=card.offsetTop
    const h=card.offsetHeight
    if (h===0) {
      el.style.opacity='0'
      dockVisible.current=false
      return
    }
    const posChanged=lastDockPos.current.y!==y || lastDockPos.current.h!==h
    if (!dockVisible.current || (posChanged && !animate)) {
      el.style.transition='none'
      el.style.transform=`translate3d(0,${y}px,0)`
      el.style.height=`${h}px`
      void el.offsetHeight
      el.style.removeProperty('transition')
      el.style.opacity='1'
    } else {
      el.style.transform=`translate3d(0,${y}px,0)`
      el.style.height=`${h}px`
      el.style.opacity='1'
    }
    lastDockPos.current={y,h}
    dockVisible.current=true
  },[])
  const snapFocusMark=React.useCallback(()=>{
    syncFocusMark(false)
    syncWorkspaceDock(false)
  },[syncFocusMark,syncWorkspaceDock])
  const selectionKey=chiefSelected?'':`${s.current}:${s.active}`
  const dockKey=chiefSelected || editing ? '' : s.current
  React.useLayoutEffect(()=>{closeFilter();menu(null);edit('')},[s.active])
  React.useLayoutEffect(()=>{
    if (query) return
    const node=scroll.current?.querySelector('.strip.current')
    const row=node?.closest('.workspace')
    const item=row && row.clientHeight <= (scroll.current?.clientHeight || 0) ? row : node
    item?.scrollIntoView({block:'nearest'})
  },[s.active,chiefSelected,query])
  React.useLayoutEffect(()=>{
    const animate=selectionKey!==lastSelection.current && lastSelection.current!==''
    lastSelection.current=selectionKey
    syncFocusMark(animate)
    const animateDock=dockKey!==lastDockSpace.current && lastDockSpace.current!==''
    lastDockSpace.current=dockKey
    syncWorkspaceDock(animateDock)
  },[selectionKey,dockKey,orderKey,query,editing,resumableTotal,s.workspaces,syncFocusMark,syncWorkspaceDock])
  React.useEffect(()=>{
    const container=scroll.current
    if (!container || typeof ResizeObserver==='undefined') return
    const observer=new ResizeObserver(()=>{
      syncFocusMark(false)
      syncWorkspaceDock(false)
    })
    observer.observe(container)
    return ()=>observer.disconnect()
  },[syncFocusMark,syncWorkspaceDock])
  return <aside className="rail" aria-label="Workspaces">
    <div className={'rail-tools'+(modern?'':' legacy')} data-titlebar>
      {modern && <Tool name="sidebar" label="Hide sidebar  ⌘B" size={18} hit={()=>post('sidebar')}/>}
      {modern && <button title={['Next unread  ⇧⌘U',summary].filter(Boolean).join('\n')} aria-label="Next unread" onClick={()=>post('nextAttention')} className="tool bell">
        <Icon name="bell" size={17}/>{unread>0 && <i className="unread" data-signal={badge}/>}
      </button>}
      {s.navigation && <div className="history">
        <Tool name="back" size={17} label="Go back" disabled={!s.navigation.back} hit={()=>post('back')}/>
        <Tool name="arrow" size={17} label="Go forward" disabled={!s.navigation.forward} hit={()=>post('forward')}/>
      </div>}
      {/* Live React updates can outlive a native build. Older hosts only grab
          [76, saved width - 56), even when the displayed rail has grown. */}
      <div className="grow" style={modern?undefined:{flexBasis:Math.max(0,s.sidebar-132)}}/>
      <Tool name="plus" size={18} label={modern?'New workspace  ⌘N or ⌘T':'New workspace  ⌘T'} hit={()=>post('workspace')}/>
      <button className="tool more" aria-label="Workspace actions" title="Workspace actions" aria-expanded={popup?.kind==='new'}
        onClick={()=>toggleMenu('new')}><Icon name="down" size={13}/></button>
      {!modern && s.sidebar===268 && <span className="native-update">Restart DEV for pane dragging</span>}
    </div>
    {filtering && <div className="rail-search"><Icon name="search" size={14}/><input autoFocus spellCheck={false}
      placeholder="Filter workspaces" aria-label="Filter workspaces" value={query} onChange={e=>setQuery(e.target.value)}
      onKeyDown={e=>{
        if (e.key==='Escape') { closeFilter();act('select',w.panes.find(p=>p.id===w.active)!,{preserveUnread:true}) }
        if (e.key==='Enter' && !e.nativeEvent.isComposing) scroll.current?.querySelector<HTMLButtonElement>('.project-heading')?.click()
      }}/>
      <Tool name="close" size={13} label="Close filter" hit={closeFilter}/>
    </div>}
    <div ref={scroll} className="spaces" {...reorder}>
      <div ref={dockRail} className="workspace-dock" aria-hidden="true"/>
      <i ref={focusRail} className="focus-rail-mark" aria-hidden="true"/>
      {!filter && (
        <>
          {!(s.setup?.open && s.setup.firstRun) && <button
            className={'chief-pin' + (chiefSelected ? ' selected' : '')}
            aria-current={chiefSelected ? 'true' : undefined}
            title={`Global Chief Command Deck  ⌘0\nCLI: ${chiefCli} · cwd: ~ · mode: ${chiefGuardrail}`}
            onClick={() => post('openChief')}
          >
            <div className="chief-pin-head">
              <span className="chief-mark">
                <AgentSprite
                  agent={(chiefCli === 'codex' || chiefCli === 'claude' || chiefCli === 'agy' || chiefCli === 'gemini' ? chiefCli : 'agy') as Vendor}
                  model={chiefDeck?.pane?.model}
                  status={chiefDeck?.pane?.status || 'ready'}
                  reason={chiefDeck?.pane?.attentionReason}
                  stale={chiefDeck?.pane?.stale}
                  size={15}
                  calmIdle={!chiefSelected}
                />
              </span>
              <span className="chief-pin-title truncate">Chief</span>
              <span className="grow" />
              {chiefDeck?.pane && <AttentionDot pane={chiefDeck.pane}/>}
              {chiefStaged > 0 && <span className="badge staged">{chiefStaged}</span>}
              <kbd className="chief-kbd">⌘0</kbd>
            </div>
            <div className="chief-pin-sub">
              <span className="truncate">{chiefCli} · ~</span>
              <span className="grow" />
              <span>{chiefGuardrail}</span>
            </div>
            <div className="chief-pin-stats">
              <span className="chief-pill">{s.workspaces.length} repos</span>
              {fleetRunning > 0 && <span className="chief-pill hot">{fleetRunning} working</span>}
              {fleetBlocked > 0 && <span className="chief-pill alert">{fleetBlocked} input</span>}
              {chiefStaged > 0 && <span className="chief-pill staged">{chiefStaged} staged</span>}
            </div>
          </button>}
          <div className="rail-sep"><span>Workspaces</span></div>
          {resumableTotal > 0 && <div className="resume-banner">
            <button className="resume-all" onClick={()=>post('resumeAll')}
              title={`Resume all ${resumableTotal} saved ${resumableTotal===1?'session':'sessions'} in place without changing layouts`}>
              <Icon name="retry" size={12}/>
              <span className="truncate">Resume all ({resumableTotal})</span>
            </button>
            <button className="resume-dismiss" onClick={()=>post('dismissResume')}
              title="Dismiss saved resume points" aria-label="Dismiss saved resume points">
              <Icon name="close" size={11}/>
            </button>
          </div>}
        </>
      )}
      {s.workspaces.map((space,i)=>{
        if (filter) {
          const text=[title(space),space.home,...space.panes.flatMap(p=>[p.title,p.label||'',p.label?'#'+p.label:'',p.hue||'',p.agent,p.branch,p.cwd,...p.ports])]
          if (!text.join(' ').toLowerCase().includes(filter)) return null
        }
        return <MemoRow key={space.id} w={space} index={i} active={!chiefSelected && space.id===s.current} modern={modern}
          now={seconds[i]?now:Math.floor(now/15000)*15000} editing={editing===space.id} edit={edit} menu={menu} onLayout={snapFocusMark}/>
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
