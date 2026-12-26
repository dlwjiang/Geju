// Offline diagnostic. Run with Node 24 from the repo root. All hosts and
// workspaces are synthetic and all SQLite databases live only in memory.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cpus } from 'node:os'
import { setImmediate as tick, setTimeout as sleep } from 'node:timers/promises'
import { Controller } from '../core/src/controller.ts'
import { checkSnapshot } from '../core/src/domain.ts'
import { Mirror } from '../core/src/link.ts'
import { GejuClient } from '../core/src/relay-client.ts'
import { packBoard } from '../core/src/packing.ts'
import { Store } from '../core/src/store.ts'
import { boot, FakeHost, pane, workspace } from './fake.ts'

const size = x => Buffer.byteLength(JSON.stringify(x))
const limit = 218 * 1024
const ms = x => +x.toFixed(3)
function timings(fn) {
  for (let i = 0; i < 4; i++) fn()
  const samples = Array.from({length: 30}, () => {
    const t = performance.now()
    fn()
    return performance.now() - t
  }).sort((a,b) => a-b)
  return [ms(samples[14]), ms(samples[28])]
}

function fixture(count = 2) {
  const w = workspace(randomUUID(), Array.from({length:count}, () => pane(randomUUID())))
  const state = {epoch:'sample', seq:'0', layout:'1', workspaces:[w], current:w.id, active:w.active}
  let now = 1700000000000
  const store = new Store(':memory:',state.epoch,'1',()=>now)
  const fold = () => {
    now += 1000
    state.seq = String(Number(state.seq)+1)
    store.fold(checkSnapshot(state,state.epoch))
  }
  fold()
  return {w,store,fold,now:()=>now}
}

// Count whole-board encodes on an untimed run. Never instrument a live app.
function observe(project) {
  const encode = JSON.stringify
  let raw, passes = 0, bytes = 0
  try {
    JSON.stringify = function (obj,...args) {
      const text = encode(obj,...args)
      if (obj?.activity && obj?.memory && obj?.tickets) {
        raw ??= structuredClone(obj)
        passes++
        bytes += Buffer.byteLength(text)
      }
      return text
    }
    const board = project()
    return {board,raw,passes,bytes}
  } finally {
    JSON.stringify = encode
  }
}

// Isolate packing with the same already materialized rows. Only the branches
// reached by these fixtures are modeled. Compare the actual encoded results.
function pack(input, incremental) {
  const v = {...input, activity:[...input.activity], tickets:[...input.tickets],chat:[...input.chat],
    memory:{...input.memory,nodes:[...input.memory.nodes],recent:[...input.memory.recent]}}
  if(incremental)return packBoard(v)
  let bytes = size(v)
  for (const [rows, min] of [[v.activity,60],[v.memory.nodes,48],[v.memory.recent,4],
    [v.chat,8],[v.tickets,24],[v.activity,0],[v.memory.nodes,0],[v.chat,2],[v.tickets,4],[v.memory.recent,0]]) {
    while (bytes>limit && rows.length>min) {
      if(rows===v.activity)v.activityTruncated=true
      if(rows===v.chat)rows.shift()
      else rows.pop()
      bytes=size(v)
    }
  }
  assert.ok(bytes<=limit, 'fixture needs another trimming branch')
  return JSON.stringify(v)
}

function bench(count,leaves,lang='en',search=false,questions=0) {
  const {w,store,fold,now} = fixture(count)
  const zh = lang==='zh'
  const topic = zh ? '终端恢复后重新连接工作区并保留当前焦点与滚动位置' : 'Keep terminal focus and scroll position after restoring a workspace'
  const note = zh ? '已同步最新会话状态，正在验证恢复后的事件顺序和标签切换' : 'Checking the event order and tab selection after session recovery'
  try {
    if (leaves) {
      for (let i=0; i<Math.ceil(240/count); i++) {
        for (const [j,p] of w.panes.entries()) {
          p.title = j+' '+topic
          p.notice = i+' '+note
        }
        fold()
      }
      const tickets = store.project(w.id).tickets
      store.db.transaction(()=>{
        for (let i=0; i<leaves; i++) {
          const ticket = tickets[i%tickets.length]
          store.mem.append({workspace:w.id,kind:'note',origin:'agent',tainted:true,
            text:(i+' '+(topic+' '+note+' ').repeat(4)).slice(0,200),
            surfaces:[ticket.surface],tickets:[ticket.id],agents:[ticket.agent],now:now()+i})
        }
      })
      for (let i=0; i<questions; i++) store.handle({type:'desktop',action:'askChief',
        workspace:w.id,nonce:'q'+i,text:'Status of '+topic+'? '+i})
      if (search) store.mem.inspect(w.id,undefined,undefined,zh?'终端':'terminal')
    }
    const project = () => store.project(w.id)
    const {board,raw,passes,bytes} = observe(project)
    const expected = JSON.stringify(board)
    assert.equal(pack(raw,false),expected)
    assert.equal(pack(raw,true),expected)
    const [fold50,fold95] = timings(fold)
    const [project50,project95] = timings(project)
    const [repack] = timings(()=>pack(raw,false))
    const [incremental] = timings(()=>pack(raw,true))
    return {count,leaves,lang,search,questions,marks:board.activity.length,passes,bytes,final:size(board),
      fold50,fold95,project50,project95,repack,incremental}
  } finally { store.close() }
}

