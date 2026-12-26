import assert from 'node:assert/strict'
import {test} from 'node:test'
import {GejuClient} from '../src/relay-client.ts'
import type {Packet} from '../src/link.ts'
import type {Fields} from '../src/domain.ts'
import {sample} from '../../verification/fake.ts'

const full={frame:'frame-1',cursor:'42',binary:Buffer.from('one\r\ntwo'),cols:80,rows:24,permit:'grant-1'}
const unchanged={frame:full.frame,cursor:full.cursor,cols:80,rows:24,unchanged:true,permit:full.permit}

function fixture(control=true) {
  const responses:Array<Packet|Promise<Packet>>=[]
  const messages:Fields[]=[]
  const client=new GejuClient({async call(op,fields={}) {
    messages.push({op,...fields})
    const next=responses.shift()
    assert.ok(next,'unexpected call '+op)
    return next
  }},'project',control)
  const state=sample()
  state.conditionalScreens=true
  client.update(state)
  const read=(lines=200)=>client.readScreen({surface:'a',lines})
  const key=()=>client.sendKey({surface:'a',permit:full.permit,key:'left'})
  return {client,state,responses,messages,read,key}
}

test('one request per fast poll, no byte-ring read, and cached permits remain single use',async()=>{
  const {read,key,responses,messages,client}=fixture()
  responses.push(full,unchanged,{}, {...full,frame:'frame-2',permit:'grant-2'})
  const initial=await read()
  assert.equal(initial.text,'one\ntwo')
  assert.equal((await read()).hash,initial.hash)
  assert.deepEqual(messages[1],{op:'screen',surface:'a',workspace:'project',incarnation:'2',rows:200,
    frame:'frame-1',cursor:'42',permit:'grant-1',conditional:true})
  await key()
  await assert.rejects(key(),/stale_snapshot/)
  assert.equal((await read()).permit,'grant-2')
  assert.equal(messages.at(-1)?.frame,undefined)
  assert.deepEqual(messages.map(x=>x.op),['screen','screen','keys','screen'])
  assert.deepEqual(client.getMetrics(),{reads:3,snapshots:2,skips:1,gaps:0})
})

test('unknown or malformed deltas and stale permits discard the base and require a full refresh',async()=>{
  const delta={base:'frame-1',frame:'frame-2',cursor:'43',cols:80,rows:24,
    prefix:2,suffix:3,binary:Buffer.from('X'),length:6}
  for(const bad of [
    {...delta,base:'stranger'}, {...delta,frame:'frame-1'}, {...delta,cols:90},
    {...delta,prefix:-1}, {...delta,prefix:6,suffix:4,length:11},
    {...delta,length:7}, {...delta,cursor:'41'}, {...delta,prefix:1.5},
    {...delta,length:131073,binary:Buffer.alloc(131068)},
    {...unchanged,permit:'another'}, {...unchanged,cursor:'43'}, {...unchanged,rows:25},
    {...unchanged,frame:'stranger'}, {...unchanged,binary:Buffer.alloc(0)}
  ]) {
    const {read,key,responses,messages}=fixture()
    responses.push(full,bad,full)
    await read()
    await assert.rejects(read(),/invalid_frame/)
    await assert.rejects(key(),/stale_snapshot/)
    await read()
    assert.equal(messages[2].frame,undefined)
  }
})

test('in-flight responses cannot undo input, pane replacement, newer reads or disposal',async()=>{
  for(const change of ['key','replace','newer','dispose']){
    const {read,key,responses,client,state}=fixture()
    let resume!:(p:Packet)=>void
    responses.push(full,new Promise<Packet>(resolve=>{resume=resolve}))
    await read()
    const old=read()
    if(change==='key') { responses.push({});await key() }
    if(change==='replace') { state.workspaces[0].panes[0].incarnation='3';client.update(state) }
    if(change==='newer') { responses.push({...full,frame:'frame-2',permit:'grant-2'});await read(100) }
    if(change==='dispose') await client.dispose()
    resume(unchanged)
    await assert.rejects(old,/stale_snapshot/)
    await assert.rejects(key(),/stale_snapshot|not_shared/)
  }
})

test('private activity is silent and a change on one shared pane wakes only that pane',async()=>{
  const {client,state,responses,read,messages}=fixture(false)
  const events:Fields[]=[]
  client.startEventStream(e=>events.push({...e}))
  for(let i=0;i<100;i++) {
    state.seq=String(i+1)
    state.workspaces[1].panes[0].title='private '+i
    client.update(structuredClone(state))
  }
  assert.equal(events.length,0)
  state.workspaces[0].panes[2].attention='13'
  client.update(state)
  assert.deepEqual(events.map(e=>e.surfaceRef),['c'])
  responses.push(full,full,full,full)
  assert.equal((await read()).permit,undefined)
  await read(100)
  assert.equal(messages[1].frame,undefined)
  state.epoch='new';client.update(state)
  await read(100)
  assert.equal(messages[2].frame,undefined)
  state.conditionalScreens=false;client.update(state)
  responses[0]={...full,frame:undefined}
  await read(100)
  assert.equal(messages[3].conditional,undefined)
})
