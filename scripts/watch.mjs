import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { compileUI, publish, restyle } from './ui.mjs'
import { verify } from '../relay/scripts/setup-termprism.mjs'

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)))
process.chdir(root)
const ui=['ui'],core=['protocol','core/src','relay/src','relay/public','relay/vendor']
const once=process.argv.includes('--once')
const output=once && process.argv[3] ? path.resolve(process.argv[3]) : undefined
let queued=new Set(['ui','core']),active=false,timeout,checkedUI
function services() {
  verify()
  const files={'package.json':'{"type":"module"}\n'}
  for (const dir of core) {
    for(const name of fs.readdirSync(dir,{recursive:true}).sort()){
      const file=path.join(dir,name)
      if (name.split('/').some(part=>part.startsWith('.')) || !fs.lstatSync(file).isFile() ||
          file.startsWith('protocol/fixtures/')) continue
      const bytes=fs.readFileSync(file)
      if(file.endsWith('.ts'))stripTypeScriptTypes(bytes.toString(),{mode:'strip'})
      if (!file.startsWith('relay/vendor/') && /\.(m?js)$/.test(file)) {
        const checked=spawnSync(process.execPath,['--check','--input-type=module'],{input:bytes,encoding:'utf8'})
        if (checked.status!==0) throw new Error(file+'\n'+(checked.stderr||'Syntax check failed'))
      }
      if (/\.(json|webmanifest)$/.test(file)) JSON.parse(bytes.toString())
      files[file]=bytes
    }
  }
  return files
}
function check() {
  return new Promise((resolve,reject)=>{
    const job=spawn(process.execPath,['node_modules/typescript/bin/tsc','--noEmit'],{stdio:'inherit'})
    job.once('error',reject)
    job.once('exit',code=>code===0?resolve():reject(new Error('Type check failed. Keeping the last working version.')))
  })
}
async function update() {
  if(active)return
  active=true
  const work=queued
  queued=new Set()
  try {
    if (!once && checkedUI && work.size===1 && work.has('ui')) {
      console.log('CSS',publish('ui',restyle(checkedUI),output))
      return
    }
    const buildUI=work.has('ui')?compileUI():null
    const buildCore=work.has('core')?services():null
    await check()
    if (queued.size) { for(const item of work)queued.add(item); return }
    if (buildUI) {
      console.log('UI',publish('ui',buildUI,output))
      checkedUI = buildUI
    }
    if (buildCore) console.log('Core',publish('core',buildCore,output))
  } catch(e) {
    console.error(e.message)
    if(once)process.exitCode=1
    else for(const group of work)failed.add(group)
  } finally {
    active=false
    if(queued.size)schedule()
  }
}
const failed=new Set()
function schedule() {
  clearTimeout(timeout)
  timeout=setTimeout(()=>void update(),queued.size===1 && queued.has('ui') ? 18 : 85)
}
if (!once) {
  let nativeNotice = false
  fs.watch('app',{recursive:true},(_,file)=>{
    if (nativeNotice || !file || file.startsWith('Tests/') || file.endsWith('.DS_Store')) return
    nativeNotice = true
    console.log('Native files changed. When safe, quit geju DEV, stop watching with Ctrl+C and rerun npm run dev to rebuild.')
  })
  for(const dir of [...ui,...core]){
    fs.watch(dir,{recursive:true},(_,file)=>{
      if(!file || file.startsWith('.') || !/\.(?:ts|tsx|js|mjs|css|html|json|svg|webmanifest)$/.test(file))return
      for(const group of failed)queued.add(group)
      failed.clear()
      queued.add(ui.includes(dir)?'ui':'core')
      if(dir==='protocol')queued.add('ui')
      if(!file.endsWith('.css'))queued.add('code')
      schedule()
    })
  }
  console.log('Watching desktop and controller sources for geju DEV. No listener or web server.')
}
await update()
