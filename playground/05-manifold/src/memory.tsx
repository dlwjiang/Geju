import * as React from 'react'
import { Icon,Tool } from '../../../ui/icons'
import {book,source,space,spaces,data,useDesk,format,date,stamp,clock,turns,color,style,match,tokens,names} from './model'
import type {Memory,Range,Leaf,View,Zoom} from './model'

const key=(r:Zoom)=>r.level+'-'+r.lo
const bounds=(r:Zoom):Range=>({...r,hi:r.lo+2**r.level-1})
const plural=(n:number)=>n===1?'1 entry':format(n)+' entries'
function times(m:Memory,r:Range) {
  const a=m.leaves[r.lo].at,b=m.leaves[r.hi].at
  return date(a)===date(b)?date(a)+' · '+clock(a)+'–'+clock(b):date(a)+' – '+date(b)
}
function named(m:Memory,r:Range) {
  return (r.level===0?m.leaves[r.lo]?.text:m.blocks.find(s=>s.lo===r.lo&&s.level===r.level)?.text)||'Content withheld'
}
const seq=(s:Range)=>s.level?'#'+s.lo+'–'+s.hi:'#'+s.lo

// Bound the number of DOM nodes at the top of a dense tree. Zooming reveals
// the remaining levels at their exact binary boundaries.
function Branches({m,r,choose,leaf,hot}:{m:Memory;r:Range;choose:(q:Range)=>void;leaf?:number;hot:(r?:Range)=>void}){
  const width=r.hi-r.lo+1
  const max=Math.floor(Math.log2(width))
  const low=Math.max(0,max-5)
  const cells:Range[]=[]
  for(let level=max;level>=low;level--){
    const step=2**level
    for(let lo=Math.ceil(r.lo/step)*step;lo+step<=r.hi+1;lo+=step){
      if(r.level===level&&r.lo===lo&&width===step&&level!==0)continue
      cells.push({level,lo,hi:lo+step-1})
    }
  }
  const start=cells[0]?.level??0
  return <div className="branch-map">
    <div className="row branch-edges"><span>{stamp(m.leaves[r.lo].at)}</span><div className="grow"/><span>{stamp(m.leaves[r.hi].at)}</span></div>
    <div className="branches" style={{height:(1+start-low)*19}} onMouseLeave={()=>hot(undefined)}>
      {cells.map(s=>{
        const rel=(s.lo-r.lo)*100/width,span=2**s.level*100/width
        const active=leaf!==undefined&&s.lo<=leaf&&s.hi>=leaf
        return <button key={key(s)} className={'block'+(active?' active':'')} data-block={key(s)}
          title={seq(s)+' · '+times(m,s)} aria-label={'Explore '+seq(s)}
          onFocus={()=>hot(s)} onBlur={()=>hot(undefined)} onMouseEnter={()=>hot(s)} onClick={()=>{hot(undefined);choose(s)}}
          style={{left:rel+'%',width:span+'%',top:(start-s.level)*19,...style({'--alpha':(0.43-(start-s.level)*.05).toFixed(2)})}}>
          <i/>{span>=14&&<span className={span<28?'narrow-block':''}>{s.level?plural(2**s.level):'#'+s.lo}</span>}
        </button>
      })}
      {leaf!==undefined&&leaf>=r.lo&&leaf<=r.hi&&<div className="branch-pin" style={{left:(leaf+.5-r.lo)/width*100+'%'}}/>}
    </div>
  </div>
}

function Entry({l,active,reveal}:{l:Leaf;active:boolean;reveal:(l:Leaf)=>void}){
  const {inspect}=useDesk()
  const i=l.turn?turns.get(l.turn):undefined
  const label=i?i.r.topic||i.s.title:l.origin
  return <article className={'entry'+(active?' active':'')} data-seq={l.seq}>
    <button className="entry-body" onClick={()=>i?inspect(i.p,i.r):reveal(l)} aria-expanded={!i?active:undefined}>
      <div className="entry-when"><time>{stamp(l.at)}</time><code>#{l.seq}</code></div>
      <div className="entry-copy">
        <div className="row"><span className="truncate">{label}</span>{l.edited&&<small>Edited</small>}{i&&<small>{names[i.s.agent]}</small>}</div>
        <p>{l.redacted?'Redacted':l.text||'Content withheld'}</p>
        {active&&!i&&<small>{l.kind} · {l.origin}</small>}
      </div>
    </button>
    <Tool name="layers" size={14} label={'Locate #'+l.seq+' in the tree'} hit={()=>reveal(l)}/>
  </article>
}

