import {test} from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { Mirror,ReplyDecoder,frameLimit,bootstrapped } from '../src/link.ts'
import { GejuClient, projectRelay } from '../src/relay-client.ts'
import { Controller } from '../src/controller.ts'
import { boot,FakeHost } from '../../verification/fake.ts'
import { Scheduler } from '../src/scheduler.ts'
import { checkSnapshot, clean, paneTelemetry, summary, u64 } from '../src/domain.ts'
import type { Board } from '../../protocol/types.ts'

test('short and truncated text share the same Unicode normalization and code-point budget',()=>{
  for(let code=0;code<128;code++) {
    const char=String.fromCharCode(code)
    assert.equal(clean('a'+char+'b',3),'a'+(code<32 || code===127?' ':char)+'b')
  }
  assert.equal(clean('  end  ',7),'end')
  assert.equal(clean('  cafe\u0301\n🛠  '),'café 🛠')
  assert.equal(clean('a\uD800b',3),'a\uFFFDb')
  assert.equal(clean('🧭🧭🧭',2),'🧭🧭')
  assert.equal(clean('中\u200b日',3),'中 日')
  assert.equal(clean(' x',1),'')
  assert.equal(clean('abc',0),'')
})

test('bounded binary response parser handles all splits, including newlines inside PTY output',()=>{
  const bytes=Buffer.from('a\nb\u0000😀')
  const raw=Buffer.concat([Buffer.from(JSON.stringify({ok:true,result:{byteLength:bytes.length,seq:'9007199254740993'}})+'\n'),bytes])
  for(let k=1;k<raw.length;k++) {
    const d=new ReplyDecoder()
    assert.equal(d.push(raw.subarray(0,k)),null)
    const msg=d.push(raw.subarray(k))!
    assert.equal(u64(msg.seq),9007199254740993n)
    assert.deepEqual(msg.binary,bytes)
  }
  assert.throws(()=>new ReplyDecoder().push(Buffer.alloc(frameLimit+1)),/oversized_header/)
  assert.throws(()=>new ReplyDecoder().push(Buffer.from('{"ok":true,"result":{"byteLength":131073}}\n')),/oversized_frame/)
  assert.throws(()=>new ReplyDecoder().push(Buffer.from('{"ok":false,"error":"fenced"}\n')),/fenced/)
  for(const x of [1,'-1','01','18446744073709551616'])assert.throws(()=>u64(x))
  assert.throws(()=>bootstrapped({type:'boot',...boot(),token:'bad'}),/invalid_boot/)
})
test('cross-workspace focus, duplicate IDs and malformed input state fail snapshot validation',()=>{
  const {state}=new FakeHost()
  assert.throws(()=>checkSnapshot({...state,active:'private'},'sample'),/invalid_selection/)
  assert.throws(()=>checkSnapshot({...state,workspaces:[state.workspaces[0],state.workspaces[0]]},'sample'),/duplicate_workspace/)
  state.workspaces[0].panes[0].input='-1'
  assert.throws(()=>checkSnapshot(state,'sample'),/bad_sequence/)
  state.workspaces[0].panes[0].input='1'
  state.workspaces[0].panes[0].ports=[65536]
  assert.throws(()=>checkSnapshot(state,'sample'),/bad_pane/)
})
test('event gaps and outages suspend the mirror until the next consistent cut',async()=>{
  const fake=new FakeHost()
  const rev:string[]=[]
  const mirror=new Mirror(fake,'sample',s=>rev.push(s.seq))
  await mirror.open()
  await mirror.refresh()
  fake.mutate();fake.mutate();await mirror.refresh()
  assert.equal(mirror.gaps,1)
  assert.deepEqual(rev,['0','2'])
  fake.busy=true
  await assert.rejects(mirror.refresh(),/offline/)
  assert.equal(mirror.synced,false)
  fake.busy=false;fake.mutate()
  await mirror.refresh()
  assert.equal(mirror.synced,true)
  assert.deepEqual(rev,['0','2','3'])
})

