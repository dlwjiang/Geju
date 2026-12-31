import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Store} from '../src/store.ts'
import type {Fields} from '../src/domain.ts'
import {sample,pane,workspace} from '../../verification/fake.ts'

const ttl = 15 * 60_000
function fixture(file=':memory:',gen='1') {
  let now=1_000_000
  const state=sample(), w=state.workspaces[0]
  const s=new Store(file,state.epoch,gen,()=>now)
  const fold=()=>{ state.seq=String(BigInt(state.seq)+1n); s.fold(state) }
  fold()
  const run=(actor:string,method:string,args:Fields={},space=state.workspaces[0])=>
    s.handle({workspace:space.id,type:'agent',actor,incarnation:space.panes.find(p=>p.id===actor)?.incarnation,method,args})
  const send=(nonce:string,actor='a',surface='b',text='inspect',parent?:string)=>
    run(actor,'send',{nonce,surface,text,parent}).task as string
  const finish=(task:string,text='done')=>{
    run('b','claim',{task})
    run('b','reply',{task,text})
  }
  const results=(args:Fields={})=>run('a','inbox',args).results as Fields[]
  return {w,state,s,run,send,finish,results,fold,advance(ms:number){now+=ms}}
}

test('pane inbox badges follow pending work across workspaces without projecting task text',t=>{
  const {s,w,state,run,send,fold}=fixture()
  t.after(()=>s.close())
  const notices=(now=1_000_000)=>s.box.pendingByPane(state.workspaces,now)
  const id=send('one','a','b','private payload')
  state.current='private'
  state.active='private'
  fold()
  assert.deepEqual(notices(),[{workspace:w.id,policy:w.cooperationId,target:'b',incarnation:'2',
    ids:[id],sender:'a',expires:1_000_000+ttl}])
  const other=send('two','c','b')
  assert.deepEqual(run('b','pendingInbox'),{ids:[id,other]})
  assert.deepEqual(run('a','pendingInbox'),{ids:[]})
  assert.deepEqual(notices()[0].ids,[id,other])
  assert.equal(notices()[0].sender,'')
  assert.deepEqual(notices(1_000_000+ttl),[])
  run('b','claim',{task:id})
  assert.deepEqual(run('b','pendingInbox'),{ids:[other]})
  assert.deepEqual(notices()[0].ids,[other])
  assert.equal(notices()[0].sender,'c')
  run('c','cancel',{task:other})
  assert.deepEqual(run('b','pendingInbox'),{ids:[]})
  assert.deepEqual(notices(),[])
  send('three','c','b')
  w.cooperationId='new-grant'
  assert.deepEqual(notices(),[])
  w.cooperationId='scope-1'
  w.panes[1].incarnation='3'
  assert.deepEqual(notices(),[])
})

test('a lost claim can be reread only by the original live recipient and never claims pending work',t=>{
  const {s,w,run,send,fold,advance}=fixture()
  t.after(()=>s.close())
  const task=send('request'), recover={task,recover:true}
  assert.throws(()=>run('b','claim',recover),/not_claimed/)
  assert.throws(()=>run('b','claim',{task,recover:'true'}),/invalid_request/)
  const first=run('b','claim',{task})
  assert.throws(()=>run('b','claim',{task}),/already_claimed/)
  assert.equal((run('b','inbox').items as Fields[])[0].text,undefined)
  const before=s.db.one('SELECT * FROM outbox WHERE id=?',task)
  advance(1500)
  for(const who of ['a','c']) assert.throws(()=>run(who,'claim',recover),/not_recipient/)
  for(const field of ['stale','foreground'] as const) {
    const p=w.panes[1]
    p[field]=!p[field];fold()
    assert.throws(()=>run('b','claim',recover),/peer_unavailable/)
    p[field]=!p[field];fold()
  }
  for(let i=0;i<3;i++) assert.deepEqual(run('b','claim',recover),{...first,recovered:true,tainted:true})
  assert.deepEqual(s.db.one('SELECT * FROM outbox WHERE id=?',task),before)
  assert.equal(s.db.one('SELECT remaining FROM budgets WHERE id=?',task)?.remaining,7)
  run('a','cancel',{task})
  assert.equal(run('a','cancel',{task}).replayed,true)
  assert.throws(()=>run('b','claim',recover),/not_claimed/)
  assert.throws(()=>run('b','reply',{task,text:'late'}),/not_claimed/)
})

