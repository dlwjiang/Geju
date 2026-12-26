import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActivityMark, BriefingState, Snapshot } from '../protocol/types.ts'
import { pane, workspace } from './fake.ts'
import { Store } from '../core/src/store.ts'
import { LEAF_LIMIT, SUMMARY_LIMIT } from '../core/src/memory.ts'
import { MEMORY_TEXT_LIMIT, memoryLength, MemoryDraftStore, pending } from '../ui/memory-drafts.ts'
import { buildBars, groupActivity, historyWindow, mergeActivity, readyForScope, recentActivity } from '../ui/activity.ts'
import { briefingSources, briefingTarget } from '../ui/briefing.ts'

test('Codex briefings follow the selected workspace and never expose an earlier scope', () => {
  const current=workspace('a',[pane('a1')]), selected=workspace('b',[pane('b1')])
  const s={current:'a',workspaces:[current,selected]}
  const state:BriefingState={workspace:'a',enabled:false,busy:false,count:0}
  assert.equal(briefingTarget(s,''),undefined)
  assert.equal(briefingTarget({...s,briefing:state},'')?.w,current)
  assert.equal(briefingTarget({...s,briefing:state},'b'),undefined)
  const enabled={...state,workspace:'b',enabled:true}
  assert.equal(briefingTarget({...s,briefing:enabled},''),undefined)
  assert.equal(briefingTarget({...s,briefing:enabled},'b')?.w,selected)
  assert.equal(briefingTarget({...s,briefing:enabled,workspaces:[current]},'b'),undefined)
})

test('briefing references only resolve to native sources in the same live pane incarnation', () => {
  const p=pane('worker')
  const w=workspace('project',[p])
  const source={id:'ref1',surface:p.id,incarnation:p.incarnation,title:'Original'}
  const report={at:1,headline:'Summary',items:[],sources:[source]}
  const sources=briefingSources(w,report)
  assert.equal(sources.get('ref1')?.pane,p)
  assert.equal(sources.get(p.id),undefined)
  assert.equal(briefingSources(workspace('other',[pane('other')]),report).get('ref1')?.pane,undefined)
  p.incarnation='3'
  const stale=briefingSources(w,report).get('ref1')
  assert.equal(stale?.pane,undefined)
  assert.equal(stale?.memory,false)
  assert.equal(stale?.title,'Original')
})

test('only the pair of empty native identities marks a briefing citation as memory',()=>{
  const w=workspace('w',[pane('worker')])
  const memory={id:'wake',surface:'',incarnation:'',title:'Memory · decisions'}
  const refs=briefingSources(w,{at:1,headline:'Summary',items:[],sources:[
    memory,{...memory,id:'partial',surface:'worker'},{...memory,id:'missing',incarnation:'2'}
  ]})
  assert.equal(refs.get('wake')?.memory,true)
  assert.equal(refs.get('wake')?.pane,undefined)
  assert.equal(refs.get('partial')?.memory,false)
  assert.equal(refs.get('missing')?.memory,false)
})

test('scope and receipt identities keep the latest draft through a switch, retry or late reply', () => {
  const drafts = new MemoryDraftStore()
  let n=0
  const nonce = () => String(++n)
  drafts.note('a','Private to A')
  assert.equal(drafts.read('b').note.text,'')
  const sent = drafts.begin('a','memoryNote',nonce)!
  assert.ok(pending(drafts.read('a').note))
  assert.equal(drafts.begin('a','memoryNote',nonce),undefined)
  drafts.note('b','Private to B')
  const b = drafts.begin('b','memoryNote',nonce)!
  const receipt = { workspace:'a', action:'memoryNote' as const, nonce:sent.nonce, ok:true }
  drafts.receipt({ ...receipt, workspace:'b' })
  drafts.receipt({ ...receipt, action:'memoryEdit' })
  assert.equal(drafts.read('a').note.text,'Private to A')
  assert.equal(drafts.read('b').note.text,'Private to B')
  drafts.receipt({ ...receipt, ok:false })
  assert.equal(drafts.read('a').note.error,'outcome_unknown')
  assert.deepEqual(drafts.begin('a','memoryNote',nonce),sent)
  drafts.receipt(receipt)
  assert.equal(drafts.read('a').note.text,'')
  drafts.note('b','Newer text')
  drafts.receipt({ ...receipt, workspace:'b', nonce:b.nonce })
  assert.equal(drafts.read('b').note.text,'Newer text')
  drafts.edit('a',{ key:'node:1:0', level:1, lo:0, revision:'3', text:'New summary' })
  const edit = drafts.begin('a','memoryEdit',nonce)!
  assert.deepEqual(edit,{ level:'1',lo:'0',revision:'3',nonce:'3',text:'New summary' })
  drafts.receipt({ ...receipt, action:'memoryEdit', nonce:edit.nonce, ok:false, error:'stale' })
  assert.equal(drafts.read('a').edit?.text,'New summary')
  assert.equal(drafts.read('a').edit?.error,'stale')
  drafts.edit('a',{ key:'leaf:7', seq:7, revision:'4', text:'Different entry' })
  drafts.receipt({ ...receipt, action:'memoryEdit', nonce:edit.nonce })
  assert.equal(drafts.read('a').edit?.text,'Different entry')
})

