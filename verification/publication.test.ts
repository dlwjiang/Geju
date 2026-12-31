import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {DesktopSnapshot} from '../protocol/types.ts'
import {applyPanePatch, type PanePatch} from '../ui/publication.ts'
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
  assert.equal(result.workspaces[1].panes,prev.workspaces[1].panes)
  assert.equal(result.workspaces[0].tree,prev.workspaces[0].tree)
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

test('malformed counter or partial packet requests a new snapshot without disabling future patches',()=>{
  const prev={...sample(),mode:'terminal',generation:'document',publication:'9007199254740992'} as unknown as DesktopSnapshot
  const p=prev.workspaces[0].panes[0]
  const good={generation:prev.generation,epoch:prev.epoch,layout:prev.layout,seq:'18446744073709551615',
    base:prev.publication!,publication:'9007199254740993',panes:[{...p,contextPct:42}],reviews:[]}
  for(const n of ['','-1',' 1','01','1e3','0x10','18446744073709551616',null,2]) {
    for(const bad of [{seq:n},{publication:n},{panes:[p,{...prev.workspaces[1].panes[0],incarnation:n}]}]) {
      assert.equal(applyPanePatch(prev,{...good,...bad} as PanePatch),undefined)
    }
  }
  for(const bad of [{panes:null},{panes:[null]},{reviews:{}},{reviews:[null]},{reviews:[{target:p.id}]}])
    assert.equal(applyPanePatch(prev,{...good,...bad} as unknown as PanePatch),undefined)
  for(const field of [{questions:undefined},{questions:[{}]},{ports:null},{title:5},{model:42},{cwd:null}]) {
    const panes=[p,{...prev.workspaces[1].panes[0],...field}]
    assert.equal(applyPanePatch(prev,{...good,panes} as unknown as PanePatch),undefined)
  }
  const review={target:p.id,review:'r',title:'Review',digest:'d',incarnation:p.incarnation,revision:'1'}
  assert.deepEqual(applyPanePatch(prev,{...good,reviews:[review]})?.reviews,[review])
  assert.equal(applyPanePatch(prev,good)?.workspaces[0].panes[0].contextPct,42)
  assert.equal(p.contextPct,undefined)
})

test('turn marks and visible rows must fit a single terminal row space',()=>{
  const prev={...sample(),mode:'terminal',generation:'document',publication:'4'} as unknown as DesktopSnapshot
  const pane=prev.workspaces[0].panes[0]
  const viewport={offset:180,total:200,length:20,revision:'18446744073709551615'}
  const turn={i:1,p:'request',row:123,at:1,tools:0,run:false}
  const packet=(view=viewport,row=turn.row)=>({
    generation:prev.generation,epoch:prev.epoch,layout:prev.layout,seq:prev.seq,base:'4',publication:'5',
    panes:[{...pane,viewport:view,turns:[{...turn,row}]}],reviews:[]
  })
  assert.ok(applyPanePatch(prev,packet()))
  for(const bad of [{offset:181},{offset:-1},{length:0},{total:NaN},{revision:'bad'}])
    assert.equal(applyPanePatch(prev,packet({...viewport,...bad})),undefined)
  for(const row of [-1,0.5,200]) assert.equal(applyPanePatch(prev,packet(viewport,row)),undefined)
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
