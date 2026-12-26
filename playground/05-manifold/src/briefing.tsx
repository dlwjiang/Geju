import * as React from 'react'
import {Icon,Tool} from '../../../ui/icons'
import { Axis,Ranges,Stacks,Marks } from './scale'
import { useDesk,items,space,spaces,pane,history,report,when,stamp,clip,action,names,until,day,hour,clock,span,date,style,color,byActivity,blurb,modeRange,inRange,inside } from './model'
import type {Space,Pane,Item,Layout} from './model'

function Highlight({i}:{i:Item}){
  const {inspect}=useDesk()
  const {r,s,p}=i
  const heading=r.topic||clip(s.current?p.title:s.title,36)
  return <button className={'highlight'+(r.state==='active'?' active':'')} onClick={()=>inspect(p,r)} title={p.title+' · '+stamp(r.end)+'\n'+blurb(i)}>
    <span className="summary-copy"><b>{heading}</b>{r.state==='active'&&<i className="led" aria-label="In progress"/>} {r.say||r.ask?blurb(i):'Activity recorded without a message.'}</span>
  </button>
}
function Chapter({w,highlights}:{w:Space;highlights:boolean}){
  const {view:v,select,time,go}=useDesk()
  const [more,setMore]=React.useState(false)
  const panes=w.panes.filter(p=>!p.closed||v.includeClosed)
  const rows=panes.flatMap(p=>{
    const i=report(p,v.range,highlights)
    return i?[i]:[]
  }).sort((a,b)=>Number(b.r.state==='active')-Number(a.r.state==='active')||(highlights?((b.r.weight||0)-(a.r.weight||0)||Number(!!b.r.summary)-Number(!!a.r.summary)):0)||b.r.end-a.r.end)
  const last=items.find(i=>i.w===w&&(!i.p.closed||v.includeClosed)&&inside(i.r,v.range))
  const hot=rows.filter(i=>i.r.state==='active').length
  const chosen=more?rows:rows.slice(0,2)
  const shown=rows.length?rows.map(r=>r.p):panes.filter(p=>p.agent!=='shell')
  return <article className={'chapter'+(!rows.length?' sleeping':'')} style={style({'--track':color(w)})}>
    <div className="chapter-copy">
      <div className="row chapter-title">
        <button title={'Open '+w.name} onClick={()=>select(w.id)}><i className="led"/><b className="truncate">{w.name}</b><Icon name="right" size={12}/></button>
        {hot>0&&<span className="active-flag"><i/>{hot} in progress</span>}
        {last&&<time title={stamp(last.r.end)}>{when(last.r.end)}</time>}
      </div>
      <div className="highlights">{chosen.map(i=><Highlight key={i.p.id} i={i}/>)}
        {rows.length>2&&<button className="more-lines" aria-expanded={more} onClick={()=>setMore(!more)}>{more?'Show less':'+'+(rows.length-2)+' more '+(rows.length===3?'pane':'panes')}<Icon name={more?'up':'down'} size={11}/></button>}
        {!rows.length&&<div className="row quiet-copy">No new messages in this interval.
          <button className="subtle" onClick={()=>time(w)}>Timeline<Icon name="arrow" size={12}/></button></div>}
      </div>
    </div>
    <div className="chapter-chart">
      <button className="mini-plot" onClick={()=>time(w)} title={'Open '+w.name+' timeline'} aria-label={'View '+w.name+' timeline'}>
        <Axis range={v.range} wide={false} labels={false}/>
        <Stacks rows={shown} t={v.range}/>
      </button>
      <div className="row plot-caption">
        <button onClick={()=>go({mode:'Panes',scope:w.id,pane:'',turn:''})}><Icon name="grid" size={11}/>{w.panes.filter(p=>!p.closed).length} panes</button>
        <span className="grow"/>
        <button onClick={()=>time(w)}>Timeline <Icon name="arrow" size={11}/></button>
      </div>
    </div>
  </article>
}