test('fake-host controller publishes current cuts, consumes requests and fails closed on dropped resync',async()=>{
  const fake=new FakeHost()
  const c=new Controller(boot(),fake,()=>assert.fail('controller failed'))
  try {
    await c.start();await tick()
    const first = fake.messages.find(m=>m.op==='project')?.body as Board
    assert.equal(first.tickets.length,4)
    assert.ok(first.tickets.every(t=>t.workspace==='project'))
    await c.receive({type:'call',id:'1',body:{type:'desktop',action:'askChief',workspace:'project',nonce:'123',text:'status'}})
    await tick()
    assert.ok(fake.messages.some(m=>m.op==='reply' && m.id==='1'))
    fake.state.workspaces[0].panes[0].questions=['Approve?'];fake.mutate()
    await c.pulse();await tick()
    const board=fake.messages.filter(m=>m.op==='project').at(-1)!.body as Board
    assert.equal(board.tickets.find(t=>t.surface==='a')!.status,'Needs You')
    assert.equal(board.chat.length,2)
    fake.state.current='private'
    fake.state.active='private'
    fake.mutate();await c.pulse();await tick()
    const next=fake.messages.filter(m=>m.op==='project').at(-1)!.body as Board
    assert.deepEqual(next.tickets.map(t=>t.workspace),['private'])
    assert.equal(next.chat.length,0)
    fake.busy=true
    const reply=await c.call({type:'desktop',action:'createTicket',text:'test',workspace:'project',nonce:'late'})
    assert.equal(reply.error,'offline')
  } finally {await c.stop()}
})
test('bounded fair admission prevents a noisy caller from starving another',async()=>{
  const scheduler=new Scheduler(), executed:string[]=[]
  const tasks=Array.from({length:12},()=>scheduler.enqueue('busy',8200,async()=>executed.push('busy')))
  tasks.push(scheduler.enqueue('small',100,async()=>executed.push('small')))
  const result=await Promise.allSettled(tasks)
  assert.equal(result.filter(item=>item.status==='rejected').length,4)
  assert.equal(executed[0],'small')
  assert.equal(executed.length,9)
})
test('Relay sees only the selected workspace, skips unchanged frames and resets on ring overflow',async()=>{
  const fake=new FakeHost(),client=new GejuClient(fake,'project',false)
  client.update(fake.state)
  assert.equal((await client.getState()).workspaces.length,1)
  await assert.rejects(client.readScreen({surface:'private'}),/not_shared/)
  const a=await client.readScreen({surface:'a'})
  const b=await client.readScreen({surface:'a'})
  assert.equal(a.hash,b.hash)
  assert.equal(a.permit,undefined)
  fake.screen='updated';fake.gap=true
  assert.equal((await client.readScreen({surface:'a'})).text,'updated')
  assert.deepEqual(client.getMetrics(),{reads:3,snapshots:2,skips:1,gaps:1})
  await assert.rejects(client.sendKey({surface:'a',key:'down',permit:'one'}),/read_only/)
  await assert.rejects(client.newWorkspace(),/local_only/)
  await assert.rejects(client.closeSurface(),/local_only/)
})
test('owner controls never force, auto-submit, reuse a permit or target another workspace',async()=>{
  const fake=new FakeHost(),client=new GejuClient(fake,'project',true)
  client.update(fake.state)
  const {permit}=await client.readScreen({surface:'a'})
  const draft={surface:'a',text:'hello',submit:false,permit}
  await assert.rejects(client.sendText({...draft,force:true}),/read_only/)
  await assert.rejects(client.sendText({...draft,submit:true}),/local_submit_required/)
  await assert.rejects(client.sendText({...draft,workspace:'private'}),/not_shared/)
  await client.sendText(draft)
  await assert.rejects(client.sendText(draft),/stale/)
  assert.equal(fake.messages.filter(m=>m.op==='text').length,1)
})
test('Relay distinguishes an unread result from workers, quiet activity and input',()=>{
  const ws=new FakeHost().state.workspaces[0]
  const p=ws.panes[0]
  p.workers=3
  p.status='swarm'
  p.attentionReason='activity'
  p.activityUnread=true
  const quiet=projectRelay(ws)
  assert.equal(quiet.workspaces[0].status,'working')
  assert.equal(quiet.workspaces[0].unreadCount,0)
  assert.equal(quiet.workspaces[0].justFinished,false)
  assert.deepEqual(quiet.notifications,[])

  p.unread=true
  p.attentionReason='result'
  const result=projectRelay(ws)
  assert.equal(result.workspaces[0].status,'working')
  assert.equal(result.workspaces[0].justFinished,true)
  assert.equal(result.workspaces[0].unreadCount,1)
  assert.equal(result.notifications[0].body,'Reply ready')

  p.workers=0
  p.status='approve'
  p.attentionReason='input'
  p.questions=['Continue?']
  const input=projectRelay(ws)
  assert.equal(input.workspaces[0].justFinished,false)
  assert.equal(input.workspaces[0].status,'needs_input')
  assert.equal(input.workspaces[0].unreadCount,1)
  assert.equal(input.notifications[0].body,'Continue?')
})
test('telemetry validation, Relay projection and Chief context warnings preserve bounds and revisions',()=>{
  const {state}=new FakeHost()
  const p=state.workspaces[0].panes[0]
  p.model='🧭'.repeat(48)
  p.effort='xhigh'
  p.mode='auto'
  p.contextPct=84
  p.quotaPct=12
  assert.ok(checkSnapshot(state,'sample'))

  assert.throws(()=>checkSnapshot({...state,workspaces:[{...state.workspaces[0],
    panes:[{...p,contextPct:101},...state.workspaces[0].panes.slice(1)]}]},'sample'),/bad_pane/)
  assert.throws(()=>checkSnapshot({...state,workspaces:[{...state.workspaces[0],
    panes:[{...p,contextPct:42.5},...state.workspaces[0].panes.slice(1)]}]},'sample'),/bad_pane/)
  assert.throws(()=>checkSnapshot({...state,workspaces:[{...state.workspaces[0],
    panes:[{...p,quotaPct:-1},...state.workspaces[0].panes.slice(1)]}]},'sample'),/bad_pane/)
  assert.throws(()=>checkSnapshot({...state,workspaces:[{...state.workspaces[0],
    panes:[{...p,model:'x'.repeat(129)},...state.workspaces[0].panes.slice(1)]}]},'sample'),/bad_pane/)

  p.model='Gemini Neon'
  assert.equal(paneTelemetry(p),'Gemini Neon (xhigh) · auto · 84% · 12% quota')
  const r1=projectRelay(state.workspaces[0])
  assert.equal(r1.workspaces[0].surfaces[0].telemetry,'Gemini Neon (xhigh) · auto · 84% · 12% quota')
  assert.deepEqual(r1.workspaces[0].sidebar.statuses,[{key:'telemetry',value:'Gemini Neon (xhigh) · auto · 84% · 12% quota'}])
  p.contextPct=88
  const r2=projectRelay(state.workspaces[0])
  assert.notEqual(r1.revision,r2.revision)

  const chiefReply=summary(state.workspaces[0],'how is context and quota usage?',0,0)
  assert.match(chiefReply,/Gemini Neon \(xhigh\) · auto · 88% · 12% quota/)
  assert.match(chiefReply,/\/compact/)
})