test('editor and persisted notes count NFC code points, reject oversized writes and replay an acknowledged edit once', t => {
  assert.equal(MEMORY_TEXT_LIMIT, LEAF_LIMIT)
  assert.equal(MEMORY_TEXT_LIMIT, SUMMARY_LIMIT)
  assert.equal(memoryLength('e\u0301😀'),2)
  const drafts = new MemoryDraftStore()
  const oversized = 'x'.repeat(500)
  drafts.note('a',oversized)
  assert.equal(drafts.begin('a','memoryNote',() => 'nonce'),undefined)
  assert.equal(drafts.read('a').note.text,oversized)
  const s = new Store(':memory:', 'e','1')
  t.after(() => s.close())
  const w = workspace('w',[pane('p')])
  s.fold({ epoch:'e', active:'p', current:'w', seq:'1', layout:'1', workspaces:[w] })
  const save = (action:string, fields:Record<string,unknown>) => s.handle({ workspace:w.id, type:'desktop', action, ...fields })
  assert.throws(() => save('memoryNote',{ text:oversized, nonce:'too-long' }), /memory_text_too_long/)
  assert.equal(s.mem.project(w.id).leafCount,0)
  const text = '😀'.repeat(280)
  const first = save('memoryNote',{ text, nonce:'first' })
  save('memoryNote',{ text:'second', nonce:'second' })
  assert.equal(s.mem.project(w.id).recent[1].text,text)
  const node = s.mem.project(w.id).roots[0]
  const leaf = { seq:'0', revision:first.revision, nonce:'edit' }
  assert.throws(() => save('memoryEdit',{ ...leaf, text:oversized }), /memory_text_too_long/)
  assert.throws(() => save('memoryEdit',{ level:'1', lo:'0', revision:node.revision, text:oversized }), /memory_text_too_long/)
  assert.equal(s.mem.project(w.id).recent[1].text,text)
  const edit = { ...leaf, text:'replaced' }
  const result = save('memoryEdit',edit)
  const revision = s.mem.project(w.id).revision
  assert.deepEqual(save('memoryEdit',edit),result)
  assert.equal(s.mem.project(w.id).revision,revision)
  assert.throws(() => save('memoryEdit',{ ...edit, seq:'1' }),/nonce_reused/)
})

test('memory projections reuse unchanged searches and invalidate on scope, cursor, revision, redaction and compaction', t => {
  const s = new Store(':memory:', 'e','1')
  t.after(() => s.close())
  const m = s.mem
  const leaf = m.note('a','human','first secret',100)
  m.note('a','human','other',101)
  m.inspect('a',undefined,undefined,'secret')
  const start = m.project('a')
  assert.equal(start.matches?.total,1)
  assert.equal(m.project('a','relay').matches,null)
  assert.equal(m.project('b').leafCount,0)
  assert.equal(m.project('a'),start)
  m.inspect('a',undefined,undefined,'first')
  assert.equal(m.project('a').matches?.query,'first')
  m.editLeaf('a',0,leaf.revision,'first amended',102)
  const changed = m.project('a')
  assert.equal(changed.matches?.items[0].text,'first amended')
  m.redactLeaf('a',0,changed.matches!.items[0].revision,103)
  const removed = m.project('a')
  assert.equal(removed.matches?.total,0)
  assert.ok(!JSON.stringify(removed).includes('amended'))
  m.clean('a','compact',undefined,removed.revision,104)
  const compact = m.project('a')
  assert.equal(compact.matches,null)
  assert.equal(compact.leafCount,1)
  m.clean('a','clear',undefined,compact.revision,105)
  assert.equal(m.project('a').liveCount,0)
})

const mark = (id:number, status:ActivityMark['status'], at:number):ActivityMark => ({
  id,status,at,workspace:'w',surface:'p',agent:'codex',title:'Task',note:'',incarnation:'2',epoch:'e'
})

