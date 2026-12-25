import * as React from 'react'
import type { DesktopSnapshot } from '../protocol/types.ts'
import { act, agents, post, title } from './bridge'
import { Icon } from './icons'

export type Menu = {kind:'new'|'agents'} | {kind:'workspace';id:string;x:number;y:number}
type Props = {popup:Menu;s:DesktopSnapshot;close:()=>void;edit:(id:string)=>void}

export function RailMenu({popup,s,close,edit}:Props) {
  const ref=React.useRef<HTMLDivElement>(null)
  const id=popup.kind==='workspace'?popup.id:s.current
  const index=s.workspaces.findIndex(w=>w.id===id)
  const w=s.workspaces[index]
  React.useLayoutEffect(()=>{
    const el=ref.current
    if (!el) return
    const rail=el.parentElement!
    const update=()=>{
      const x=popup.kind==='workspace'?popup.x:popup.kind==='new'?136:8
      const y=popup.kind==='workspace'?popup.y:popup.kind==='new'?35:rail.clientHeight-el.offsetHeight-38
      el.style.left=Math.max(6,Math.min(x,rail.clientWidth-el.offsetWidth-6))+'px'
      el.style.top=Math.max(35,Math.min(y,rail.clientHeight-el.offsetHeight-6))+'px'
    }
    update()
    const observer=new ResizeObserver(update)
    observer.observe(el)
    observer.observe(rail)
    el.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true})
    const outside=(e:PointerEvent)=>{
      if (!(e.target as Element).closest('.rail-menu,.more,.launch')) close()
    }
    document.addEventListener('pointerdown',outside,true)
    window.addEventListener('blur',close)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      window.removeEventListener('blur',close)
      observer.disconnect()
    }
  },[popup])
  if (!w) return null
  const target={target:id}
  const here=w.panes.find(p=>p.id===w.active)!
  const unread=w.panes.filter(p=>p.unread)
  const top=s.workspaces.findIndex(sibling=>sibling.pinned===w.pinned)
  const canDown=s.workspaces[index+1]?.pinned===w.pinned
  const move=(index:number)=>post('reorder',{...target,index})
  return <div ref={ref} className="rail-menu" role="menu" aria-label={popup.kind==='workspace'?title(w):'New'}
    onClick={e=>{ if ((e.target as Element).closest('button:enabled')) close() }}
    onKeyDown={e=>{
      const el=e.currentTarget
      const choices=Array.from(el.querySelectorAll<HTMLButtonElement>('button:enabled'))
      const i=choices.indexOf(document.activeElement as HTMLButtonElement)
      if (e.key==='Escape' || e.key==='Tab') close()
      if (e.key==='ArrowDown'||e.key==='ArrowUp') {
        e.preventDefault()
        choices[(i+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length].focus()
      }
    }}>
    {popup.kind==='workspace'?<>
      <button role="menuitem" onClick={()=>s.navigation?edit(id):post('workspaceName',target)}>Rename</button>
      <button role="menuitem" onClick={()=>post('pin',target)}>{w.pinned?'Unpin':'Pin'}</button>
      {(s.navigation || !!unread.length) && <button role="menuitem" onClick={()=>{
        if (unread.length) unread.forEach(p=>act('ack',p))
        else act('markUnread',here)
      }}>{unread.length?'Mark as Read':'Mark as Unread'}</button>}
      <hr/>
      <button role="menuitem" disabled={index===top} onClick={()=>move(index-1)}>Move Up</button>
      <button role="menuitem" disabled={!canDown} onClick={()=>move(index+1)}>Move Down</button>
      <button role="menuitem" disabled={index===top} onClick={()=>move(top)}>Move to Top</button>
      {s.navigation && <>
        <hr/>
        <button role="menuitem" className="destructive" disabled={!s.workspaces.some(other=>other.id!==id && !other.pinned)}
          onClick={()=>post('closeOthers',target)}>Close Others…</button>
        <button role="menuitem" className="destructive" disabled={w.pinned}
          onClick={()=>post('closeWorkspace',target)}>Close Workspace…</button>
      </>}
    </>:<>
      {popup.kind==='new' && <>
        <button role="menuitem" onClick={()=>post('workspace')}><Icon name="plus"/>New workspace<kbd>{s.navigation?'⌘N':'⌘T'}</kbd></button>
        <button role="menuitem" onClick={()=>post('open')}><Icon name="open"/>Open folder…<kbd>⌘O</kbd></button>
        <button role="menuitem" onClick={()=>act('tab',here)}><Icon name="tab"/>New tab<kbd>⌥⌘T</kbd></button>
        <hr/>
      </>}
      <div className="eyebrow truncate">New agent in {title(w)}</div>
      {(['codex','claude','agy','gemini'] as const).map(agent=>
        <button role="menuitem" key={agent} onClick={()=>post('newAgent',{text:agent})}>
          <Icon name="agent"/>{agents[agent]}<code>{agent}</code>
        </button>)}
    </>}
  </div>
}
