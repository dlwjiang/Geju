import * as React from 'react'
import { applyPanePatch } from './publication'
import { drafts } from './memory-icicle'
import type { MemoryDrafts } from './memory-drafts'
import { createRoot } from 'react-dom/client'
import type { DesktopSnapshot, Pane, PaneHue, Space, Tree } from '../protocol/types.ts'
import { act, agents, measure, post, receive, tilde, title } from './bridge'
import { Icon, Tool } from './icons'
import { AgentSprite } from './agent-sprite'
import { contrastInk, noticeInk } from './completion'
import { Rail } from './rail'
import { effectiveStatus, paneLabel, paneSignal, paneSummary } from './strips'
import { AttentionDot, syncPulse } from './attention'
import { usePaneDrag } from './pane-drag'
import { Preferences } from './panels'
import { ChiefDeck } from './chief-deck'
import { hideCockpitTooltip, PaneCockpit } from './cockpit'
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

const BEACON_HUES: PaneHue[] = ['gold','cyan','violet','emerald','coral','sapphire','tangerine','teal']

function BeaconEditor({pane,close}:{pane:Pane;close:()=>void}) {
  const [label,setLabel] = React.useState(pane.label || '')
  const [hue,setHue] = React.useState<PaneHue | ''>(pane.hue || '')
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(()=>{
    const onDown = (e:PointerEvent)=>{
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown',onDown,true)
    return ()=>document.removeEventListener('pointerdown',onDown,true)
  },[close])
  const commit = (nextLabel:string, nextHue:PaneHue | '', done:boolean)=>{
    setLabel(nextLabel)
    setHue(nextHue)
    act('setBeacon',pane,{label:nextLabel.trim().slice(0,24),hue:nextHue})
    if (done) close()
  }
  return <div ref={ref} className="beacon-editor" onClick={e=>e.stopPropagation()}>
    <div className="beacon-swatches" role="radiogroup" aria-label="Pane color">
      {BEACON_HUES.map(h=>
        <button key={h} type="button" className="beacon-swatch" data-hue={h}
          aria-checked={hue===h} role="radio" title={h}
          onClick={()=>commit(label,h,false)}/>
      )}
    </div>
    <input autoFocus className="beacon-input" maxLength={24} placeholder="Short label…"
      aria-label="Pane label" value={label}
      onChange={e=>setLabel(e.target.value)}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing) return
        if (e.key==='Enter') { e.preventDefault(); commit(label,hue || 'gold',true) }
        else if (e.key==='Escape') { e.preventDefault(); close() }
      }}/>
    <button type="button" className="beacon-act ok" title="Save beacon" onClick={()=>commit(label,hue,true)}>✓</button>
    {(pane.hue || pane.label) && <button type="button" className="beacon-act clear" title="Clear beacon"
      onClick={()=>commit('','',true)}>✕</button>}
  </div>
}

