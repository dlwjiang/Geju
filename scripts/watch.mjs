import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripTypeScriptTypes, isBuiltin } from 'node:module'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import ts from 'typescript'
import { compileUI, publish, publishLive, restyle } from './ui.mjs'
import { fingerprint, installedHost } from './revision.mjs'
import { verify } from '../relay/scripts/setup-termprism.mjs'

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)))
process.chdir(root)
const ui=['ui'],core=['protocol','core/src','relay/src','relay/public','relay/vendor']
const tooling=['package.json','package-lock.json','tsconfig.json','scripts/tsconfig.live.json','scripts/watch.mjs',
  'scripts/ui.mjs','scripts/revision.mjs','relay/scripts/setup-termprism.mjs']
const args=process.argv.slice(2)
const once=args[0]==='--once',keepHost=args[0]==='--keep-host'
const output=once && args[1] ? path.resolve(args[1]) : undefined
let opening=args[0]==='--open'
if((args.length && !once && !keepHost && !opening) || args.length>(once?2:1) ||
   (output && (args[1].startsWith('--') || output===path.join(root,'.build/live') || output.startsWith(path.join(root,'.build/live/'))))) {
  throw new Error('Use --once [private-output], --open or --keep-host.')
}
const host=output?undefined:installedHost(root,keepHost)
const tools=fingerprint(root,tooling)
let queued=new Set(['ui','core']),active=false,timeout,checkedUI

function openApp() {
  const app=path.join(root,'dist/geju DEV.app')
  console.log('Opening',app)
  execFileSync('open',[app],{stdio:'inherit'})
  opening=false
}

if(host) {
  execFileSync('codesign',['--verify','--deep','--strict',path.join(root,'dist/geju DEV.app')],{stdio:'inherit'})
  // One process per signed host revision. SQLite drops the exclusive lock
  // on exit, including a killed watcher. Never terminate another process.
  const {DatabaseSync}=await import('node:sqlite')
  fs.mkdirSync(host.live,{recursive:true})
  const owner=new DatabaseSync(path.join(host.live,'publisher.sqlite'))
  try { owner.exec('BEGIN EXCLUSIVE') } catch (e) {
    owner.close()
    if(e.errcode!==5)throw e
    console.error('Hot reload is already running for this DEV build. The existing watcher was left untouched.')
    if(opening)openApp()
    process.exit(once?1:0)
  }
  process.on('exit',()=>owner.close())
}

