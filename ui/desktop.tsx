import * as React from 'react'
import { ShortcutLabels, useShortcuts } from './shortcut-labels'
import { applyPanePatch } from './publication'
import { drafts } from './memory-icicle'
import type { MemoryDrafts } from './memory-drafts'
import { createRoot } from 'react-dom/client'
import type { DesktopSnapshot, Pane, Space, Tree } from '../protocol/types.ts'
import { act, agents, measure, post, receive, tilde, title } from './bridge'
import { Icon, Tool } from './icons'
import { AgentSprite } from './agent-sprite'
import { noticeInk } from './completion'
import { Rail } from './rail'
import { agentIsWorking, effectiveStatus, paneHeaderSummary, paneHeaderTitle, paneLabel, paneSignal, serverPorts } from './strips'
import { AttentionDot, syncPulse } from './attention'
import { usePaneDrag } from './pane-drag'
import { Preferences } from './panels'
import { ChiefDeck } from './chief-deck'
import { hideCockpitTooltip, PaneCockpit, showPaneHeaderTooltip } from './cockpit'
import { CodexTurnPill, PromptStrip } from './session-nav'
import { clamp, gap, limits, sidebar, sizeTree, type Axis, type Track } from './layout'

type Drag = {
  target:HTMLElement; handle:HTMLElement; id:number; start:number; position:number; extent:number
  value?:number
}
function Handle({axis,group,track,value,resize}:{axis:Axis;group?:string;track?:Track;value:number;resize?:()=>void}) {
  const x = axis==='x'
  const drag = React.useRef<Drag|undefined>(undefined)
  const send = (n:number) => {
    if (group) post('ratio',{target:group,value:n})
    else post('width',{value:n})
  }
  const position = (handle:HTMLDivElement) => {
    const target=handle.parentElement!
    const bounds=target.getBoundingClientRect()
    const line=handle.getBoundingClientRect()
    // Preserve the point where the user grabbed the handle. A click never nudges it.
    const position=x ? line.left-bounds.left+(group?line.width/2:0) : line.top-bounds.top+line.height/2
    return {target,handle,position,extent:x?bounds.width:bounds.height}
  }
  const preview = (e:React.PointerEvent) => {
    const state=drag.current
    if (!state || state.id!==e.pointerId) return
    const delta=(x?e.clientX:e.clientY)-state.start
    if (!delta && state.value===undefined) return
    const px=state.position+delta
    const v=clamp(group?px/state.extent:Math.round(px),limits(track,state.extent))
    if (state.value===v) return
    state.value=v
    state.target.style.setProperty('--preview',group?v*100+'%':v+'px')
    resize?.()
    measure()
  }
  const finish = (e:React.PointerEvent) => {
    const state=drag.current
    if (!state || state.id!==e.pointerId) return
    if (e.type==='pointerup') preview(e)
    drag.current=undefined
    state.handle.classList.remove('dragging')
    post('trenchDrag',{id:'',axis:''})
    if (e.type==='pointerup' && state.value!==undefined && state.value!==value) {
      send(state.value)
    } else {
      state.target.style.removeProperty('--preview')
      resize?.()
      measure()
    }
  }
  const handleId = group || 'rail'
  return <div role="separator" tabIndex={0} aria-label={group?'Split position':'Sidebar width'}
    aria-orientation={x?'vertical':'horizontal'} aria-valuenow={group?Math.round(value*100):value}
    aria-valuemin={group?10:sidebar.min} aria-valuemax={group?90:sidebar.max}
    data-handle={handleId}
    className={'handle '+axis+(group?'':' rail-handle')}
    onPointerDown={e=>{
      if (e.button!==0 || drag.current) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current={...position(e.currentTarget),start:x?e.clientX:e.clientY,id:e.pointerId}
      e.currentTarget.classList.add('dragging')
      post('trenchDrag',{id:handleId,axis})
    }} onPointerMove={preview} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onDoubleClick={()=>send(group ? .5 : sidebar.initial)}
    onKeyDown={e=>{
      const delta=e.key===(x?'ArrowLeft':'ArrowUp')?-1:e.key===(x?'ArrowRight':'ArrowDown')?1:0
      if (!delta) return
      e.preventDefault()
      const {position:pos,extent}=position(e.currentTarget)
      send(clamp(group?pos/extent+delta*.04:Math.round(pos+delta*8),limits(track,extent)))
    }}/>
}

