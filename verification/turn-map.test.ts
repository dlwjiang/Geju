import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveTurnState } from '../ui/turn-map.ts'
import type { PaneTurn } from '../protocol/types.ts'

const turn = (i:number, row?:number): PaneTurn => ({i,row,p:'sample',at:i,tools:0,run:false})
const turns = [{...turn(42),restored:true}, turn(43,10), turn(44,85)]
const viewport = {offset:0,length:20,total:100,revision:'23'}

test('header uses real turn numbers after restore and skips missing rows while scrolling', () => {
  const live = resolveTurnState({turns,viewport:{...viewport,offset:80}})
  assert.equal(live.current?.i,44)
  assert.equal(live.navigatedAway,false)
  assert.equal(resolveTurnState({turns,viewport}).current?.i,43)
  assert.equal(resolveTurnState({turns,focusedTurn:1}).current?.i,44)
  assert.equal(resolveTurnState({}).current,undefined)
})

test('a saved prompt can be selected separately from live terminal scrollback', () => {
  const saved = resolveTurnState({turns,focusedTurn:42})
  assert.equal(saved.current?.i,42)
  assert.equal(saved.currentPos,0)
  assert.equal(saved.latest?.i,44)
  assert.equal(saved.navigatedAway,true)
  assert.equal(resolveTurnState({turns:[turns[0]]}).current?.restored,true)
})