test('briefing and history keep legacy and native activity distinct even inside the same 15 s bucket', t => {
  const s = new Store(':memory:', 'e','1', () => tick)
  t.after(() => s.close())
  let tick=100_000
  const p=pane('p')
  const w=workspace('w',[p])
  const data:Snapshot={epoch:'e',seq:'1',workspaces:[w],current:'w',active:'p',layout:'1'}
  for (const [i,status] of (['running','approve','ready'] as const).entries()) {
    tick+=10
    p.status=status
    p.execution=status==='running'?'running':status==='approve'?'waiting':'idle'
    p.questions=status==='approve'?['Continue?']:[]
    data.seq=String(i+1)
    s.fold(data)
  }
  const { lanes, points } = groupActivity([w],s.project('w').activity!,'e').get('w')!
  assert.deepEqual(points.map(pt => pt.status),['Live','Needs You','Review'])
  assert.deepEqual(buildBars(points,{ a:tick-50,b:tick }).map(b => b[2]),['active','error','normal'])
  assert.equal(lanes.find(lane => lane.pane)?.points.length,0)
  const native = [mark(1,'running',1),mark(2,'approve',3_600_001),mark(3,'ready',3_603_001)]
  const bars = buildBars(native,{ a:1000,b:3_604_001 })
  assert.deepEqual(bars.map(b => b[2]),['active','error','normal'])
  assert.equal(bars[0][0],0)
  assert.ok(bars[0][1]>995)
  assert.equal(historyWindow(10,600_010).b,600_010)
})

test('activity pages deduplicate by id, preserve closed lanes, search newest ties first and never cross scopes', () => {
  const w = workspace('w',[pane('p')])
  const now = Array.from({length:30},(_,i)=>mark(i+1,'running',1000))
  const earlier = [mark(1,'running',1000),{ ...mark(31,'ready',900), incarnation:'1' },
    { ...mark(32,'Interrupted',901),surface:'closed' },{ ...mark(33,'done',902),workspace:'other' }]
  const merged = mergeActivity(now,earlier)
  const { lanes,points } = groupActivity([w],merged,'e').get('w')!
  const afterRestart=groupActivity([w],merged,'new-host').get('w')!
  assert.equal(afterRestart.lanes.find(lane => lane.pane)?.points.length,0)
  assert.equal(afterRestart.points.length,32)
  assert.equal(points.length,32)
  assert.equal(lanes.length,3)
  assert.equal(lanes.filter(lane => lane.pane).length,1)
  assert.equal(lanes.find(lane => lane.pane)?.points.length,30)
  assert.deepEqual(recentActivity(points,24).map(pt=>pt.id), Array.from({length:24},(_,i)=>30-i))
})

test('compact and stale boards stay hidden during scope switches, history paging survives tied timestamps', t => {
  const now = 200_000
  const store = new Store(':memory:','e','1',() => now)
  t.after(() => store.close())
  const a = workspace('a',[pane('other')]), w = workspace('w',[pane('p')])
  const initial:Snapshot = {
    epoch:'e',seq:'1',layout:'1',active:a.active,current:a.id,compactBoard:true,activityHead:'251',workspaces:[a,w]
  }
  store.fold(initial,Array.from({ length:251 },(_,i) => {
    const { id, ...row } = mark(i+1,'running',now)
    return { ...row,seq:String(id), ...(i===250 ? { workspace:'a',surface:'other' } : {}) }
  }))
  assert.equal(readyForScope({},''),false)
  assert.equal(readyForScope(store.project('a'),''),false)
  const scoped = { ...initial,seq:'2',compactBoard:false,chiefScope:'w',memoryWorkspace:'w' }
  store.fold(scoped)
  const board = store.project('a')
  assert.equal(readyForScope(board,'w'),true)
  assert.equal(readyForScope(board,''),false)
  assert.equal(board.memory.workspace,'w')
  assert.equal(board.activityTruncated,true)
  const before = board.activity!.at(-1)!
  const request={ type:'desktop',action:'activityPage',workspace:'w',beforeID:String(before.id), beforeAt:String(before.at) }
  const more = store.handle(request)
  const merged = mergeActivity(board.activity!,more.activity as ActivityMark[])
  assert.equal(merged.length,250)
  assert.ok(merged.every(pt => pt.workspace==='w'))
  assert.equal(more.more,false)
  store.fold({ ...scoped,seq:'3',chiefScope:'',memoryWorkspace:'a' })
  assert.throws(() => store.handle(request),/stale/)
  assert.equal(readyForScope(store.project('a'),''),true)
  assert.equal(readyForScope(store.project('a',false,'relay'),''),false)
})