function Search() {
  const [q,setQ] = React.useState('')
  return <div className="search"><Icon name="search"/><input autoFocus placeholder="Find in terminal" aria-label="Find in terminal"
    value={q} onChange={e=>{setQ(e.target.value);post('search',{text:e.target.value})}}
    onKeyDown={e=>{ if(e.key==='Escape')post('find');if(e.key==='Enter')post('match',{text:e.shiftKey?'previous':'next'}) }}/>
    <Tool name="up" label="Previous match" hit={()=>post('match',{text:'previous'})}/>
    <Tool name="down" label="Next match" hit={()=>post('match',{text:'next'})}/>
    <Tool name="close" label="Close search" hit={()=>post('find')}/>
  </div>
}

function openPaneMenu(pane:Pane, x:number, y:number) {
  act('paneMenu', pane, {x:Math.round(x), y:Math.round(y)})
}

function PaneInbox({pane,byID}:{pane:Pane;byID:Map<string,Pane>}) {
  const notice = pane.inbox
  if (!notice || pane.agent==='shell') return null
  const sender = byID.get(notice.sender)
  const origin = sender ? ' from '+agents[sender.agent] : notice.sender==='owner' ? ' from you' : ''
  const label = notice.count+' '+(notice.count===1?'task':'tasks')+origin
  const canRun = notice.connected && !notice.checking && pane.execution==='idle' && !pane.stale &&
    !pane.questions.length && !pane.workers && !pane.tasks && pane.status!=='approve'
  const help = !notice.connected ? 'Start a fresh agent session with Agent coordination set to Manual or Auto.' :
    notice.checking ? 'Checking the agent and queue…' : canRun ?
    'Ask this agent to check its Geju inbox. Only the fixed prompt is submitted.' : 'Available when the agent is idle.'
  return <button type="button" className="pane-inbox" disabled={!canRun} title={label+' · '+help}
    aria-label={label+'. '+(canRun?'Run inbox. ':'')+help}
    onClick={e=>{e.stopPropagation(); act('runInbox',pane,{latest:notice.latest,revision:pane.revision})}}>
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 8 4 3h8l2 5v5H2zM2 8h3l1 2h4l1-2h3"/>
    </svg>
    <span>{notice.count}<span className="inbox-name"> {notice.count===1?'task':'tasks'}{origin}</span></span>
    {canRun && <b>Run</b>}{notice.checking && <span>…</span>}
  </button>
}

function ServerFlag({pane}:{pane:Pane}) {
  const ports=serverPorts(pane)
  if (!ports.length) return null
  const multiple=ports.length>1
  const label=multiple ? 'Choose a localhost port to open · '+ports.join(', ') : 'Open http://localhost:'+ports[0]
  return <button type="button" className="server-flag" title={label} aria-label={label}
    aria-haspopup={multiple?'menu':undefined} onClick={e=>{
      const r=e.currentTarget.getBoundingClientRect()
      act('openServer',pane,{ports,x:Math.round(r.right),y:Math.round(r.bottom+3)})
    }}>
    <svg className="server-waves" width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <circle fill="currentColor" stroke="none" cx="12" cy="12" r="2.15"/>
      <path d="M8 7.6a6 6 0 0 0 0 8.8m8-8.8a6 6 0 0 1 0 8.8"/>
      <path d="M5.2 4.7a10 10 0 0 0 0 14.6M18.8 4.7a10 10 0 0 1 0 14.6"/>
    </svg>
    <span>Listening</span><code>:{ports[0]}</code>
    {multiple && <small>+{ports.length-1}</small>}
    <Icon name="pop" size={14}/>
  </button>
}

