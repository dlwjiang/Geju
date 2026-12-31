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
test('an unavailable writer never starts a second transaction, admitted denials are audited once',t=>{
  const {s,w}=fixture()
  t.after(()=>s.close())
  const begin=s.db.transaction
  let attempts=0
  const locked=new Error('locked')
  const requests=[{type:'desktop',action:'unknown'},{type:'chief',method:'unknown',args:{}}]
  s.db.transaction=()=>{ attempts++; throw locked }
  for(const request of requests) assert.throws(()=>s.handle({workspace:w.id,...request}),err=>err===locked)
  assert.equal(attempts,2)
  s.db.transaction=begin
  for(const request of requests) assert.throws(()=>s.handle({workspace:w.id,...request}),/unsupported/)
  const rows=s.db.all("SELECT event FROM audit WHERE workspace=? AND event LIKE '%.denied' ORDER BY rowid",w.id)
  assert.deepEqual(rows.map(row=>row.event),['request.denied','chief.denied'])
})

test('request time is sampled after the writer lock and expired calls cannot commit',t=>{
  const state=sample()
  let clock=100
  const s=new Store(':memory:',state.epoch,'1',()=>clock)
  t.after(()=>s.close())
  s.fold(state)
  const begin=s.db.transaction.bind(s.db)
  s.db.transaction=task=>begin(()=>{ clock+=500; return task() })
  const note={type:'desktop',workspace:state.current,action:'memoryNote',text:'saved',nonce:'fixture'}
  s.handle(note)
  assert.equal(s.db.one('SELECT created_at FROM memory_leaves')?.created_at,600)
  assert.throws(()=>s.handle({...note,nonce:'late',text:'late'},0),/expired/)
  assert.equal(s.mem.recall(state.current,'late').total,0)
})

test('request timeouts and positional reads leave shared SQLite settings intact',t=>{
  const {s}=fixture()
  t.after(()=>s.close())
  const timeout=()=>s.db.one('PRAGMA busy_timeout')?.timeout
  assert.equal(s.db.transaction(timeout,{deadline:Date.now()+250}),1500)
  assert.equal(timeout(),1500)
  const sql='SELECT ? AS title, ? AS seq'
  assert.deepEqual(s.db.tuples(sql,'one',1),[['one',1]])
  assert.equal(s.db.one(sql,'two',2)?.title,'two')
  assert.throws(()=>s.db.tuples(sql,'extra',3,4))
  assert.equal(s.db.all(sql,'three',3)[0].seq,3)
})

test('one-page and long ticket histories match the original ordering, including ties and overrides',t=>{
  const {s,w,state,fold}=fixture()
  t.after(()=>s.close())
  const other=state.workspaces[1].id
  state.chiefScope=''
  fold()
  const reference=()=>s.db.all<{id:string;status:string}>(
    'SELECT id,coalesce(status_override,fact) AS status FROM tickets WHERE workspace=? '+
    "ORDER BY live DESC,(coalesce(status_override,fact) IN ('Done','Interrupted')),updated DESC LIMIT 128",w.id)
  const check=()=>{
    const expected=reference()
    for(const audience of ['desktop','relay'] as const) {
      const {tickets,fleet}=s.project(w.id,false,audience)
      assert.ok(tickets.every(x=>x.workspace===w.id))
      assert.deepEqual(tickets.map(x=>[x.id,x.status]),expected.map(x=>[x.id,x.status]))
      if(audience==='relay') assert.equal(fleet,undefined)
      else {
        const counts=state.workspaces.map(space=>s.db.one(
          "SELECT count(*) n FROM tickets WHERE workspace=? AND coalesce(status_override,fact) NOT IN ('Done','Interrupted')",space.id)?.n)
        assert.deepEqual(fleet?.map(x=>x.openTickets),counts)
      }
    }
  }
  for(let i=0;i<512;i++) {
    s.db.run("INSERT INTO tickets(id,workspace,surface,incarnation,agent,title,note,fact,status_override,updated,live) "+
      "VALUES(?,?,'','0','shell',?,'',?,?,?,0)",'row'+i,w.id,'Title '+i,
      i===0?'Todo':'Interrupted',i===1?'Review':null,100_000+Math.floor(i/7))
    if([122,123,124,125,511].includes(i))check()
  }
  // The oldest live ticket still ranks above recent history, even if marked done.
  s.db.run("UPDATE tickets SET status_override='Done' WHERE surface='a'")
  s.db.run("UPDATE tickets SET status_override='Live' WHERE workspace=?",other)
  check()
  assert.ok(s.project(w.id).tickets.some(x=>x.id==='row1' && x.pinned))
  s.db.run("UPDATE tickets SET status_override='Review' WHERE workspace=? AND live=0",w.id)
  check()
})

