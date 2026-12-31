import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {Controller} from '../src/controller.ts'
import {Mirror} from '../src/link.ts'
import {Store} from '../src/store.ts'
import {Rejected,type Fields} from '../src/domain.ts'
import {boot,FakeHost,pane,workspace} from '../../verification/fake.ts'
import {forBoard,packBoard} from '../src/packing.ts'
import type {ActivityEvent,Board} from '../../protocol/types.ts'

const bus=(actor:string,method:string,args:Fields={})=>({
  type:'agent',workspace:'project',policy:'scope-1',actor,incarnation:'2',method,args
})

test('24, 32 and 64 simultaneous callers get exactly one result, with bounded per-actor admission', async t=>{
  const host=new FakeHost(), w=workspace('project',Array.from({length:64},(_,i)=>pane('p'+i)))
  host.state.workspaces=[w]
  host.state.active=w.active
  const c=new Controller(boot(),host,()=>assert.fail('unexpected controller failure'))
  t.after(()=>c.stop())
  await c.start()
  for(const n of [24,32,64]) {
    const calls=Array.from({length:n},(_,i)=>c.receive({type:'call',id:n+'-'+i,body:bus('p'+i,'inbox')}))
    await Promise.all(calls)
    const results=host.messages.filter(m=>m.op==='reply' && String(m.id).startsWith(n+'-'))
    assert.equal(new Set(results.map(m=>m.id)).size,n)
    assert.equal(results.length,n)
    for(const result of results)assert.deepEqual(result.body,{items:[],results:[]})
  }
  const hot=Array.from({length:12},()=>c.call(bus('p1','inbox')))
  const other=c.call(bus('p2','inbox'))
  assert.equal((await Promise.all(hot)).filter(r=>r.error==='busy').length,4)
  assert.equal((await other).error,undefined)
  await tick()
  assert.equal(host.messages.filter(m=>m.op==='project').length,1)
})

test('initial publication recovers before ping, and an idle workspace updates on a grant change alone', async t=>{
  const h=new FakeHost()
  let drop=true
  const c=new Controller(boot(),{async call(op,args){
    if(drop && op==='project') {drop=false;throw new Rejected('busy')}
    if(op==='ping' && !h.messages.length) throw new Rejected('fenced')
    return h.call(op,args)
  }},()=>assert.fail('unexpected controller failure'))
  t.after(()=>c.stop())
  await c.start()
  await tick()
  await c.pulse()
  await tick()
  const inbox=()=> (h.messages.at(-1)?.body as Board).inbox
  assert.deepEqual(inbox(),{workspace:'project',policy:'scope-1',pending:0,claimed:0})
  for(const policy of ['scope-2','','scope-3']) {
    Object.assign(h.state.workspaces[0],{cooperationId:policy,cooperate:!!policy})
    h.mutate()
    await c.receive({type:'invalidate'})
    await tick()
    assert.equal(inbox()?.policy,policy||undefined)
  }
})

test('an invalidation during a command queues the next cut without blocking this cut',async t=>{
  const host=new FakeHost()
  let calls=0,release!:()=>void
  const held=new Promise<void>(resolve=>{release=resolve})
  let update:Promise<void>|undefined
  const c=new Controller(boot(),{async call(op,args){
    if(op==='replay') {
      if(++calls===1)update=c.receive({type:'invalidate'})
      else await held
    }
    return host.call(op,args)
  }},()=>assert.fail('controller failed'))
  t.after(async()=>{release();await update;await c.stop()})
  await c.start()
  let result:Fields|undefined
  const work=c.call(bus('a','send',{surface:'b',text:'first',nonce:'first'})).then(r=>{result=r})
  await tick()
  assert.equal(result?.ok,true)
  assert.equal(calls,2)
  release()
  await work
  await update
})

test('writer contention on a request or snapshot keeps the last good mirror and recovers once', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'geju-writer-'))
  const database=join(dir,'fixture.sqlite')
  const host=new FakeHost()
  const c=new Controller({...boot(),database},host,()=>assert.fail('controller failed'))
  t.after(async()=>{
    await c.stop()
    rmSync(dir,{recursive:true,force:true})
  })
  await c.start()
  await tick()
  const send=bus('a','send',{surface:'b',text:'one',nonce:'held'})
  const writer=new DatabaseSync(database)
  try {
    writer.exec('BEGIN IMMEDIATE')
    // First contend at admission, then while installing a changed host snapshot.
    assert.equal((await c.call(send,Date.now()+250)).error,'busy')
    host.mutate()
    assert.equal((await c.call(send,Date.now()+250)).error,'busy')
    // An invalidation and a request can join one queued read. The request
    // deadline must still apply, including when the invalidation joined first.
    const pending=c.refresh()
    assert.equal(c.refresh(Date.now()+50),pending)
    await assert.rejects(pending,/busy/)
    assert.equal(c.mirror.value?.seq,'0')
    assert.equal(c.mirror.synced,false)
    assert.equal(writer.prepare('SELECT count(*) AS n FROM tasks').get()?.n,0)
  } finally { writer.close() }
  assert.deepEqual((await c.call(bus('b','inbox'))).items,[])
  assert.equal(c.mirror.value?.seq,host.state.seq)
  assert.equal(c.mirror.synced,true)
  const receipt=await c.call(send)
  assert.ok(receipt.task)
  assert.equal((await c.call(send)).task,receipt.task)
  const tasks=(await c.call(bus('b','inbox'))).items as Fields[]
  assert.deepEqual(tasks.map(item=>item.id),[receipt.task])
})