function compatible() {
  if(fingerprint(root,tooling)!==tools)throw new Error('Build tools or dependencies changed. Stop this watcher and rerun npm run dev.')
  host?.check()
}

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
  for(const file of ['core/src/main.ts','relay/public/index.html','relay/public/app.js','relay/src/termprism-worker.mjs']) {
    if(!files[file]?.toString().trim())throw new Error('Missing or empty controller dependency '+file)
  }
  // TypeScript accepts extensionless imports and dependencies installed in
  // this checkout. The signed controller runs directly from a separate tree.
  for(const [file,bytes] of Object.entries(files)) {
    if(!/^(?:core|protocol|relay\/src)\/.*\.(?:ts|mjs|js)$/.test(file))continue
    for(const {fileName:name} of ts.preProcessFile(bytes.toString(),true,true).importedFiles) {
      if(isBuiltin(name))continue
      if(!name.startsWith('.') || !Object.hasOwn(files,path.join(path.dirname(file),name)))
        throw new Error('Unavailable controller import '+name+' in '+file)
    }
  }
  return files
}
function check() {
  return new Promise((resolve,reject)=>{
    const job=spawn(process.execPath,['node_modules/typescript/bin/tsc','--noEmit','-p','scripts/tsconfig.live.json'],{stdio:'inherit'})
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
    if (!once && checkedUI && work.size===1 && work.has('style')) {
      compatible()
      const {ui}=publishLive(host.live,{ui:restyle(checkedUI)},compatible)
      console.log('CSS',ui)
      return
    }
    compatible()
    const before=fingerprint(root,[...ui,...core])
    const buildUI=work.has('ui')||work.has('style')?compileUI():null
    const buildCore=work.has('core')?services():null
    await check()
    if(queued.size || before!==fingerprint(root,[...ui,...core])) {
      if(once)throw new Error('Sources changed during type checking. Rerun the build.')
      queued.add('ui');queued.add('core')
      return
    }
    if(output) {
      compatible()
      console.log('UI',publish('ui',buildUI,output))
      console.log('Core',publish('core',buildCore,output))
    } else {
      const versions=publishLive(host.live,{ui:buildUI,core:buildCore},compatible)
      if(buildUI)console.log('UI',versions.ui)
      if(buildCore)console.log('Core',versions.core)
    }
    if(buildUI)checkedUI=buildUI
    if(opening)openApp()
  } catch(e) {
    console.error(e.message)
    if(once)process.exitCode=1
    else {
      for(const group of work)failed.add(group)
      if(!checkedUI)console.error('No new code was activated. Save a source file to retry.')
    }
  } finally {
    active=false
    if(queued.size)schedule()
  }
}
const failed=new Set()
function schedule() {
  clearTimeout(timeout)
  timeout=setTimeout(()=>void update(),queued.size===1 && queued.has('style') ? 18 : 85)
}
// Some macOS filesystems and restricted shells do not support FSEvents.
// Check metadata only in that case. Avoid hashing the models on idle ticks.
function pollState() {
  const groups={native:[],style:[],ui:[],core:[],protocol:[]}
  function scan(file,group) {
    if(file.startsWith('app/Tests/') || file.startsWith('protocol/fixtures/') || file.endsWith('.DS_Store'))return
    try {
      const stat=fs.lstatSync(file)
      if(stat.isDirectory()) {
        for(const item of fs.readdirSync(file).sort())scan(path.join(file,item),group)
      } else {
        const key=file==='ui/workspace.css'?'style':group
        groups[key].push([file,stat.ino,stat.size,stat.ctimeMs,stat.mtimeMs])
      }
    } catch { groups[group].push([file,'unavailable']) }
  }
  for(const file of ['app','scripts',...tooling.filter(x=>!x.startsWith('scripts/'))])scan(file,'native')
  for(const dir of ui)scan(dir,'ui')
  for(const dir of core)scan(dir,dir==='protocol'?'protocol':'core')
  return Object.fromEntries(Object.entries(groups).map(([key,value])=>[key,JSON.stringify(value)]))
}

if (!once) {
  const retryAll=()=>{
    queued.add('ui');queued.add('core')
    failed.clear()
    schedule()
  }
  const enqueue=group=>{
    if(group==='style' && checkedUI)queued.add('style')
    else {
      for(const item of failed)queued.add(item)
      failed.clear()
      queued.add(group==='style'?'ui':group)
    }
    schedule()
  }
  let polling,previous=pollState()
  const watches=[]
  function fallback(error) {
    if(polling)return
    console.warn('Native file events unavailable ('+error.code+'). Checking source timestamps every 500 ms.')
    for(const watch of watches)watch.close()
    polling=setInterval(()=>{
      const next=pollState()
      if(previous.native!==next.native || previous.protocol!==next.protocol)retryAll()
      else for(const key of ['ui','core','style'])if(previous[key]!==next[key])enqueue(key)
      previous=next
    },500)
  }
  function listen(dir,callback) {
    if(polling)return
    try {
      const watch=fs.watch(dir,{recursive:dir!=='.'},callback)
      watch.on('error',fallback)
      watches.push(watch)
    } catch(error){ fallback(error) }
  }
  for(const folder of ['app','scripts','relay/scripts','.'])listen(folder,(_,file)=>{
    if(file && (file.startsWith('Tests/') || file.endsWith('.DS_Store')))return
    if(folder==='.' && !tooling.includes(file))return
    retryAll()
  })
  for(const dir of [...ui,...core]){
    listen(dir,(_,file)=>{
      if(file && (file.startsWith('.') || file.startsWith('fixtures/')))return
      if(!file || dir==='protocol')return retryAll()
      enqueue(ui.includes(dir)?(file==='workspace.css'?'style':'ui'):'core')
    })
  }
  if(keepHost)console.warn('Keeping the installed DEV host. Only publish changes compatible with that host. Swift changes require a rebuild.')
  console.log('Watching desktop and controller sources for geju DEV. Ctrl+C stops watching and leaves the app open.')
}
await update()