function indexOfLeaf(m:Memory,n:number){
  let current=m.roots.find(s=>n>=s.lo&&n<=s.hi)
  const trail:Range[]=[]
  while(current&&current.level>0){
    trail.push(current)
    if(current.level<=4)break
    const level=current.level-1
    current=bounds({level,lo:Math.floor(n/2**level)*2**level})
  }
  return trail
}
export function locate(m:Memory,num:number){return {leaf:num,path:indexOfLeaf(m,num),memTab:'Browse' as const,query:''}}

export function MemoryBrowser(){
  const {view:v,go,memory,show}=useDesk()
  const [hot,preview]=React.useState<Range>()
  const [count,limit]=React.useState(24)
  const list=React.useRef<HTMLDivElement>(null)
  const find=React.useRef<HTMLInputElement>(null)
  const m=book(v.memory)!
  const saved=source(v.memory)
  const w=space(v.memory)
  const whole:Range={lo:0,hi:m.leaves.length-1,level:-1}
  const r=v.path.length?bounds(v.path.at(-1)!):whole
  const isBrowse=v.memTab==='Browse'
  const recall=v.memTab==='Recall'
  const query=v.query.trim()
  const filtered=React.useMemo(()=>{
    if(v.memTab!=='Recall')return m.leaves
    const words=tokens(query)
    return m.leaves.filter(l=>{
      if(l.redacted||!l.text)return false
      const item=l.turn&&turns.get(l.turn)
      return match([l.text,l.kind,l.origin,l.agent,item&&item.p.title,item&&item.s.title].join(' '),words)
    })
  },[m,v.memTab,query])
  const child=r.level>0?[bounds({level:r.level-1,lo:r.lo}),bounds({level:r.level-1,lo:r.lo+2**(r.level-1)})]:m.roots
  const collection=isBrowse?m.leaves.slice(r.lo,r.hi+1).reverse():[...filtered].reverse()
  const showEntries=isBrowse||recall
  const focus=hot&&hot.hi<=whole.hi?hot:undefined
  const jump=(l:Leaf)=>go(l.seq===v.leaf&&isBrowse?{leaf:undefined}:
    isBrowse&&r.hi-r.lo<24&&l.seq>=r.lo&&l.seq<=r.hi?{leaf:l.seq}:locate(m,l.seq))
  function choose(q:Range) {
    if(q.level===0){jump(m.leaves[q.lo]);return}
    const path=indexOfLeaf(m,q.lo).filter(a=>a.level>q.level)
    if(q.level<4&&path.length){
      let level=path.at(-1)!.level
      while(--level>q.level)path.push(bounds({level,lo:Math.floor(q.lo/2**level)*2**level}))
    }
    go({path:[...path,q],leaf:undefined,query:'',memTab:'Browse'})
  }
  function up(n:number){
    go({path:v.path.slice(0,n),leaf:undefined,query:'',memTab:'Browse'})
  }
  const tab=(mode:View['memTab'])=>go({memTab:mode,query:'',leaf:undefined})
  React.useLayoutEffect(()=>{
    limit(24);preview(undefined)
    if(list.current)list.current.scrollTop=0
    if(recall)find.current?.focus()
  },[v.memory,key(r),v.memTab,query])
  React.useLayoutEffect(()=>{
    if(v.leaf!==undefined){
      list.current?.querySelector<HTMLElement>('[data-seq="'+v.leaf+'"]')?.scrollIntoView({block:'nearest'})
    }
  },[v.leaf,v.memory,v.memTab,key(r)])
  return <section className="screen book" style={style({'--track':w?color(w):'#ddc39d'})}>
    <header className="screen-head row">
      <div><div className="eyebrow">Manifold · {saved?'Saved in Geju':'History replay'}</div><h1>Chief memory</h1></div>
      <div className="grow"/>
      <div className="segments memory-tabs">{(['Browse','Wake','Recall'] as const).map(t=>
        <button key={t} aria-pressed={v.memTab===t} data-memory={t} onClick={()=>tab(t)}>{t==='Recall'&&<Icon name="search" size={12}/>}{t}</button>)}</div>
    </header>
    <div className="memory-info row">
      <label className="source-picker"><Icon name="folder" size={14}/>
        <select aria-label="Memory source" value={v.memory} onChange={e=>memory(e.target.value)}>
          <optgroup label="Saved Geju memory">{data.stored.length?data.stored.map(s=><option value={s.id} key={s.id}>{s.name}</option>):<option disabled>No saved entries</option>}</optgroup>
          <optgroup label="Replayed conversation history">{spaces.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</optgroup>
        </select>
        <Icon name="down" size={12}/>
      </label>
      <span className="mono-meta">{plural(m.leaves.length)}</span><div className="grow"/>
      <button className="subtle source-type" onClick={()=>show('sources')}><Icon name="lock" size={11}/>{saved?'Read only':'ChiefMem replay'}</button>
    </div>
    <div className="book-scroll" ref={list}>
      {!m.leaves.length?<p className="fallback">This workspace has no messages to replay.</p>:<>
      {isBrowse&&<>
        <div className="crumb-trail row">
          <button aria-current={!v.path.length} onClick={()=>up(0)}>All history</button>
          {v.path.map((b,j)=><React.Fragment key={key(b)}><Icon name="right" size={11}/><button onClick={()=>up(j+1)} aria-current={j===v.path.length-1}>{seq(bounds(b))}</button></React.Fragment>)}
          <span className="grow"/>{v.path.length>0&&<button onClick={()=>up(v.path.length-1)}><Icon name="up" size={11}/>Up one level</button>}
        </div>
        <div className="branch-field">
          <Branches m={m} r={r} choose={choose} leaf={v.leaf} hot={preview}/>
          <div className={'branch-text'+(focus?' hot':'')}>
            {focus?<><b>{seq(focus)} · {times(m,focus)}</b> {named(m,focus)}</>:r.level>=0?<><b>{times(m,r)}</b> {named(m,r)}</>:<>Each block groups consecutive entries. Select a block to narrow the dates, or open a message below to read the conversation.</>}
          </div>
        </div>
        {r.level!==0&&<div className="chapter-links">{child.map(s=>
          <button key={key(s)} data-range={key(s)} onClick={()=>choose(s)} onMouseEnter={()=>preview(s)} onMouseLeave={()=>preview(undefined)}>
            <div className="row"><b>{times(m,s)}</b><span className="grow"/><code>{seq(s)}</code><Icon name="right" size={12}/></div>
            <p>{named(m,s)}</p>
          </button>)}</div>}
      </>}
      {recall&&<div className="find-memory">
        <label className="mem-search-bar"><Icon name="search" size={15}/><input type="search" ref={find} placeholder={'Search '+(w?.name||saved?.name)+' · Use quotes for a phrase'} spellCheck={false} aria-label="Recall memory" value={v.query} maxLength={160} onChange={e=>go({query:e.target.value,leaf:undefined},true)}/></label>
      </div>}
      {showEntries?<div className="entries">
        <div className="row section-bar"><div className="eyebrow">{recall?'Matches':'History'} <span>{format(collection.length)}</span></div><span className="mono-meta">Newest first</span></div>
        {collection.slice(0,count).map(l=><Entry key={l.seq} l={l} reveal={jump} active={v.leaf===l.seq}/>)}
        {collection.length>count&&<button className="plain load" onClick={()=>limit(count+48)}>Load older entries<Icon name="down" size={12}/></button>}
        {!collection.length&&<p className="fallback">No matching entries. Try a shorter phrase or a different workspace.</p>}
      </div>:<div className="wake-list">
        <h2>What a returning agent sees</h2>
        <p>ChiefMem combines older summaries with recent messages. Select a section to open its original entries.</p>
        <div className="row wake-meter"><div><span style={{width:Math.min(100,m.chars/32)+'%'}}/></div><code>{format(m.chars)} / 3,200 chars</code></div>
        {m.wake.map(s=><button key={key(s)} data-wake={key(s)} onClick={()=>choose(s)} className="wake-row">
          <div className="row"><span className="mono-meta">{times(m,s)}</span><b>{s.level?plural(2**s.level):'Message'}</b><div className="grow"/><code>{seq(s)}</code><Icon name="right" size={13}/></div>
          <p>{named(m,s)}</p>
        </button>)}
        {!m.wake.length&&<div className="fallback">No readable context.</div>}
      </div>}
      </>}
    </div>
  </section>
}
