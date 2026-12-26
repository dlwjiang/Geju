// Exercise the real launch script in a disposable checkout. The app opener,
// watcher, installer and compiler are inert recorders. No GUI or server runs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { nativeRevision } from '../scripts/revision.mjs'

function checkout(t) {
  mkdirSync(resolve('.build/check'),{recursive:true})
  const root=mkdtempSync(resolve('.build/check/launch fixture '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const file=(name,body='')=>{
    const path=join(root,name)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,body,{mode:0o755})
    return path
  }
  const log=join(root,'actions')
  const recorder=(name,action)=>file(name,'#!/bin/bash\n'+action+'\n')
  recorder('bin/open','echo "open $1" >> "$LOG"')
  recorder('bin/codesign','echo verify >> "$LOG"')
  recorder('bin/lsof',`if [[ "$RUNNING" == 1 ]]; then exit 0; fi
    [[ "$READER" == 1 && " $* " != *" -d txt "* ]]`)
  recorder('bin/plutil',`case "$2" in
    CFBundleIdentifier) echo "$IDENTITY" ;;
    GejuDevelopmentPath) pwd ;;
    GejuNode) echo "$NODE" ;;
    GejuNativeRevision) [[ "$LEGACY" == 1 ]] || cat host-revision ;;
  esac`)
  recorder('scripts/bootstrap.sh','echo setup >> "$LOG"')
  recorder('scripts/build.sh','echo "build $1" >> "$LOG"')
  file('scripts/watch.mjs',`import {appendFileSync} from 'node:fs'
    appendFileSync(process.env.LOG,process.argv.includes('--once')?'publish\\n':
      process.argv.includes('--open')?'watch --open\\n':'watch\\n')`)
  copyFileSync('scripts/launch.sh',join(root,'scripts/launch.sh'))
  copyFileSync('scripts/revision.mjs',join(root,'scripts/revision.mjs'))
  const app=(profile)=>join(root,'dist',profile==='dev'?'geju DEV.app':'geju.app')
  function installed(profile) {
    for(const part of ['app/Shared/a.swift','app/Sources/a.swift','app/CLI/main.swift','app/Resources/a',
      'app/Upstream/a.swift','app/ProcessInfo.h','scripts/ghostty.sha256','scripts/build.sh','scripts/native.sh',
      'scripts/Icon.swift','node_modules/typescript/bin/tsc','node_modules/react/package.json',
      'node_modules/react-dom/package.json','node_modules/scheduler/package.json',
      '.build/GhosttyKit.xcframework/macos-arm64_x86_64/ghostty-internal.a',
      '.build/GhosttyKit.xcframework/macos-arm64_x86_64/Headers/ghostty.h']) {
      if(!existsSync(join(root,part))) file(part)
    }
    if(profile==='dev')file('host-revision',nativeRevision(root))
    return file('dist/'+(profile==='dev'?'geju DEV.app':'geju.app')+'/Contents/MacOS/geju')
  }
  function run(profile,args=[],extra={},expected=0) {
    writeFileSync(log,'')
    // Exercise macOS Bash 3.2 under a UTF-8 login locale, including the
    // first-build message which is skipped when reusing an existing app.
    const env={LANG:'en_US.UTF-8',PATH:[join(root,'bin'),dirname(process.execPath),'/usr/bin','/bin'].join(':'),
      LOG:log,NODE:process.execPath,IDENTITY:profile==='dev'?'io.geju.dev':'io.geju',...extra}
    const result=spawnSync('/bin/bash',['scripts/launch.sh',profile,...args],{cwd:root,env,encoding:'utf8',timeout:8000})
    assert.equal(result.status,expected,result.error?.message||result.stderr)
    return readFileSync(log,'utf8').trim().split('\n').filter(Boolean)
  }
  return {root,run,app,installed,file,recorder}
}

test('DEV prepares dependencies and delegates opening to the checked watcher',t=>{
  const {run,installed}=checkout(t)
  assert.deepEqual(run('dev'),['setup','build dev','watch --open'])
  installed('dev')
  assert.deepEqual(run('dev'),['verify','watch --open'])
  assert.deepEqual(run('dev',['--prepare']),['verify','publish'])
})

test('the fixed copy builds once, stays independent from edits and never starts a watcher',t=>{
  const {run,app,installed}=checkout(t)
  assert.deepEqual(run('stable'),['setup','build stable','open '+app('stable')])
  utimesSync(installed('stable'),1,1)
  assert.deepEqual(run('stable'),['verify','open '+app('stable')])
  assert.deepEqual(run('stable',['--prepare']),['verify'])
})

test('native identity survives clock skew and refuses legacy or mismatched live installs',t=>{
  const {run,installed,file}=checkout(t)
  installed('dev')
  assert.deepEqual(run('dev',[],{RUNNING:'1',LEGACY:'1'},1),[])
  assert.deepEqual(run('dev',[],{LEGACY:'1'}),['build dev','watch --open'])
  const source=file('app/Resources/zsh/.zshrc','new prompt')
  utimesSync(source,1,1)
  assert.deepEqual(run('dev',[],{RUNNING:'1'},1),[])
  assert.deepEqual(run('dev',[],{IDENTITY:'io.geju'},1),[])
  // Finder or a widget can hold a regular file descriptor after the app quit.
  assert.deepEqual(run('dev',[],{READER:'1'}),['build dev','watch --open'])
  assert.deepEqual(run('dev'),['build dev','watch --open'])
})

test('native build stages privately, rechecks the running target and restores an interrupted install',t=>{
  const {root,app,installed,file,recorder}=checkout(t)
  const binary=installed('dev')
  writeFileSync(binary,'old')
  copyFileSync('scripts/build.sh',join(root,'scripts/build.sh'))
  file('scripts/native.sh','slice=.build/GhosttyKit.xcframework/macos-arm64_x86_64\nswift_flags=(-mock)\nhost_flags=(-mock)\nhost_link=(-mock)')
  file('scripts/watch.mjs',`import fs from 'node:fs'
    import path from 'node:path'
    const output=process.argv[3]
    if(process.argv[2]!=='--once' || !output.startsWith(path.resolve('.build/outputs')+'/'))process.exit(1)
    fs.mkdirSync(output,{recursive:true})
    for(const group of ['ui','core'])fs.writeFileSync(path.join(output,group+'.txt'),'revision')`)
  for(const name of ['ditto','cp','iconutil','shasum'])recorder('bin/'+name,'exit 0')
  recorder('bin/lsof','[[ "$REOPEN" == 1 && -f ready ]]')
  recorder('bin/swiftc',`while [[ "$1" != "-o" ]]; do shift; done
    echo '#!/bin/bash' > "$2"
    chmod +x "$2"
    if [[ "$2" == */MacOS/geju ]]; then
      touch ready
      if [[ "$DRIFT" == 1 ]]; then echo change >> app/Sources/a.swift; fi
      if [[ "$FAIL" == 1 ]]; then exit 2; fi
    fi`)
  recorder('bin/mv',`if [[ "$DROP" == 1 && "$1" == *"/geju DEV.app" && "$2" == dist/* ]]; then exit 1; fi
    exec /bin/mv "$@"`)
  const env={PATH:[join(root,'bin'),dirname(process.execPath),'/usr/bin','/bin'].join(':'),
    LOG:join(root,'actions'),NODE:process.execPath,IDENTITY:'io.geju.dev'}
  const build=extra=>{
    if(existsSync(join(root,'ready')))rmSync(join(root,'ready'))
    return spawnSync('/bin/bash',['scripts/build.sh','dev'],{cwd:root,env:{...env,...extra},encoding:'utf8',timeout:12_000})
  }
  for(const scenario of ['FAIL','DRIFT','REOPEN','DROP']) {
    const result=build({[scenario]:'1'})
    assert.equal(result.status,scenario==='FAIL'?2:1,scenario+' '+result.stderr)
    if(scenario==='DRIFT')assert.match(result.stderr,/changed during compilation/)
    if(scenario==='REOPEN')assert.match(result.stderr,/is running/)
    assert.equal(readFileSync(binary,'utf8'),'old')
    assert.equal(existsSync(join(root,'.build/live')),false)
  }
  const ok=build({})
  assert.equal(ok.status,0,ok.stderr)
  assert.equal(readFileSync(binary,'utf8'),'#!/bin/bash\n')
  assert.equal(existsSync(app('stable')),false)
})
