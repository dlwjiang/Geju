import assert from 'node:assert/strict'
import test from 'node:test'
import type { ActivityMark, Tree } from '../protocol/types.ts'
import { buildBars } from '../ui/activity.ts'
import { clamp, gap, limits, paneZone, sizeTree } from '../ui/layout.ts'
import { actionable, attentionSummary, card, paneLabel, paneSignal, quietActivity, shortPath, statusLabel, stripName, workspaceRoot } from '../ui/strips.ts'
import { pane, workspace } from './fake.ts'

const leaf=(key:string):Tree=>({key,tabs:[key],tab:0})
const split=(key:string,axis:'x'|'y',a:Tree,b:Tree,ratio=.5):Tree=>({key,axis,children:[a,b],ratio})

test('pane drops use relative edge bands, prefer the nearest edge and reject off-pane releases',()=>{
  assert.equal(paneZone(.5,.5),'center')
  assert.equal(paneZone(.25,.75),'center')
  assert.equal(paneZone(.15,.5),'left')
  assert.equal(paneZone(.93,.1),'right')
  assert.equal(paneZone(.85,.02),'top')
  assert.equal(paneZone(.03,.98),'bottom')
  for (const [x,y] of [[-.01,.5],[.1,-1],[1.001,0],[0,2],[NaN,.2],[.5,Infinity]]) {
    assert.equal(paneZone(x,y),null)
  }
})

test('edge hints measure the final tree, including the room reclaimed by removing a source pane',()=>{
  const pair={key:'pair',tabs:['a','extra'],tab:0}
  const tree=split('root','x',pair,leaf('b'))
  const move={source:'a',destination:'b',whole:false,axis:'x' as const}
  assert.deepEqual(sizeTree(tree,move).minimum,{x:442,y:106})
  assert.deepEqual(sizeTree(tree,{...move,whole:true}).minimum,{x:294,y:106})
  assert.deepEqual(sizeTree(tree,{...move,axis:'y',whole:true}).minimum,{x:146,y:214})
  assert.deepEqual(sizeTree(tree,{...move,destination:'a',axis:'y'}).minimum,{x:294,y:214})
  assert.deepEqual(sizeTree(tree,{...move,source:'b',destination:'a'}).minimum,{x:294,y:106})
  assert.deepEqual(sizeTree(tree).minimum,{x:294,y:106})
})

test('nested first-child constraints use the correct direction and preserve the other axis',()=>{
  const lower=split('lower','x',leaf('c'),leaf('d'))
  const left=split('left','y',leaf('a'),lower)
  const root=split('root','x',left,leaf('b'))
  const {tracks,minimum}=sizeTree(root)
  assert.deepEqual(minimum,{x:442,y:214})
  assert.deepEqual(tracks.get('left'),{min:106,end:106})
  assert.deepEqual(tracks.get('root'),{min:294,end:146})
  const range=limits(tracks.get('root'),800)
  assert.equal(clamp(0,range)*800-gap/2,294)
  assert.equal(800-clamp(1,range)*800-gap/2,146)
  assert.equal(clamp(.6,range),.6)
  assert.deepEqual(limits(tracks.get('root'),4096),{min:.1,max:.9})
})

test('nested splits retain every minimum at any legal drag limit',()=>{
  let n=1
  const rand=()=>((n=Math.imul(n,1664525)+1013904223)>>>0)/4294967296
  function make(depth:number,key:string):Tree {
    if (depth===0 || rand()<.25) return leaf(key)
    return split(key,rand()>.5?'x':'y',make(depth-1,key+'0'),make(depth-1,key+'1'),rand()>.5?.9:.1)
  }
  for (let i=0;i<300;i++) {
    const tree=make(5,'r')
    const {tracks,minimum}=sizeTree(tree)
    function walk(node:Tree,w:number,h:number) {
      if ('tabs' in node) {
        assert.ok(w>145.999 && h>105.999)
        return
      }
      const x=node.axis==='x',span=x?w:h
      const range=limits(tracks.get(node.key),span)
      assert.ok(range.min<=range.max+1e-8)
      const first=span*clamp(node.ratio,range)-gap/2
      const second=span-gap-first
      walk(node.children[0],x?first:w,x?h:first)
      walk(node.children[1],x?second:w,x?h:second)
    }
    walk(tree,minimum.x+Math.floor(rand()*200),minimum.y+Math.floor(rand()*200))
  }
})

test('the project subtitle needs a strict majority and shell paths stay relative',()=>{
  const a=pane('a'), b=pane('b'), shell=pane('server','shell')
  a.cwd='/Users/person/Documents/GitHub/atlas/apps/research'
  b.cwd='/Users/person/Documents/GitHub/mobile'
  shell.cwd='/Users/person/Documents/GitHub/atlas/apps/site'
  assert.equal(shortPath(a.cwd),'~/GitHub/atlas/apps/research')
  assert.equal(workspaceRoot([a,b]),'')
  assert.equal(card(workspace('w',[a,b])).agents[0].path,'atlas/apps/research')
  b.branch='other'
  const w=workspace('w',[a,b,shell])
  w.active=b.id
  const model=card(w)
  assert.equal(model.root,'~/GitHub/atlas')
  assert.equal(model.branch,'main')
  assert.equal(model.shells[0].path,'apps/site')
  assert.equal(model.agents[1].path,'~/GitHub/mobile')
})