test('Chief scopes tasks, approvals and activity together without widening board or Relay access',t=>{
  const {s,w,state,fold}=fixture()
  t.after(()=>s.close())
  const other=state.workspaces[1]
  other.panes.push(pane('peer'))
  fold()
  for(const space of state.workspaces) {
    const [from,to]=space.panes
    const workspace=space.id
    s.handle({workspace,type:'agent',actor:from.id,incarnation:from.incarnation,method:'send',
      args:{surface:to.id,text:'Check',nonce:'send'}})
    s.handle({workspace,type:'desktop',action:'delegate',target:to.id,incarnation:to.incarnation,text:'Review',nonce:'stage'})
    s.handle({workspace,type:'desktop',action:'askChief',text:'Status',nonce:'ask'})
  }
  const spaces=(rows:{workspace:string}[])=>new Set(rows.map(row=>row.workspace))
  for(const chief of [other.id,'',undefined]) {
    state.chiefScope=chief
    fold()
    for(const audience of ['desktop','relay'] as const) {
      const board=s.project(w.id,false,audience)
      const details=new Set(audience==='relay' || chief===undefined?[w.id]:chief?[other.id]:[w.id,other.id])
      assert.deepEqual(spaces(board.approvals),details)
      assert.deepEqual(spaces(board.tasks),details)
      if(audience==='relay') assert.equal(board.activity,undefined)
      else assert.deepEqual(spaces(board.activity!),details)
      assert.deepEqual(spaces(board.tickets),new Set([w.id]))
      assert.deepEqual(spaces(board.chat),new Set([w.id]))
    }
  }
})

test('legacy session retirements preserve their original insertion order across workspaces',t=>{
  const {s,state,fold}=fixture()
  t.after(()=>s.close())
  const expected=state.workspaces.flatMap(w=>w.panes.map(p=>p.id))
  for(const w of state.workspaces) w.panes=[]
  fold()
  const retired=s.db.all("SELECT surface FROM pane_activity WHERE status='Interrupted' ORDER BY id")
  assert.deepEqual(retired.map(row=>row.surface),expected)
})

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