function Split({node,byID,active,tracks}:{node:Tree;byID:Map<string,Pane>;active:string;tracks:Map<string,Track>}) {
  const {hint}=useShortcuts()
  const ref = React.useRef<HTMLDivElement>(null)
  const ratio = 'ratio' in node ? node.ratio : undefined
  const leafPane = 'children' in node ? undefined : byID.get(node.tabs[node.tab])
  const agentRunning = leafPane ? agentIsWorking(leafPane) : false
  const headerOwnerId = `header:${node.key}`
  const headerHoverRef = React.useRef<{ paneId: string; el: HTMLElement } | null>(null)
  React.useLayoutEffect(()=>{ ref.current?.style.removeProperty('--preview') },[ratio])
  React.useLayoutEffect(()=>{ if (agentRunning) syncPulse(ref.current) },[agentRunning])
  React.useEffect(()=>{
    const cur = headerHoverRef.current
    if (!cur) return
    if (!cur.el.isConnected || !cur.el.matches(':hover')) {
      headerHoverRef.current = null
      hideCockpitTooltip(headerOwnerId)
      return
    }
    const targetPane = byID.get(cur.paneId)
    if (!targetPane) {
      headerHoverRef.current = null
      hideCockpitTooltip(headerOwnerId)
      return
    }
    showPaneHeaderTooltip(targetPane, cur.el, headerOwnerId, true)
  },[byID, headerOwnerId])
  React.useEffect(()=>{
    const clear = () => {
      if (!headerHoverRef.current) return
      headerHoverRef.current = null
      hideCockpitTooltip(headerOwnerId)
    }
    window.addEventListener('blur', clear)
    document.addEventListener('mouseleave', clear)
    return () => {
      window.removeEventListener('blur', clear)
      document.removeEventListener('mouseleave', clear)
      clear()
    }
  },[headerOwnerId])
  if ('children' in node) {
    const track = tracks.get(node.key)!
    const style = {'--ratio':node.ratio*100+'%', '--min':track.min+'px', '--end':track.end+'px','--gap':gap+'px'} as React.CSSProperties
    return <div ref={ref} className={'split split-'+node.axis} style={style}>
      <Split key={node.children[0].key} node={node.children[0]} byID={byID} active={active} tracks={tracks}/>
      <Handle axis={node.axis} group={node.key} value={node.ratio} track={track}/>
      <Split key={node.children[1].key} node={node.children[1]} byID={byID} active={active} tracks={tracks}/>
    </div>
  }
  const pane = leafPane!
  const paneStatus = effectiveStatus(pane)
  const signal = paneSignal(pane)
  const hasAgent = pane.agent !== 'shell'
  const singleAgent = hasAgent && node.tabs.length === 1
  const groupHasAgent = node.tabs.some(id => byID.get(id)?.agent !== 'shell')
  const summary = paneHeaderSummary(pane, singleAgent)
  const showBeacon = groupHasAgent
  const hasTurns = hasAgent && !!pane.turns && pane.turns.length > 0
  const showPromptStrip = hasTurns && pane.agent !== 'codex'
  const showCodexPill = hasTurns && pane.agent === 'codex'
  return <div ref={ref} className={'leaf'+(pane.id===active?' active':'')+(hasAgent?' has-agent':'')+(singleAgent?' single-agent':'')+(agentRunning?' agent-running':'')} data-group={node.key} data-hue={hasAgent ? (pane.hue || undefined) : undefined} data-agent-group={groupHasAgent ? 'true' : undefined}>
    <div className="tab-row" onContextMenu={e=>{ e.preventDefault(); e.stopPropagation(); openPaneMenu(pane, e.clientX, e.clientY) }}>
      <span className="pane-grip" data-stack="" data-move={pane.id}
        title="Drag the entire pane. Drop in the center to swap, or at an edge to split."/>
      {showBeacon && pane.label && <button type="button" className="pane-beacon set" data-hue={pane.hue || undefined}
        onClick={e=>{
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          openPaneMenu(pane, r.left, r.bottom + 3)
        }}
        title={`Beacon: ${pane.label} — click for pane options`}>
        <span className="beacon-label truncate">{pane.label}</span>
      </button>}
      {showBeacon && pane.label && !singleAgent && <i className="tab-sep" aria-hidden="true"/>}
      <div className="tabs" role="tablist" aria-label="Terminals">{node.tabs.map(id=>{
        const p = byID.get(id)!
        const pStatus = effectiveStatus(p)
        const pTitle = paneHeaderTitle(p, agents[p.agent])
        return <button className={'tab '+pStatus+(id===pane.id?' picked':'')} key={id}
          data-signal={paneSignal(p)} data-move={id} role="tab" aria-selected={id===pane.id} onClick={()=>act('select',p)}
          onDoubleClick={()=>act('rename',p)}
          onMouseEnter={e=>{ headerHoverRef.current = { paneId: p.id, el: e.currentTarget }; showPaneHeaderTooltip(p, e.currentTarget, headerOwnerId) }}
          onMouseLeave={()=>{ headerHoverRef.current = null; hideCockpitTooltip(headerOwnerId) }}
          onMouseDown={()=>{ headerHoverRef.current = null; hideCockpitTooltip(headerOwnerId) }}>
          {!singleAgent && node.tabs.length > 1 && <i className="tab-dot" aria-hidden="true"/>}
          <AgentSprite agent={p.agent} model={p.model} status={pStatus} reason={p.attentionReason} stale={p.stale} size={14} calmIdle />
          <span className="truncate">{pTitle}</span>
          {id!==pane.id && p.inbox && <span className="tab-inbox" title="Pending inbox tasks">{p.inbox.count}</span>}
          <AttentionDot pane={p}/>
        </button>
      })}</div>
      {!groupHasAgent && <Tool name="plus" size={15} label={hint('New tab in pane','tab')} hit={()=>act('tab',pane)}/>}
      <div className="grow pane-header-space" data-stack="" data-move={pane.id} onDoubleClick={()=>act('zoom',pane)}>
        {summary && <span className="pane-summary truncate"
          onMouseEnter={e=>{ headerHoverRef.current = { paneId: pane.id, el: e.currentTarget }; showPaneHeaderTooltip(pane, e.currentTarget, headerOwnerId) }}
          onMouseLeave={()=>{ headerHoverRef.current = null; hideCockpitTooltip(headerOwnerId) }}
          onMouseDown={()=>{ headerHoverRef.current = null; hideCockpitTooltip(headerOwnerId) }}>{summary}</span>}
      </div>
      {pane.inbox && <PaneInbox pane={pane} byID={byID}/>}
      {showCodexPill && <CodexTurnPill pane={pane}/>}
      {paneStatus==='serving' && !signal ? <ServerFlag pane={pane}/> :
      <button type="button" data-signal={signal} className={'leaf-state '+paneStatus}
        aria-haspopup="menu"
        title="Pane options · Mark as unread, color, rename"
        onClick={e=>{
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          openPaneMenu(pane, r.left, r.bottom + 3)
        }}>
        <i className="dot"/>{hasAgent||signal?paneLabel(pane):''}
      </button>}
    </div>
    {showPromptStrip && <PromptStrip pane={pane} active={pane.id===active}/>}
    <div data-pane={pane.id} data-incarnation={pane.incarnation} className="terminal-rect" aria-hidden="true"/>
    {pane.agent!=='shell' && <PaneCockpit pane={pane} active={pane.id===active}/>}
  </div>
}

