import * as React from 'react'
import { createRoot } from 'react-dom/client'
import type { DesktopSnapshot, Pane, Space, Tree } from '../protocol/types.ts'
import { act, agents, measure, post, receive, states, tilde, title } from './bridge'
import { Icon, Tool } from './icons'
import { Rail } from './rail'
import { BoardView, Chief, Preferences } from './panels'
import { clamp, gap, limits, sidebar, sizeTree, type Axis, type Track } from './layout'

type Drag = {
  target:HTMLElement; handle:HTMLElement; id:number; start:number; position:number; extent:number
  value?:number
}
function Handle({axis,group,track,value}:{axis:Axis;group?:string;track?:Track;value:number}) {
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
    measure()
  }
  const finish = (e:React.PointerEvent) => {
    const state=drag.current
    if (!state || state.id!==e.pointerId) return
    if (e.type==='pointerup') preview(e)
    drag.current=undefined
    state.handle.classList.remove('dragging')
    if (e.type==='pointerup' && state.value!==undefined && state.value!==value) {
      send(state.value)
    } else {
      state.target.style.removeProperty('--preview')
      measure()
    }
  }
  return <div role="separator" tabIndex={0} aria-label={group?'Split position':'Sidebar width'}
    aria-orientation={x?'vertical':'horizontal'} aria-valuenow={group?Math.round(value*100):value}
    aria-valuemin={group?10:sidebar.min} aria-valuemax={group?90:sidebar.max}
    className={'handle '+axis+(group?'':' rail-handle')}
    onPointerDown={e=>{
      if (e.button!==0 || drag.current) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current={...position(e.currentTarget),start:x?e.clientX:e.clientY,id:e.pointerId}
      e.currentTarget.classList.add('dragging')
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

function Split({node,byID,active,tracks}:{node:Tree;byID:Map<string,Pane>;active:string;tracks:Map<string,Track>}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const ratio = 'ratio' in node ? node.ratio : undefined
  React.useLayoutEffect(()=>{ ref.current?.style.removeProperty('--preview') },[ratio])
  if ('children' in node) {
    const track = tracks.get(node.key)!
    const style = {'--ratio':node.ratio*100+'%', '--min':track.min+'px', '--end':track.end+'px','--gap':gap+'px'} as React.CSSProperties
    return <div ref={ref} className={'split split-'+node.axis} style={style}>
      <Split key={node.children[0].key} node={node.children[0]} byID={byID} active={active} tracks={tracks}/>
      <Handle axis={node.axis} group={node.key} value={node.ratio} track={track}/>
      <Split key={node.children[1].key} node={node.children[1]} byID={byID} active={active} tracks={tracks}/>
    </div>
  }
  const pane = byID.get(node.tabs[node.tab])!
  return <div className={'leaf'+(pane.id===active?' active':'')} data-group={node.key}>
    {node.tabs.length>1 && <div className="tab-row">
      <div className="tabs" role="tablist">{node.tabs.map(id=>{
        const p = byID.get(id)!
        return <div className={'tab '+p.status+(id===pane.id?' picked':'')} key={id}>
          <button role="tab" aria-selected={id===pane.id} onClick={()=>act('select',p)} onDoubleClick={()=>act('rename',p)}
            title={p.title+'\n'+tilde(p.cwd)}>
            <Icon name={p.agent==='shell'?'terminal':'agent'} size={14}/>
            <span className="truncate">{p.title || agents[p.agent]}</span>
            {p.unread && <i className="unread"/>}
          </button>
        </div>
      })}</div>
      <Tool name="plus" size={15} label="New tab in pane  ⌥⌘T" hit={()=>act('tab',pane)}/>
      <div className="grow" onDoubleClick={()=>post('zoom')}/>
      <div className={'leaf-state '+pane.status}><i className="dot"/>{pane.agent!=='shell'?states[pane.status]:''}</div>
    </div>}
    <div data-pane={pane.id} data-incarnation={pane.incarnation} className="terminal-rect" aria-hidden="true"/>
  </div>
}

function Toolbar({s,w,p}:{s:DesktopSnapshot;w:Space;p:Pane}) {
  return <header data-titlebar className={'toolbar'+(!s.sidebarVisible?' pad':'')}>
    {!s.sidebarVisible && <Tool name="sidebar" label="Show sidebar  ⌘B" hit={()=>post('sidebar')}/>}
    <div className="crumbs" title={p.cwd}>
      <Icon name="folder" size={15}/><b className="truncate">{title(w)}</b>
      <Icon name="right" size={11}/><span className="truncate">{p.agent==='shell' ? tilde(p.cwd) : agents[p.agent]}</span>
    </div>
    <div className="grow"/>
    {s.mode==='terminal' && <div className="layout-tools">
      <Tool name="plus" label="New tab in pane  ⌥⌘T" hit={()=>act('tab',p)}/>
      <Tool name="search" label="Find  ⌘F" on={s.search} hit={()=>post('find')}/>
      <Tool name="x" label="Split right  ⌘D" hit={()=>post('x')}/>
      <Tool name="y" label="Split down  ⇧⌘D" hit={()=>post('y')}/>
      {w.panes.length>1 && <Tool name={s.zoomed?'compress':'expand'} label="Zoom pane  ⇧⌘↩" on={s.zoomed} hit={()=>post('zoom')}/>}
    </div>}
    {s.mode!=='terminal' && <button className="toolbar-button" onClick={()=>post('terminal')}><Icon name="terminal"/>Terminal</button>}
    {s.reviews.length>0 && <button className="review-now" onClick={()=>post('reviewTool',{...s.reviews[0]})}>
      <Icon name="alert" size={13}/>Review {s.reviews.length>1?s.reviews.length:''}</button>}
    <div className="divider"/>
    <button className={'toolbar-button'+(s.mode==='board'?' on':'')} title="Ticket board  ⇧⌘B" onClick={()=>post('board')}><Icon name="board"/>Board</button>
    <button className={'toolbar-button'+(s.chief?' on':'')} title="Chief  ⌘J" onClick={()=>post('chief')}><Icon name="chief"/>Chief</button>
  </header>
}

function App({s}:{s:DesktopSnapshot}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const w = s.workspaces.find(o=>o.id===s.current)!
  const byID = new Map(w.panes.map(p=>[p.id,p]))
  const p = byID.get(s.active)!
  const center = React.useRef<HTMLDivElement>(null)
  const [space,setSpace] = React.useState([0,0])
  React.useLayoutEffect(()=>{
    const n=center.current!
    const update=()=>setSpace(prev=>prev[0]===n.offsetWidth && prev[1]===n.offsetHeight ? prev : [n.offsetWidth,n.offsetHeight])
    update()
    const observer=new ResizeObserver(update)
    observer.observe(n)
    window.addEventListener('resize',update)
    return ()=>{ observer.disconnect();window.removeEventListener('resize',update) }
  },[s.layout])
  const {minimum,tracks} = sizeTree(w.tree)
  const compact = !s.zoomed && s.mode==='terminal' && 'children' in w.tree && space[0]>0 &&
    (minimum.x>space[0] || minimum.y>space[1]-(s.search?36:0))
  const ids=w.panes.map(item=>item.id)
  const tree = s.zoomed ? {key:p.id,tabs:[p.id],tab:0} :
    compact ? {key:'compact',tabs:ids,tab:ids.indexOf(p.id)} : w.tree
  // Compact mode can change mid-drag. Keep the tentative width until the
  // host commits a layout or the pointer gesture is cancelled.
  React.useLayoutEffect(()=>{ ref.current?.style.removeProperty('--preview') },[s.layout,s.sidebar])
  React.useLayoutEffect(()=>{
    const obs = new ResizeObserver(()=>measure())
    document.querySelectorAll<HTMLElement>('[data-pane],#root').forEach(n=>obs.observe(n))
    const tab = document.querySelector<HTMLElement>('.leaf.active .tab.picked')
    tab?.scrollIntoView({block:'nearest',inline:'nearest'})
    measure(true)
    return ()=>obs.disconnect()
  },[s.generation,s.layout,compact,s.active])
  React.useLayoutEffect(()=>{measure()},[s])
  const width = !s.navigation && s.sidebar===268 ? sidebar.initial : s.sidebar
  const style = {'--width':(s.sidebarVisible?width:0)+'px'} as React.CSSProperties
  return <div ref={ref} style={style} data-theme={s.theme} className={'app'+(s.sidebarVisible?'':' no-rail')}>
    {s.sidebarVisible && <><Rail s={s} w={w}/><Handle axis="x" value={width}/></>}
    <div className="main">
      <Toolbar s={s} w={w} p={p}/>
      <div className="work">
        <div className="center" ref={center} data-compact={compact}>
          {s.mode==='board' ? <BoardView s={s} w={w}/> : s.mode==='settings' ? <Preferences s={s} w={w}/> :
            <>{s.search && <Search/>}<div className="canvas"><Split key={tree.key} node={tree} byID={byID} active={s.active} tracks={tracks}/></div></>}
        </div>
        {s.chief && s.mode!=='settings' && <Chief key={w.id} s={s} w={w}/>}
      </div>
      <footer className={'foot '+p.status}>
        {s.toast ? <span className="toast truncate" role="status" key={s.toastID}>{s.toast}</span> :
          <><i className="dot"/><span>{p.stale?'Paused':states[p.status]}</span>
          {p.questions[0] && <button className="truncate" onClick={()=>act('select',p)}>{p.questions[0]}</button>}
          {p.branch && <span className="foot-branch truncate"><Icon name="branch" size={12}/>{p.branch}</span>}
          <span className="foot-path truncate">{tilde(p.cwd)}</span>
          {p.ports.length>0 && <span className="port-list truncate">{p.ports.map(n=><code key={n}>:{n}</code>)}</span>}</>}
        <span className="grow"/>
        {s.controller.status!=='ready' && <button title={s.controller.hint} onClick={()=>post('restart')}><Icon name="retry" size={12}/>
          {s.controller.status==='starting'?'Connecting':'Reconnect controller'}</button>}
        {s.relay.running && <Icon name="phone" size={12}/>}
        {compact ? <span className="foot-summary" title="Splits will return when there is more room">{w.panes.length} tabs</span> :
          <span className="foot-summary">{w.panes.length} terminal{w.panes.length===1?'':'s'}</span>}
      </footer>
    </div>
  </div>
}

const root = createRoot(document.getElementById('root')!, {
  onUncaughtError:()=>post('fault'),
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
  measure(true)
}
window.gejuReceive = s=>{
  if (s.generation !== window.gejuDocument) return
  receive(s)
  root.render(<App s={s}/>)
}
window.addEventListener('resize',()=>measure(true))
window.addEventListener('error',()=>post('fault'))
post('hello')
