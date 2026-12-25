import {test} from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store.ts'
import { type Fields,hash,wouldCycle } from '../src/domain.ts'
import { sample, pane } from '../../verification/fake.ts'

function fixture(){
  let now=60000
  const state=sample()
  const s=new Store(':memory:',state.epoch,'1',()=>now)
  s.fold(state)
  const w=state.workspaces[0]
  const fold=()=>{state.seq=String(BigInt(state.seq)+1n);now++;s.fold(state)}
  const call=(action:string,body:Fields={})=>s.handle({workspace:w.id,type:'desktop',action,...body})
  const bus=(actor:string,method:string,args:Fields={})=>s.handle({workspace:w.id,type:'agent',actor,incarnation:'2',method,args})
  const task=(actor:string,surface:string,nonce:string,parent?:unknown,text='inspect tests')=>bus(actor,'send',{surface,text,parent,nonce})
  return {s,w,state,fold,call,bus,task,tick:(ms:number)=>{now+=ms;return s.expire()}}
}
test('deterministic facts respect explicit overrides and do not infer Done from an idle turn',()=>{
  const {s,w,fold,call}=fixture()
  const get=()=>s.project().tickets.find(t=>t.surface==='a')!
  const p=w.panes[0]
  assert.equal(get().status,'Review')
  const initial=get()
  fold()
  assert.equal(get().revision,initial.revision)
  p.execution='running';p.status='running';fold()
  assert.equal(get().status,'Live')
  p.questions=['Allow command?'];p.status='approve';fold()
  const ticket=get()
  assert.equal(ticket.status,'Needs You')
  call('moveTicket',{ticket:ticket.id,revision:ticket.revision,status:'Done'})
  assert.equal(get().status,'Done')
  assert.throws(()=>call('ticketName',{ticket:ticket.id,revision:ticket.revision,text:'late'}),/stale/)
  p.questions=[];p.execution='idle';p.status='ready';fold()
  assert.equal(get().status,'Done')
  call('resetTicket',{ticket:ticket.id,revision:get().revision})
  assert.equal(get().status,'Review')
  assert.equal(get().pinned,false)
  s.close()
})

test('same conversation can resume after shell reclaim without binding to another active pane',()=>{
  const {s,w,fold}=fixture()
  const original=s.project().tickets.find(t=>t.surface==='a')!
  const a=w.panes[0]
  a.agent='shell';a.incarnation='3';a.foreground=false;fold()
  assert.equal(s.project().tickets.find(t=>t.id===original.id)?.status,'Interrupted')
  const resume=pane('other')
  resume.conversation='thread_a'
  w.panes.push(resume);fold()
  assert.equal(s.project().tickets.find(t=>t.id===original.id)?.surface,'other')
  w.panes.push({...resume,id:'another'});fold()
  assert.equal(s.project().tickets.filter(t=>['other','another'].includes(t.surface)).length,2)
  s.close()
})

test('human manual tickets and local Chief work offline, deduplicate, and do not leak across workspaces',()=>{
  const {s,w,call}=fixture()
  const args={text:'Review geometry',nonce:'once'}
  assert.deepEqual(call('createTicket',args),call('createTicket',args))
  assert.throws(()=>call('createTicket',{...args,text:'other'}),/nonce_reused/)
  assert.equal(s.project(w.id).tickets.filter(t=>t.title===args.text).length,1)
  call('askChief',{text:'What needs me?',nonce:'q1'})
  assert.ok(s.project(w.id).chat[1].text.includes('waiting'))
  assert.equal(s.project('private').chat.length,0)
  assert.throws(()=>call('moveTicket',{ticket:s.project('private').tickets[0].id,revision:'1',status:'Done'}),/stale/)
  assert.throws(()=>s.handle({type:'provider',workspace:w.id,text:'hidden'}),/local_only/)
  assert.throws(()=>s.handle({type:'audit',workspace:w.id,event:'provider.request',digest:hash('input')}),/local_only/)
  s.close()
})

test('observer CAS rejects stale or duplicate enrichment without increasing its own source revision',()=>{
  const {s,w,fold,call}=fixture()
  w.disclose=true;fold()
  const get=()=>s.project().tickets.find(t=>t.surface==='a')!
  const old=get()
  const enrich=(rev:string)=>s.handle({type:'provider',workspace:w.id,enrich:true,ticket:old.id,text:'Useful summary',revision:rev})
  enrich(old.revision)
  assert.equal(get().revision,old.revision)
  assert.throws(()=>enrich(old.revision),/stale/)
  w.panes[0].title='Updated title';fold()
  assert.throws(()=>enrich(old.revision),/stale/)
  call('ticketName',{ticket:old.id,revision:get().revision,text:'Pinned title'})
  assert.throws(()=>enrich(get().revision),/stale/)
  assert.equal(get().title,'Pinned title')
  s.close()
})

test('SQLite WAL lease fences an old writer, retains tickets and never replays a dispatch with an unknown outcome',()=>{
  const dir=mkdtempSync(join(tmpdir(),'geju-store-'))
  const file=join(dir,'test.sqlite')
  const state=sample()
  const a=new Store(file,'sample','1')
  a.fold(state)
  const id=a.project().tickets[0].id
  a.db.run("INSERT INTO outbox VALUES('before','Dispatching',?)",Date.now())
  const b=new Store(file,'sample','2')
  try {
    assert.equal(b.db.one('PRAGMA journal_mode')!.journal_mode,'wal')
    assert.throws(()=>a.fold(state),/fenced/)
    assert.throws(()=>new Store(file,'sample','1'),/fenced/)
    assert.equal(b.db.one('SELECT state FROM outbox WHERE id=?','before')?.state,'OutcomeUnknown')
    b.fold(state)
    assert.ok(b.project().tickets.some(t=>t.id===id))
  } finally {a.close();b.close();rmSync(dir,{recursive:true,force:true})}
})