// An update in a different workspace preserves this workspace's pane array
// and tree. Keep the entire terminal subtree mounted without rendering it.
const TerminalTree = React.memo(Split)

function Toolbar({s,w,p}:{s:DesktopSnapshot;w:Space;p:Pane}) {
  const {hint,keys}=useShortcuts()
  const stagedCount = s.chiefDeck?.staged.length ?? 0
  const inChiefSplit = s.mode==='chief' && !s.chiefDeck?.fullManifold
  const inFullManifold = s.mode==='chief' && !!s.chiefDeck?.fullManifold
  return <header data-titlebar className={'toolbar'+(!s.sidebarVisible?' pad':'')}>
    {!s.sidebarVisible && <Tool name="sidebar" label={hint('Show sidebar','sidebar')} hit={()=>post('sidebar')}/>}
    {s.mode==='chief' ? (
      <div className="crumbs" title="Global Chief Command Deck (~)">
        <Icon name="chief" size={15}/><b className="truncate">{inFullManifold ? 'Manifold' : 'Chief'}</b>
        <Icon name="right" size={11}/><span className="truncate">{inFullManifold ? 'Fleet Overview' : 'Command Deck · ~'}</span>
      </div>
    ) : (
      <div className="crumbs" title={p.cwd}>
        <Icon name="folder" size={15}/><b className="truncate">{title(w)}</b>
        <Icon name="right" size={11}/>
        {(p.agent!=='shell' && (p.hue || p.label)) ? (
          <span className="crumb-beacon" data-hue={p.hue || undefined}>
            <span className="truncate">{p.label || agents[p.agent]}</span>
          </span>
        ) : (
          <span className="truncate">{p.agent==='shell' ? tilde(p.cwd) : agents[p.agent]}</span>
        )}
      </div>
    )}
    <div className="grow"/>
    {s.mode==='terminal' && <div className="layout-tools">
      <Tool name="search" label={hint('Find','find')} on={s.search} hit={()=>post('find')}/>
      <Tool name="x" label={hint('Split right','x')} hit={()=>act('x',p)}/>
      <Tool name="y" label={hint('Split down','y')} hit={()=>act('y',p)}/>
      {w.panes.length>1 && <Tool name={s.zoomed?'compress':'expand'} label={hint('Zoom pane','zoom')} on={s.zoomed} hit={()=>post('zoom')}/>}
    </div>}
    {inChiefSplit && <div className="layout-tools">
      <Tool name="search" label={hint('Find in Chief terminal','find')} on={s.search} hit={()=>post('find')}/>
    </div>}
    {s.mode!=='terminal' && <button className="toolbar-button" onClick={()=>post('terminal')}><Icon name="terminal"/>Terminal</button>}
    {s.reviews.length>0 && <button className="review-now" onClick={()=>post('reviewTool',{...s.reviews[0]})}>
      <Icon name="alert" size={13}/>Review {s.reviews.length>1?s.reviews.length:''}</button>}
    {s.devStatus && s.devStatus.state!=='live' && <button
      className={'toolbar-button dev-pill is-'+s.devStatus.state}
      title={s.devStatus.reason+(s.devStatus.files.length?'\nChanged: '+s.devStatus.files.join(', '):'')}
      onClick={()=>post('openSettings',{text:'advanced'})}>
      <i className="dev-pill-dot" aria-hidden="true"/>
      <span>{s.devStatus.state==='rebuild'?'Rebuild DEV':s.devStatus.state==='paused'?'Rebuild required':s.devStatus.state==='error'?'Build error':'Watcher off'}</span>
    </button>}
    <div className="divider"/>
    <button className="toolbar-button mc-trigger" title={hint('Mission Control','missionControl')} onClick={()=>post('missionControl')}>
      <Icon name="search" size={12}/><span>Mission</span>{keys.missionControl && <kbd>{keys.missionControl}</kbd>}
    </button>
    <button className={'toolbar-button'+(inChiefSplit?' on':'')} title={hint('Global Chief Command Deck','openChief')} onClick={()=>post(inChiefSplit?'chief':'openChief')}>
      <Icon name="chief"/>Chief{stagedCount>0 && <span className="badge blue">{stagedCount}</span>}
    </button>
    <button className={'toolbar-button'+(inFullManifold?' on':'')} title={hint('Full-width Fleet Manifold','board')} onClick={()=>post('board')}><Icon name="layers"/>Manifold</button>
  </header>
}

