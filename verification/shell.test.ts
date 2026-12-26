import assert from 'node:assert/strict'
import { mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'

const cli=path.resolve('.build/check/geju')
const common={LANG:'en_US.UTF-8',PATH:'/usr/bin:/bin:/usr/sbin:/sbin'}
function scratch() {
  const root=mkdtempSync(path.resolve('.build/check/fake home '))
  const bin=path.join(root,'bin')
  mkdirSync(bin)
  return {root,bin,cleanup(){rmSync(root,{force:true,recursive:true})}}
}
test('login zsh reads the original startup chain once, preserves aliases and runs the selected agent once',()=>{
  const {root,bin,cleanup}=scratch()
  try {
    const stub=path.join(bin,'geju')
    const log=path.join(root,'events')
    writeFileSync(stub,'#!/bin/sh\nprintf "<%s>" "$@" >> "$LOG"\nprintf "\\n" >> "$LOG"\n',{mode:0o700})
    writeFileSync(path.join(root,'.zshenv'),'print -r -- env >> "$LOG"\n')
    writeFileSync(path.join(root,'.zprofile'),'print -r -- profile >> "$LOG"\n')
    writeFileSync(path.join(root,'.zshrc'),'print -r -- rc >> "$LOG"\nalias claude="print custom"\nagy(){ print local-agy; }\n')
    const env={...common,HOME:root,ZDOTDIR:path.resolve('app/Resources/zsh'),GEJU_BIN:stub,LOG:log,
      GEJU_ORIGINAL_ZDOTDIR:root,GEJU_CAP:'isolated',GEJU_START_AGENT:'codex',GEJU_START_RESUME:'test-ID'}
    const result=spawnSync('/bin/zsh',['-ilc',[
      '[[ -z $ZDOTDIR && $HISTFILE == "$HOME/.zsh_history" ]] || exit 91','[[ $+aliases[claude] == 1 && $+functions[agy] == 1 ]] || exit 92',
      '[[ $+functions[codex] == 1 && $+functions[gemini] == 1 ]] || exit 93',
      '[[ -z $GEJU_START_AGENT && -z $GEJU_START_RESUME ]] || exit 94',
      '_geju_prompt','_geju_prompt','codex --help "a b"','gemini "hello world"','_geju_prompt',
    ].join('\n')],{env,cwd:root,encoding:'utf8',timeout:5000})
    assert.equal(result.status,0,result.stderr)
    assert.deepEqual(readFileSync(log,'utf8').trim().split('\n'),[
      'env','profile','rc','<prompt>','<run><codex><resume><test-ID>','<prompt>',
      '<run><codex><--help><a b>','<run><gemini><hello world>','<prompt>'
    ])
  } finally {cleanup()}
})
test('the native CLI resolves the current NVM-style PATH, preserves argv and drops shell credentials',()=>{
  const {root,bin,cleanup}=scratch()
  try {
    const stub='#!/bin/sh\n[ -z "$GEJU_CAP" ] || exit 42\nprintf "<%s>" "$@"\n'
    writeFileSync(path.join(bin,'codex'),stub,{mode:0o700})
    const env={...common,HOME:root,PATH:bin+':'+common.PATH,GEJU_CAP:'never-forward'}
    const reply=spawnSync(cli,['run','codex','exec','two words','$literal'],{env,cwd:root,encoding:'utf8'})
    assert.equal(reply.status,0,reply.stderr)
    assert.equal(reply.stdout,'<exec><two words><$literal>')
    const missing=spawnSync(cli,['run','gemini'],{env,cwd:root,encoding:'utf8'})
    assert.equal(missing.status,127)
    assert.match(missing.stderr,/current PATH/)
  } finally {cleanup()}
})
test('the scoped stdio CLI advertises its ten tools and fails closed without a geju launch',()=>{
  const frames=[
    {id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'},
    {id:3,method:'tools/call',params:{name:'inbox',arguments:{}}},
    {id:4,method:'tools/call',params:{name:'memory_wake',arguments:{}}},
    {id:5,method:'tools/call',params:{name:'keys',arguments:{}}},
    {id:6,method:'ping'}
  ]
  const result=spawnSync(cli,['mcp'],{env:common,encoding:'utf8',input:frames.map(frame=>JSON.stringify({jsonrpc:'2.0',...frame})+'\n').join('')})
  assert.equal(result.status,0,result.stderr)
  const replies=result.stdout.trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(replies.length,6)
  assert.equal(replies[0].result.protocolVersion,'2025-06-18')
  assert.deepEqual(replies[1].result.tools.map((tool:{name:string})=>tool.name),[
    'peers','inbox','send','claim','reply','cancel',
    'memory_wake','memory_zoom','memory_recall','memory_note'
  ])
  assert.equal(replies[2].result.content[0].text,'outside_geju')
  assert.equal(replies[3].result.content[0].text,'outside_geju')
  assert.equal(replies[4].result.content[0].text,'unknown_tool')
  assert.deepEqual(replies[5].result,{})
})
test('geju statusline renders the Dark Trench ANSI chip bar immediately even without a live host socket',()=>{
  const payload=JSON.stringify({
    model:{display_name:'Gemini Neon (High)',id:'gemini-4-neon-high'},
    agent_state:'idle',
    cycle_mode:'auto',
    sandbox:{enabled:true},
    vcs:{branch:'main',dirty:false},
    context_window:{used_percentage:60},
    quota:{neon:{remaining_fraction:0,reset_in_seconds:338400}},
    terminal_width:120
  })
  const env={...common,GEJU_SOCK:'/tmp/geju-missing-test.sock',GEJU_LAUNCH:'dead-launch',GEJU_SURFACE:'s1'}
  const result=spawnSync(cli,['statusline'],{env,encoding:'utf8',input:payload})
  assert.equal(result.status,0,result.stderr)
  assert.ok(result.stdout.endsWith('\n'))
  assert.match(result.stdout,/\x1b\[38;2;/)
  for (const token of ['●','Gemini Neon','▪▪▪','▫','auto','sandbox','main','60%','◔ 0%','3d22h']) {
    assert.ok(result.stdout.includes(token),`missing ${token} in ${JSON.stringify(result.stdout)}`)
  }
})