test('reply retry is atomic with outbox, result index and memory, including an interrupted transaction',t=>{
  const {s,run,send,advance,results}=fixture()
  t.after(()=>s.close())
  const task=send('one'), args={task,text:'  verified  '}
  run('b','claim',{task})
  s.db.run("CREATE TEMP TRIGGER pause_memory BEFORE INSERT ON memory_leaves BEGIN SELECT RAISE(ABORT,'paused'); END")
  assert.throws(()=>run('b','reply',args),/paused/)
  assert.equal(s.db.one('SELECT state FROM outbox WHERE id=?',task)?.state,'Claimed')
  assert.equal(results().length,0)
  s.db.run('DROP TRIGGER pause_memory')
  assert.deepEqual(run('b','reply',args),{ok:true})
  const receipt=s.db.one('SELECT * FROM outbox WHERE id=?',task)
  advance(20)
  assert.deepEqual(run('b','reply',{task,text:'verified'}),{ok:true,replayed:true})
  assert.deepEqual(s.db.one('SELECT * FROM outbox WHERE id=?',task),receipt)
  assert.throws(()=>run('b','reply',{task,text:'replaced'}),/not_claimed/)
  assert.throws(()=>run('c','reply',args),/not_recipient/)
  assert.throws(()=>run('b','claim',{task,recover:true}),/not_claimed/)
  assert.equal(results().length,1)
  assert.equal(results()[0].result,'verified')
  assert.equal(s.db.one("SELECT count(*) AS n FROM memory_leaves WHERE kind='task'")?.n,1)
  advance(ttl-20)
  assert.throws(()=>run('b','reply',args),/not_recipient/)
  assert.equal(results({task})[0].result,'verified')
})

test('sender reads full results by completion, including late replies, stable ties and concurrent inserts',t=>{
  const {s,run,send,finish,results,advance}=fixture()
  t.after(()=>s.close())
  const slow=send('slow')
  run('b','claim',{task:slow})
  assert.equal(results({task:slow})[0].state,'Claimed')
  const ids:string[]=[]
  const max='🟢'.repeat(1024)
  // All 24 completions share one wall-clock millisecond.
  for(let i=0;i<23;i++){
    const id=send('fast'+i);ids.push(id);finish(id,max)
  }
  const long='a'.repeat(4096)
  run('b','reply',{task:slow,text:long})
  const page=run('a','inbox')
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < 256*1024)
  assert.equal((page.results as Fields[])[0].result,long)
  assert.deepEqual((page.results as Fields[]).map(r=>r.id),[slow,...ids.slice(-11).reverse()])
  assert.equal(page.next,ids[12])
  assert.throws(()=>run('c','inbox',{before:page.next}),/bad_cursor/)
  assert.throws(()=>run('b','inbox',{task:slow}),/not_sender/)
  assert.throws(()=>results({before:page.next,task:slow}),/invalid_request/)
  assert.throws(()=>results({before:'missing'}),/bad_cursor/)
  assert.throws(()=>send('over'),/rate_limited/)
  assert.equal(send('slow'),slow) // retry still succeeds at the rate cap
  advance(60_000)
  finish(send('after'))
  const older=run('a','inbox',{before:page.next})
  assert.equal(older.next,undefined)
  assert.deepEqual((older.results as Fields[]).map(r=>r.id),ids.slice(0,12).reverse())
  assert.equal(results({task:ids[0]})[0].result,max)
})

