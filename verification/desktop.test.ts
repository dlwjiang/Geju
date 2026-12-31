import assert from 'node:assert/strict'
import test from 'node:test'
import type { ActivityMark, Tree } from '../protocol/types.ts'
import { buildBars } from '../ui/activity.ts'
import { badgeDigits, badgeWidth } from '../ui/badge-digits.ts'
import { configIssue, notificationMode, summaryStatus } from '../ui/settings.ts'
import { clamp, computeSlotTops, gap, limits, paneZone, peerShift, resolveTargetSlot, rubberBand, sizeTree } from '../ui/layout.ts'
import { actionable, agentIsWorking, attentionSummary, card, paneHeaderSummary, paneHeaderTitle, paneLabel, paneSignal, paneSummary, quietActivity, serverPorts, shortPath, statusLabel, stripName, workspaceRoot } from '../ui/strips.ts'
import { pane, workspace } from './fake.ts'

const leaf=(key:string):Tree=>({key,tabs:[key],tab:0})
const split=(key:string,axis:'x'|'y',a:Tree,b:Tree,ratio=.5):Tree=>({key,axis,children:[a,b],ratio})

test('inline workspace counts have stable widths, complete numerals and distinct 6 and 9',()=>{
  for(const count of [1,7,8,9,10,11,12,99,100,234,567,890,999]){
    const glyphs=badgeDigits(count)
    assert.equal(badgeWidth(count),count<10?15:count<100?22:29)
    assert.equal(glyphs.length,String(count).length)
    assert.ok(glyphs.every(g=>g.d.startsWith('M') && !g.transform.includes('NaN')))
  }
  assert.notDeepEqual(badgeDigits(6),badgeDigits(9))
})

test('summary status follows the available target and never attributes a stale result to a different CLI',()=>{
  const last={provider:'auto' as const,model:'',available:['codex','agy'],activeProvider:'codex',activeModel:'previous'}
  assert.deepEqual(summaryStatus(last),{target:'codex',label:'Last run · Codex · previous',tone:'on'})
  assert.equal(summaryStatus({...last,provider:'agy',available:['codex']}).label,'Antigravity unavailable · Text only')
  assert.equal(summaryStatus({...last,provider:'codex',available:[]}).tone,'warn')
  assert.equal(summaryStatus({...last,available:[]}).label,'No CLI found · Text only')
  assert.equal(summaryStatus({...last,target:'agy',failure:'login'}).label,'Antigravity · No result yet')
  assert.equal(summaryStatus({...last,disabled:true}).target,'')
  assert.equal(summaryStatus({...last,provider:'off'}).label,'Text only')
  for(const failure of ['login','limit','unsupported','timeout','protocol','unavailable','failed'] as const){
    const state=summaryStatus({...last,failure})
    assert.equal(state.tone,'warn')
    assert.match(state.label,/Text fallback/)
    assert.doesNotMatch(state.label,/previous/)
  }
})

test('notification choice survives system denial and config issues block file edits only when necessary',()=>{
  for(const sound of [false,true]){
    assert.equal(notificationMode({enabled:false,sound,permission:'authorized'}),'off')
    assert.equal(notificationMode({enabled:true,sound,permission:'denied'}),sound?'sound':'silent')
  }
  const cfg={path:'config.json',exists:true,ghosttyTheme:false,scrollbackRestore:true,claudeTeamsSplits:false,shortcuts:[]}
  assert.match(configIssue({...cfg,state:'changed'}),/outside Geju/)
  assert.match(configIssue({...cfg,state:'invalid'}),/can’t read/)
  assert.equal(configIssue({...cfg,state:'missing',exists:false}),'')
  assert.equal(configIssue({...cfg,state:'loaded'}),'')
})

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

