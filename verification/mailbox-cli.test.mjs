import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import test from 'node:test'
import {Store} from '../core/src/store.ts'
import {sample} from './fake.ts'

test('Swift CLI and MCP produce the same scoped mailbox calls and support recovery without a live app',
  {skip:process.platform!=='darwin'},t=>{
  mkdirSync('.build/swift-cache',{recursive:true})
  const dir=mkdtempSync(resolve('.build/bus-fixture-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cli=join(dir,'geju')
  const shared=readdirSync('app/Shared').filter(name=>name.endsWith('.swift') && name!=='LocalSocket.swift')
  const build=spawnSync('swiftc',['-swift-version','5','-module-cache-path','.build/swift-cache',
    ...shared.map(name=>join('app/Shared',name)),'verification/mailbox/Wire.swift','app/CLI/main.swift','-o',cli],
    {encoding:'utf8',timeout:90_000})
  assert.equal(build.status,0,build.stderr)

  const state=sample(), store=new Store(':memory:',state.epoch,'1')
  t.after(()=>store.close())
  store.fold(state)
  const exec=(surface,args,input='',status=0)=>{
    const env={GEJU_SOCK:'offline-fixture',GEJU_SURFACE:surface,GEJU_LAUNCH:'example',GEJU_CHIEF:surface==='chief'?'1':'0'}
    const result=spawnSync(cli,args,{env,encoding:'utf8',input,timeout:5000})
    assert.equal(result.status,status,result.stderr)
    return result.stdout
  }
  const status=JSON.stringify({model_name:'Example',agent_state:'running',context_pct:65})
  assert.equal(exec('busy',['statusline'],status),'')
  assert.match(exec('unknown',['statusline'],status),/65%/)
  const stop={turn_id:'turn',hook_event_name:'Stop',last_assistant_message:'sample reply'}
  const hook=(surface,fields)=>exec(surface,['hook','Stop'],JSON.stringify(fields))
  assert.equal(hook('brief-off',stop),'available\n')
  assert.equal(hook('brief-on',stop),'available\nsample reply\n')
  assert.equal(hook('brief-on',{...stop,interrupted:true}),'metadata\n')
  assert.equal(hook('brief-on',{...stop,parent_turn_id:'parent'}),'metadata\n')
  const apply=body=>{
    assert.equal(body.op,'bus')
    assert.equal(body.launch,'example')
    return store.handle({workspace:'project',type:'agent',actor:body.surface,incarnation:'2',method:body.method,args:body.args})
  }
  const run=(actor,...args)=>apply(JSON.parse(exec(actor,args)))
  const mcp=(actor,frames)=>exec(actor,['mcp'],frames.map((frame,i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,...frame})+'\n')
    .join('')).trim().split('\n').map(line=>JSON.parse(line).result)
  const call=(name,args)=>({method:'tools/call',params:{name,arguments:args}})
  const args=['send','--nonce','once','b','review','the parser']
  const {task}=run('a',...args)
  assert.equal(run('a',...args).task,task)
  assert.equal(run('b','inbox').items[0].state,'Pending')
  const [catalog,typo,pending,claim,recovery,unsupported]=mcp('b',[
    {method:'tools/list'},call('claim',{task,reocver:true}),call('inbox',{task,before:task}),
    call('claim',{task}),call('claim',{task,recover:true}),call('fleet_status',{})
  ])
  const spec=name=>catalog.tools.find(tool=>tool.name===name).inputSchema
  assert.equal(spec('claim').properties.recover.type,'boolean')
  assert.deepEqual(Object.keys(spec('inbox').properties).sort(),['before','task'])
  assert.equal(typo.content[0].text,'invalid_request')
  assert.equal(pending.content[0].text,'invalid_request')
  assert.equal(unsupported.content[0].text,'unknown_tool')
  assert.equal(apply(JSON.parse(claim.content[0].text)).text,'review the parser')
  const recovered=apply(JSON.parse(recovery.content[0].text))
  assert.equal(recovered.recovered,true)
  assert.deepEqual(run('b','claim','--recover',task),recovered)
  const child=run('b','send','--parent',task,'--nonce','child','c','check UTF-8')
  run('b','cancel',child.task)
  run('b','reply',task,'looks','good')
  assert.equal(run('b','reply',task,'looks good').replayed,true)
  assert.equal(run('a','inbox','--task',task).results[0].result,'looks good')
  assert.deepEqual(run('a','inbox','--before',task).results,[])
  exec('a',['send','--nonce','missing'],undefined,64)
  exec('a',['send','--nonce','--parent','x','b','bad'],undefined,64)
  exec('b',['claim',task,'--recover'],undefined,64)
  const [chief]=mcp('chief',[{method:'tools/list'}])
  assert.ok(chief.tools.some(tool=>tool.name==='fleet_status'))
  assert.ok(!chief.tools.some(tool=>tool.name==='claim'))
})