function PaneReport({p,w}:{p:Pane;w:Space}){
  const {view:v,inspect,time}=useDesk()
  const c=history(p).filter(i=>inside(i.r,v.range))
  const r=report(p,v.range)
  const s=new Set(c.map(i=>i.s.id))
  const prior=c.find(i=>i.r.id!==r?.r.id&&i.r.say&&i.r.summary&&i.r.topic!==r?.r.topic)
  return <article className="chapter pane-story" style={style({'--track':color(w)})}>
    <div className="chapter-copy">
      <div className="row chapter-title">
        <button onClick={()=>inspect(p,r?.r)}><Icon name={p.agent==='shell'?'terminal':'agent'} size={14}/><b className="truncate">{p.title}</b><Icon name="right" size={12}/></button>
        <time>{r?when(r.r.end):names[p.agent]}</time>
      </div>
      <div className="highlights">
        {r?<Highlight i={r}/>:<span className="quiet-copy">{p.agent==='shell'?'Shell · '+p.cwd:'Quiet in this interval'}</span>}
        {prior&&<Highlight i={prior}/>}
        <button className="more-lines" onClick={()=>inspect(p,r?.r)}>{p.closed?'Former pane · ':''}{r?names[r.s.agent]:names[p.agent]}{s.size>1?' · '+s.size+' conversations':''} · Open history<Icon name="arrow" size={11}/></button>
      </div>
    </div>
    <div className="chapter-chart">
      <button className="mini-plot one" onClick={()=>r?time(w,r.r):time(w)} title="Locate the last exchange on the timeline">
        <Axis range={v.range} wide={false} labels={false}/><Marks p={p} t={v.range}/>
      </button>
      <div className="row plot-caption"><span>{r?action(r.r):'No signal'}</span><span className="grow"/>{r&&<span>{stamp(r.r.end)}</span>}</div>
    </div>
  </article>
}
export function Briefing(){
  const {view:v,go,select,time,memory}=useDesk()
  const [highlights,choose]=React.useState(true)
  const w=space(v.scope)
  const all=byActivity(spaces,v.range)
  const d=modeRange(v)
  const recent=items.filter(i=>inRange(i.r,v.range)&&(!w||i.w===w)&&(!i.p.closed||v.includeClosed))
  const count=new Set(recent.map(i=>i.p.id)).size
  const caption=v.range.b!==until?span(v.range):d===day?'Past 24 hours':d===7*day?'Past 7 days':d===3*hour?'Past 3 hours':span(v.range)
  const rows=w?w.panes.filter(p=>!p.closed||v.includeClosed).sort((a,b)=>(report(b,v.range)?.r.end||0)-(report(a,v.range)?.r.end||0)):[]
  return <section className="screen briefing">
    <header className="screen-head row">
      <div>
        {w?<button className="eyebrow up-link" onClick={()=>select('')}><Icon name="back" size={12}/>All workspaces</button>:<div className="eyebrow">Manifold · {caption}</div>}
        <h1>{w?w.name:'Workspace brief'}</h1>
      </div>
      <span className="grow"/><Ranges/>
    </header>
    <div className="brief-scroll">
      <div className="brief-key">
        <div className="row">
          {w?<><button className="subtle" onClick={()=>time(w)}><Icon name="clock" size={13}/>Timeline</button><button className="subtle" onClick={()=>go({mode:'Panes'})}><Icon name="grid" size={13}/>Layout</button><button className="subtle" onClick={()=>memory(w.id)}><Icon name="chief" size={13}/>Memory</button></>:<>
            <button className="brief-order" aria-pressed={highlights} onClick={()=>choose(true)}>Highlights</button>
            <button className="brief-order" aria-pressed={!highlights} onClick={()=>choose(false)}>Most recent</button>
            <span className="grow"/><span className="brief-total">{all.length} workspaces · {count} panes</span>
          </>}
        </div>
        <div className="brief-axis"><Axis range={v.range} wide={false}/></div>
      </div>
      {w?rows.map(p=><PaneReport p={p} w={w} key={p.id}/>):all.map(k=><Chapter w={k} highlights={highlights} key={k.id}/>)}
      <footer className="brief-foot">Summaries and excerpts from local conversations · Select an update to see its source</footer>
    </div>
  </section>
}