// Estimate JSON sizes for the common fields in Bridge.windowState and a
// terminal patch. This is not a WKWebView traffic measurement.
function patchModel() {
  const groups = Array.from({length:16},()=>workspace(randomUUID(),
    Array.from({length:4},()=>pane(randomUUID()))))
  const w = groups[0], p = w.panes[0]
  const state = {epoch:randomUUID(),seq:'0',layout:'1',current:w.id,active:p.id,workspaces:groups,compactBoard:true}
  let now = 1700000000000
  const store = new Store(':memory:',state.epoch,'1',()=>now)
  const desktop = ({cols,rows,foreground,input,conversation,turn,...rest}) => ({...rest,terminalTitle:rest.title})
  try {
    for (let n=1; n<=4; n++) {
      for (const group of groups) for (const agent of group.panes) {
        agent.status = n%2 ? 'running':'ready'
        agent.execution = n%2 ? 'running':'idle'
        agent.revision = String(n)
      }
      state.seq = String(n)
      now += 30000
      store.fold(checkSnapshot(state,state.epoch))
    }
    const before = store.project(w.id)
    Object.assign(p,{contextPct:65,revision:'5'})
    state.seq = '5'
    store.fold(checkSnapshot(state,state.epoch))
    const board = store.project(w.id)
    assert.deepEqual(board,before)
    const {compactBoard,...snapshot}=state
    const envelope={generation:randomUUID(),publication:'5',reviews:[],epoch:state.epoch,seq:state.seq,layout:state.layout}
    const full = size({...snapshot,...envelope,mode:'terminal',board:{},workspaces:groups.map(g=>({...g,panes:g.panes.map(desktop)}))})
    const patch = size({...envelope,base:'4',panes:[desktop(p)]})
    console.log('One telemetry-only change, modeled JSON', {full,patch,ratio:ms(full/patch)})
  } finally { store.close() }
}

async function timeline() {
  const host = new FakeHost()
  const store = new Store(':memory:',host.state.epoch,'1')
  const p = host.state.workspaces[0].panes[0]
  host.state.activityHead='0'
  const events=['running','done'].map((status,i)=>({status,at:Date.now()+i,seq:String(i+1),
    workspace:'project',surface:p.id,agent:p.agent,incarnation:p.incarnation,title:p.title,note:'',turn:'T'}))
  const link = {call:(op,args) => op==='replay'
    ? {gap:false,seq:'2',events:[{seq:'1'},{seq:'2'}]} : op==='activity' ? {events,after:'2',gap:false} : host.call(op,args)}
  const mirror = new Mirror(link,host.state.epoch,(s,rows)=>store.fold(s,rows))
  try {
    await mirror.open()
    Object.assign(p,{execution:'running',status:'running',turn:'T',revision:'4'})
    host.mutate()
    Object.assign(p,{execution:'idle',status:'done',turn:'',unread:true,attention:'1',revision:'5'})
    host.mutate()
    host.state.activityHead="2"
    await mirror.refresh()
    const marks = store.project('project').activity.filter(m=>m.surface===p.id).reverse()
    assert.deepEqual(marks.map(m=>m.status),['running','done'])
    console.log('One turn between snapshots', {seq:mirror.value.seq,gaps:mirror.gaps,
      finalUnread:mirror.value.workspaces[0].panes[0].unread,stored:marks.map(m=>m.status)})
  } finally { store.close() }
}

function coverage() {
  const host = new FakeHost()
  const state = host.state
  let now = 1700000000000
  const store = new Store(':memory:',state.epoch,'1',()=>now)
  try {
    store.fold(state)
    const count = () => ({
      retained:store.db.one("SELECT count(*) n FROM pane_activity WHERE workspace='private'").n,
      shown:store.project('private').activity.filter(m=>m.workspace==='private').length
    })
    const p = state.workspaces[0].panes[0]
    for (let i=1; i<=2100; i++) {
      host.mutate()
      now += 1000
      p.execution = i%2 ? 'running':'idle'
      p.status = i%2 ? 'running':'ready'
      p.revision = String(3+i)
      store.fold(state)
      if (i===240 || i===2100) {
        const observed=count()
        assert.deepEqual(observed,{retained:1,shown:1})
        console.log('Quiet workspace after '+i+' other changes',observed)
      }
    }
  } finally { store.close() }
}

function scope() {
  const {state} = new FakeHost()
  const store = new Store(':memory:',state.epoch,'1')
  const [a,b] = state.workspaces
  const target = b.panes[0]
  try {
    state.current = b.id
    state.active = b.active
    store.fold(state)
    store.handle({type:'desktop',workspace:b.id,action:'delegate',nonce:'proposal',
      target:target.id,incarnation:target.incarnation,text:'Check workspace B'})
    Object.assign(state,{seq:'1',current:a.id,active:a.active,memoryWorkspace:b.id,chiefScope:b.id})
    store.fold(checkSnapshot(state,state.epoch))
    const published = store.project(state.current)
    assert.equal(published.memory.workspace,b.id)
    assert.deepEqual(published.approvals.map(item=>item.workspace),[b.id])
    console.log('Chief scoped to B while A is current', {
      memoryFromB:published.memory.workspace===b.id,
      pendingInB:store.project(b.id).approvals.length,
      publishedForB:published.approvals.filter(a=>a.workspace===b.id).length})
  } finally { store.close() }
}

