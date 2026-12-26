// No application data is touched here. Check the generated file plus a temporary
// store containing deliberate edits and redactions.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Ledger } from '../../../core/src/database.ts'
import { ChiefMem } from '../../../core/src/memory.ts'
import { buildTurns } from '../src/history.mjs'
import { excerpt } from '../src/messages.mjs'
import { actual } from '../src/memory.mjs'
const htmlFile=new URL('../index.html',import.meta.url)
assert.equal(fs.statSync(htmlFile).mode&0o077,0)
const html=fs.readFileSync(htmlFile,'utf8')
const body=html.match(/<script type="application\/json" id="history-data">([^<]+)<\/script>/)[1]
const data=JSON.parse(body)
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1]
const digest=createHash('sha256').update(script).digest('base64')
assert.ok(html.includes("script-src 'sha256-"+digest+"'"))
assert.equal((html.match(/<\/script>/g)||[]).length,2)
assert.ok(html.includes("connect-src 'none'"))
assert.ok(!/\/Users\/[^\s/]+\/|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|(?:https?|file):\/\//i.test(body),'unmasked references in private data')
assert.ok(!body.includes('step_payload')&&!body.includes('agent_attention_context'))
assert.equal(excerpt('secret=not-real-credential'),'')
assert.equal(excerpt('```text\nprivate\n``` below'),'below')
assert.equal(excerpt('[notes](https://example.org/data)'), 'notes')
assert.equal(excerpt('Pointer /Users/test/Work'),'Pointer ~/Work')
assert.equal(excerpt('cus_FAKEBYDESIGN'),'[id]')
assert.equal(excerpt('a'.repeat(100)),'')
const t=Date.UTC(2026,11,12)
const signal=(offset,kind,turn)=>({at:t+offset,kind:'agent.'+kind,turn})
const all=buildTurns({agent:'agy',events:[
  signal(0,'turn.started','t'),signal(100,'turn.started','t'),signal(2000,'turn.completed','t'),
  signal(2002,'turn.completed','t'),signal(5200,'turn.started','next')
],messages:[{at:t+1,role:'ask',text:'a'},{at:t+1700,role:'say',text:'b'},{at:t+5000,role:'ask',text:'c'}]},t+5300)
assert.deepEqual(all.map(r=>[r.ask,r.say,r.state]),[['a','b','reply'],['c','','active']])
assert.equal(buildTurns({agent:'codex',events:[signal(0,'turn.started','a'),signal(100,'turn.started','a')]},t+3600_000)[0].state,'last')

const ids=new Set()
function unique(id){
  assert.ok(id&&!ids.has(id))
  ids.add(id)
}
let saved=0,former=0,periods=0,texts=0,sessions=0,readable=0
function layout(node) {
  if(!node)return []
  if(node.tabs){assert.ok(node.tabs.includes(node.active));return node.tabs}
  assert.ok(node.ratio>0&&node.ratio<1)
  return node.children.flatMap(layout)
}
function tree(m) {
  const count=m.leaves.length
  assert.deepEqual(m.leaves.map(l=>l.seq),Array.from({length:count},(_,i)=>i))
  const address=new Map(m.blocks.map(b=>[b.level+'-'+b.lo,b]))
  for(let level=1;2**level<=count;level++)for(let i=0;i+2**level<=count;i+=2**level){
    const block=address.get(level+'-'+i)
    assert.equal(block?.hi,i+2**level-1)
  }
  for(const list of [m.roots,m.wake]){
    let next=0
    for(const b of list) {
      assert.ok(b.lo>=next&&b.hi<count&&b.hi-b.lo+1===2**b.level)
      if(list===m.roots)assert.equal(b.lo,next)
      next=b.hi+1
      if(b.level>0)assert.ok(address.has(b.level+'-'+b.lo))
    }
    if(list===m.roots)assert.equal(next,count)
  }
  assert.ok(m.chars<=3200)
}
for(const w of data.spaces){
  unique(w.id)
  const attached=w.panes.filter(p=>!p.closed)
  saved+=attached.length;former+=w.panes.length-attached.length
  if(w.tree)assert.deepEqual(layout(w.tree).sort(),attached.map(p=>p.id).sort())
  const anchors=new Set()
  for(const p of w.panes){
    unique(p.id)
    for(const s of p.sessions){
      unique(s.id);sessions++
      if(s.turns.some(r=>r.ask||r.say))readable++
      let previous=0
      for(const r of s.turns){
        unique(r.id);periods++
        assert.ok(r.start>=previous&&r.start<=r.end&&r.end<=data.until)
        assert.equal(r.ticks[0],r.start);assert.equal(r.ticks.at(-1),r.end)
        assert.ok(r.ticks.every((x,k)=>k===0||x>=r.ticks[k-1]))
        if(r.ask)assert.ok(r.askAt>=r.start&&r.askAt<=r.end)
        if(r.say)assert.ok(r.sayAt>=r.start&&r.sayAt<=r.end)
        if(r.ask||r.say){
          texts++
          const l=w.memory.leaves[r.seq]
          assert.ok(l&&l.at===r.end&&l.turn===r.id&&l.pane===p.id)
          anchors.add(r.seq)
        }else assert.equal(r.seq,undefined)
        previous=r.end
      }
    }
  }
  assert.equal(w.memory.leaves.length,anchors.size)
  tree(w.memory)
}
for(const m of data.stored)tree(m)
assert.equal(saved,data.stats.attached)
assert.equal(former,data.stats.closed)
assert.equal(periods,data.stats.turns)
assert.equal(sessions,data.stats.conversations)
assert.equal(texts,data.stats.excerpts)
assert.equal(readable,data.stats.hasBodies)
console.log('PASS file permissions, script integrity, aliases, split membership, event order, conversation links and trees')
console.log({saved,former,sessions,readable,periods,texts})
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'manifold-check-'))
const file=path.join(dir,'sample.sqlite')
try{
  const ledger=new Ledger(file,'test','1')
  const chief=new ChiefMem(ledger)
  const words=['one','remove-this-line','three','replace-this-line','five','six','seven','eight','nine']
  const notes=words.map((v,j)=>chief.note('a','human',v,t+j))
  chief.redactLeaf('a',1,notes[1].revision,t+12)
  chief.editLeaf('a',3,notes[3].revision,'four',t+15)
  const current=chief.wake('a')
  const before=JSON.stringify(ledger.all('SELECT * FROM lease'))
  const saved=actual(file,'Test')
  const m=saved[0]
  assert.equal(m.leaves[1].text,'')
  assert.equal(m.leaves[3].text,'four')
  assert.ok(m.leaves[3].edited)
  assert.equal(m.chars,current.chars)
  assert.equal(m.wake.length,current.items.length)
  assert.ok(!JSON.stringify(saved).includes('remove-this-line')&&!JSON.stringify(saved).includes('replace-this-line'))
  assert.equal(JSON.stringify(ledger.all('SELECT * FROM lease')),before)
  ledger.close()
  tree(m)
  const buffer=fs.readFileSync(file)
  assert.equal(actual(file,'Test')[0].leaves.length,9)
  assert.ok(fs.readFileSync(file).equals(buffer))
  console.log('PASS native ChiefMem read-only sample in WAL and closed states, edits, redactions, wake and lease')
}finally{fs.rmSync(dir,{recursive:true,force:true})}
