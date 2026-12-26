import * as React from 'react'
import {Icon,Tool} from '../../../ui/icons'
import { useDesk,parent,names,stamp,date,clock,turns,pane,history,style,color,format,action,match,tokens } from './model'
import type {Item,Pane,Session} from './model'

function Exchange({i}:{i:Item}){
  const {time,memory}=useDesk()
  const {w,s,r}=i
  return <div className="exchange">
    <div className="row exchange-time"><time>{stamp(r.start)} – {date(r.start)!==date(r.end)?date(r.end)+' ':''}{clock(r.end)}</time>
      <span className="grow"/><span className={r.state==='active'?'hot':''}>{action(r)}</span></div>
    {r.summary&&<div className="one-brief"><b>{r.topic}</b><p>{r.summary}</p></div>}
    {r.ask&&<div className="message ask-msg">
      <div className="row"><h3>You</h3><time>{clock(r.askAt,true)}</time></div>
      <p dir="auto">{r.ask}</p>
    </div>}
    {r.say&&<div className="message reply-msg">
      <div className="row"><Icon name="agent" size={14}/><h3>{names[s.agent]}</h3><time>{clock(r.sayAt,true)}</time></div>
      <p dir="auto">{r.say}</p>
    </div>}
    {!r.ask&&!r.say&&<p className="empty-quote">The journal recorded activity here. No visible message was available for this interval.</p>}
    <div className="exchange-links row">
      <button className="plain" data-link="time" onClick={()=>time(w,r)}><Icon name="clock" size={13}/>On timeline</button>
      {r.seq!==undefined&&<button className="plain" data-link="memory" onClick={()=>memory(w.id,r)}><Icon name="layers" size={13}/>Memory #{r.seq}</button>}
    </div>
  </div>
}
function Sessions({p,selected,pick}:{p:Pane;selected:Session;pick:(s?:Session)=>void}){
  const [q,search]=React.useState('')
  const [showAll,show]=React.useState(false)
  const words=tokens(q)
  const rows=p.sessions.map(s=>({s,last:s.turns.findLast(t=>t.ask||t.say)}))
  const count=rows.filter(x=>!x.last).length
  const shown=rows.filter(({s,last})=>(showAll||last||count===rows.length||s===selected)&&
    (!words.length||match([s.title,names[s.agent],...s.turns.map(r=>[r.topic,r.summary,r.say,r.ask].join(' '))].join(' '),words)))
  return <div className="drawer-scroll session-list">
    <label className="mem-search-bar"><Icon name="search" size={13}/><input type="search" aria-label="Find a session" value={q} placeholder="Find a session or topic" onChange={e=>search(e.target.value)}/></label>
    <div className="row list-actions"><button onClick={()=>pick()}>All exchanges</button><span className="grow"/>
      {count>0&&count<rows.length&&<button aria-pressed={showAll} onClick={()=>show(!showAll)}>{showAll?'Hide':'Include'} {count} timing only</button>}
    </div>
    {shown.map(({s,last})=><button className="session-item" key={s.id} aria-current={s===selected} onClick={()=>pick(s)}>
      <div className="row"><time>{date(s.start)===date(s.end)?stamp(s.start):date(s.start)+' – '+date(s.end)}</time>
        <div className="grow"/>{s.current?'Current · ':''}{names[s.agent]}</div>
      <b>{s.title}</b>
      <span>{last?.summary||last?.say||last?.ask||'Timing only'}</span>
    </button>)}
    {shown.length===0&&<p className="fallback">No matching sessions.</p>}
  </div>
}
export function Inspector(){
  const {view:v,go,inspect,time}=useDesk()
  const p=pane(v.pane)!
  const w=parent.get(p.id)!
  const i=turns.get(v.turn)
  const [all,allSet]=React.useState(false)
  const [browsing,browse]=React.useState(false)
  React.useEffect(()=>{
    if(!browsing)return
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();browse(false)}}
    window.addEventListener('keydown',escape,true)
    return ()=>window.removeEventListener('keydown',escape,true)
  },[browsing])
  const [q,search]=React.useState('')
  const [count,limit]=React.useState(24)
  const ref=React.useRef<HTMLDivElement>(null)
  const list=history(p)
  const s=i?.s||p.sessions[0]
  const filtered=React.useMemo(()=>{
    const words=tokens(q)
    return list.filter(it=>(all||s===it.s)&&(!words.length||match([it.s.title,it.r.topic,it.r.summary,it.r.ask,it.r.say].join(' '),words)))
  },[list,all,s,q])
  const position=filtered.findIndex(k=>k===i)
  const choose=(j:number)=>{if(filtered[j])inspect(p,filtered[j].r,true)}
  React.useLayoutEffect(()=>{browse(false);if(ref.current)ref.current.scrollTop=0},[v.turn])
  const close=()=>go({pane:'',turn:''},true)
  const former=p.closed
  return <aside className="drawer" aria-label="Pane history" style={style({'--track':color(w)})} onKeyDown={e=>{
    if(browsing||(e.target as HTMLElement).tagName==='INPUT'||(e.target as HTMLElement).tagName==='SELECT')return
    if(e.key==='ArrowLeft'){e.preventDefault();choose(position+1)}
    if(e.key==='ArrowRight'){e.preventDefault();choose(position-1)}
  }}>
    <div className="drawer-head">
      <div className="row">
        <button className="w-link truncate" onClick={()=>go({mode:'Briefing',scope:w.id,pane:'',turn:''})}>{w.name}</button>
        {former&&<span>Former pane</span>}<div className="grow"/>
        <Tool name="close" label="Close pane history  Esc" hit={close}/>
      </div>
      <h2 dir="auto">{p.title}</h2>
      <span className="mono-meta truncate">{p.cwd||names[p.agent]}{p.branch?' · '+p.branch:''}</span>
    </div>
    {i&&s?<><div className="session-nav">
      {p.sessions.length>1&&<button title={s.title} className="sessions-pick" aria-expanded={browsing} onClick={()=>browse(!browsing)}>
        <Icon name={browsing?'back':'layers'} size={13}/><span className="truncate">{browsing?'Back to exchange':all?'All exchanges':s.title}</span>
        <span>{p.sessions.length} sessions</span><Icon name={browsing?'up':'down'} size={12}/>
      </button>}
      {!browsing&&<div className="row session-steps">
        <span className="mono-meta">{!all?names[s.agent]:'All'} · {format((all?list:s.turns).length)} {(all?list:s.turns).length===1?'period':'periods'}</span><div className="grow"/>
        <button onClick={()=>choose(position+1)} disabled={position<0||position>=filtered.length-1} aria-label="Earlier exchange"><Icon name="back" size={12}/>Earlier</button>
        <button onClick={()=>choose(position-1)} disabled={position<=0} aria-label="Later exchange">Later<Icon name="arrow" size={12}/></button>
      </div>}
    </div>
    {browsing?<Sessions p={p} selected={s} pick={a=>{
      browse(false);search('');limit(24);allSet(!a)
      if(a)inspect(p,a.turns.findLast(t=>t.ask||t.say)||a.turns.at(-1),true)
    }}/>:<div className="drawer-scroll" ref={ref}>
      <Exchange i={i}/>
      <div className="conversation-history">
        <label className="mem-search-bar"><Icon name="search" size={13}/>
          <input type="search" aria-label="Search this conversation" placeholder={all?'Search this pane':'Search conversation'} value={q} onChange={e=>{search(e.target.value);limit(24)}}/>
        </label>
        {filtered.slice(0,Math.max(count,position+1)).map(it=>
          <button key={it.r.id} data-period={it.r.id} aria-current={it===i} onClick={()=>inspect(p,it.r,true)} className="history-jump">
            <span className="row"><time>{stamp(it.r.start)}</time><span className="grow"/>{action(it.r)}</span>
            <span>{it.r.summary||it.r.ask||it.r.say||it.s.title}</span>
          </button>)}
        {filtered.length>Math.max(count,position+1)&&<button className="plain load" onClick={()=>limit(Math.max(count,position+1)+36)}>Load older exchanges</button>}
        {!filtered.length&&<div className="fallback">No matching excerpts.</div>}
      </div>
    </div>}</>:<div className="empty-pane">
      <Icon name="terminal" size={18}/><h3>{p.agent==='shell'?'Saved shell':'No journal entries'}</h3>
      <p>{p.agent==='shell'?'The saved layout includes this shell. Terminal text is outside the agent history.':'No activity could be attached to this pane.'}</p>
      <button className="plain" onClick={()=>time(w)}>Workspace timeline</button>
    </div>}
  </aside>
}
