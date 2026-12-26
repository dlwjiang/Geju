import * as React from 'react'
import {Icon,Tool} from '../../../ui/icons'
import {card} from '../../../ui/strips'
import type {Space as AppSpace} from '../../../protocol/types'
import {useDesk,spaces,stats,until,stamp,elapsed,items,history,parent,space,pane,action,match,tokens,source,format,data,blurb} from './model'
import type {Space,Mode,Item} from './model'

function Path({text}:{text:string}){
  const cut=Math.ceil(text.length*.55)
  return <span className="short-path" title={text}><span className="truncate">{text.slice(0,cut)}</span><span><span>{text.slice(cut)}</span></span></span>
}
function Workspace({w,idx}:{w:Space;idx:number}){
  const {view,select,inspect}=useDesk()
  const [fold,setFold]=React.useState(false)
  const active=view.pane?parent.get(view.pane)===w:view.scope===w.id
  React.useEffect(()=>{if(active)setFold(false)},[active,view.pane])
  // Let the app compute its actual path elision, root, branch and row groups.
  const groups=React.useMemo(()=>card({...w,panes:w.panes.filter(p=>!p.closed).map(p=>{
    const r=history(p)[0]?.r
    const status=p.agent==='shell'?p.ports.length?'serving':'shell':r?.state==='active'?'running':r?.state==='reply'||r?.say?'ready':'unknown'
    return {...p,status,workers:0}
  })} as unknown as AppSpace),[w])
  const path=[groups.root,groups.branch].filter(Boolean).join(' · ')
  return <section data-space={w.id} className={'workspace'+(active?' selected':'')+(fold?' folded':'')}>
    <div className="project">
      <button className="project-index" aria-expanded={!fold} aria-label={(fold?'Expand ':'Collapse ')+w.name} onClick={()=>setFold(!fold)}>
        <span>{idx+1}</span><Icon name={fold?'right':'down'} size={13}/>
      </button>
      <button className="project-heading" title={w.name} aria-current={active?'true':undefined} onClick={()=>{setFold(false);select(w.id)}}>
        <span className="project-name">{w.pinned&&<Icon name="pin" size={11}/>}<b className="truncate">{w.name}</b>
          {!groups.root&&w.branch&&<span className="project-branch truncate">{w.branch}</span>}</span>
        {groups.root&&<span className="project-path"><Path text={path}/></span>}
      </button>
    </div>
    {!fold&&[groups.agents,groups.shells].map((list,n)=>list.length>0&&<div key={n} className="strip-group" aria-label={n?'Shells':'Agents'}>
      {list.map(row=>{
        const p=pane(row.p.id)!,i=history(p)[0],r=i?.r
        const active=view.pane===p.id
        const state=r?(r.state==='active'?'running':r.state==='reply'?'ready':r.say?'seen':'signal'):''
        const label=p.agent==='shell'?p.ports.length?':'+p.ports[0]:'shell':r?state+(until-r.end<60000?'':' · '+elapsed(until-r.end)):'no signal'
        return <div key={p.id} className={'strip '+row.status+(active?' current':'')} data-strip={p.id}>
          <button className="strip-body" onClick={()=>inspect(p)} title={[p.title,p.cwd,i&&blurb(i),r&&stamp(r.end)].filter(Boolean).join('\n')} aria-current={active?'true':undefined}>
            <i className="led"/><span className={'strip-name truncate'+(n?' mono':'')}>{p.title}</span>
            {row.path&&<Path text={row.path}/>}<span className="grow"/><span className="pill">{label}</span><i className="focus-mark"/>
          </button></div>
      })}
    </div>)}
  </section>
}

