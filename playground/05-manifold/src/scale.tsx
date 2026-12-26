import * as React from 'react'
import {Icon,Tool} from '../../../ui/icons'
import {until,oldest,day,hour,min,clock,clamp,date,span,style,useDesk,items,history,space,inRange,widths,color,stamp,action,blurb,names,visible,byActivity,spaces} from './model'
import type {WindowRange,Period,Item,Pane} from './model'

export function fraction(n:number,t:WindowRange) {return (n-t.a)/(t.b-t.a)}
const pc=(x:number)=>100*x+'%'
const whole={a:oldest,b:until}
export function scale(t:WindowRange,wide:boolean){
  const duration=t.b-t.a
  const step=[min,5*min,10*min,15*min,30*min,hour,2*hour,3*hour,4*hour,6*hour,12*hour,day,2*day,4*day,7*day,14*day,30*day,60*day].find(s=>s*(wide?9:5)>=duration)||day*90
  const start=new Date(t.a)
  start.setHours(0,0,0,0)
  const out=[]
  for(let n=+start+Math.ceil((t.a-+start)/step)*step;n<=t.b;n+=step){
    const d=new Date(n)
    const label=step>=day||d.getHours()===0&&d.getMinutes()===0?date(n):clock(n)
    out.push({t:n,label,left:pc(fraction(n,t)),pos:fraction(n,t)})
  }
  return out
}
export function Axis({range,wide,labels=true}:{range:WindowRange;wide:boolean;labels?:boolean}){
  return <div className={'lines'+(labels?' marked':'')} aria-hidden>{scale(range,wide).map(x=>
    <i key={x.t} style={{left:x.left}}>{labels&&x.pos<.973&&<span className={x.pos<.08?'at-start':x.pos>.90?'at-end':''}>{x.label}</span>}</i>)}</div>
}

// A dot is a timestamp. Join observations close in time, and leave a gap
// between distant observations even if they belong to one long conversation.
export function intervals(turns:Period[],t:WindowRange,res=1000){
  const runs:[number,number,string][]=[]
  const width=t.b-t.a
  const unit=Math.max(1,1.4*1000/res)
  const bucket=turns.filter(r=>inRange(r,t)).flatMap(r=>{
    const style=r.state==='active'?'active':r.state==='error'?'error':r.ask||r.say?'normal':'faint'
    const out:[number,number,string][]=[]
    for(let i=0;i<r.ticks.length;i++){
      const n=r.ticks[i]
      const next=r.ticks[i+1]??n
      const end=next-n<=5*min?next:n
      if(end<t.a||n>t.b)continue
      const x=1000*Math.max(0,(n-t.a)/width)
      const right=1000*Math.min(1,(end-t.a)/width)
      out.push([Math.min(x,1000-unit),Math.max(Math.min(1000,x+unit),right),style])
    }
    return out
  }).sort((a,b)=>a[0]-b[0])
  for(const part of bucket){
    const prev=runs.at(-1)
    if(prev&&prev[2]===part[2]&&part[0]-prev[1]<unit*.5)prev[1]=Math.max(prev[1],part[1])
    else runs.push(part)
  }
  return runs
}
export const Marks=React.memo(function Marks({p,t,small=false}:{p:Pane;t:WindowRange;small?:boolean}){
  const bars=React.useMemo(()=>intervals(history(p).map(i=>i.r),t,small?310:900),[p,t,small])
  return <svg viewBox="0 0 1000 14" preserveAspectRatio="none" className="time-marks" aria-hidden>
    {bars.map(([a,b,type],i)=><rect key={i} x={a} y={type==='active'?0:1} width={Math.max(.5,b-a)} height={type==='active'?14:12} rx={small?2:1.5} className={type}/>)}
  </svg>
})
export function Stacks({rows,t}:{rows:Pane[];t:WindowRange}){
  return <span className="stacks">{rows.map(p=><span key={p.id}><Marks p={p} t={t} small/></span>)}</span>
}
export function Ranges({extras=false}:{extras?:boolean}){
  const {view:v,go,show,popup}=useDesk()
  const t=v.range,d=t.b-t.a
  const change=(range:WindowRange)=>go({range,pane:'',turn:''})
  const choose=(len:number)=>{
    if(t.b>=until)change(clamp(until-len,until))
    else {const mid=(t.a+t.b)/2;change(clamp(mid-len/2,mid+len/2))}
  }
  return <div className="range-tools row">
    <div className="steppers row">
      <Tool name="back" size={14} disabled={t.a<=oldest} label="Earlier period" hit={()=>change(clamp(t.a-d,t.a))}/>
      <Tool name="arrow" size={14} disabled={t.b>=until} label="Later period" hit={()=>change(clamp(t.b,t.b+d))}/>
    </div>
    <div className="segments">{widths.map((len,i)=><button key={i} data-width={i} aria-pressed={Math.abs(d-len)<1} onClick={()=>choose(len)}>{['3h','24h','7d','All'][i]}</button>)}</div>
    <button className="plain latest" title="End at snapshot" disabled={t.b>=until} onClick={()=>change(clamp(until-d,until))}>Latest</button>
    {extras&&<div className="row filter-holder">
      <Tool name="gear" size={15} label="Visible panes" on={popup==='panes'||v.includeClosed||v.quiet} hit={()=>show('panes')}/>
      {popup==='panes'&&<div className="menu-sheet pane-pick">
        <button aria-pressed={v.quiet} onClick={()=>go({quiet:!v.quiet})}><i>{v.quiet&&<Icon name="check" size={13}/>}</i>Include quiet panes</button>
        <button aria-pressed={v.includeClosed} onClick={()=>go({includeClosed:!v.includeClosed})}><i>{v.includeClosed&&<Icon name="check" size={13}/>}</i>Include former panes</button>
      </div>}
    </div>}
  </div>
}