function revealSelectedTab(strip:Element) {
  if (strip.scrollWidth<=strip.clientWidth) return
  const selected=strip.querySelector('.tab.picked')
  if (!selected) return
  const box=strip.getBoundingClientRect(), tab=selected.getBoundingClientRect()
  if (tab.left<box.left) strip.scrollLeft+=tab.left-box.left
  else if (tab.right>box.right) strip.scrollLeft+=tab.right-box.right
}

// WebKit can deliver the window resize before its ResizeObserver callbacks.
// Make the handle reachable before sending the new pane positions to AppKit.
function syncLayout() {
  document.querySelectorAll('.tabs').forEach(revealSelectedTab)
  measure(true)
}

function App({s}:{s:DesktopSnapshot}) {
  // Gestures and measurements must use the committed view's layout stamp.
  React.useInsertionEffect(()=>{receive(s)},[s])
  const ref = React.useRef<HTMLDivElement>(null)
  const w = s.workspaces.find(o=>o.id===s.current)!
  const byID = React.useMemo(()=>new Map(w.panes.map(p=>[p.id,p])),[w.panes])
  const p = byID.get(s.active)!
  const center = React.useRef<HTMLDivElement>(null)
  const {minimum,tracks} = React.useMemo(()=>sizeTree(w.tree),[w.tree])
  const [tooSmall,setTooSmall] = React.useState(false)
  // WebKit can defer ResizeObserver while a resize gesture is in flight.
  // Read the actual clamped sidebar layout on pointer moves as well. Only
  // crossing the compact boundary needs React to change the pane tree.
  const checkSpace=React.useCallback(()=>{
    const n=center.current
    if (!n) return
    const width=n.offsetWidth
    setTooSmall(width>0 && (minimum.x>width || minimum.y>n.offsetHeight-(s.search?36:0)))
  },[minimum.x,minimum.y,s.search])
  React.useLayoutEffect(()=>{
    const n=center.current!
    ref.current?.style.removeProperty('--preview')
    checkSpace()
    const observer=new ResizeObserver(checkSpace)
    observer.observe(n)
    window.addEventListener('resize',checkSpace)
    return ()=>{ observer.disconnect();window.removeEventListener('resize',checkSpace) }
  },[s.layout,s.sidebar,checkSpace])
  const compact = !s.zoomed && s.mode==='terminal' && 'children' in w.tree && tooSmall
  const movable=!!s.paneMoves && s.mode==='terminal' && !s.zoomed && !compact && w.panes.length>1
  const drag=usePaneDrag(movable,s.layout,byID,w.tree)
  const tree = React.useMemo<Tree>(()=>{
    if (s.zoomed) return {key:p.id,tabs:[p.id],tab:0}
    if (!compact) return w.tree
    const tabs=w.panes.map(item=>item.id)
    return {key:'compact',tabs,tab:tabs.indexOf(p.id)}
  },[s.zoomed,compact,p.id,w.tree,w.panes])
  React.useLayoutEffect(()=>{
    const obs = new ResizeObserver(entries=>{
      for (const {target} of entries) {
        if (target.classList.contains('tabs')) revealSelectedTab(target)
      }
      measure()
    })
    document.querySelectorAll<HTMLElement>('[data-pane],.tabs,#root').forEach(n=>obs.observe(n))
    syncLayout()
    return ()=>obs.disconnect()
  },[s.generation,s.layout,compact,s.active,s.mode,s.chiefDeck?.split,s.chiefDeck?.fullManifold,s.chiefDeck?.pane?.id])
  const paneIdentities=w.panes.map(p=>p.id+':'+p.incarnation+':'+p.agent+':'+(p.turns?.length?1:0)).join('/')
  React.useLayoutEffect(()=>{measure()},[paneIdentities,s.sidebar,s.sidebarVisible,s.search,s.zoomed,
    s.navigation?.back,s.navigation?.forward,s.chiefDeck?.pane?.incarnation])
  React.useEffect(()=>{ hideCockpitTooltip() },[s.mode,s.current,s.zoomed])
  const footPane = s.mode==='chief' && s.chiefDeck?.pane ? s.chiefDeck.pane : p
  const width = !s.navigation && s.sidebar===268 ? sidebar.initial : s.sidebar
  const style = {'--width':(s.sidebarVisible?width:0)+'px',
    '--completion':s.completionColor && noticeInk(s.completionColor.start),
    '--completion-end':s.completionColor && noticeInk(s.completionColor.end)} as React.CSSProperties
  return <div ref={ref} style={style} data-theme={s.theme} data-completion={s.completionColor?.key}
    className={'app'+(s.sidebarVisible?'':' no-rail')}>
    {s.sidebarVisible && <><Rail s={s} w={w}/><Handle axis="x" value={width} resize={checkSpace}/></>}
    <div className="main">
      <Toolbar s={s} w={w} p={p}/>
      <div className="work">
        <div className="center" ref={center} data-compact={compact}>
          {s.mode==='chief' || s.mode==='board' ? (
            <>{s.search && !s.chiefDeck?.fullManifold && <Search/>}<ChiefDeck s={s} w={w}/></>
          ) : s.mode==='settings' ? <Preferences s={s} w={w}/> :
            <>{s.search && <Search/>}<div className="canvas" data-movable={movable} {...drag}><TerminalTree key={tree.key} node={tree} byID={byID} active={s.active} tracks={tracks}/></div></>}
        </div>
      </div>
      <footer data-signal={paneSignal(footPane)} className={'foot '+footPane.status}>
        {s.toast ? <span className="toast truncate" role="status" key={s.toastID}>{s.toast}</span> :
          <><i className="dot"/><span>{paneLabel(footPane)}</span>
          {(s.mode!=='terminal' || footPane.agent==='shell') && (footPane.model || footPane.contextPct!==undefined) &&
            <span className="truncate">{[footPane.model,footPane.mode,footPane.contextPct!==undefined?`${footPane.contextPct}%`:''].filter(Boolean).join(' · ')}</span>}
          {footPane.questions[0] && <button className="truncate" onClick={()=>act('select',footPane)}>{footPane.questions[0]}</button>}
          {footPane.branch && <span className="foot-branch truncate"><Icon name="branch" size={12}/>{footPane.branch}</span>}
          <button type="button" className="foot-path truncate" title={`Open ${tilde(footPane.cwd)} in Finder`}
            onClick={()=>act('revealInFinder',footPane)}>{tilde(footPane.cwd)}</button>
          {footPane.ports.length>0 && <span className="port-list truncate">{footPane.ports.map(n=><code key={n}>:{n}</code>)}</span>}</>}
        <span className="grow"/>
        {s.controller.status==='ready' && s.controller.hint && <button title={s.controller.hint+' Click to retry.'}
          onClick={()=>post('restart')}><Icon name="retry" size={12}/>Previous controller</button>}
        {s.controller.status!=='ready' && <button title={s.controller.hint} onClick={()=>post('restart')}><Icon name="retry" size={12}/>
          {s.controller.status==='starting'?'Connecting':'Reconnect controller'}</button>}
        {s.relay.running && <Icon name="phone" size={12}/>}
        {s.mode==='chief' ? (
          <span className="foot-summary">{s.workspaces.length} workspace{s.workspaces.length===1?'':'s'}</span>
        ) : compact ? <span className="foot-summary" title="Splits will return when there is more room">{w.panes.length} tabs</span> :
          <span className="foot-summary">{w.panes.length} terminal{w.panes.length===1?'':'s'}</span>}
      </footer>
    </div>
  </div>
}

