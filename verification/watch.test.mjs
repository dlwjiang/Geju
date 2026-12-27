// The real filesystem watcher runs against a miniature disposable checkout.
// Its plist and launch tools are recorders. No app, network or live profile.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import test from 'node:test'
import {nativeRevision} from '../scripts/revision.mjs'

function fixture() {
  fs.mkdirSync('.build/check',{recursive:true})
  const root=fs.mkdtempSync(path.resolve('.build/check/watch fixture '))
  const at=file=>path.join(root,file)
  const write=(file,body='')=>{
    fs.mkdirSync(path.dirname(at(file)),{recursive:true})
    fs.writeFileSync(at(file),body,{mode:0o755})
  }
  for(const name of ['watch.mjs','ui.mjs','revision.mjs','tsconfig.live.json'])
    write('scripts/'+name,fs.readFileSync('scripts/'+name))
  for(const file of ['app/Sources/Host.swift','app/Shared/Model.swift','app/CLI/main.swift','app/Resources/zsh/.zshrc',
    'app/Upstream/tool.swift','app/ProcessInfo.h','scripts/Icon.swift','scripts/native.sh','scripts/build.sh','scripts/ghostty.sha256'])
    write(file)
  write('package.json','{"type":"module"}')
  write('package-lock.json','{}')
  write('tsconfig.json',JSON.stringify({compilerOptions:{module:'ESNext',moduleResolution:'Bundler',
    strict:true,noEmit:true,types:[],skipLibCheck:true},include:['**/*.ts']}))
  fs.symlinkSync(path.resolve('node_modules'),at('node_modules'),'dir')
  write('ui/index.html',fs.readFileSync('ui/index.html'))
  write('ui/workspace.css','body {color:red}')
  write('ui/desktop.tsx','export const ui:number=1')
  write('core/src/main.ts','export const core:number=1')
  write('core/tests/draft.test.ts','const unrelated:number=false')
  write('relay/public/index.html','<p>phone</p>')
  write('relay/public/app.js','void 0')
  write('relay/src/termprism-worker.mjs','void 0')
  write('relay/scripts/setup-termprism.mjs','export function verify(){}')
  fs.mkdirSync(at('relay/vendor'))
  const protocol='export interface Message { id:string }'
  write('protocol/types.ts',protocol)
  const app='dist/geju DEV.app/Contents/'
  write(app+'Info.plist','test plist')
  write(app+'MacOS/geju','inert')
  write(app+'Resources/protocol/types.ts',protocol)
  const revision=nativeRevision(root)
  write('host-revision',revision)
  write('bin/plutil',`#!/bin/bash
    case "$2" in
      CFBundleIdentifier) echo io.geju.dev ;;
      GejuDevelopmentPath) pwd ;;
      GejuNode) echo "$NODE" ;;
      GejuNativeRevision) cat host-revision ;;
    esac`)
  write('bin/codesign','#!/bin/bash\nexit 0\n')
  write('bin/open','#!/bin/bash\ntest -f ".build/live/$(cat host-revision)/versions.json" && echo ready > opened\n')
  write('.build/live/ui.txt','legacy-ui')
  write('.build/live/core.txt','legacy-core')
  const options={cwd:root,env:{HOME:root,PATH:at('bin')+':/usr/bin:/bin',NODE:process.execPath}}
  const args=['--disable-warning=ExperimentalWarning','scripts/watch.mjs']
  let child,log=''
  function start(flag) {
    log=''
    child=spawn(process.execPath,[...args,flag],options)
    child.stdout.on('data',data=>{log+=data})
    child.stderr.on('data',data=>{log+=data})
  }
  async function stop() {
    if(child && child.exitCode===null && child.signalCode===null) {
      const exit=once(child,'exit')
      child.kill('SIGINT') // This fixture's own child only.
      await exit
    }
  }
  const live=at('.build/live/'+revision),marker=path.join(live,'versions.json'),statusFile=path.join(live,'status.json')
  const versions=()=>fs.existsSync(marker)?JSON.parse(fs.readFileSync(marker,'utf8')):{}
  const status=()=>fs.existsSync(statusFile)?JSON.parse(fs.readFileSync(statusFile,'utf8')):{}
  async function until(check) {
    const end=Date.now()+25_000
    while(!check(log)) {
      if(Date.now()>=end || child.exitCode!==null || child.signalCode!==null)assert.fail('Watcher stopped or timed out. '+log)
      await wait(25)
    }
  }
  const duplicate=()=>spawnSync(process.execPath,[...args,'--once'],{...options,encoding:'utf8',timeout:15_000})
  return {root,at,write,live,versions,status,start,stop,until,duplicate}
}

