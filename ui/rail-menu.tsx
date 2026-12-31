import * as React from 'react'
import { useShortcuts } from './shortcut-labels'
import type { DesktopSnapshot, PaneHue, Vendor } from '../protocol/types.ts'
import { act, agents, post, title } from './bridge'
import { Icon } from './icons'
import { actionable } from './strips'

export type Menu =
  | {kind:'new'|'agents'}
  | {kind:'workspace';id:string;x:number;y:number}
  | {kind:'pane';workspaceId:string;paneId:string;x:number;y:number}
type Props = {popup:Menu;s:DesktopSnapshot;close:()=>void;edit:(id:string)=>void}

const BEACON_HUES: PaneHue[] = ['gold','cyan','violet','emerald','coral','sapphire','tangerine','teal']

export function RailMenu({popup,s,close,edit}:Props) {
  const {keys}=useShortcuts()
  const ref=React.useRef<HTMLDivElement>(null)
  const id=popup.kind==='workspace'?popup.id:popup.kind==='pane'?popup.workspaceId:s.current
  const index=s.workspaces.findIndex(w=>w.id===id)
  const w=s.workspaces[index]
  const pane=popup.kind==='pane'?w?.panes.find(p=>p.id===popup.paneId):undefined
  const [label,setLabel]=React.useState(pane?.label || '')
  const [hue,setHue]=React.useState<PaneHue | ''>(pane?.hue || '')
  React.useEffect(()=>{
    if (popup.kind==='pane' && pane) {
      setLabel(pane.label || '')
      setHue(pane.hue || '')
    }
  },[popup,pane?.id])
  React.useLayoutEffect(()=>{
    const el=ref.current
    if (!el) return
    const rail=el.parentElement!
    const update=()=>{
      const anchor=rail.querySelector('.more')!.getBoundingClientRect()
      const isAt=popup.kind==='workspace'||popup.kind==='pane'
      const x=isAt?popup.x:popup.kind==='new'?anchor.right-el.offsetWidth:8
      const y=isAt?popup.y:popup.kind==='new'?anchor.bottom+4:rail.clientHeight-el.offsetHeight-38
      el.style.left=Math.max(6,Math.min(x,rail.clientWidth-el.offsetWidth-6))+'px'
      el.style.top=Math.max(rail.querySelector<HTMLElement>('.rail-tools')!.offsetHeight,Math.min(y,rail.clientHeight-el.offsetHeight-6))+'px'
    }
    update()
    const observer=new ResizeObserver(update)
    observer.observe(el)
    observer.observe(rail)
    if (popup.kind!=='pane') el.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true})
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
  const unread=w.panes.filter(actionable)
  const wsResumable=w.panes.filter(p=>p.agent==='shell' && !!p.resumable).length
  const top=s.workspaces.findIndex(sibling=>sibling.pinned===w.pinned)
  const canDown=s.workspaces[index+1]?.pinned===w.pinned
  const move=(index:number)=>post('reorder',{...target,index})
  return <div ref={ref} className="rail-menu" role="menu" aria-label={popup.kind==='workspace'?title(w):popup.kind==='pane'?'Pane Beacon':'New'}
    onClick={e=>{
      if (popup.kind==='pane' && (e.target as Element).closest('.rail-beacon-box')) return
      if ((e.target as Element).closest('button:enabled')) close()
    }}
    onKeyDown={e=>{
      if (e.key==='Escape') { close(); return }
      if (popup.kind==='pane' && (e.target as HTMLElement).tagName==='INPUT') return
      const el=e.currentTarget
      const choices=Array.from(el.querySelectorAll<HTMLButtonElement>('button:enabled'))
      const i=choices.indexOf(document.activeElement as HTMLButtonElement)
      if (e.key==='Tab') close()
      if (e.key==='ArrowDown'||e.key==='ArrowUp') {
        e.preventDefault()
        choices[(i+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length].focus()
      }
    }}>
    {popup.kind==='pane' && pane ? <>
      <button role="menuitem" onClick={()=>{
        if (actionable(pane)) act('ack',pane)
        else act('markUnread',pane)
      }}>{actionable(pane)?'Mark as Read':'Mark as Unread'}</button>
      {pane.agent==='shell' && pane.resumable &&
        <button role="menuitem" onClick={()=>act('resume',pane)}><Icon name="retry" size={13}/>Resume {agents[pane.resumable as Vendor] || pane.resumable} in Place</button>}
      <hr/>
      <div className="eyebrow truncate">Beacon · {pane.title || agents[pane.agent]}</div>
      <div className="rail-beacon-box">
        <div className="beacon-swatches" role="radiogroup" aria-label="Pane color">
          {BEACON_HUES.map(h=>
            <button key={h} type="button" className="beacon-swatch" data-hue={h}
              aria-checked={hue===h} role="radio" title={h}
              onClick={()=>{ setHue(h); act('setBeacon',pane,{label:label.trim().slice(0,24),hue:h}) }}/>
          )}
        </div>
        <input autoFocus className="rail-beacon-input" maxLength={24} placeholder="Short label (e.g. iOS, Vite)…"
          value={label} onChange={e=>setLabel(e.target.value)}
          onKeyDown={e=>{
            if (e.nativeEvent.isComposing) return
            if (e.key==='Enter') {
              e.preventDefault()
              act('setBeacon',pane,{label:label.trim().slice(0,24),hue:hue || 'gold'})
              close()
            }
          }}/>
      </div>
      <button role="menuitem" onClick={()=>act('setBeacon',pane,{label:label.trim().slice(0,24),hue:hue || (label.trim()?'gold':'')})}>Save Beacon</button>
      {(pane.hue || pane.label) && <button role="menuitem" onClick={()=>act('setBeacon',pane,{label:'',hue:''})}>Clear Beacon</button>}
      <hr/>
      <button role="menuitem" onClick={()=>act('rename',pane)}>Rename Terminal…</button>
      <button role="menuitem" onClick={()=>post('autoBeacons',{target:w.id})}>Auto-color Workspace Panes</button>
    </> : popup.kind==='workspace'?<>
      {wsResumable > 0 && <>
        <button role="menuitem" onClick={()=>post('resumeWorkspace',target)}>
          <Icon name="retry" size={13}/>Resume {wsResumable===1?'Session':`${wsResumable} Sessions`} in Place
        </button>
        <button role="menuitem" onClick={()=>post('dismissResume',target)}>Dismiss Saved Sessions</button>
        <hr/>
      </>}
      <button role="menuitem" onClick={()=>s.navigation?edit(id):post('workspaceName',target)}>Rename</button>
      <button role="menuitem" onClick={()=>post('pin',target)}>{w.pinned?'Unpin':'Pin'}</button>
      <button role="menuitem" onClick={()=>post('autoBeacons',target)}>Auto-color Panes</button>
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
        <button role="menuitem" onClick={()=>post('workspace')}><Icon name="plus"/>New workspace{keys.workspace && <kbd>{keys.workspace}</kbd>}</button>
        <button role="menuitem" onClick={()=>post('open')}><Icon name="open"/>Open folder…{keys.open && <kbd>{keys.open}</kbd>}</button>
        {here.agent==='shell' && <button role="menuitem" onClick={()=>act('tab',here)}><Icon name="tab"/>New tab{keys.tab && <kbd>{keys.tab}</kbd>}</button>}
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