test('expired calls, revocation across a fresh cut, and lost replies cannot double-dispatch',async t=>{
  const host=new FakeHost()
  let drop=false
  const c=new Controller(boot(),{async call(op,args) {
    if(drop && op==='reply') {drop=false;throw new Rejected('outcome_unknown')}
    return host.call(op,args)
  }},()=>assert.fail('controller failed'))
  t.after(()=>c.stop())
  await c.start()
  const send=bus('a','send',{surface:'b',text:'one',nonce:'once'})
  assert.equal((await c.call(send,Date.now()-1)).error,'expired')
  assert.deepEqual((await c.call(bus('b','inbox'))).items,[])
  drop=true
  await c.receive({type:'call',body:send,id:'dropped'})
  const receipt=await c.call(send)
  const items=(await c.call(bus('b','inbox'))).items as Fields[]
  assert.equal(items.length,1)
  assert.equal(items[0].id,receipt.task)
  host.mutate()
  host.state.workspaces[0].cooperationId='new-grant'
  assert.equal((await c.call(bus('b','claim',{task:receipt.task}))).error,'revoked')
  assert.deepEqual((await c.call({...bus('b','inbox'),policy:'new-grant'})).items,[])
})

test('coalesced turns are paged, persisted once across controller restarts, and marked incomplete on host overflow',async t=>{
  const root=mkdtempSync(join(tmpdir(),'geju-cuts-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const host=new FakeHost()
  const at=Date.now()
  const event=(n:number):ActivityEvent=>({seq:String(n),workspace:'project',surface:'a',incarnation:'2',
    turn:'turn-'+Math.ceil(n/2),agent:'codex',title:'test',status:n%2?'running':'done',note:'',at})
  const link={async call(op:string,args:Fields={}) {
    if(op!=='activity')return host.call(op,args)
    const through=Number(args.through)
    const start=Math.max(Number(args.after),through-1024)
    const events=Array.from({length:Math.min(48,through-start)},(_,i)=>event(start+i+1))
    return {events,after:events.at(-1)!.seq,gap:Number(args.after)<start}
  }}
  host.state.activityHead='100'
  for(const gen of ['1','2']) {
    const s=new Store(join(root,'store.sqlite'),host.state.epoch,gen)
    try {
      const m=new Mirror(link,host.state.epoch,(state,events)=>s.fold(state,events))
      await m.open()
      const initial=s.project('project')
      assert.equal(initial.activityTruncated,false)
      assert.equal(initial.activity!.length,100)
      const [end,start]=initial.activity!
      assert.equal(end.epoch,host.state.epoch)
      assert.deepEqual([end.status,start.status],['done','running'])
      assert.ok(end.turn && end.turn===start.turn && end.turn!=='turn-50')
      if(gen==='2') {
        host.mutate()
        host.state.activityHead='1300'
        await m.refresh()
        assert.equal(s.project('project').activityTruncated,true)
        assert.equal(s.db.one('SELECT count(*) n FROM pane_activity')!.n,1124)
      }
    } finally { s.close() }
  }
})

test('packed JSON matches UTF-8 budgets and never mutates the inspector cache',t=>{
  const s=new Store(':memory:','sample','1')
  t.after(()=>s.close())
  const h=new FakeHost()
  s.fold(h.state)
  for (let i=0;i<96;i++) s.handle({workspace:'project',type:'desktop',action:'memoryNote',
    nonce:'n'+i,text:i+'中😀"\\'.repeat(50)})
  s.handle({workspace:'project',type:'desktop',action:'memoryInspect',level:'4',lo:'0',query:'中',toggle:'4:0'})
  const mem=s.mem.project('project')
  const original=JSON.stringify(mem)
  const create=():Board=>({tickets:[],approvals:[],chat:[],tasks:[],memory:forBoard(mem),relayRunning:false,
    activity:Array.from({length:80},(_,id)=>({id,workspace:'project',surface:'a',agent:'codex',status:'running',at:1,
      title:'中😀"\\'.repeat(40),note:'line\nmore'}))})
  for(const limit of [100000,70000,50000,30000,15000]) {
    const v=create()
    const encoded=packBoard(v,limit)
    assert.ok(Buffer.byteLength(encoded)<=limit)
    assert.equal(encoded,JSON.stringify(v))
    assert.equal(v.activityTruncated,true)
    assert.equal(JSON.stringify(mem),original)
  }
})
