import fs from 'node:fs'
import path from 'node:path'
import { home, readDB, excerpt, enrich, uuid } from './messages.mjs'
import { stripName, shortPath } from '../../../ui/strips.ts'

const root=path.join(home,'Library','Application Support','cmux')
const minute=60_000
const vendor=kind=>({antigravity:'agy',agy:'agy',codex:'codex',claude_code:'claude',claude:'claude',gemini:'gemini'})[kind]||'shell'
const names={agy:'Antigravity',codex:'Codex',claude:'Claude',shell:'zsh',gemini:'Gemini'}
const key=id=>String(id||'').toLowerCase()
const dir=s=>excerpt(shortPath(s||''),145)
const desc=(a,b)=>b.end-a.end
export function layout(source,ids) {
  if(!source)return null
  if(source.pane){
    const tabs=source.pane.panelIds.map(k=>ids.get(key(k))).filter(Boolean)
    if(!tabs.length)return null
    return {tabs,active:ids.get(key(source.pane.selectedPanelId))||tabs[0]}
  }
  const split=source.split
  if(!split)return null
  const a=layout(split.first,ids),b=layout(split.second,ids)
  if(!a||!b)return a||b
  return {axis:split.orientation==='horizontal'?'x':'y',ratio:Math.min(.93,Math.max(.07,split.dividerPosition||.5)),children:[a,b]}
}

function aliases(db,kind){
  const table=new Map(db.prepare('SELECT old_'+kind+'_id a,new_'+kind+'_id b FROM '+kind+'_alias').all().map(r=>[key(r.a),key(r.b)]))
  return id=>{
    let k=key(id)
    for(let i=0;i<table.size&&table.has(k);i++)k=table.get(k)
    return k
  }
}

export function buildTurns(session,until) {
  const events=session.events, first=events[0]?.at,last=events.at(-1)?.at
  if(!first)return []
  const messages=(session.messages||[]).filter(m=>m.at>=first-2*minute&&m.at<=Math.min(last+2*minute,until))
  // Start a period on a human message or a new turn identity. Repeated
  // PreInvocation / UserPromptSubmit pairs are activity within that period.
  const stream=[...events,...messages].sort((a,b)=>a.at-b.at)
  const all=[]
  let t
  function begin(at) {
    t={start:at,end:at,state:'open',ticks:[],turn:'',ask:'',say:'',askAt:0,sayAt:0}
    all.push(t)
  }
  for(const e of stream) {
    const at=e.at
    const human=e.role==='ask'
    const answer=e.role==='say'||e.role==='update'
    const start=e.kind==='agent.turn.started'
    const stop=e.kind==='agent.turn.completed'||e.kind==='agent.question.requested'||e.kind==='agent.error.reported'
    if(e.kind==='agent.session.started'||e.kind==='agent.session.ended')continue
    if(!t&&answer)continue
    if(!t&&stop)begin(at)
    if(!t&&!start&&!human&&!e.turn)continue
    const gap=t?at-t.end:Infinity
    const closed=t&&t.state!=='open'
    // A duplicate stop for the previous turn can land just after a new
    // request. Keep the new prompt with its first subsequent invocation.
    if(stop&&t?.askAt&&!t.say&&!t.turn&&at-t.askAt<1500)continue
    const nextID=e.turn&&t?.turn&&e.turn!==t.turn
    const newInput=human&&t&&(closed||t.askAt&&at-t.askAt>3000||at-t.start>10_000)
    const resume=closed&&(start||(!stop&&!answer&&e.turn&&gap>1500))
    if(!t||newInput||nextID||resume||gap>45*minute)begin(at)
    if(e.turn)t.turn=e.turn
    if(human){
      if(e.text){t.ask=e.text;t.askAt=at}
    }else if(answer){
      t.say=e.text;t.sayAt=at
      if(e.role==='say'&&session.agent==='codex')t.final=true
    }else if(stop){
      t.state=e.kind==='agent.error.reported'?'error':e.kind==='agent.question.requested'?'asked':e.pending?'follow':'reply'
    }
    const ticks=t.ticks
    if(ticks.length===0||at-ticks.at(-1)>=30_000)ticks.push(at)
    t.end=at
  }
  const out=[]
  for(const r of all){
    if(r.final&&['open','asked'].includes(r.state))r.state='reply'
    if(r.state==='open')r.state=until-r.end<5*minute?'active':'last'
    if(!r.ask&&!r.say&&r.start===r.end&&r.state==='last')continue
    const prior=out.at(-1)
    if(prior&&!r.ask&&!r.say&&r.state===prior.state&&r.end-prior.end<2500)continue
    // Do not project a prior topic onto another conversation or emit raw IDs.
    const {turn,final,...result}=r
    if(result.ticks.at(-1)!==result.end)result.ticks.push(result.end)
    out.push(result)
  }
  return out
}

