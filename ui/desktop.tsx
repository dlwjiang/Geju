import * as React from 'react'
import { createRoot } from 'react-dom/client'
import type { DesktopSnapshot, Pane, Space, Tree } from '../protocol/types.ts'
import { act, agents, measure, post, receive, states, tilde, title } from './bridge'
import { Icon, Tool } from './icons'
import { Rail } from './rail'
import { BoardView, Chief, Preferences } from './panels'

function Handle({axis,group}:{axis:'x'|'y';group?:string}) {
  const isRail = !group
  const x = axis === 'x'
  const drag = React.useRef<{target:HTMLElement;rect:DOMRect;value?:number}|undefined>(undefined)
  const end = (e:React.PointerEvent) => {
    const state = drag.current
    if (!state) return
    drag.current = undefined
    document.body.classList.remove('sizing')
    const {target,value} = state
    if (value !== undefined && e.type!=='pointercancel') {
      if (group) post('ratio',{target:group,value})
      else post('width',{value})
    } else {
      target.style.removeProperty('--preview')
      measure()
    }
  }
  return <div role="separator" tabIndex={0} aria-label={isRail?'Sidebar width':'Split position'}
    aria-orientation={x?'vertical':'horizontal'} className={'handle '+axis+(isRail?' rail-handle':'')}
    onPointerDown={e=>{
      if (e.button !== 0) return
      e.preventDefault()
      const target = e.currentTarget.parentElement!
      drag.current = {target,rect:target.getBoundingClientRect()}
      e.currentTarget.setPointerCapture(e.pointerId)
      document.body.classList.add('sizing')
    }} onPointerMove={e=>{
      const state = drag.current
      if(!state) return
      const {rect,target} = state
      const n = x ? e.clientX-rect.left : e.clientY-rect.top
      state.value = isRail ? Math.min(420,Math.max(202,Math.round(n))) : Math.max(.1,Math.min(.9,n/(x?rect.width:rect.height)))
      target.style.setProperty('--preview',isRail ? state.value+'px' : state.value*100+'%')
      measure()
    }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={()=>group?post('ratio',{target:group,value:.5}):post('width',{value:268})}
    onKeyDown={e=>{
      const delta = ['ArrowUp','ArrowLeft'].includes(e.key)?-1:['ArrowDown','ArrowRight'].includes(e.key)?1:0
      if (!delta) return
      const parent = e.currentTarget.parentElement!
      if (group) post('ratio',{target:group,value:parseFloat(parent.style.getPropertyValue('--ratio'))/100+delta*.04})
      else post('width',{value:parseInt(parent.style.getPropertyValue('--width'))+delta*8})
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

function Split({node,byID,active}:{node:Tree;byID:Map<string,Pane>;active:string}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const ratio = 'ratio' in node ? node.ratio : undefined
  React.useLayoutEffect(()=>{ ref.current?.style.removeProperty('--preview') },[ratio])
  if ('children' in node) {
    return <div ref={ref} className={'split split-'+node.axis} style={{'--ratio':node.ratio*100+'%'} as React.CSSProperties}>
      <Split node={node.children[0]} byID={byID} active={active}/>
      <Handle axis={node.axis} group={node.key}/>
      <Split node={node.children[1]} byID={byID} active={active}/>
    </div>
  }
  const pane = byID.get(node.tabs[node.tab])!
  return <div className={'leaf'+(pane.id===active?' active':'')} data-group={node.key}>
    <div className="tab-row">
      <div className="tabs" role="tablist">{node.tabs.map(id=>{
        const p = byID.get(id)!
        return <div className={'tab '+p.status+(id===pane.id?' picked':'')} key={id}>
          <button role="tab" aria-selected={id===pane.id} onClick={()=>act('select',p)} onDoubleClick={()=>act('rename',p)}
            title={p.title+'\n'+tilde(p.cwd)}>
            <Icon name={p.agent==='shell'?'terminal':'agent'} size={14}/>
            <span className="truncate">{p.title || agents[p.agent]}</span>
            {p.unread && <i className="unread"/>}
          </button>
          <Tool name="close" size={12} label="Close terminal" hit={()=>act('close',p)}/>
        </div>
      })}</div>
      <Tool name="plus" size={15} label="New tab in pane  ⌥⌘T" hit={()=>act('tab',pane)}/>
      <div className="grow" onDoubleClick={()=>post('zoom')}/>
      <div className={'leaf-state '+pane.status}><i className="dot"/>{pane.agent!=='shell'?states[pane.status]:''}</div>
    </div>
    <div data-pane={pane.id} data-incarnation={pane.incarnation} className="terminal-rect" aria-hidden="true"/>
  </div>
}

function Toolbar({s,w,p}:{s:DesktopSnapshot;w:Space;p:Pane}) {
  return <header className={'toolbar'+(!s.sidebarVisible?' pad':'')}>
    {!s.sidebarVisible && <Tool name="sidebar" label="Show sidebar  ⌘B" hit={()=>post('sidebar')}/>}
    <button className="crumbs" onClick={()=>act('select',p)} title={p.cwd}>
      <Icon name="folder" size={15}/><b className="truncate">{title(w)}</b>
      <Icon name="right" size={11}/><span className="truncate">{p.agent==='shell' ? tilde(p.cwd) : agents[p.agent]}</span>
    </button>
    <div className="grow"/>
    {s.mode==='terminal' && <div className="layout-tools">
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

function fits(tree:Tree, width:number, height:number):boolean {
  if ('tabs' in tree) return width>=146 && height>=106
  const horiz=tree.axis==='x'
  return tree.children.every((child,i)=>{
    const share=i===0?tree.ratio:1-tree.ratio
    return fits(child,horiz?width*share-2:width,horiz?height:height*share-2)
  })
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
  const compact = !s.zoomed && s.mode==='terminal' && 'children' in w.tree && space[0]>0 &&
    !fits(w.tree,space[0],space[1]-(s.search?36:0))
  const ids=w.panes.map(item=>item.id)
  const tree = s.zoomed ? {key:p.id,tabs:[p.id],tab:0} :
    compact ? {key:'compact',tabs:ids,tab:ids.indexOf(p.id)} : w.tree
  React.useLayoutEffect(()=>{
    ref.current?.style.removeProperty('--preview')
    const obs = new ResizeObserver(()=>measure())
    document.querySelectorAll<HTMLElement>('[data-pane],#root').forEach(n=>obs.observe(n))
    const tab = document.querySelector<HTMLElement>('.leaf.active .tab.picked')
    tab?.scrollIntoView({block:'nearest',inline:'nearest'})
    measure(true)
    return ()=>obs.disconnect()
  },[s.generation,s.layout,compact,s.active])
  React.useLayoutEffect(()=>{measure()},[s])
  const style = {'--width':(s.sidebarVisible?s.sidebar:0)+'px'} as React.CSSProperties
  return <div ref={ref} style={style} data-theme={s.theme} className={'app'+(s.sidebarVisible?'':' no-rail')}>
    {s.sidebarVisible && <><Rail s={s} w={w}/><Handle axis="x"/></>}
    <div className="main">
      <Toolbar s={s} w={w} p={p}/>
      <div className="work">
        <div className="center" ref={center} data-compact={compact}>
          {s.mode==='board' ? <BoardView s={s} w={w}/> : s.mode==='settings' ? <Preferences s={s} w={w}/> :
            <>{s.search && <Search/>}<div className="canvas"><Split node={tree} byID={byID} active={s.active}/></div></>}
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
