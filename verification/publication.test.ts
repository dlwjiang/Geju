import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {DesktopSnapshot} from '../protocol/types.ts'
import {applyPanePatch} from '../ui/publication.ts'
import { MemoryDraftStore, pending, type MemoryDrafts } from '../ui/memory-drafts.ts'
import {sample} from './fake.ts'

test('pane publication preserves unchanged references and rejects stale or missing bases',()=>{
  const prev={...sample(),mode:'terminal',generation:'document',publication:'4'} as unknown as DesktopSnapshot
  const first=prev.workspaces[0].panes[0]
  const next={...first,contextPct:65}
  const patch={generation:prev.generation,epoch:prev.epoch,layout:prev.layout,seq:'1',
    base:'4',publication:'5',panes:[next],reviews:[]}
  const result=applyPanePatch(prev,patch)!
  assert.equal(result.workspaces[1],prev.workspaces[1])
  assert.equal(result.workspaces[0].panes[1],prev.workspaces[0].panes[1])
  assert.equal(result.workspaces[0].panes[0],next)
  assert.equal(first.contextPct,undefined)
  assert.equal(applyPanePatch(result,patch),undefined)
  for(const invalid of [{base:'1'},{publication:'6'},{generation:'old'},{epoch:'other'},{layout:'0'},
    {panes:[next,next]},{panes:[{...next,incarnation:'1'}]},{panes:[{...next,id:'disposed'}]}]){
    assert.equal(applyPanePatch(prev,{...patch,...invalid}),undefined)
  }
  assert.equal(applyPanePatch(undefined,patch),undefined)
})

test('WebKit reload recovers drafts without replay, preserves retry identity and isolates stale receipts',()=>{
  const saved:Record<string,MemoryDrafts>={}
  let writes=0
  const mirror=(id:string,draft:MemoryDrafts)=>{ saved[id]=draft; writes++ }
  const original=new MemoryDraftStore(mirror)
  original.note('a',' draft ')
  original.edit('a',{key:'leaf',revision:'9',seq:7,text:'edit'})
  original.note('b','other')
  const note=original.begin('a','memoryNote',()=> 'nonce')!
  original.begin('a','memoryEdit',()=> 'edit')!
  assert.deepEqual(saved.a.note,{text:' draft ',nonce:'nonce'})
  const restored=new MemoryDraftStore(mirror)
  const before=writes
  restored.restore(saved)
  assert.equal(writes,before)
  assert.equal(restored.read('a').note.error,'outcome_unknown')
  assert.equal(pending(restored.read('a').edit!),false)
  assert.equal(restored.read('a').edit?.seq,7)
  assert.deepEqual(restored.begin('a','memoryNote',()=> 'new'),note)
  restored.receipt({workspace:'a',action:'memoryNote',nonce:'nonce',ok:true})
  assert.deepEqual(saved.a.note,{text:''})
  restored.edit('a',{...restored.read('a').edit!,text:'newer'})
  restored.receipt({workspace:'a',action:'memoryEdit',nonce:'edit',ok:true})
  assert.equal(saved.a.edit?.text,'newer')
  assert.equal(saved.b.note.text,'other')
  restored.edit('a')
  assert.deepEqual(saved.a,{note:{text:''}})
})