export function capture(){
  const sess=JSON.parse(fs.readFileSync(path.join(root,'session-com.cmuxterm.app.json'),'utf8'))
  const source=sess.windows.flatMap(win=>win.tabManager?.workspaces||[])
  const until=Date.now()
  const stats={events:0,skipped:0,childEvents:0,conversations:0,attached:0,closed:0,turns:0,excerpts:0,hasBodies:0}
  const out={until,layoutAt:Math.round(sess.createdAt*1000),stats,spaces:[]}
  const journal=readDB(path.join(root,'agent-journal-com.cmuxterm.app.sqlite3'))
  const sessions=[],bySpace=new Map(),byPane=new Map(),current=new Map(),bySession=new Map()
  let index=0
  try {
    const ws=aliases(journal,'workspace'),surface=aliases(journal,'surface')
    for(const sw of source) {
      const w={id:'w'+(out.spaces.length+1),name:excerpt(sw.customTitle||sw.processTitle||sw.currentDirectory?.split('/').at(-1),78)||'Workspace',
        home:dir(sw.currentDirectory),pinned:!!sw.isPinned,panes:[],branch:excerpt(sw.gitBranch?.branch,50)+(sw.gitBranch?.isDirty?'*':'')}
      out.spaces.push(w)
      for(const id of [sw.workspaceId,sw.stableId])if(id)bySpace.set(ws(id),w)
      const ids=new Map()
      for(const raw of sw.panels) {
        const a=raw.terminal?.agent,b=raw.terminal?.resumeBinding
        const agent=vendor(a?.kind||b?.kind)
        const cwd=dir(raw.directory||raw.terminal?.workingDirectory||w.home)
        const label=excerpt(raw.customTitle||raw.title,115)
        const p={id:'p'+ ++index,agent,cwd,branch:excerpt(raw.gitBranch?.branch,45)+(raw.gitBranch?.isDirty?'*':''),
          title:stripName({agent,cwd,title:label},w.home,names[agent]),ports:agent==='shell'?(raw.listeningPorts||[]).filter(n=>Number.isInteger(n)&&n>0&&n<49152):[],
          sessions:[],closed:false}
        if(raw.type!=='terminal')p.title=label||raw.type
        w.panes.push(p)
        const sid=a?.sessionId||b?.checkpointId
        if(sid&&uuid.test(sid))current.set(p,key(sid))
        for(const k of [raw.id,raw.stableSurfaceId])if(k){byPane.set(w.id+':'+surface(k),p);ids.set(key(k),p.id)}
      }
      w.active=ids.get(key(sw.focusedPanelId))||w.panes[0]?.id
      w.tree=layout(sw.layout,ids)
    }
    const query=`SELECT occurred_at_ms at, agent_key vendor,session_id sid,workspace_id wid,surface_id pid,
      kind, is_subagent child, pending_work pending,json_extract(context,'$.turnIdentity') turn
      FROM agent_journal LEFT JOIN agent_attention_context USING(event_id)
      WHERE occurred_at_ms<=? AND surface_id IS NOT NULL AND session_id IS NOT NULL
      ORDER BY occurred_at_ms,sequence`
    for(const row of journal.prepare(query).iterate(until)){
      const w=bySpace.get(ws(row.wid))
      if(!w)continue
      stats.events++
      if(row.child){stats.childEvents++;continue}
      const id=w.id+':'+surface(row.pid)
      let p=byPane.get(id)
      if(!p) {
        p={id:'p'+ ++index,cwd:'',title:'',branch:'',ports:[],closed:true,agent:vendor(row.vendor),sessions:[]}
        byPane.set(id,p)
        w.panes.push(p)
      }
      const k=id+':'+row.vendor+':'+key(row.sid)
      let s=bySession.get(k)
      if(!s){
        s={id:'s'+(sessions.length+1),agent:vendor(row.vendor),key:key(row.sid),events:[],current:current.get(p)===key(row.sid)}
        sessions.push(s);bySession.set(k,s);p.sessions.push(s)
      }
      s.events.push({at:row.at,kind:row.kind,turn:row.turn,pending:row.pending})
    }
  }finally{journal.close()}
  enrich(sessions,until,stats)
  let turnID=0
  for(const w of out.spaces){
    for(const p of w.panes) {
      p.sessions=p.sessions.map(s=>{
        if(s.nested){stats.childEvents+=s.events.length;return null}
        const turns=buildTurns(s,until)
        if(!turns.length)return null
        stats.conversations++
        stats.turns+=turns.length
        if(turns.some(r=>r.ask||r.say))stats.hasBodies++
        for(const r of turns){r.id='r'+ ++turnID;if(r.ask||r.say)stats.excerpts++}
        const title=s.title||(s.current?p.title:'')||turns.find(r=>r.ask)?.ask||names[s.agent]+' session'
        return {id:s.id,title:excerpt(title,115),agent:s.agent,current:s.current,start:turns[0].start,end:turns.at(-1).end,turns}
      }).filter(Boolean).sort(desc)
      if(p.closed&&p.sessions.length){p.title=p.sessions[0].title;p.agent=p.sessions[0].agent;stats.closed++}
      if(!p.closed)stats.attached++
      if(!p.title)p.title=names[p.agent]
    }
    w.panes=w.panes.filter(p=>!p.closed||p.sessions.length)
  }
  // The layout is the current saved layout. Its names are separate from
  // conversation titles, which are the correct anchors for previous periods.
  if(!out.spaces.length)throw Error('No saved cmux workspaces')
  return out
}