function mailbox() {
  const {store,w} = fixture()
  let t = Date.now()
  const [a,b] = w.panes
  const act = (p,method,args={}) => store.db.transaction(() => store.box.handle(w,
    {actor:p.id, incarnation:p.incarnation,method,args},t++))
  try {
    const {task} = act(a,'send',{surface:b.id,text:'first'})
    act(b,'claim',{task}) // response lost
    const claimed = act(b,'claim',{task,recover:true})
    assert.equal(claimed.text,'first')
    let retry
    try { retry = act(b,'claim',{task}) } catch (err) { retry = err.message }
    for (let i=0; i<12; i++) {
      const {task:other} = act(a,'send',{surface:b.id,text:'fast '+i})
      act(b,'claim',{task:other})
      act(b,'reply',{task:other,text:'fast result'})
    }
    act(b,'reply',{task,text:'slow result'})
    const {results} = act(a,'inbox')
    assert.equal(retry,'already_claimed')
    assert.equal(results[0].id,task)
    console.log('Claim and completion', {retry,hasPayload:!!claimed?.text,
      results:results.length,lastCompletionVisible:results.some(r=>r.id===task)})
  } finally { store.close() }
}

function memory() {
  const {w,store} = fixture()
  try {
    const put = (text,i) => store.handle({type:'desktop',workspace:w.id,
      action:'memoryNote',nonce:'n'+i,text})
    assert.throws(()=>put('a'.repeat(500),0),/memory_text_too_long/)
    put('a'.repeat(280),0)
    for (let i=1; i<100; i++) put('note '+i,i)
    const {revision,liveCount} = store.project(w.id).memory
    const compact = store.handle({type:'desktop',workspace:w.id,
      action:'memoryClean',revision,mode:'compact',keep:64})
    const restored = store.handle({type:'desktop',workspace:w.id,
      action:'memoryClean',revision:compact.revision,mode:'undo'})
    assert.equal(restored.leafCount,liveCount)
    console.log('Memory', {oversizedRejected:true,before:liveCount,after:compact.leafCount,restored:restored.leafCount})
  } finally { store.close() }
}

async function churn() {
  const fake = new FakeHost()
  const calls = []
  let count = 0
  const link = {async call(op,args) {
    if (op==='replay') {
      // Invalidate once while the previous refresh is outstanding.
      if (++count < 40) {
        await sleep(35)
        fake.mutate()
        calls.push(c.receive({type:'invalidate'}))
        await sleep(5)
      } else await sleep(40)
    }
    return fake.call(op,args)
  }}
  const c = new Controller(boot(),link,()=>assert.fail('controller failed'))
  try {
    await c.start()
    await tick()
    const t = performance.now()
    let settled = false
    const pending = c.call({type:'desktop',workspace:'project',action:'memoryNote',
      nonce:'once',text:'after deadline'}).then(reply=>{
      settled = true
      return {elapsed:ms(performance.now()-t),ok:reply.ok}
    })
    await sleep(1400)
    const atDeadline = {settled,committed:c.store.mem.project('project').liveCount>0}
    const result = await pending
    for(const cut of calls) await cut
    assert.ok(atDeadline.settled && atDeadline.committed && result.ok)
    console.log('Invalidation burst', {atDeadline,...result,refreshes:count})
  } finally { await c.stop() }
}

async function relay() {
  const host = new FakeHost()
  let head = 0, bytes = 0
  const link = {async call(op,args) {
    const result = await host.call(op,args)
    if (op==='screen') {
      bytes += result.binary.length
      result.cursor = String(head)
    }
    if (op==='read') result.head = String(head)
    return result
  }}
  const client = new GejuClient(link,'project',false)
  client.update(host.state)
  host.screen = ('a'.repeat(499)+'\n').repeat(200)
  try {
    await client.readScreen({surface:'a'})
    bytes = host.calls.length = 0
    for (let i=0; i<100; i++) {
      head++
      host.screen = host.screen.slice(1) + 'b'
      await client.readScreen({surface:'a'})
    }
    console.log('Legacy host, 100 one-byte cursor advances', {hostCalls:host.calls.length,screenBytes:bytes})
  } finally { await client.dispose() }
}

console.log(process.version,process.arch,cpus()[0]?.model)
patchModel()
await timeline()
coverage()
scope()
mailbox()
memory()
await relay()
await churn()
console.log('Times in ms, nearest-rank median and p95. Packing columns are isolated medians.')
console.table([bench(4,0),bench(20,1024),bench(64,4096),bench(64,4096,'en',true),
  bench(64,4096,'zh',true),bench(64,4096,'zh',true,12)])