test('approval CAS binds action, prompt, session and workspace, even with concurrent phone/desktop clicks',async()=>{
  const {s,w,call}=fixture()
  call('delegate',{target:'b',incarnation:'2',text:'Inspect a build',nonce:'n1'})
  const a=s.project().approvals[0]
  assert.equal(s.project().tasks.length,0)
  const r={action:'resolve',workspace:w.id,type:'desktop',approval:a.id,revision:a.revision,digest:a.digest,choice:'allow'}
  assert.throws(()=>s.handle({...r,digest:'forged'}),/stale_approval/)
  assert.throws(()=>s.handle({...r,choice:'invalid'}),/unsupported_choice/)
  const attempts=await Promise.allSettled(Array.from({length:80},async(_,i)=>{
    await Promise.resolve()
    return s.handle({...r,type:i%2?'phone':'desktop'})
  }))
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1)
  assert.equal(s.project().tasks.length,1)
  assert.equal(s.project().approvals.length,0)
  s.close()
})

test('questions, revocation and timeouts invalidate pending deliveries',()=>{
  const {s,w,fold,call,tick}=fixture()
  const stage=(nonce:string)=>call('delegate',{target:'a',incarnation:'2',text:'Check status',nonce})
  stage('one')
  w.panes[0].revision='5';fold()
  assert.equal(s.project().approvals.length,0)
  stage('two')
  tick(120001)
  assert.equal(s.project().approvals.length,0)
  stage('three')
  w.cooperationId='scope-2';fold()
  assert.equal(s.project().approvals.length,0)
  w.cooperate=false;fold()
  assert.throws(()=>stage('four'),/peer_unavailable/)
  s.close()
})

test('mailbox is scoped, claim is single-use, no cross-workspace hops or cyclic waits',()=>{
  const {s,bus,task}=fixture()
  const a=task('a','b','first')
  assert.deepEqual(task('a','b','first'),a)
  assert.throws(()=>task('a','c','first'),/nonce_reused/)
  assert.throws(()=>task('a','private','second'),/peer_unavailable/)
  assert.throws(()=>bus('c','claim',{task:a.task}),/not_recipient/)
  const inbox=bus('b','inbox').items as Fields[]
  assert.equal(inbox.length,1);assert.equal(inbox[0].text,undefined)
  const got=bus('b','claim',{task:a.task})
  assert.equal(got.tainted,true)
  assert.throws(()=>bus('b','claim',{task:a.task}),/already_claimed/)
  assert.throws(()=>task('b','c','r'),/parent_required/)
  const b=task('b','c','r',a.task)
  bus('c','claim',{task:b.task})
  assert.throws(()=>task('c','a','cycle',b.task),/would_cycle/)
  bus('c','reply',{task:b.task,text:'ok'})
  bus('b','reply',{task:a.task,text:'done'})
  assert.throws(()=>bus('b','reply',{task:a.task,text:'again'}),/not_claimed/)
  assert.equal((bus('a','inbox').results as Fields[])[0].result,'done')
  assert.equal(s.project().tasks.filter(t=>t.state==='Completed').length,2)
  s.close()
})

test('root budget survives retries, task expiry and incarnation changes interrupt work',()=>{
  const {s,w,fold,bus,task,tick}=fixture()
  const root=task('a','b','r').task
  bus('b','claim',{task:root})
  for(let n=0;n<7;n++)task('b','c','child'+n,root)
  assert.throws(()=>task('b','c','child8',root),/budget_exhausted/)
  assert.equal(s.project().tasks.length,8)
  assert.ok(tick(901000))
  assert.ok(s.project().tasks.every(t=>t.state==='Expired'))
  task('a','b','new')
  w.panes[1].incarnation='3';fold()
  assert.ok(s.project().tasks.some(t=>t.state==='Interrupted'))
  assert.throws(()=>bus('b','inbox'),/stale/)
  assert.throws(()=>task('a','b','big',undefined,'x'.repeat(5000)),/invalid_text/)
  s.close()
})
test('wait graph matches exhaustive reachability on every directed graph on four vertices',()=>{
  const vertices=['a','b','c','d']
  const edges=vertices.flatMap(a=>vertices.filter(b=>b!==a).map(b=>[a,b] as [string,string]))
  for(let mask=0;mask<4096;mask++) {
    const graph=edges.filter((_,i)=>mask&(1<<i))
    const reach=vertices.map(x=>vertices.map(y=>x===y||graph.some(([a,b])=>a===x&&b===y)))
    for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)reach[i][j] ||= reach[i][k]&&reach[k][j]
    for(let a=0;a<4;a++)for(let b=0;b<4;b++)assert.equal(wouldCycle(graph,vertices[a],vertices[b]),reach[b][a])
  }
})

test('a late conversation ID keeps a resumed ticket and its manual decisions without an extra card',()=>{
  const {s,w,fold,call}=fixture()
  const from=s.project().tickets.find(t=>t.surface==='a')!
  call('ticketName',{ticket:from.id,revision:from.revision,text:'Keep this title'})
  w.panes[0]=pane('a','shell')
  fold()
  const later=pane('later')
  later.conversation=''
  w.panes.push(later)
  fold()
  assert.ok(s.project().tickets.some(t=>t.surface==='later'))
  later.conversation='thread_a'
  fold()
  const resumed=s.project().tickets.filter(t=>t.surface==='later')
  assert.equal(resumed.length,1)
  assert.equal(resumed[0].id,from.id)
  assert.equal(resumed[0].title,'Keep this title')
  s.close()
})