function fault(error:unknown) {
  const test = (window as Window & {gejuTest?:boolean}).gejuTest
  post('fault',test ? {detail:String(error)+' '+(error instanceof Error ? error.stack : '')} : {})
}
const root = createRoot(document.getElementById('root')!, {
  onUncaughtError:fault,
})
window.gejuStyle = css=>{
  let sheet = document.getElementById('dev-css')
  if(!sheet) {
    sheet=document.createElement('style')
    sheet.id='dev-css'
    document.head.append(sheet)
    const link = document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')
    if(link)link.disabled=true
  }
  sheet.textContent=css
  syncLayout()
}
let incoming:DesktopSnapshot|undefined
window.gejuReceive = s=>{
  if (s.generation !== window.gejuDocument) return
  const { memoryDrafts, ...view } = s as DesktopSnapshot & { memoryDrafts?:Record<string,MemoryDrafts> }
  if (!incoming && memoryDrafts) drafts.restore(memoryDrafts)
  // A full native snapshot may carry the same key labels in a new object.
  const prev=incoming?.shortcutLabels
  if(prev && view.shortcutLabels && Object.keys(prev).length===Object.keys(view.shortcutLabels).length &&
     Object.keys(prev).every(k=>prev[k]===view.shortcutLabels![k])) view.shortcutLabels=prev
  incoming=view
  root.render(<ShortcutLabels.Provider value={view.shortcutLabels ?? {}}><App s={view}/></ShortcutLabels.Provider>)
}
window.gejuPatch = patch=>{
  if(patch?.generation!==window.gejuDocument)return false
  const snapshot=applyPanePatch(incoming,patch)
  if(!snapshot)return false
  window.gejuReceive(snapshot)
  return true
}
window.addEventListener('resize',syncLayout)
window.addEventListener('error',event=>fault(event.error || event.message))
post('hello',{patches:true})
