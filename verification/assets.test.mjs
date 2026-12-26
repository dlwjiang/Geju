import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { compileUI, publish, publishLive, restyle } from '../scripts/ui.mjs'

test('CSS publication reuses the compiled runtime, preserves prior bundles and can revert', () => {
  mkdirSync('.build/check',{recursive:true})
  const root=mkdtempSync(path.resolve('.build/check/ui '))
  try {
    const checked=compileUI()
    const initial=publish('ui',checked,root)
    const css=checked['workspace.css']+'\n:root {--reload-test:1}'
    const next=restyle(checked,css)
    assert.equal(next['runtime.txt'],checked['runtime.txt'])
    assert.equal(next['workspace.js'],checked['workspace.js'])
    const current=publish('ui',next,root)
    assert.notEqual(initial,current)
    const target=()=>path.join(root,'ui',readFileSync(path.join(root,'ui.txt'),'utf8').trim())
    assert.equal(target(),current)
    assert.equal(readFileSync(path.join(initial,'workspace.css'),'utf8'),checked['workspace.css'])
    assert.equal(readFileSync(path.join(current,'workspace.css'),'utf8'),css)
    assert.throws(()=>publish('ui',restyle(checked,'  '),root),/Empty workspace CSS/)
    for (const partial of ['body { color: red','body {} /*','body {content:"}']) {
      assert.throws(()=>restyle(checked,partial),/Incomplete workspace CSS/)
    }
    assert.ok(restyle(checked,'body::after { content:"}" } /*{*/'))
    assert.equal(target(),current)
    assert.equal(publish('ui',checked,root),initial)
    assert.equal(target(),initial)
    assert.equal(readdirSync(path.join(root,'ui')).length,2)
  } finally { rmSync(root,{recursive:true,force:true}) }
})

test('a live revision changes both pointers together or preserves the complete working pair',t=>{
  mkdirSync('.build/check',{recursive:true})
  const dir=mkdtempSync(path.resolve('.build/check/live-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const ui={'index.html':'1'},core={'core/src/main.ts':'1'}
  const versions=()=>JSON.parse(readFileSync(path.join(dir,'versions.json'),'utf8'))
  const first=publishLive(dir,{ui,core},()=>{})
  assert.deepEqual(versions(),first)
  assert.equal(existsSync(path.join(dir,'ui.txt')),false)
  const next={ui:{'index.html':'2'},core:{'core/src/main.ts':'2'}}
  assert.throws(()=>publishLive(dir,next,()=>{throw new Error('native drift')}),/native drift/)
  assert.deepEqual(versions(),first)
  const second=publishLive(dir,next,()=>assert.deepEqual(versions(),first))
  assert.notEqual(second.ui,first.ui)
  assert.notEqual(second.core,first.core)
  const previous=path.join(dir,'ui',first.ui,'index.html')
  assert.equal(readFileSync(previous,'utf8'),'1')
  writeFileSync(previous,'corrupt')
  assert.throws(()=>publishLive(dir,{ui},()=>{}),/Modified published asset/)
  assert.deepEqual(versions(),second)
})