function SavedTile({panes,active}:{panes:Pane[];active:string}){
  const {inspect,view,time}=useDesk()
  const [pick,setPick]=React.useState(active)
  const p=panes.find(p=>p.id===pick)||panes[0]
  const all=history(p)
  const current=all.find(i=>i.s.current)||all[0]
  const r=current?.r
  const w=space(view.scope)!
  const t={a:until-7*day,b:until}
  const update=all.find(i=>(i.r.say||i.r.ask)&&i.s===current?.s)
  const recent=all.filter(i=>i.s===current?.s&&i.r.say&&i.r.id!==update?.r.id)
  const open=r?.state==='active'
  const status=open?'running':r?'ready':'shell'
  return <div className={'saved-tile '+status+(view.pane===p.id?' picked-pane':'')} data-saved={p.id}>
    <div className="tab-row">
      <div className="tabs">{panes.map(q=><button key={q.id} className={'tab'+(q===p?' picked':'')} onClick={()=>{if(q===p)inspect(q);else setPick(q.id)}} title={q.title}>
        <i className="led"/><span className="truncate">{q.title}</span></button>)}</div><div className="grow"/>
      <Tool name="expand" label={'Open '+p.title} size={13} hit={()=>inspect(p)}/>
    </div>
    <div className="tile-content">
      {r&&current?<><div className="tile-status row"><span>{names[current.s.agent]}</span><span className="grow"/><time>{action(r)} · {when(r.end)}</time></div>
        {update?<button className="tile-brief" onClick={()=>inspect(p,update.r)}>
          <h2>{update.r.topic||clip(update.r.ask||current.s.title,95)}</h2>
          <p>{blurb(update)}</p>
        </button>:<p>Activity recorded with no visible conversation excerpt.</p>}
        {recent.length>0&&<div className="tile-past">
          {recent.slice(0,5).map(i=><button key={i.r.id} className="row" onClick={()=>inspect(p,i.r)}>
            <time>{date(i.r.end)} {clock(i.r.end)}</time><span className="truncate">{i.r.summary||i.r.ask||i.r.say}</span>
          </button>)}
        </div>}
      </>:<div className="shell-preview"><Icon name="terminal" size={17}/><h2>{p.title}</h2><code>{p.cwd}</code><p>{p.agent==='shell'?'Shell at capture. No terminal output is stored.':'No recorded agent activity.'}</p></div>}
    </div>
    {r&&<button className="tile-activity" title="7 days · Open this period on the timeline" onClick={()=>time(w,r)}><Marks p={p} t={t} small/></button>}
    <div className="foot"><span className="truncate">{p.cwd}</span><span className="grow"/>{p.ports.map(n=><code key={n}>:{n}</code>)}<span className="truncate">{p.branch}</span></div>
  </div>
}
function SavedSplit({tree}:{tree:Layout}){
  const [ratio,size]=React.useState('ratio'in tree?tree.ratio:.5)
  const drag=React.useRef<{id:number;anchor:number;first:number}|undefined>(undefined)
  if('tabs'in tree)return <SavedTile panes={tree.tabs.map(id=>pane(id)!)} active={tree.active}/>
  const x=tree.axis==='x'
  const adjust=(v:number)=>size(Math.min(.88,Math.max(.12,v)))
  function place(e:React.PointerEvent<HTMLDivElement>){
    const m=drag.current
    if(!m||m.id!==e.pointerId)return
    const b=e.currentTarget.parentElement!.getBoundingClientRect()
    const delta=(x?e.clientX:e.clientY)-m.anchor
    if(delta)adjust(m.first+delta/Math.max(1,(x?b.width:b.height)-7))
    else size(m.first)
  }
  return <div className={'saved-split split split-'+tree.axis} style={style({'--first':'calc('+ratio*100+'% - '+ratio*7+'px)','--gap':'7px'})}>
    <SavedSplit tree={tree.children[0]}/>
    <div className={'handle '+tree.axis} role="separator" tabIndex={0} aria-valuenow={Math.round(ratio*100)} aria-orientation={x?'vertical':'horizontal'} aria-label="Resize saved panes" title="Drag to resize · Double-click to restore"
      onDoubleClick={()=>size(tree.ratio)}
      onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0)return
        e.currentTarget.setPointerCapture(e.pointerId);drag.current={id:e.pointerId,anchor:x?e.clientX:e.clientY,first:ratio}
      }}
      onPointerMove={place} onPointerUp={e=>{place(e);drag.current=undefined}}
      onPointerCancel={()=>{if(drag.current)size(drag.current.first);drag.current=undefined}}
      onLostPointerCapture={()=>{drag.current=undefined}}
      onKeyDown={e=>{const keys=x?['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];if(keys.includes(e.key)){e.preventDefault();adjust(ratio+(e.key===keys[0]?-.03:.03))}}}/>
    <SavedSplit tree={tree.children[1]}/>
  </div>
}
export function SavedPanes(){
  const {view,time}=useDesk()
  const w=space(view.scope)!
  const [rev,setRev]=React.useState(0)
  return <section className="screen saved-layout" style={style({'--track':color(w)})}>
    <header className="row saved-head"><span className="eyebrow">Saved layout</span><span className="mono-meta truncate">{stamp(until)}</span><div className="grow"/>
      <button className="subtle" onClick={()=>setRev(rev+1)}><Icon name="retry" size={13}/>Restore sizes</button>
      <button className="subtle" onClick={()=>time(w)}><Icon name="clock" size={13}/>Timeline</button></header>
    <div className="layout-scroll">
      <div className="saved-canvas">{w.tree?<SavedSplit key={w.id+'/'+rev} tree={w.tree}/>:<p className="fallback">No saved geometry in this workspace.</p>}</div>
    </div>
  </section>
}