function volume(list:Item[],range:WindowRange,n:number){
  // Count distinct panes with an observed signal, never individual hooks.
  const bins=Array.from({length:n},()=>new Set<string>())
  for(const i of list){
    if(inRange(i.r,range))for(const at of i.r.ticks) {
      if(at<range.a||at>range.b)continue
      bins[Math.min(n-1,Math.floor(n*fraction(at,range)))].add(i.p.id)
    }
  }
  return bins.map(bin=>bin.size)
}
function Histogram({list,t}:{list:Item[];t:WindowRange}){
  const a=React.useMemo(()=>volume(list,t,180),[list,t])
  const max=Math.max(1,...a)
  return <svg preserveAspectRatio="none" viewBox="0 0 720 36" className="volume" aria-hidden>
    {a.map((x,i)=>{const h=x?4+x/max*30:1;return <rect key={i} x={i*4} y={36-h} width={3} height={h} rx=".75"/>})}
  </svg>
}

export function Navigator({list}:{list:Item[]}){
  const {view,go}=useDesk()
  const [drag,setDrag]=React.useState<WindowRange|null>(null)
  const track=React.useRef<HTMLDivElement>(null)
  const moving=React.useRef<{edge:string;pos:number;x:number;state:WindowRange;next:WindowRange}|null>(null)
  const t=drag||view.range
  const point=(x:number)=>{
    const b=track.current!.getBoundingClientRect()
    return oldest+Math.round(Math.max(0,Math.min(1,(x-b.x)/Math.max(b.width,1)))*(until-oldest))
  }
  const start=(e:React.PointerEvent<HTMLDivElement>)=>{
    if(!e.isPrimary||e.button!==0)return
    const edge=(e.target as HTMLElement).closest<HTMLElement>('[data-edge]')?.dataset.edge||'new'
    e.currentTarget.setPointerCapture(e.pointerId)
    moving.current={edge,pos:point(e.clientX),x:e.clientX,state:t,next:t}
  }
  const move=(e:React.PointerEvent<HTMLDivElement>)=>{
    const m=moving.current
    if(!m)return
    const x=point(e.clientX),d=x-m.pos
    const {a,b}=m.state
    if(m.edge==='new')m.next=clamp(Math.min(x,m.pos),Math.max(x,m.pos))
    else if(m.edge==='left')m.next=clamp(Math.min(b-2*min,x),b)
    else if(m.edge==='right')m.next=clamp(a,Math.max(a+2*min,x))
    else m.next=clamp(a+d,b+d)
    setDrag(m.next)
  }
  const finish=(e:React.PointerEvent<HTMLDivElement>)=>{
    const m=moving.current
    if(!m)return
    // A fast gesture can finish before WebKit delivers its final move.
    if(m.x!==e.clientX||m.edge==='move')move(e)
    if(m.edge==='new'&&Math.abs(m.x-e.clientX)<3) {
      const half=(m.state.b-m.state.a)/2
      m.next=clamp(m.pos-half,m.pos+half)
    }
    go({range:m.next,pane:'',turn:''})
    setDrag(null);moving.current=null
  }
  return <div className="navigator">
    <div className="overview-track" ref={track} onPointerDown={start} onPointerMove={move} onPointerUp={finish}
      onPointerCancel={()=>{moving.current=null;setDrag(null)}} onLostPointerCapture={()=>{moving.current=null;setDrag(null)}} title="Drag a new interval, slide the window or pull its edges">
      <Histogram list={list} t={whole}/>
      <div className={'window-range'+((t.b-t.a)/(whole.b-whole.a)<.055?' tiny':'')} data-edge="move" style={{left:pc(fraction(t.a,whole)),right:pc(1-fraction(t.b,whole))}}>
        <i data-edge="left"/><i data-edge="right"/>
      </div>
    </div>
    <div className="row navigator-key"><span>{date(oldest)}</span><span className="grow"/><span>{drag?span(drag):'Drag to zoom  ·  Select a mark to read'}</span><span className="grow"/><span>{date(until)}</span></div>
  </div>
}
export function nearest(p:Pane,at:number,t:WindowRange){
  let best=Infinity,hit:Item|undefined
  for(const i of history(p)){
    if(!inRange(i.r,t))continue
    for(const x of i.r.ticks){
      if(x>=t.a&&x<=t.b&&Math.abs(at-x)<best){best=Math.abs(at-x);hit=i}
    }
  }
  return {hit,best}
}
type Hover={x:number;y:number;p:Pane;t:number;hit?:Item}
type Brush={x:number;start:number;end:number;pane:Pane}
type Cluster={x:number;y:number;list:Item[]}