test('recovery and paging are bound to workspace, grant, participant incarnation and deadline',t=>{
  const {s,w,state,run,send,finish,results,fold,advance}=fixture()
  t.after(()=>s.close())
  const done=send('finished');finish(done)
  const task=send('lost'), recover={task,recover:true}
  run('b','claim',{task})
  advance(ttl)
  assert.throws(()=>run('b','claim',recover),/not_recipient/)
  assert.throws(()=>run('b','reply',{task,text:'expired'}),/not_recipient/)
  assert.equal(results({task})[0].state,'Expired')
  const blocked=send('blocked')
  run('b','claim',{task:blocked})
  w.panes[1].incarnation='3';fold()
  assert.throws(()=>run('b','claim',{task:blocked,recover:true}),/not_recipient/)
  assert.throws(()=>run('b','reply',{task:done,text:'done'}),/not_recipient/)
  assert.equal(results({task:blocked})[0].state,'Interrupted')
  const revoked=send('revoked')
  run('b','claim',{task:revoked})
  w.cooperate=false;fold()
  assert.throws(()=>run('b','claim',{task:revoked,recover:true}),/peer_unavailable/)
  w.cooperate=true;w.cooperationId='new-grant';fold()
  assert.throws(()=>run('b','claim',{task:revoked,recover:true}),/not_recipient/)
  assert.throws(()=>results({task:done}),/not_sender/)
  assert.throws(()=>results({before:done}),/bad_cursor/)
  const latest=send('revoked');finish(latest)
  assert.notEqual(latest,revoked)
  const next=state.workspaces[1]
  next.cooperationId=w.cooperationId
  next.panes.push(w.panes.shift()!);w.active='b';state.active='b';fold()
  assert.deepEqual(run('a','inbox',{},next).results,[])
  assert.throws(()=>run('a','inbox',{task:latest},next),/not_sender/)
  w.panes.push(next.panes.pop()!);w.panes.at(-1)!.incarnation='3';fold()
  assert.throws(()=>results({task:latest}),/not_sender/)
  assert.throws(()=>run('a','cancel',{task:latest}),/not_cancellable/)
})

test('new work respects independent per-sender, byte, inbox and workspace limits',t=>{
  const {s,state,run,send,fold,advance}=fixture()
  t.after(()=>s.close())
  assert.throws(()=>run('a','send',{surface:'b',nonce:'',text:'bad nonce'}),/invalid_nonce/)
  const big='z'.repeat(4096)
  for(let i=0;i<12;i++)send('large'+i,'a','b',big)
  assert.throws(()=>send('a-extra','a','d'),/sender_full/)
  assert.throws(()=>send('overflow','c','b'),/mailbox_full/)
  assert.equal((run('b','inbox').items as Fields[]).length,12)
  advance(ttl)
  // Eight different senders, two to each recipient.
  const peers=Array.from({length:12},(_,i)=>pane('p'+i))
  state.workspaces[0]=workspace('project',peers)
  state.active='p0';fold()
  for(let i=0;i<96;i++)send('small'+i,'p'+Math.floor(i/12),'p'+(8+Math.floor(i/24)))
  assert.throws(()=>send('extra','p8','p9'),/mailbox_full/)
  run('p0','cancel',{task:(run('p8','inbox').items as Fields[])[0].id})
  assert.throws(()=>send('full','p0','p9'),/mailbox_full/)
  send('slot','p0','p8')
  advance(ttl)
  assert.equal((run('p8','inbox').items as Fields[]).length,0)
  assert.equal(s.box.nextDeadline(),undefined)
})

test('claim survives restart, legacy receipts backfill once, and task cleanup prunes the completion index',t=>{
  const dir=mkdtempSync(join(tmpdir(),'geju-bus-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'store.sqlite')
  const first=fixture(path)
  const slow=first.send('slow'), fast=first.send('fast'), task=first.send('lost')
  first.run('b','claim',{task})
  first.finish(fast);first.advance(1);first.finish(slow)
  // Simulate a ledger predating the additive index. Its only finish times
  // are on outbox rows, and creation order differs from completion order.
  first.s.db.run('DROP TRIGGER record_completion')
  first.s.db.run('DROP TABLE task_completions')
  first.s.close()
  const second=fixture(path,'2')
  try {
    assert.deepEqual(second.results().map(r=>r.id),[slow,fast])
    assert.equal(second.run('b','claim',{task,recover:true}).text,'inspect')
    second.run('b','reply',{task,text:'ok'})
  } finally {second.s.close()}
  const third=fixture(path,'3')
  try {
    assert.deepEqual(third.results().map(r=>r.id),[task,slow,fast])
    assert.equal(third.run('b','reply',{task,text:'ok'}).replayed,true)
    third.advance(8*24*3600_000);third.fold()
    assert.equal(third.s.db.one('SELECT count(*) AS n FROM task_completions')?.n,0)
    assert.deepEqual(third.s.db.all('PRAGMA foreign_key_check'),[])
  } finally {third.s.close()}
})