test('workspace reorder slot math preserves exact gaps across variable card heights with monotonic target switching',()=>{
  const cardGap = 8
  const items = [
    { top: 0, height: 100 },
    { top: 108, height: 60 },
    { top: 176, height: 140 },
  ]
  // Dragging tall card 0 across shorter card 1 and taller card 2.
  const from0 = computeSlotTops(items, 0)
  assert.deepEqual(from0, [0, 68, 216])
  assert.equal(resolveTargetSlot(from0, 33), 0)
  assert.equal(resolveTargetSlot(from0, 34), 1)
  assert.equal(resolveTargetSlot(from0, 141), 1)
  assert.equal(resolveTargetSlot(from0, 142), 2)
  assert.equal(peerShift(1, 0, 2, items[0].height + cardGap), -108)
  assert.equal(peerShift(2, 0, 2, items[0].height + cardGap), -108)

  // Dragging short card 1 up to 0 or down to 2 preserves exact 8px gaps in both directions.
  const from1 = computeSlotTops(items, 1)
  assert.deepEqual(from1, [0, 108, 256])
  assert.equal(peerShift(0, 1, 0, items[1].height + cardGap), 68)
  assert.equal(peerShift(2, 1, 0, items[1].height + cardGap), 0)
  assert.equal(peerShift(2, 1, 2, items[1].height + cardGap), -68)

  // Dragging bottom card 2 up to top.
  const from2 = computeSlotTops(items, 2)
  assert.deepEqual(from2, [0, 108, 176])
  assert.equal(resolveTargetSlot(from2, 53), 0)
  assert.equal(resolveTargetSlot(from2, 54), 1)

  // Rubber-band clamping is 1:1 inside bounds and smoothly damped outside.
  assert.equal(rubberBand(40, 0, 100), 40)
  assert.ok(rubberBand(-50, 0, 100) < 0 && rubberBand(-50, 0, 100) >= -26)
  assert.ok(rubberBand(300, 0, 100) > 100 && rubberBand(300, 0, 100) <= 126)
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

test('paneSummary surfaces recent agent activity alongside custom aliases without duplicating the title or boilerplate',()=>{
  const p=pane('pearl')
  p.cwd='/work/yubai'
  p.alias='Pearl'
  p.title='Pearl'
  p.terminalTitle='⠋ | W5 Candlelit Belly optical layers | yubai'
  assert.equal(paneSummary(p,'Pearl'),'W5 Candlelit Belly optical layers')
  // sessionTitle takes precedence over terminalTitle when distinct from displayTitle
  p.sessionTitle='Upgrade FutureIcon optical layers'
  assert.equal(paneSummary(p,'Pearl'),'Upgrade FutureIcon optical layers')
  // notice takes precedence over sessionTitle unless boilerplate
  p.notice='Needs your input'
  assert.equal(paneSummary(p,'Pearl'),'Upgrade FutureIcon optical layers')
  p.notice='Edited Icons.tsx & yubai.css'
  assert.equal(paneSummary(p,'Pearl'),'Edited Icons.tsx & yubai.css')
  // specific question takes highest precedence, generic prompt placeholder is ignored
  p.questions=['Needs your input']
  assert.equal(paneSummary(p,'Pearl'),'Edited Icons.tsx & yubai.css')
  p.questions=['Approve git push to main?']
  assert.equal(paneSummary(p,'Pearl'),'Approve git push to main?')
  // suppresses summary when it duplicates the visible display title
  const same=pane('same')
  same.cwd='/work/geju'
  same.sessionTitle='Audit layout'
  same.terminalTitle='⠋ | Audit layout | geju'
  assert.equal(paneSummary(same,'Audit layout'),'')
  // shells never show an agent summary
  const shell=pane('sh','shell')
  shell.notice='Edited file'
  assert.equal(paneSummary(shell,'zsh'),'')
})

test('paneHeaderTitle and paneHeaderSummary show one live line by default and split only on manual rename',()=>{
  const p=pane('ag')
  p.cwd='/work/yubai'
  p.title='Investigate phantom moved to today toasts'
  p.sessionTitle='Investigate phantom moved to today toasts'
  p.latestSummary='Good catch — inspecting live DOM transitions'
  // Default (no manual rename): single up-to-date primary line, no grey summary
  assert.equal(paneHeaderTitle(p,'Antigravity'),'Good catch — inspecting live DOM transitions')
  assert.equal(paneHeaderSummary(p,true),'')
  // Active question takes priority on the single line
  p.questions=['Approve git push to main?']
  assert.equal(paneHeaderTitle(p,'Antigravity'),'Approve git push to main?')
  assert.equal(paneHeaderSummary(p,true),'')
  // Manual rename: custom alias becomes primary line and live description moves to grey summary
  p.alias='Collapse Debug'
  assert.equal(paneHeaderTitle(p,'Antigravity'),'Collapse Debug')
  assert.equal(paneHeaderSummary(p,true),'Approve git push to main?')
  // Multi-tab groups omit the trailing grey summary
  assert.equal(paneHeaderSummary(p,false),'')
  // Falls back cleanly to title/agent when no live description exists yet
  const fresh=pane('fresh')
  fresh.title='Initial task'
  assert.equal(paneHeaderTitle(fresh,'Antigravity'),'Initial task')
  assert.equal(paneHeaderSummary(fresh,true),'')
  // Shells keep their own title with no summary
  const sh=pane('sh','shell')
  sh.title='zsh'
  sh.alias='Dev Server'
  assert.equal(paneHeaderTitle(sh,'Shell'),'Dev Server')
  assert.equal(paneHeaderSummary(sh,true),'')
})

test('server flags and workspace rows share the shell port filter without changing raw ports',()=>{
  const shell=pane('weather','shell')
  shell.status='serving'
  shell.ports=[3000,5173,49151,49152,65535]
  assert.deepEqual(serverPorts(shell),[3000,5173,49151])
  assert.deepEqual(card(workspace('w',[shell])).shells[0].ports,serverPorts(shell))
  assert.deepEqual(shell.ports,[3000,5173,49151,49152,65535])
  assert.deepEqual(serverPorts({...shell,agent:'codex'}),[])
  assert.deepEqual(serverPorts({...shell,ports:[49152]}),[])
  assert.deepEqual(serverPorts({...shell,ports:[]}),[])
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
  assert.deepEqual(m.agents.map(row=>statusLabel(row,now)),['approve · 1m','swarm×4 · 1m','running · 1m','ready'])
  assert.deepEqual(m.shells.map(row=>statusLabel(row,now)),[':3000 :5173','shell'])
  assert.equal(statusLabel(m.agents[3],ready.changedAt+48*3600_000),'ready')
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
  // background tasks keep an otherwise ready pane in the running state
  const bg=pane('bg')
  bg.status='ready'
  bg.tasks=1
  const bgCard=card(workspace('w2',[bg]))
  assert.equal(bgCard.agents[0].status,'running')
  assert.equal(paneLabel(bg),'Working')
  assert.equal(statusLabel(bgCard.agents[0],bg.changedAt+10_000),'running · 10s')
})

test('status bar color follows live work in each pane regardless of focus',()=>{
  const p=pane('a','agy')
  for(const foreground of [true,false]) {
    p.foreground=foreground
    for(const status of ['running','swarm','ready','approve','done','unknown'] as const) {
      assert.equal(agentIsWorking({...p,status}),status==='running'||status==='swarm')
    }
    assert.equal(agentIsWorking({...p,status:'approve',execution:'running',questions:['Review']}),false)
    assert.equal(agentIsWorking({...p,status:'ready',tasks:1}),true)
    assert.equal(agentIsWorking({...p,status:'done',workers:1}),true)
    assert.equal(agentIsWorking({...p,status:'running',stale:true,tasks:1}),false)
    assert.equal(agentIsWorking({...p,status:'running',agent:'shell'}),false)
  }
})

test('unread priority is independent of lasting input status',()=>{
  const input=pane('a'), result=pane('b'), shell=pane('c','shell')
  const panes=[input,result,shell]
  for(const p of panes) p.unread=true
  input.status='approve'
  input.attentionReason='input'
  result.attentionReason='result'
  result.activityUnread=true
  result.status='done'
  shell.attentionReason='manual'
  shell.status='done'
  assert.deepEqual(panes.map(paneLabel),['Needs input','Result ready','Unread'])
  assert.equal(quietActivity(result),false)
  for(const p of panes) {
    assert.equal(attentionSummary(panes).badge,p.attentionReason)
    p.attentionReason=''
    p.unread=false
  }
  assert.deepEqual(panes.map(paneSignal),['input',undefined,undefined])
  assert.equal(quietActivity(result),true)
  const summary=attentionSummary(panes)
  assert.equal(summary.unread,0)
  assert.equal(summary.badge,undefined)
  assert.equal(summary.summary,'1 needs input')
  const legacy=pane('old')
  legacy.unread=true
  legacy.status='done'
  assert.equal(statusLabel(card(workspace('w',[legacy])).agents[0],legacy.changedAt+60_000),'done')
  const finished=pane('res')
  finished.unread=true
  finished.status='done'
  finished.attentionReason='result'
  assert.equal(statusLabel(card(workspace('w',[finished])).agents[0],finished.changedAt+60_000),'result')
})

test('timeline distinguishes a real result, input, manual unread and activity during work',()=>{
  const base={workspace:'w',surface:'a',agent:'codex',title:'Task',note:''} as const
  const marks:ActivityMark[]=[
    {...base,id:1,at:10,status:'running',attentionReason:'activity'},
    {...base,id:2,at:20,status:'approve',attentionReason:'input'},
    {...base,id:3,at:30,status:'done',attentionReason:'manual'},
    {...base,id:4,at:40,status:'done',attentionReason:'result'},
  ]
  assert.deepEqual(buildBars(marks,{a:0,b:60}).map(bar=>bar[2]),['active','error','manual','result'])
})