// A historical cursor can reveal a request before its reply, never a later
// response or editorial summary. Keep this distinct from today's pane title.
function atMoment(p:Pane,t:number,start:number) {
  const i=history(p).find(x=>x.r.start<=t&&x.r.end>=start)
  if(!i)return
  const r=i.r
  const seen=r.ticks.findLast(n=>n<=t)
  if(!seen||seen<start)return
  const known=r.end<=t
  const busy=!known&&t-seen<=5*min
  const text=known&&r.summary?r.summary:r.sayAt&&r.sayAt<=t?r.say:r.askAt&&r.askAt<=t?r.ask:'Activity recorded'
  return {i,text,busy,seen}
}

function overlaps(p:Pane,t:WindowRange,at:number,px:number){
  const delta=(t.b-t.a)*5/Math.max(1,px)
  return history(p).filter(i=>inRange(i.r,t)&&i.r.ticks.some(x=>x>=t.a&&x<=t.b&&Math.abs(x-at)<=delta))
}

export function Timeline(){
  const {view:v,go,inspect,select}=useDesk()
  const t=v.range,w=space(v.scope)
  const [fold,foldSet]=React.useState<Set<string>>(()=>new Set())
  const [hover,hoverSet]=React.useState<Hover>()
  const [brush,paint]=React.useState<Brush>()
  const [cluster,pick]=React.useState<Cluster>()
  const [cursor,setCursor]=React.useState<number>()
  const drawing=React.useRef<Brush|null>(null)
  const frame=React.useRef<HTMLDivElement>(null)
  const [wide,setWide]=React.useState(true)
  React.useLayoutEffect(()=>{
    const observer=new ResizeObserver(entries=>{
      setWide(entries[0].contentRect.width>=580)
      const scroll=frame.current?.closest<HTMLElement>('.timeline-scroll')
      if(scroll)scroll.parentElement?.style.setProperty('--scrollbar',scroll.offsetWidth-scroll.clientWidth+'px')
    })
    observer.observe(frame.current!)
    return ()=>observer.disconnect()
  },[])
  const keys=React.useMemo(()=>byActivity(w?[w]:spaces,t),[w,t])
  const raw=React.useMemo(()=>items.filter(i=>(!w||w===i.w)&&(!i.p.closed||v.includeClosed)),[w,v.includeClosed])
  const groups=React.useMemo(()=>keys.map(space=>({space,panes:visible(space,v)})).filter(g=>g.panes.length),[keys,v])
  const moments=React.useMemo(()=>Array.from(new Set(raw.flatMap(i=>[i.r.start,i.r.end]).filter(x=>x>=t.a&&x<=t.b))).sort((a,b)=>a-b),[t,raw])
  const previous=cursor===undefined?undefined:moments.findLast(n=>n<cursor)
  const next=cursor===undefined?undefined:moments.find(n=>n>cursor)
  const states=React.useMemo(()=>new Map(cursor===undefined?[]:groups.flatMap(g=>g.panes).map(p=>[p.id,atMoment(p,cursor,t.a)] as const)),[groups,cursor,t])
  const allFolded=groups.length>0&&groups.every(g=>fold.has(g.space.id))
  function locate(e:React.PointerEvent<HTMLDivElement>,p:Pane) {
    const rect=e.currentTarget.getBoundingClientRect()
    const x=Math.min(1,Math.max(0,(e.clientX-rect.x)/rect.width))
    const at=Math.round(t.a+x*(t.b-t.a))
    const {best,hit}=nearest(p,at,t)
    const close=best/(t.b-t.a)*rect.width<=9
    return {x:e.clientX,y:e.clientY,p,t:at,hit:close?hit:undefined}
  }
  function down(e:React.PointerEvent<HTMLDivElement>,p:Pane){
    if(e.button!==0||!e.isPrimary)return
    e.currentTarget.setPointerCapture(e.pointerId)
    const h=locate(e,p)
    drawing.current={x:h.x,start:h.t,end:h.t,pane:p}
    hoverSet(undefined)
  }
  function move(e:React.PointerEvent<HTMLDivElement>,p:Pane){
    const h=locate(e,p)
    if(drawing.current){
      drawing.current.end=h.t
      if(Math.abs(h.x-drawing.current.x)>3)paint({...drawing.current})
    }else hoverSet(h)
  }
  function up(e:React.PointerEvent<HTMLDivElement>,p:Pane){
    const m=drawing.current
    if(!m)return
    const end=locate(e,p)
    if(Math.abs(e.clientX-m.x)>4)go({range:clamp(Math.min(m.start,end.t),Math.max(m.start,end.t)),pane:'',turn:''})
    else if(end.hit){
      const list=overlaps(p,t,end.t,e.currentTarget.getBoundingClientRect().width)
      if(list.length>1)pick({x:e.clientX,y:e.clientY,list})
      else inspect(p,end.hit.r)
    }else setCursor(end.t)
    cancel()
  }
  function cancel(){drawing.current=null;paint(undefined);hoverSet(undefined)}
  React.useEffect(()=>{cancel();pick(undefined)},[t,v.scope,v.includeClosed,v.quiet,v.pane])
  React.useEffect(()=>{setCursor(undefined)},[t])
  React.useEffect(()=>{
    if(!cluster)return
    const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();pick(undefined)}}
    window.addEventListener('keydown',close,true)
    return()=>window.removeEventListener('keydown',close,true)
  },[cluster])
  const mark=hover||brush
  const selected=v.turn?items.find(i=>i.r.id===v.turn):undefined
  const pin=cursor!==undefined
  return <section className={'timeline screen'+(pin?' rewound':'')}>
    <header className="screen-head row">
      <div><div className="eyebrow">{w?.name||'Across workspaces'}</div><h1>Pane timeline</h1></div><div className="grow"/>
      <button className="plain rewind" aria-pressed={pin} onClick={()=>setCursor(pin?undefined:moments.at(-2)??t.b)}><Icon name="clock" size={13}/>Rewind</button><Ranges extras/>
    </header>
    <Navigator list={raw}/>
    {cursor!==undefined&&<div className="rewind-panel">
      <div className="row">
        <time>{date(cursor)} · {clock(cursor,true)}</time>
        <Tool name="back" size={14} label="Previous change" disabled={previous===undefined} hit={()=>setCursor(previous)}/>
        <Tool name="arrow" size={14} label="Next change" disabled={next===undefined} hit={()=>setCursor(next)}/>
        <span className="grow"/><span className="rewind-help">Last signal in each pane at this time</span><span className="grow"/>
        <button className="subtle" disabled={cursor-oldest<2*min} onClick={()=>go({mode:'Briefing',range:{a:Math.max(oldest,cursor-(t.b-t.a)),b:cursor},pane:'',turn:''})}>Brief to here<Icon name="arrow" size={11}/></button>
        <Tool name="close" size={13} label="Exit rewind" hit={()=>setCursor(undefined)}/>
      </div>
      <input aria-label="Time cursor" aria-valuetext={stamp(cursor)} type="range" min={t.a} max={t.b} step="1" value={cursor} onChange={e=>setCursor(Number(e.target.value))}
        onKeyDown={e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();setCursor(e.key==='ArrowRight'?next??t.b:previous??t.a)}}}/>
    </div>}
    <div className="timeline-scroll" onScroll={cancel}>
      <div className="lane-grid">
        <div className="axis-row">
          <button className="lane-caption" disabled={!groups.length} onClick={()=>foldSet(new Set(allFolded?[]:groups.map(g=>g.space.id)))}>
            <Icon name={allFolded?'right':'down'} size={13}/>{allFolded?'Expand all':'Collapse all'}<span className="grow"/><span className="axis-count">{groups.reduce((a,g)=>a+g.panes.length,0)} panes</span>
          </button>
          <div className="axis" ref={frame}><Axis range={t} wide={wide}/></div>
        </div>
        <div className="grid-background"><Axis range={t} wide={wide} labels={false}/></div>
        {groups.map(({space:w,panes})=>{
          const folded=fold.has(w.id)
          return <section key={w.id} className="lanes" style={style({'--track':color(w)})}>
            <div className="lane-group">
              <div className="lane-label">
                <Tool name={folded?'right':'down'} label={(folded?'Expand ':'Collapse ')+w.name} size={13} hit={()=>{
                  const next=new Set(fold);if(next.has(w.id))next.delete(w.id);else next.add(w.id);foldSet(next)
                }}/>
                <button className="truncate" title={v.scope?'All workspaces':'Only '+w.name} onClick={()=>select(v.scope?'':w.id)}>{w.name}</button>
                <span className="lane-count">{panes.length}</span>
              </div>
              <button className="overview-row" aria-label={(folded?'Expand ':'Collapse ')+w.name+' timeline'} onClick={()=>{
                const next=new Set(fold);if(folded)next.delete(w.id);else next.add(w.id);foldSet(next)
              }}><Stacks t={t} rows={panes.filter(p=>history(p).length>0)}/></button>
            </div>
            {!folded&&panes.map(p=>{
              const current=history(p).filter(i=>inRange(i.r,t))
              const state=states.get(p.id)
              const hot=pin?state?.busy:current.some(i=>i.r.state==='active')
              const name=current.find(i=>i.r.topic)?.r.topic
              const label=name&&name!==p.title?name+' · '+p.title:p.title
              return <div className={'lane'+(v.pane===p.id?' focused':'')+(hot?' hot':'')+(!current.length?' dim':'')} key={p.id}>
                <button className="lane-name" title={state?state.text:p.title+' · '+names[p.agent]} onClick={()=>inspect(p,state?.i.r||current[0]?.r)}>
                  <i className="led"/><span className="lane-text"><span className="truncate">{pin?p.title:label}</span>
                    {pin&&<span className="truncate at-moment">{state?(date(state.seen)!==date(cursor!)?date(state.seen)+' ':'')+clock(state.seen)+' · '+state.text:'No signal yet'}</span>}</span>
                  {p.closed&&<span className="former">former</span>}
                </button>
                <div className="samples" data-lane={p.id} role="button" tabIndex={0} aria-label={'Browse '+p.title+' · '+current.length+' activity periods'}
                  onPointerDown={e=>down(e,p)} onPointerMove={e=>move(e,p)} onPointerUp={e=>up(e,p)}
                  onPointerCancel={cancel} onPointerLeave={()=>hoverSet(undefined)}
                  onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect(p,current[0]?.r)}}}>
                  {current.length?<Marks p={p} t={t}/>:<small>{p.agent==='shell'?'Shell · no agent events':'No activity in range'}</small>}
                  {selected?.p===p&&inRange(selected.r,t)&&<i className="selected-mark" style={{left:pc(Math.max(0,fraction(selected.r.start,t))),right:pc(Math.max(0,1-fraction(selected.r.end,t)))}}/>}
                </div>
              </div>
            })}
          </section>
        })}
        {!groups.length&&<div className="fallback">No signals in this interval. <button className="plain" onClick={()=>go({range:whole})}>Show all dates</button></div>}
        {mark&&<div className="measure-layer">
          {hover&&<i className="hairline" style={{left:pc(fraction(hover.t,t))}}/>}
          {brush&&<div className="brush" style={{left:pc(fraction(Math.min(brush.start,brush.end),t)),width:pc(Math.abs(brush.start-brush.end)/(t.b-t.a))}}/>}
        </div>}
        {cursor!==undefined&&<div className="measure-layer"><div className="after-cursor" style={{left:pc(fraction(cursor,t))}}/></div>}
      </div>
    </div>
    <div className="chart-foot row">
      <span>{span(t)}</span><div className="grow"/><i className="key-bar"/><span>Activity</span><i className="key-bar open"/><span>In progress</span>
      <button className="subtle" onClick={()=>go({range:whole,pane:'',turn:''})}>Reset zoom</button>
    </div>
    {hover&&<HoverCard h={hover}/>}
    {cluster&&<div className="cluster-shade" onPointerDown={e=>{if(e.currentTarget===e.target)pick(undefined)}}>
      <div className="cluster" role="dialog" aria-label="Nearby exchanges" style={{left:Math.max(0,Math.min((frame.current?.parentElement?.parentElement?.clientWidth||0)-304,cluster.x-(frame.current?.closest('.timeline')?.getBoundingClientRect().left||0)-140)),top:Math.max(12,Math.min(innerHeight-336,cluster.y-112))}}>
        <div className="row"><b>{cluster.list.length} nearby exchanges</b><span className="grow"/>
          <button className="subtle" onClick={()=>{
            const a=Math.min(...cluster.list.map(i=>i.r.start)),b=Math.max(...cluster.list.map(i=>i.r.end))
            const pad=Math.max(min,(b-a)*.14)
            go({range:clamp(a-pad,b+pad)});pick(undefined)
          }}>Zoom in</button>
          <Tool label="Dismiss" name="close" size={13} hit={()=>pick(undefined)}/>
        </div>
        <div className="cluster-list">{cluster.list.map(i=><button key={i.r.id} onClick={()=>{pick(undefined);inspect(i.p,i.r)}}>
          <time>{stamp(i.r.start)}</time><span>{i.r.summary||i.r.ask||i.r.say||i.s.title}</span>
        </button>)}</div>
      </div>
    </div>}
    {brush&&<output className="brush-label">{span({a:Math.min(brush.start,brush.end),b:Math.max(brush.start,brush.end)})}</output>}
  </section>
}
function HoverCard({h}:{h:Hover}){
  const i=h.hit
  const pos={left:Math.max(6,Math.min(window.innerWidth-(i?304:144),h.x+12)),top:h.y>(window.innerHeight-152)?'auto':h.y+15,bottom:h.y>(window.innerHeight-152)?window.innerHeight-h.y+10:'auto'}
  return <div className={'scrub-card'+(i?' detail':'')} style={pos}>
    {i?<><div className="row"><time>{stamp(i.r.start)} – {clock(i.r.end)}</time><div className="grow"/><span>{action(i.r)}</span></div>
    <b className="truncate">{i.r.topic||i.s.title}</b><p>{blurb(i)}</p></>:<time>{stamp(h.t)}</time>}
  </div>
}
