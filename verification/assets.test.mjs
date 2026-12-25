import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { compileUI, publish, restyle } from '../scripts/ui.mjs'

test('CSS publication reuses the compiled runtime, preserves prior bundles and can revert', () => {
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
    assert.equal(target(),current)
    assert.equal(publish('ui',checked,root),initial)
    assert.equal(target(),initial)
    assert.equal(readdirSync(path.join(root,'ui')).length,2)
  } finally { rmSync(root,{recursive:true,force:true}) }
})