export function Rail(){
  const {view,select,toggle,back,forward,canBack,canForward,show,popup,go}=useDesk()
  const latest=items.find(i=>i.r.state==='active')
  return <aside className="rail" aria-label="Workspaces">
    <div className="lights" aria-hidden="true"><i/><i/><i/></div>
    <div className="rail-tools">
      <Tool name="sidebar" label="Hide sidebar  ⌘B" size={18} hit={toggle}/>
      <Tool name="clock" label="Jump to the latest activity" on={false} size={16} hit={()=>{if(latest)go({mode:'Timeline',range:{a:until-3*3600000,b:until},scope:'',pane:'',turn:''});else select('')}}/>
      <div className="history"><Tool name="back" label="Back" size={17} disabled={!canBack} hit={back}/><Tool name="arrow" label="Forward" size={17} disabled={!canForward} hit={forward}/></div>
      <div className="grow"/>
      <Tool name="grid" size={16} label="All workspaces" hit={()=>select('')}/>
      <Tool name="search" size={16} label="Search history  ⌘K" hit={()=>show('find')}/>
    </div>
    <div className="spaces">{spaces.map((w,idx)=><Workspace key={w.id} w={w} idx={idx}/>)}</div>
    <div className="rail-footer">
      <button className="launch" onClick={()=>go({mode:'Briefing',scope:'',pane:'',turn:''})} aria-pressed={!view.scope&&view.mode==='Briefing'}>
        <Icon name="layers" size={14}/>Manifold</button>
      <div className="grow"/><small>LOCAL</small>
      <Tool name="lock" size={14} label="Snapshot sources" on={popup==='sources'} hit={()=>show('sources')}/>
      <Tool name="gear" size={15} label="Display" on={popup==='display'} hit={()=>show('display')}/>
    </div>
  </aside>
}

const tabs=[['Briefing','layers'],['Timeline','clock'],['Panes','grid'],['Memory','chief']] as const
export function Toolbar(){
  const {view:v,go,show,popup,rail,toggle,memory,select,back,canBack}=useDesk()
  function change(mode:Mode) {
    if(mode===v.mode)return
    if(mode==='Memory')memory(v.scope||v.memory)
    else go({mode,scope:mode==='Panes'?v.scope||parent.get(v.pane)?.id||v.memory&&space(v.memory)?.id||spaces[0].id:v.scope,pane:'',turn:''})
  }
  const name=v.mode==='Memory'?(source(v.memory)?.name||space(v.memory)?.name):space(v.scope)?.name
  return <header className="toolbar">
    {!rail&&<><Tool name="sidebar" label="Show sidebar  ⌘B" hit={toggle}/><Tool name="back" label="Back" disabled={!canBack} hit={back}/></>}
    <button className="crumbs" title="Select workspace" aria-expanded={popup==='scope'} onClick={()=>show('scope')}>
      <Icon name="folder" size={15}/><b className="truncate">{name||'All workspaces'}</b><Icon name="down" size={12}/></button>
    <div className="grow"/>
    <nav className="row modes" aria-label="Views">{tabs.map(([mode,icon])=>
      <button key={mode} data-mode={mode} className={'toolbar-button'+(mode===v.mode?' on':'')} aria-pressed={mode===v.mode} title={mode} onClick={()=>change(mode)}>
        <Icon name={icon} size={15}/><span>{mode}</span>
      </button>)}</nav>
    <div className="divider"/>
    <Tool name="search" label="Search history  ⌘K" on={popup==='find'} hit={()=>show('find')}/>
    <button aria-label="About this snapshot" className="capture-button" title={'Local snapshot · '+stamp(until)} onClick={()=>show('sources')}><Icon name="lock" size={12}/><span>Snapshot · {stamp(until)}</span></button>
    {popup==='scope'&&<div className="menu-sheet scope-pick">
      <button onClick={()=>{show('');if(v.mode==='Panes'||v.mode==='Memory')go({mode:'Briefing',scope:'',pane:'',turn:''});else select('')}}><Icon name="layers"/> All workspaces</button>
      {spaces.map(w=><button key={w.id} onClick={()=>{show('');select(w.id)}}><Icon name="folder" size={14}/><span className="truncate">{w.name}</span>{v.scope===w.id&&<Icon name="check" size={14}/>}</button>)}
    </div>}
  </header>
}

