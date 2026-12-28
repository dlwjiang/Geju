import {readFileSync} from 'node:fs'
import {pane,workspace} from '../fake.ts'
import {checkSnapshot} from '../../core/src/domain.ts'
import {Store} from '../../core/src/store.ts'
import {card, quietActivity, unreadSignal} from '../../ui/strips.ts'
import {projectRelay} from '../../core/src/relay-client.ts'
import assert from 'node:assert/strict'

const {traces, snapshots}=JSON.parse(readFileSync(0,'utf8'))
assert.equal(snapshots.length,100)
console.log('PASS 64 sessions × 100 rounds with duplicate stops and delayed reads')

function snapshot(spaces,seq=1) {
  return checkSnapshot({workspaces:spaces,current:spaces[0].id,active:spaces[0].active,
    epoch:'test',seq:String(seq),layout:'1'},'test')
}

const db=new Store(':memory:','test','1')
const ticketsById=new Map()
const strips=['approve','approve','swarm','running','running','done','done','ready']
const board=['Needs You','Needs You','Live','Live','Live','Review','Review','Review']
const activity=['needs_input','needs_input','working','working','working','idle','idle','idle']
let checks=0
for(const [round,cut] of snapshots.entries()){
  assert.equal(cut.length,64)
  const spaces=Array.from({length:8},(_,j)=>workspace('ws'+j,
    cut.slice(j*8,j*8+8).map((data,i)=>({...pane('p'+(j*8+i)),...data,title:'Shared title'}))))
  db.fold(snapshot(spaces,round+1))
  for(const w of spaces){
    const m=card(w), relay=projectRelay(w), tickets=db.project(w.id).tickets
    assert.equal(m.blocked,2)
    assert.equal(m.unread,3)
    assert.equal(relay.notifications.length,3)
    assert.equal(relay.workspaces[0].status,'needs_input')
    assert.equal(tickets.length,8)
    for(const [i,p] of w.panes.entries()){
      const type=(round+i)%8
      const ticket=tickets.find(t=>t.surface===p.id)
      assert.equal(ticket.status,board[type])
      if(!ticketsById.has(p.id)) ticketsById.set(p.id,ticket.id)
      assert.equal(ticket.id,ticketsById.get(p.id))
      assert.equal(m.agents.find(r=>r.p.id===p.id).status,strips[type])
      assert.equal(relay.workspaces[0].surfaces.find(r=>r.ref===p.id).activity,activity[type])
      const note=relay.notifications.find(n=>n.surfaceRef===p.id)
      assert.equal(note?.id, [0,5,6].includes(type)?[p.id,p.incarnation,p.attention].join('.'):undefined)
      checks++
    }
  }
}
db.close()
assert.equal(new Set(ticketsById.values()).size,64)
assert.equal(checks,6400)
console.log('PASS',snapshots.length,'snapshots /',checks,'pane states, 64 stable distinct ticket ids and exact notification recipients')

// Evaluate each checkpoint independently so an earlier trial cannot influence
// the next one through an old ticket. Read and approval are distinct facts.
const observed=new Map()
const table=[]
for (const row of traces) {
  const store=new Store(':memory:','test','1')
  try {
    const space=workspace('fixture',[{...pane('item'),...row}])
    store.fold(snapshot([space]))
    const desktop=card(space), ticket=store.project(space.id).tickets[0], phone=projectRelay(space)
    const status=desktop.agents[0].status, activity=phone.workspaces[0].status
    assert.equal(desktop.unread,phone.notifications.length)
    const p=space.panes[0]
    assert.equal(phone.workspaces[0].justFinished,p.unread && p.attentionReason==='result',row.case)
    if (row.case==='terminal signal' || row.case==='independent worker finished') {
      assert.equal(quietActivity(p),true)
      assert.equal(unreadSignal(p),undefined)
    }
    if (row.case==='abandoned child question') assert.equal(quietActivity(p),false)
    if (row.case==='reply with independent worker') assert.equal(unreadSignal(p),'result')
    if (row.case==='blocking failure') assert.equal(unreadSignal(p),'result')
    if (row.case==='read failure') assert.equal(unreadSignal(p),undefined)
    assert.equal(observed.has(row.case),false)
    observed.set(row.case,[status,ticket.status,activity,desktop.unread])
    table.push({event:row.case,sidebar:status,board:ticket.status,relay:activity,unread:desktop.unread})
  } finally { store.close() }
}
console.table(table)
const expected={
  start:['ready','Review','idle',0],
  begin:['running','Live','working',0],
  approval:['approve','Needs You','needs_input',1],
  answer:['running','Live','working',0],
  'terminal signal':['running','Live','working',0],
  'abandoned child question':['running','Live','working',0],
  'reply with independent worker':['done','Review','working',1],
  'independent worker finished':['ready','Review','idle',0],
  'blocking failure':['done','Review','idle',1],
  'read failure':['ready','Review','idle',0],
  'read while child active':['swarm','Live','working',0],
  'parent stopped, read next=false':['swarm','Live','working',0],
  'parent stopped, read next=true':['swarm','Live','working',0],
  'worker ended, earlier read=true':['done','Review','idle',1],
  'late stop, identified=false':['running','Live','working',0],
  'mixed sources, delayed idle=true':['running','Live','working',0]
}
for (const [event,want] of Object.entries(expected)) assert.deepEqual(observed.get(event),want,event)
assert.deepEqual(observed.get('read prompt'),['approve','Needs You','needs_input',0])
assert.deepEqual(observed.get('settled'),['done','Review','idle',1])
assert.deepEqual(observed.get('read result'),['ready','Review','idle',0])
assert.deepEqual(observed.get('late stop, identified=true'),['running','Live','working',0])
assert.deepEqual(observed.get('current stop, no ID'),['done','Review','idle',1])
assert.deepEqual(observed.get('mixed sources, delayed idle=false'),['running','Live','working',0])
assert.deepEqual(observed.get('mixed sources, current idle'),['done','Review','idle',1])
assert.deepEqual(observed.get('worker ended, earlier read=false'),['done','Review','idle',1])
console.log('PASS all',observed.size,'attention checkpoints across sidebar, Board and Relay')