test('one cut preserves manual decisions while retiring and rebinding a different ticket',t=>{
  const {s,w,fold,call}=fixture()
  t.after(()=>s.close())
  const find=(surface:string)=>s.project(w.id).tickets.find(ticket=>ticket.surface===surface)!
  const a=find('a'), b=find('b')
  call('ticketName',{ticket:a.id,revision:a.revision,text:'Pinned by me'})
  const pinned=find('a')
  w.panes[0].contextPct=61
  w.panes[1].execution='running'
  // The outgoing surface and its replacement appear in the same snapshot.
  const old=w.panes.pop()!
  const previous=find(old.id)
  w.panes.unshift({...old,id:'replacement',incarnation:'3'})
  fold()
  assert.deepEqual(find('a'),pinned)
  assert.equal(find('b').id,b.id)
  assert.equal(find('b').status,'Live')
  assert.equal(find('replacement').id,previous.id)
  // A known but inactive binding still needs its individual lookup.
  const saved=w.panes.shift()!
  fold()
  assert.equal(find('replacement').status,'Interrupted')
  w.panes.push(saved)
  fold()
  assert.equal(find('replacement').id,previous.id)
  assert.equal(find('replacement').status,'Review')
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

test('pane_activity records transitions, deduplicates within 15s, and prunes old entries',()=>{
  const {s,w,fold,tick}=fixture()
  const initialCount=s.project().activity?.length ?? 0
  assert.ok(initialCount>=1)
  const p=w.panes[0]
  p.execution='running';p.status='running';p.notice='Running tests';fold()
  const afterRun=s.project().activity ?? []
  const runMarks=afterRun.filter(m=>m.surface==='a' && m.status==='Live')
  assert.equal(runMarks.length,1)
  // Duplicate status/note within 15s does not emit another activity row
  p.revision=String(Number(p.revision)+1);fold()
  const afterDup=(s.project().activity ?? []).filter(m=>m.surface==='a' && m.status==='Live')
  assert.equal(afterDup.length,1)
  // Transition back to Review emits a new row
  p.execution='idle';p.status='ready';p.notice='Ready';fold()
  const afterDone=(s.project().activity ?? []).filter(m=>m.surface==='a')
  assert.ok(afterDone.length>=runMarks.length+1)
  // Advance past 14-day retention and fold to trigger prune
  tick(15*24*3600*1000)
  p.execution='running';p.status='running';p.notice='Fresh run';fold()
  const pruned=(s.project().activity ?? []).filter(m=>m.surface==='a')
  assert.equal(pruned.length,1)
  assert.equal(pruned[0].note,'Fresh run')
  s.close()
})

test('memoryWorkspace snapshot override projects target workspace icicle nodes without changing current workspace',()=>{
  const {s,state,fold}=fixture()
  const priv=state.workspaces.find(x=>x.id==='private')!
  s.handle({workspace:priv.id,type:'desktop',action:'memoryNote',nonce:'p1',text:'Private architectural note 1'})
  s.handle({workspace:priv.id,type:'desktop',action:'memoryNote',nonce:'p2',text:'Private architectural note 2'})
  state.memoryWorkspace=priv.id
  fold()
  const board=s.project(undefined,false,'desktop')
  assert.ok(board.tickets.some(t=>t.workspace===state.current))
  assert.equal(board.memory?.workspace,priv.id)
  assert.ok((board.memory?.liveCount ?? 0)>=2)
  assert.ok((board.memory?.nodes?.length ?? 0)>=1)
  assert.ok(typeof board.memory?.firstAt==='number' && typeof board.memory?.lastAt==='number')
  assert.ok(typeof board.memory?.roots?.[0]?.firstAt==='number' && typeof board.memory?.roots?.[0]?.lastAt==='number')
  // Relay audience never receives another workspace via memoryWorkspace
  const relayBoard=s.project(state.current,true,'relay')
  assert.equal(relayBoard.memory?.workspace,state.current)
  assert.deepEqual(relayBoard.memory?.nodes,[])
  s.close()
})

test('privileged chief requests read/curate across workspaces even when cooperate is false and reject invalid methods',()=>{
  const {s,state,fold}=fixture()
  const priv=state.workspaces.find(x=>x.id==='private')!
  priv.cooperate=false
  fold()
  // Scoped workspace memory works when cooperate=false for an authenticated pane in its own workspace,
  // while wrong-incarnation/unknown panes fail closed and peer mailbox calls remain disabled.
  const privWake=s.handle({workspace:priv.id,type:'cli',actor:priv.panes[0].id,incarnation:priv.panes[0].incarnation,method:'memory_wake',args:{}})
  assert.equal(privWake.workspace,priv.id)
  assert.deepEqual(privWake.items,[])
  assert.throws(()=>s.handle({workspace:priv.id,type:'cli',actor:priv.panes[0].id,incarnation:'999',method:'memory_wake',args:{}}),/unknown_surface/)
  assert.throws(()=>s.handle({workspace:priv.id,type:'agent',actor:priv.panes[0].id,incarnation:priv.panes[0].incarnation,method:'peers',args:{}}),/peer_unavailable/)
  // Observe guardrail blocks cross-workspace memory_note mutations
  assert.throws(()=>s.handle({type:'chief',actor:'chief-pane',guardrail:'observe',method:'memory_note',args:{workspace:priv.id,text:'Blocked in observe mode'}}),/guardrail_observe_only/)
  // Privileged Chief note/wake/zoom/recall/fleet_memory succeed across workspaces in Manage (direct) mode
  const noted=s.handle({type:'chief',actor:'chief-pane',guardrail:'direct',method:'memory_note',args:{workspace:priv.id,text:'Cross-workspace chief directive'}})
  assert.equal(noted.ok,true)
  assert.equal(noted.workspace,priv.id)
  assert.equal(noted.tainted,true)
  const fleet=s.handle({type:'chief',actor:'chief-pane',method:'fleet_memory',args:{}})
  const spaces=fleet.workspaces as Array<{workspace:string;liveCount:number}>
  assert.equal(spaces.length,state.workspaces.length)
  assert.ok((spaces.find(x=>x.workspace===priv.id)?.liveCount ?? 0)>=1)
  const wake=s.handle({type:'chief',actor:'chief-pane',method:'memory_wake',args:{workspace:priv.id}})
  assert.equal(wake.workspace,priv.id)
  assert.ok(Array.isArray(wake.items) && wake.items.length>=1)
  const recalled=s.handle({type:'chief',actor:'chief-pane',method:'memory_recall',args:{workspace:priv.id,query:'Cross-workspace'}})
  assert.equal(recalled.workspace,priv.id)
  assert.ok(Array.isArray(recalled.items) && recalled.items.length>=1)
  const zoomed=s.handle({type:'chief',actor:'chief-pane',method:'memory_zoom',args:{workspace:priv.id,level:0,lo:0}})
  assert.equal(zoomed.workspace,priv.id)
  assert.throws(()=>s.handle({type:'chief',actor:'chief-pane',method:'delete_everything',args:{}}),/unsupported_method/)
  assert.throws(()=>s.handle({type:'chief',actor:'chief-pane',method:'memory_wake',args:{workspace:'nonexistent'}}),/unknown_workspace/)
  s.close()
})