test('strip labels use the thread title without clobbering aliases or inferring a session from display text',()=>{
  const p=pane('ref')
  p.cwd='/work/geju'
  p.terminalTitle='⠋ | Audit layout | geju'
  assert.equal(stripName(p,'/work/geju','Codex'),'Audit layout')
  p.terminalTitle='[ ! ] Action Required | Rename | geju'
  assert.equal(stripName(p,'/work/geju','Codex'),'Rename')
  p.terminalTitle='codex resume 123'
  p.title='Gemini Decisions API'
  assert.equal(stripName(p,'/work/geju','Codex'),p.title)
  p.alias='⠋ Stay | geju'
  assert.equal(stripName(p,'/work/geju','Codex'),p.alias)
  assert.equal(p.status,'ready')
  const shell=pane('b','shell')
  shell.title='project'
  assert.equal(stripName(shell,'/work/project','Shell'),'zsh')
})

test('blocked agents, workers, ready sessions and serving shells have stable priorities and ages',()=>{
  const ready=pane('a'), waiting=pane('b'), running=pane('c'), workers=pane('d')
  const plain=pane('e','shell'), server=pane('f','shell')
  waiting.status='approve'
  running.status='running'
  workers.status='swarm'
  workers.workers=4
  plain.status=server.status='serving'
  plain.ports=[49152,51373,51430]
  server.ports=[3000,5173,51430]
  const m=card(workspace('w',[ready,running,waiting,workers,plain,server]))
  assert.equal(m.blocked,1)
  assert.deepEqual(m.agents.map(row=>row.p.id),['b','d','c','a'])
  const now=ready.changedAt+60_000
  assert.deepEqual(m.agents.map(row=>statusLabel(row,now)),['approve · 1m','swarm×4 · 1m','running · 1m','ready · 1m'])
  assert.deepEqual(m.shells.map(row=>statusLabel(row,now)),[':3000 :5173','shell'])
  assert.equal(statusLabel(m.agents[3],ready.changedAt+48*3600_000),'ready · 2d')
  assert.equal(statusLabel(m.agents[3],now-1),'ready')
  assert.equal(statusLabel(m.agents[2],now-1),'running · 59s')
  assert.deepEqual(plain.ports,[49152,51373,51430])
})

test('agent activity and worker counts never create unread badges or reorder peers',()=>{
  const a=pane('a'), b=pane('b')
  a.status=b.status='swarm'
  a.workers=2
  b.workers=7
  b.attentionReason='activity'
  b.activityUnread=true
  const w=workspace('w',[a,b])
  for(const count of [7,1,10]) {
    b.workers=count
    const m=card(w)
    assert.deepEqual(m.agents.map(row=>row.p.id),['a','b'])
    assert.equal(m.unread,0)
    assert.equal(m.badge,undefined)
    assert.equal(actionable(b),false)
    assert.equal(quietActivity(b),true)
    assert.equal(paneLabel(b),count===1?'1 worker':count+' workers')
  }
  b.status='running'
  b.workers=0
  assert.equal(paneLabel(b),'Working')
  assert.equal(statusLabel(card(w).agents[1],b.changedAt+60_000),'running · 1m')
})

test('unread priority is independent of lasting input and failure status',()=>{
  const input=pane('a'), failed=pane('b'), result=pane('c'), shell=pane('d','shell')
  const panes=[input,failed,result,shell]
  for(const p of panes) p.unread=true
  input.status='approve'
  input.attentionReason='input'
  failed.outcome=failed.attentionReason='failure'
  result.attentionReason='result'
  result.activityUnread=true
  result.status='done'
  shell.attentionReason='manual'
  shell.status='done'
  assert.deepEqual(panes.map(paneLabel),['Needs input','Failed','Result ready','Unread'])
  assert.equal(quietActivity(result),false)
  for(const p of panes) {
    assert.equal(attentionSummary(panes).badge,p.attentionReason)
    p.attentionReason=''
    p.unread=false
  }
  assert.deepEqual(panes.map(paneSignal),['input','failure',undefined,undefined])
  assert.equal(quietActivity(result),true)
  const summary=attentionSummary(panes)
  assert.equal(summary.unread,0)
  assert.equal(summary.badge,undefined)
  assert.equal(summary.summary,'1 needs input · 1 failed')
  const legacy=pane('old')
  legacy.unread=true
  legacy.status='done'
  assert.equal(statusLabel(card(workspace('w',[legacy])).agents[0],legacy.changedAt+60_000),'done · 1m')
})

test('timeline distinguishes a real result, failure, input, manual unread and activity during work',()=>{
  const base={workspace:'w',surface:'a',agent:'codex',title:'Task',note:''} as const
  const marks:ActivityMark[]=[
    {...base,id:1,at:10,status:'running',attentionReason:'activity'},
    {...base,id:2,at:20,status:'approve',attentionReason:'input'},
    {...base,id:3,at:30,status:'ready',outcome:'failure'},
    {...base,id:4,at:40,status:'done',attentionReason:'manual'},
    {...base,id:5,at:50,status:'done',attentionReason:'result'},
  ]
  assert.deepEqual(buildBars(marks,{a:0,b:60}).map(bar=>bar[2]),['active','error','failure','manual','result'])
})
