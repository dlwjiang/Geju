// Synthetic ledgers only. --stress adds history and redactions. --lock adds
// a second SQLite connection in a unique temporary directory.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import { Store } from '../core/src/store.ts'
import { checkSnapshot } from '../core/src/domain.ts'
import { pane, workspace } from './fake.ts'

const stress=process.argv.includes('--stress')
const results=[]
function time(name,fn,batch=1) {
  for(let i=0;i<5;i++) fn()
  const times=Array.from({length:31},()=>{
    const t=performance.now()
    for(let i=0;i<batch;i++) fn()
    return (performance.now()-t)/batch
  }).sort((a,b)=>a-b)
  results.push({name,median_ms:+times[15].toFixed(4),p95_ms:+times[29].toFixed(4)})
}

function fixture(count,file=':memory:') {
  const w=workspace('sample',Array.from({length:count},(_,i)=>pane('p'+i)))
  const state={epoch:'fixture',current:w.id,active:w.active,workspaces:[w],
    seq:'1',layout:'1',activityHead:'0',compactBoard:true}
  const store=new Store(file,state.epoch,'1',()=>1_700_000_000_000)
  const fold=()=>{
    state.seq=String(Number(state.seq)+1)
    w.panes[0].contextPct=Number(state.seq)%100
    return store.fold(checkSnapshot(state,state.epoch))
  }
  fold()
  return {store,w,fold}
}

for (const n of [4,64]) {
  const {store,w,fold}=fixture(n)
  try {
    const before=store.project(w.id)
    time(n+' panes, one telemetry change',fold,8)
    assert.deepEqual(store.project(w.id),before)
    const {db}=store
    const one=db.one
    let lookups=0
    db.one=function(sql,...params){
      if(sql.includes('FROM tickets WHERE binding='))lookups++
      return one.call(this,sql,...params)
    }
    try { assert.equal(fold(),false) } finally { db.one=one }
    console.log(n+' panes, extra binding lookups:',lookups)
    if(n===64) {
      let created=0
      for(const ended of stress?[8192,65536]:[8192]) {
        db.transaction(()=>{
          for(;created<ended;created++) db.run(
            "INSERT INTO tickets (id,workspace,surface,incarnation,binding,agent,title,note,fact,updated,live) VALUES (?,?,?,'1',?,'codex','Ended','','Interrupted',0,0)",
            'old'+created,w.id,'s'+created,'binding'+created)
        })
        time('64 panes + '+ended+' ended tickets',fold,4)
        if(stress) time(ended+' ended tickets, board',()=>store.project(w.id))
      }
      if(stress) {
        // A history optimization must also cope with many old open tickets.
        db.transaction(()=>db.run("UPDATE tickets SET status_override='Review' WHERE workspace=? AND live=0",w.id))
        const page=store.project(w.id).tickets
        assert.equal(page.length,128)
        assert.deepEqual(page.slice(0,64),before.tickets)
        assert.ok(page.slice(64).every(x=>x.pinned && x.status==='Review'))
        time('64 panes + '+created+' open tickets',fold,4)
        time(created+' open tickets, board',()=>store.project(w.id))
      }
    }
  } finally { store.close() }
}

for(const n of [64,4096]) {
  const {store,w}=fixture(4)
  const {db,mem}=store
  try {
    db.transaction(()=>{
      for(let i=0;i<n;i++) mem.append({workspace:w.id,text:i+' '+('Verify terminal history and reporting. '.repeat(5)),
        kind:'note',origin:'human',tainted:false,surfaces:['p'+(i%4)],tickets:[],agents:['codex'],now:1_700_000_000_000+i})
    })
    assert.equal(mem.recall(w.id,'history').total,n)
    assert.equal(mem.nextPendingRollup(w.id)?.lo,n-2)
    time(n+' notes, recall',()=>mem.recall(w.id,'history'))
    time(n+' notes, all rollups pending',()=>mem.nextPendingRollup(w.id))
    db.transaction(()=>db.run('UPDATE memory_tree SET enriched_rev=subtree_rev WHERE workspace=?',w.id))
    assert.equal(mem.nextPendingRollup(w.id),null)
    time(n+' notes, no pending rollups',()=>mem.nextPendingRollup(w.id),8)
    if(stress) {
      db.transaction(()=>{
        for(const {seq,revision} of db.all('SELECT seq,revision FROM memory_leaves WHERE workspace=? AND seq%2=0',w.id))
          mem.redactLeaf(w.id,seq,revision,1_700_000_010_000)
      })
      const one=db.one
      let reads=0
      db.one=function(sql,...params) {
        if(sql.includes('FROM memory_'))reads++
        return one.call(this,sql,...params)
      }
      try {
        const next=mem.nextPendingRollup(w.id)
        assert.equal(next?.lo,n-4)
        assert.equal(next?.level,2)
      } finally { db.one=one }
      console.log(n+' notes, alternating redactions, individual reads:',reads)
      time(n+' notes, alternating redactions',()=>mem.nextPendingRollup(w.id))
    }
  } finally { store.close() }
}
console.table(results)

if(process.argv.includes('--lock')) {
  const dir=mkdtempSync(join(tmpdir(),'geju-lock-probe-'))
  try {
    const file=join(dir,'fixture.sqlite')
    const {store,w}=fixture(4,file)
    try {
      const owner=new DatabaseSync(file)
      const {db}=store
      const begin=db.transaction.bind(db)
      let attempts=0
      db.transaction=(...args)=>{ attempts++; return begin(...args) }
      const cmd={workspace:w.id,type:'desktop',action:'memoryNote',text:'probe',nonce:'held'}
      try {
        owner.exec('BEGIN IMMEDIATE')
        const start=performance.now()
        // Also runs against the pre-deadline controller for comparison.
        assert.throws(()=>store.handle(cmd,Date.now()+1250),/busy|locked/)
        console.log('Held writer lock in ms:',(performance.now()-start).toFixed(1),'transaction attempts:',attempts)
        assert.equal(db.one('PRAGMA busy_timeout').timeout,1500)
      } finally { owner.close() }
      assert.equal(store.mem.recall(w.id,'probe').total,0)
      assert.equal(store.handle({...cmd,nonce:'fresh'}).ok,true)
    } finally { store.close() }
  } finally { rmSync(dir,{recursive:true,force:true}) }
}
