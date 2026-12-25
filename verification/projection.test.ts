import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { HostPane } from '../protocol/types.ts'
import { states } from '../ui/bridge.ts'
import { Store } from '../core/src/store.ts'
import { projectRelay } from '../core/src/relay-client.ts'
import { checkSnapshot } from '../core/src/domain.ts'
import { pane, workspace } from './fake.ts'

function lines<T>(file:string):T[] {
  return readFileSync(file,'utf8').trim().split('\n').map(s=>JSON.parse(s) as T)
}

type Row = {name:string;index:number;event:string;pane:Partial<HostPane>}
type Fixture = {name:string;events:string;settled:number}

test('all native lifecycle traces agree with the desktop, SQLite Board and phone after every event',()=>{
  const cases=lines<Fixture>('protocol/fixtures/turns.jsonl')
  const rows=lines<Row>('.build/check/turns.native.jsonl')
  assert.equal(cases.length,16)
  let count=0
  for (const fixture of cases) {
    const db=new Store(':memory:','fixture','1')
    const id=fixture.name
    const events=fixture.events.replace(/[dm]/g,'')
    let ticket:string|undefined
    try {
      for (const [index,event] of Array.from(events).entries()) {
        const row=rows[count++], label=id+' '+index+' '+event
        assert.deepEqual([row.name,row.index,row.event],[id,index,event],label)
        const p={...pane(id,'agy'),...row.pane}
        const w=workspace('test',[p])
        const state=checkSnapshot({workspaces:[w],active:id,current:w.id,epoch:'fixture',
          layout:'1',seq:String(index+1)},'fixture')
        db.fold(state)
        const board=db.project(w.id)
        const relay=projectRelay(w)
        const ws=relay.workspaces[0]
        const asking=event==='a', done=event==='s'
        assert.equal(board.tickets.length,1,label)
        ticket??=board.tickets[0].id
        assert.equal(board.tickets[0].id,ticket,label)
        assert.equal(board.tickets[0].status,asking?'Needs You':done?'Review':'Live',label)
        assert.equal(states[p.status],asking?'Needs input':done?'Unread':'Working',label)
        assert.equal(ws.status,asking?'needs_input':done?'idle':'working',label)
        assert.equal(ws.unreadCount,Number(asking||done),label)
        assert.equal(relay.notifications.length,ws.unreadCount,label)
        if (relay.notifications.length) assert.equal(relay.notifications[0].surfaceRef,id,label)
      }
      assert.equal(Number(rows[count-1].pane.attention),fixture.settled+events.split('a').length-1,id)
    } finally {db.close()}
  }
  assert.equal(count,rows.length)
})