test('real watcher keeps compatible CSS/UI/Core live on native drift, tracks rebuild status and gates protocol drift',
  {skip:process.platform!=='darwin'},async t=>{
  const {root,at,write,live,versions,status,start,stop,until,duplicate}=fixture()
  t.after(async()=>{await stop();fs.rmSync(root,{recursive:true,force:true})})
  start('--open')
  await until(()=>fs.existsSync(at('opened')))
  const initial=versions()
  assert.ok(initial.ui && initial.core)
  assert.equal(status().state,'live')
  const another=duplicate()
  assert.match(another.stderr,/already running/)
  assert.equal(another.status,1)

  write('core/src/main.ts','export const core:number=false')
  await until(log=>log.includes('Type check failed'))
  assert.deepEqual(versions(),initial)
  assert.equal(status().state,'error')
  write('ui/workspace.css','body {color:blue}')
  await until(()=>versions().ui!==initial.ui)
  const styled=versions()
  assert.equal(styled.core,initial.core)
  const runtime=id=>fs.readFileSync(path.join(live,'ui',id,'runtime.txt'),'utf8')
  assert.equal(runtime(styled.ui),runtime(initial.ui))
  assert.equal(status().state,'error')
  write('core/src/main.ts','export const core:number=2')
  write('ui/desktop.tsx','export const ui:number=2')
  await until(()=>versions().core!==initial.core && versions().ui!==styled.ui)
  assert.equal(status().state,'live')
  const lastGood=versions()
  write('core/src/main.ts',"import './absent'")
  await until(log=>log.includes('Unavailable controller import'))
  assert.deepEqual(versions(),lastGood)
  assert.equal(status().state,'error')

  // Native-only edits warn about rebuild while keeping compatible CSS/UI/Core live.
  write('app/Sources/Host.swift','// next native build')
  write('core/src/main.ts','export const core:number=3')
  await until(()=>versions().core!==lastGood.core && status().state==='rebuild')
  assert.ok(logIncludes(status().reason,'Native sources changed'))
  assert.ok(status().files.includes('Host.swift'))
  const afterNativeEdit=versions()

  // Reverting native edits returns status cleanly to live.
  write('app/Sources/Host.swift','')
  await until(()=>status().state==='live')
  assert.deepEqual(status().files,[])

  // Native + protocol drift pauses JS/Core publishing, while CSS still hot-reloads on the last checked runtime.
  write('app/Sources/Host.swift','// pending native changes')
  write('protocol/types.ts','export interface Message { v:number }')
  await until(log=>log.includes('Native and protocol sources changed'))
  assert.deepEqual(versions(),afterNativeEdit)
  assert.equal(status().state,'paused')

  write('ui/workspace.css','body {color:green}')
  await until(()=>versions().ui!==afterNativeEdit.ui)
  const cssWhilePaused=versions()
  assert.equal(cssWhilePaused.core,afterNativeEdit.core)
  assert.equal(runtime(cssWhilePaused.ui),runtime(afterNativeEdit.ui))
  assert.equal(status().state,'paused')

  await stop()
  assert.equal(status().state,'stopped')
  assert.equal(fs.readFileSync(at('.build/live/ui.txt'),'utf8'),'legacy-ui')
  assert.equal(fs.readFileSync(at('.build/live/core.txt'),'utf8'),'legacy-core')
})

function logIncludes(text,needle) { return typeof text==='string' && text.includes(needle) }