function Split({node,byID,active,tracks}:{node:Tree;byID:Map<string,Pane>;active:string;tracks:Map<string,Track>}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [editingBeacon,setEditingBeacon] = React.useState(false)
  const ratio = 'ratio' in node ? node.ratio : undefined
  const leafPane = 'children' in node ? undefined : byID.get(node.tabs[node.tab])
  const leafStatus = leafPane ? effectiveStatus(leafPane) : undefined
  const leafPulsing = leafStatus === 'running' || leafStatus === 'swarm'
  React.useLayoutEffect(()=>{ ref.current?.style.removeProperty('--preview') },[ratio])
  React.useLayoutEffect(()=>{ if (leafPulsing) syncPulse(ref.current) },[leafPulsing])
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
  const paneStatus = leafStatus!
  const hasAgent = pane.agent !== 'shell'
  const singleAgent = hasAgent && node.tabs.length === 1
  const agentRunning = hasAgent && (paneStatus === 'running' || paneStatus === 'swarm')
  const groupHasAgent = node.tabs.some(id => byID.get(id)?.agent !== 'shell')
  const displayTitle = pane.title || agents[pane.agent]
  const summary = singleAgent ? paneSummary(pane, displayTitle) : ''
  const showBeacon = groupHasAgent
  return <div ref={ref} className={'leaf'+(pane.id===active?' active':'')+(hasAgent?' has-agent':'')+(singleAgent?' single-agent':'')+(agentRunning?' agent-running':'')} data-group={node.key} data-hue={hasAgent ? (pane.hue || undefined) : undefined} data-agent-group={groupHasAgent ? 'true' : undefined}>
    <div className="tab-row" onContextMenu={showBeacon ? e=>{ e.preventDefault(); e.stopPropagation(); setEditingBeacon(true) } : undefined}>
      <span className="pane-grip" data-stack="" data-move={pane.id}
        title="Drag the entire pane. Drop in the center to swap, or at an edge to split."/>
      {editingBeacon && showBeacon ? (
        <BeaconEditor key={node.key} pane={pane} close={()=>setEditingBeacon(false)}/>
      ) : <>
        {showBeacon && pane.label && <button type="button" className="pane-beacon set" data-hue={pane.hue || undefined}
          onClick={e=>{ e.stopPropagation(); setEditingBeacon(true) }}
          title={`Beacon: ${pane.label} — click to edit`}>
          <span className="beacon-label truncate">{pane.label}</span>
        </button>}
        {showBeacon && pane.label && !singleAgent && <i className="tab-sep" aria-hidden="true"/>}
        <div className="tabs" role="tablist" aria-label="Terminals">{node.tabs.map(id=>{
          const p = byID.get(id)!
          const pStatus = effectiveStatus(p)
          const pTitle = p.title || agents[p.agent]
          return <button className={'tab '+pStatus+(id===pane.id?' picked':'')} key={id}
            data-signal={paneSignal(p)} data-move={id} role="tab" aria-selected={id===pane.id} onClick={()=>act('select',p)}
            onDoubleClick={()=>act('rename',p)} title={pTitle+' · '+paneLabel(p)+'\n'+tilde(p.cwd)}>
            {!singleAgent && node.tabs.length > 1 && <i className="tab-dot" aria-hidden="true"/>}
            <AgentSprite agent={p.agent} model={p.model} status={pStatus} reason={p.attentionReason} stale={p.stale} size={14} calmIdle />
            <span className="truncate">{pTitle}</span>
            <AttentionDot pane={p}/>
          </button>
        })}</div>
        {!groupHasAgent && <Tool name="plus" size={15} label="New tab in pane  ⌥⌘T" hit={()=>act('tab',pane)}/>}
        <div className="grow pane-header-space" data-stack="" data-move={pane.id} onDoubleClick={()=>act('zoom',pane)}>
          {summary && <span className="pane-summary truncate" title={summary}>{summary}</span>}
        </div>
        <div data-signal={paneSignal(pane)} className={'leaf-state '+paneStatus}><i className="dot"/>{pane.agent!=='shell'||paneSignal(pane)?paneLabel(pane):''}</div>
      </>}
    </div>
    <div data-pane={pane.id} data-incarnation={pane.incarnation} className="terminal-rect" aria-hidden="true"/>
    {pane.agent!=='shell' && <PaneCockpit pane={pane} active={pane.id===active}/>}
  </div>
}