function Finder(){
  const {inspect,show}=useDesk()
  const [q,setQ]=React.useState('')
  const [index,focus]=React.useState(0)
  const result=React.useMemo(()=>{
    const words=tokens(q)
    return items.filter(({w,p,s,r})=>words.length?match([w.name,p.title,s.title,r.ask,r.say,r.topic,r.summary].join(' '),words):r.ask||r.say)
  },[q])
  const choose=(i?:Item)=>{if(i){show('');inspect(i.p,i.r)}}
  React.useLayoutEffect(()=>{document.querySelector('.find-results .chosen')?.scrollIntoView({block:'nearest'})},[index])
  const [limit,setLimit]=React.useState(50)
  return <div className="finder">
    <label className="row find-input"><Icon name="search" size={18}/>
      <input autoFocus type="search" placeholder="Search all workspaces, prompts and replies" value={q} onChange={e=>{setQ(e.target.value);focus(0);setLimit(50)}} onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return
        if(e.key==='Enter')choose(result[index])
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();focus(Math.max(0,Math.min(result.length-1,index+(e.key==='ArrowDown'?1:-1))));if(index>=limit-1)setLimit(limit+50)}
      }}/><kbd>esc</kbd>
    </label>
    <div className="find-meta eyebrow">{q?format(result.length)+' matching periods':'Recent activity'}</div>
    <div className="find-results">
      {result.slice(0,limit).map((i,j)=><button key={i.r.id} className={j===index?'chosen':''} onClick={()=>choose(i)}>
        <span className="row"><b>{i.w.name}</b><span className="truncate">{i.r.topic||i.p.title}</span><span className="grow"/><time>{stamp(i.r.end)}</time></span>
        <span className="truncate">{i.r.ask||i.s.title}</span><span className="truncate">{i.r.say||action(i.r)}</span>
      </button>)}
      {limit<result.length&&<button className="load" onClick={()=>setLimit(limit+50)}>More results</button>}
      {!result.length&&<p className="fallback">No matching messages. Try a project name or a shorter phrase.</p>}
    </div>
  </div>
}
function Sources(){
  const {show}=useDesk()
  return <div className="sources">
    <div className="row"><Icon name="lock"/><h2>Local snapshot</h2><div className="grow"/><Tool name="close" label="Close" hit={()=>show('')}/></div>
    <p>{stamp(until)} · {new Date(until).getFullYear()} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
    <dl>
      <dt>Saved cmux layout</dt><dd>{spaces.length} workspaces, {stats.attached} panes</dd>
      <dt>Former panes</dt><dd>{stats.closed} with history</dd>
      <dt>Sessions with activity</dt><dd>{stats.conversations} in the journal</dd>
      <dt>Readable conversations</dt><dd>{stats.hasBodies} with excerpts</dd>
      <dt>Visible message excerpts</dt><dd>{format(stats.excerpts)} periods</dd>
      <dt>Geju memory stores</dt><dd>{format(data.stored.reduce((n,b)=>n+b.leaves.length,0))} saved entries</dd>
    </dl>
    <h3>How to read this</h3>
    <p>The sidebar reflects the saved layout. Briefings pair selected summaries written for this capture with short excerpts from the local Codex and Antigravity histories. Claims are from those conversations.</p>
    <p>Timeline marks show journal activity. Intervals group repeated events between prompts or turn IDs. Some have timing only. A recent open period is marked in progress for five minutes after its last signal. Gaps tell us nothing about CPU time or progress.</p>
    <p>ChiefMem replay builds a temporary tree from the visible history. The saved Geju tree stays separate. This file has no connection to the app.</p>
    {stats.skipped>0&&<p>Message data was unavailable for {stats.skipped} histories.</p>}
    <p className="private">Private file · Contains excerpts of local conversations. Keep this copy on your Mac.</p>
  </div>
}
export function Overlays({theme,update}:{theme:string;update:(t:string)=>void}){
  const {show,popup}=useDesk()
  if(!popup||popup==='scope'||popup==='panes')return null
  return <div className="shade" onMouseDown={e=>{if(e.target===e.currentTarget)show('')}}>
    <div role="dialog" aria-modal="true" className={'dialog '+popup} aria-label={popup==='find'?'Search history':popup}>
      {popup==='find'?<Finder/>:popup==='sources'?<Sources/>:<div className="prefs">
        <div className="row"><h2>Appearance</h2><div className="grow"/><Tool name="close" label="Close" hit={()=>show('')}/></div>
        {['luminance','stone','sage'].map(mode=><button key={mode} aria-pressed={theme===mode} onClick={()=>update(mode)}>
          <i style={{background:({luminance:'#735345',stone:'#596577',sage:'#435d50'} as Record<string,string>)[mode]}}/>{mode[0].toUpperCase()+mode.slice(1)}<span className="grow"/>{theme===mode&&<Icon name="check"/>}</button>)}
        <p>Changes apply only to this snapshot.</p>
      </div>}
    </div>
  </div>
}
