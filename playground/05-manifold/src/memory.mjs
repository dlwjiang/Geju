import fs from 'node:fs'
import path from 'node:path'
import { Ledger } from '../../../core/src/database.ts'
import { ChiefMem, dyadicBlocks } from '../../../core/src/memory.ts'
import { home, readDB, excerpt } from './messages.mjs'

// Export only the fields used by the offline reader. Real stores get a
// SELECT-only adapter, never a Ledger (which would claim the app's lease).
function tree(mem,id,leaves) {
  const wake=mem.wake(id)
  const roots=dyadicBlocks(leaves.length)
  const blocks=[]
  function walk(level,lo){
    if(!level)return
    const {node:n}=mem.zoom(id,level,lo)
    const text=n.redactedCount===0?excerpt(n.summary,280):''
    blocks.push({level,lo,hi:n.hi,text,pinned:n.pinned,enriched:n.enriched})
    if(level>1){walk(level-1,lo);walk(level-1,lo+(1<<(level-1)))}
  }
  for(const r of roots)walk(r.level,r.lo)
  return {leaves,roots,blocks,wake:wake.items.map(({level,lo,hi})=>({level,lo,hi})),chars:wake.chars}
}
export function actual(file,label) {
  if(!fs.existsSync(file))return []
  const db=readDB(file)
  try{
    if(!db.prepare("SELECT name FROM sqlite_master WHERE name='memory_leaves'").get())return []
    const read={
      one:(sql,...bind)=>db.prepare(sql).get(...bind),
      all:(sql,...bind)=>db.prepare(sql).all(...bind)
    }
    const mem=new ChiefMem(read)
    let names={}
    try{
      const state=JSON.parse(fs.readFileSync(path.join(path.dirname(file),'windows.json'),'utf8'))
      names=Object.fromEntries(state.spaces.map(s=>[s.key,excerpt(s.name||s.home?.split('/').at(-1),70)]))
    }catch{}
    return read.all('SELECT workspace FROM memory_meta WHERE next_seq>0 ORDER BY rowid').map(({workspace:id},i)=>{
      const leaves=read.all('SELECT seq,kind,origin,CASE WHEN redacted=0 THEN text ELSE NULL END AS display,created_at AS at,redacted,edited FROM memory_leaves WHERE workspace=? ORDER BY seq',id)
        .map(r=>({seq:r.seq,at:r.at,kind:r.kind,origin:r.origin,text:excerpt(r.display,280),redacted:!!r.redacted,edited:!!r.edited}))
      return {id:label+i,name:label+' · '+(names[id]||'Workspace '+(i+1)),...tree(mem,id,leaves)}
    })
  } finally{db.close()}
}
export function replay(data,briefs) {
  const db=new Ledger(':memory:','offline','1')
  const mem=new ChiefMem(db)
  try{
    for(const space of data.spaces){
      const leaves=[]
      const periods=space.panes.flatMap(p=>p.sessions.flatMap(s=>s.turns.map(r=>({p,s,r}))))
        .sort((a,b)=>a.r.end-b.r.end||a.r.start-b.r.start)
      for(const {p,s,r} of periods) {
        const note=briefs['at'+r.start+'-'+(r.askAt||r.sayAt||r.start)]
        if(note&&note[2]===(r.sayAt||r.askAt||r.end)){
          r.topic=excerpt(note[0],42)
          r.summary=excerpt(note[1],230)
          r.weight=Number(note[3])||0
        }
        r.ask=excerpt(r.ask,300);r.say=excerpt(r.say,620)
        // Leave timing-only turns in the timeline. A generic stop has no
        // semantic content and would flood the workspace's memory.
        if(!r.ask&&!r.say)continue
        const text=r.summary?r.topic+' · '+r.summary:
          (r.ask&&r.say?excerpt(r.ask,86)+' → '+r.say:r.say||r.ask)
        const kind=r.say?'note':'question'
        const seq=mem.append({workspace:space.id,kind,origin:'system',text,tainted:true,now:r.end,
          surfaces:[p.id],agents:[s.agent],dedupeKey:r.id},true)
        if(seq===null)continue
        const leaf=mem.zoom(space.id,0,seq).leaves[0]
        leaves.push({seq,kind,at:r.end,text:leaf.text,turn:r.id,pane:p.id,agent:s.agent})
        r.seq=seq
      }
      space.memory=tree(mem,space.id,leaves)
    }
  }finally{db.close()}
}
export function nativeStores(){
  return [['io.geju.dev','Geju DEV'],['io.geju','Geju']].flatMap(([dir,label])=>
    actual(path.join(home,'Library','Application Support',dir,'store.sqlite'),label))
}