function Toolbar({s,w,p}:{s:DesktopSnapshot;w:Space;p:Pane}) {
  const stagedCount = s.chiefDeck?.staged.length ?? 0
  const inChiefSplit = s.mode==='chief' && !s.chiefDeck?.fullManifold
  const inFullManifold = s.mode==='chief' && !!s.chiefDeck?.fullManifold
  return <header data-titlebar className={'toolbar'+(!s.sidebarVisible?' pad':'')}>
    {!s.sidebarVisible && <Tool name="sidebar" label="Show sidebar  ⌘B" hit={()=>post('sidebar')}/>}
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
      <Tool name="search" label="Find  ⌘F" on={s.search} hit={()=>post('find')}/>
      <Tool name="x" label="Split right  ⌘D" hit={()=>act('x',p)}/>
      <Tool name="y" label="Split down  ⇧⌘D" hit={()=>act('y',p)}/>
      {w.panes.length>1 && <Tool name={s.zoomed?'compress':'expand'} label="Zoom pane  ⇧⌘↩" on={s.zoomed} hit={()=>post('zoom')}/>}
    </div>}
    {inChiefSplit && <div className="layout-tools">
      <Tool name="search" label="Find in Chief terminal  ⌘F" on={s.search} hit={()=>post('find')}/>
    </div>}
    {s.mode!=='terminal' && <button className="toolbar-button" onClick={()=>post('terminal')}><Icon name="terminal"/>Terminal</button>}
    {s.reviews.length>0 && <button className="review-now" onClick={()=>post('reviewTool',{...s.reviews[0]})}>
      <Icon name="alert" size={13}/>Review {s.reviews.length>1?s.reviews.length:''}</button>}
    {s.devStatus && s.devStatus.state!=='live' && <button
      className={'toolbar-button dev-pill is-'+s.devStatus.state}
      title={s.devStatus.reason+(s.devStatus.files.length?'\nChanged: '+s.devStatus.files.join(', '):'')}
      onClick={()=>post('settings')}>
      <i className="dev-pill-dot" aria-hidden="true"/>
      <span>{s.devStatus.state==='rebuild'?'Rebuild DEV':s.devStatus.state==='paused'?'Rebuild required':s.devStatus.state==='error'?'Build error':'Watcher off'}</span>
    </button>}
    <div className="divider"/>
    <button className="toolbar-button mc-trigger" title="Mission Control  ⌘K" onClick={()=>post('missionControl')}>
      <Icon name="search" size={12}/><span>Mission</span><kbd>⌘K</kbd>
    </button>
    <button className={'toolbar-button'+(inChiefSplit?' on':'')} title="Global Chief Command Deck  ⌘0" onClick={()=>post(inChiefSplit?'chief':'openChief')}>
      <Icon name="chief"/>Chief{stagedCount>0 && <span className="badge blue">{stagedCount}</span>}
    </button>
    <button className={'toolbar-button'+(inFullManifold?' on':'')} title="Full-width Fleet Manifold  ⇧⌘B" onClick={()=>post('board')}><Icon name="layers"/>Manifold</button>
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
  const byID = new Map(w.panes.map(p=>[p.id,p]))
  const p = byID.get(s.active)!
  const center = React.useRef<HTMLDivElement>(null)
  const {minimum,tracks} = sizeTree(w.tree)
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
  const ids=w.panes.map(item=>item.id)
  const tree = s.zoomed ? {key:p.id,tabs:[p.id],tab:0} :
    compact ? {key:'compact',tabs:ids,tab:ids.indexOf(p.id)} : w.tree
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
  const paneIdentities=w.panes.map(p=>p.id+':'+p.incarnation).join('/')
  React.useLayoutEffect(()=>{measure()},[paneIdentities,s.sidebar,s.sidebarVisible,s.search,s.zoomed,
    s.navigation?.back,s.navigation?.forward,s.chiefDeck?.pane?.incarnation])
  React.useEffect(()=>{ hideCockpitTooltip() },[s.mode,s.current,s.zoomed])
  const footPane = s.mode==='chief' && s.chiefDeck?.pane ? s.chiefDeck.pane : p
  const width = !s.navigation && s.sidebar===268 ? sidebar.initial : s.sidebar
  const noticeOn = s.completionColor ? contrastInk(s.completionColor.start, s.completionColor.end) : '#ffffff'
  const style = {'--width':(s.sidebarVisible?width:0)+'px',
    '--completion':s.completionColor && noticeInk(s.completionColor.start),
    '--completion-end':s.completionColor && noticeInk(s.completionColor.end),
    '--notice-on':noticeOn,
    '--notice-shadow':noticeOn==='#ffffff'?'0 1px 1px rgba(0,0,0,.22)':'none'} as React.CSSProperties
  return <div ref={ref} style={style} data-theme={s.theme} className={'app'+(s.sidebarVisible?'':' no-rail')}>
    {s.sidebarVisible && <><Rail s={s} w={w}/><Handle axis="x" value={width} resize={checkSpace}/></>}
    <div className="main">
      <Toolbar s={s} w={w} p={p}/>
      <div className="work">
        <div className="center" ref={center} data-compact={compact}>
          {s.mode==='chief' || s.mode==='board' ? (
            <>{s.search && !s.chiefDeck?.fullManifold && <Search/>}<ChiefDeck s={s} w={w}/></>
          ) : s.mode==='settings' ? <Preferences s={s} w={w}/> :
            <>{s.search && <Search/>}<div className="canvas" data-movable={movable} {...drag}><Split key={tree.key} node={tree} byID={byID} active={s.active} tracks={tracks}/></div></>}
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
  incoming=view
  root.render(<App s={view}/>)
}
window.gejuPatch = patch=>{
  if(patch.generation!==window.gejuDocument)return false
  const snapshot=applyPanePatch(incoming,patch)
  if(!snapshot)return false
  window.gejuReceive(snapshot)
  return true
}
window.addEventListener('resize',syncLayout)
window.addEventListener('error',event=>fault(event.error || event.message))
post('hello',{patches:true})
