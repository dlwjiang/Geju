// Exercise the real launch script in a disposable checkout. The app opener,
// watcher, installer and compiler are inert recorders. No GUI or server runs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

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
  recorder('bin/lsof','test "$RUNNING" = 1')
  recorder('bin/plutil',`case "$2" in
    CFBundleIdentifier) echo "$IDENTITY" ;;
    GejuDevelopmentPath) pwd ;;
    GejuNode) echo "$NODE" ;;
  esac`)
  recorder('scripts/bootstrap.sh','echo setup >> "$LOG"')
  recorder('scripts/build.sh','echo "build $1" >> "$LOG"')
  file('scripts/watch.mjs',`import {appendFileSync} from 'node:fs'
    appendFileSync(process.env.LOG,process.argv.includes('--once')?'publish\\n':'watch\\n')`)
  copyFileSync('scripts/launch.sh',join(root,'scripts/launch.sh'))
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
  return {run,app,installed}
}

test('first DEV launch sets up, builds, opens the app and attaches the watcher in order',t=>{
  const {run,app,installed}=checkout(t)
  assert.deepEqual(run('dev'),['setup','build dev','open '+app('dev'),'watch'])
  installed('dev')
  assert.deepEqual(run('dev'),['verify','open '+app('dev'),'watch'])
  assert.deepEqual(run('dev',['--prepare']),['verify','publish'])
})

test('the fixed copy builds once, stays independent from edits and never starts a watcher',t=>{
  const {run,app,installed}=checkout(t)
  assert.deepEqual(run('stable'),['setup','build stable','open '+app('stable')])
  utimesSync(installed('stable'),1,1)
  assert.deepEqual(run('stable'),['verify','open '+app('stable')])
  assert.deepEqual(run('stable',['--prepare']),['verify'])
})

test('stale native sources request a rebuild without touching a running app or mismatched bundle',t=>{
  const {run,app,installed}=checkout(t)
  utimesSync(installed('dev'),1,1)
  assert.deepEqual(run('dev',[],{RUNNING:'1'},1),[])
  assert.deepEqual(run('dev',[],{IDENTITY:'io.geju'},1),[])
  assert.deepEqual(run('dev'),['build dev','open '+app('dev'),'watch'])
})
