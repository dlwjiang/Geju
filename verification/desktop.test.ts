import assert from 'node:assert/strict'
import test from 'node:test'
import type { Tree } from '../protocol/types.ts'
import { clamp, gap, limits, sizeTree } from '../ui/layout.ts'
import { card, shortPath, statusLabel, stripName, workspaceRoot } from '../ui/strips.ts'
import { pane, workspace } from './fake.ts'

const leaf=(key:string):Tree=>({key,tabs:[key],tab:0})
const split=(key:string,axis:'x'|'y',a:Tree,b:Tree,ratio=.5):Tree=>({key,axis,children:[a,b],ratio})

test('nested first-child constraints use the correct direction and preserve the other axis',()=>{
  const lower=split('lower','x',leaf('c'),leaf('d'))
  const left=split('left','y',leaf('a'),lower)
  const root=split('root','x',left,leaf('b'))
  const {tracks,minimum}=sizeTree(root)
  assert.deepEqual(minimum,{x:454,y:220})
  assert.deepEqual(tracks.get('left'),{min:106,end:106})
  assert.deepEqual(tracks.get('root'),{min:300,end:146})
  const range=limits(tracks.get('root'),800)
  assert.equal(clamp(0,range)*800-gap/2,300)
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
