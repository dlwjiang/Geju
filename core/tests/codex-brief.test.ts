import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codexBrief } from '../src/codex-brief.ts'

const line=(x:unknown)=>Buffer.from(JSON.stringify(x)+'\n')
const request={base:'Base',developer:'Developer',prompt:'Private excerpt 👋\n第二行',sources:['S1','S2','S3','S4','S64']}
const account={account:{type:'chatgpt'}}
const thread={id:'t',ephemeral:true,environments:[],modelProvider:'openai',turns:[],path:null}
const session={isolatedDynamicTools:true,instructionSources:[],modelProvider:'openai',thread}
const turn={turn:{id:'u',status:'inProgress'}}
const item={kind:'progress',text:'Work ready 👋',sources:['S1','S64']}
const report={headline:'同步',items:[item]}
const answer={type:'agentMessage',phase:'final_answer',text:JSON.stringify(report)}
const message=(item:unknown,turnId='u',threadId='t')=>({method:'item/completed',params:{threadId,turnId,item}})
const completed=(status='completed',id='u',error:unknown=null)=>({
  method:'turn/completed',params:{threadId:'t',turn:{id,status,error,items:[]}}
})

// The adapter runs entirely in memory. These tests cannot launch a CLI,
// read a profile, or send a request to a real model.
function fixture() {
  let clock=0
  const sent:Record<string,unknown>[]=[], ended:unknown[]=[]
  const run=codexBrief(packet=>sent.push(packet),result=>ended.push(result),()=>clock)
  const receive=(packet:unknown)=>run.receive(line(packet))
  const reply=(id:number,result:unknown)=>receive({id,result})
  const login=()=>{run.input(line(request));reply(1,{})}
  const start=()=>{login();reply(2,account)}
  const ready=()=>{start();reply(3,session)}
  const active=()=>{ready();reply(4,turn)}
  const advance=(ms:number)=>{clock+=ms}
  const reject=(error:string)=>assert.deepEqual(ended,[{error}])
  return {run,sent,ended,receive,reply,login,start,ready,active,advance,reject}
}

test('a single reviewed text prompt follows login and explicit isolation, including across split UTF-8',()=>{
  const f=fixture()
  for(const byte of line(request))f.run.input(Buffer.of(byte))
  assert.deepEqual(f.sent.slice(),[{method:'initialize',id:1,params:{
    clientInfo:{name:'geju',title:'Geju',version:'1'},capabilities:{experimentalApi:true,requestAttestation:false}
  }}])
  f.reply(1,{})
  assert.deepEqual(f.sent.slice(1),[{method:'initialized'},{method:'account/read',id:2,params:{refreshToken:false}}])
  f.reply(2,account)
  assert.deepEqual(f.sent[3],{id:3,method:'thread/start',params:{
    ephemeral:true,isolatedDynamicTools:true,environments:[],dynamicTools:[],modelProvider:'openai',
    approvalPolicy:'never',sandbox:'read-only',config:{web_search:'disabled'},
    baseInstructions:request.base,developerInstructions:request.developer
  }})
  assert.ok(!JSON.stringify(f.sent).includes('Private excerpt'))
  f.reply(3,session)
  const params=f.sent[4].params as {threadId:string;input:unknown[];outputSchema:unknown}
  assert.equal(params.threadId,'t')
  assert.deepEqual(params.input,[{type:'text',text:request.prompt,text_elements:[]}])
  assert.match(JSON.stringify(params.outputSchema),/"enum":\["S1","S2","S3","S4","S64"\]/)
  f.reply(4,turn)
  for(const byte of line(message(answer)))f.run.receive(Buffer.of(byte))
  assert.deepEqual(f.ended,[])
  f.receive(completed())
  f.receive(completed())
  f.run.fail('failed')
  f.run.cancel()
  assert.deepEqual(f.ended,[report])
  assert.deepEqual(f.sent.map(packet=>packet.method),['initialize','initialized','account/read','thread/start','turn/start'])
})

test('no API key, absent account, unsupported provider or unexpected authentication change can send evidence',()=>{
  for(const a of [null,{},...['apiKey','chatgptAuthTokens','gcp','amazonBedrock'].map(type=>({type}))]) {
    const f=fixture()
    f.login()
    f.reply(2,{account:a})
    f.reply(3,session)
    f.reject('login')
    assert.equal(f.sent.length,3)
  }
  for(const authMode of [null,'apikey','headers']) {
    const f=fixture()
    f.start()
    f.receive({method:'account/updated',params:{authMode}})
    f.reply(3,session)
    f.reject('login')
    assert.equal(f.sent.length,4)
  }
})

test('silently ignored flags, inherited instructions, existing turns and environments fail closed',()=>{
  for(const change of [
    {isolatedDynamicTools:undefined},{isolatedDynamicTools:false},{isolatedDynamicTools:'true'},
    {modelProvider:undefined},{modelProvider:'custom'},{instructionSources:undefined},{instructionSources:['AGENTS.md']},
    ...[{ephemeral:false},{ephemeral:undefined},{environments:[{id:'env'}]},{environments:null},
      {modelProvider:'custom'},{path:'/saved'},{turns:[turn]}].map(change=>({thread:{...thread,...change}}))
  ]) {
    const f=fixture()
    f.start()
    f.reply(3,{...session,...change})
    f.reply(3,session)
    f.reject('unsupported')
    assert.equal(f.sent.length,4)
    assert.ok(!JSON.stringify(f.sent).includes('Private excerpt'))
  }
})

test('a malformed or out-of-sequence response never advances or echoes provider diagnostics',()=>{
  for(const bad of [null,[],{},'ok',{id:2,result:account},{id:'1',result:{}},{id:1,result:[]},{id:1}]) {
    const f=fixture()
    f.run.input(line(request))
    f.receive(bad)
    f.reject('protocol')
    assert.equal(f.sent.length,1)
  }
  for(const id of [1,2,3,4]) {
    const f=fixture()
    f.run.input(line(request))
    for(let i=1;i<id;i++)f.reply(i,[{},account,session][i-1])
    f.receive({id,error:{message:'Private excerpt and verbose provider diagnostic'}})
    f.reject(id===1 || id===3?'unsupported':'failed')
  }
})

test('never responds to server requests or accepts a tool item',()=>{
  for(const event of [
    {id:4,method:'item/commandExecution/requestApproval',params:{}},
    {id:'token',method:'account/chatgptAuthTokens/refresh',params:{}},
    {id:5,method:'item/tool/call',params:{}},
    ...['webSearch','commandExecution','hookPrompt','mcpToolCall','dynamicToolCall'].map(type=>message({type}))
  ]) {
    const f=fixture()
    f.active()
    f.receive(event)
    f.receive(message(answer))
    f.receive(completed())
    f.reject('unsupported')
    assert.equal(f.sent.length,5)
  }
})

test('early notifications stay pending until turn/start identifies the matching turn',()=>{
  const f=fixture()
  f.ready()
  const events=[
    message({...answer,text:'foreign'},'u','other'),message({...answer,text:'foreign'},'other'),
    completed('failed','other'),message({type:'reasoning'}),message({type:'userMessage'}),
    message({...answer,phase:'partial_answer'}),message({...answer,phase:'commentary'}),
    {method:'item/agentMessage/delta',params:{threadId:'t',turnId:'u',delta:'ignore'}},
    {method:'item/started',params:{threadId:'t',turnId:'u',item:answer}},
    {method:'error',params:{threadId:'t',turnId:'u',willRetry:true}},
    message(answer),completed()
  ]
  f.run.receive(Buffer.concat(events.map(line)))
  assert.deepEqual(f.ended,[])
  f.reply(4,turn)
  assert.deepEqual(f.ended,[report])
  assert.equal(f.sent.length,5)
})

test('missing phase is accepted only for an unambiguous completed message',()=>{
  for(const phase of [null,undefined]) {
    const f=fixture()
    f.active()
    f.receive(message({...answer,phase}))
    assert.deepEqual(f.ended,[])
    f.receive(completed())
    assert.deepEqual(f.ended,[report])
  }
  for(const events of [
    [],[message({...answer,phase:'commentary'})],[message({...answer,phase:'partial_answer'})],
    [message({...answer,phase:'unknown'})],[message(answer),message(answer)],
    [message({...answer,phase:null}),message(answer)],[message(answer,'other')],[message(answer,'u','other')]
  ]) {
    const f=fixture()
    f.active()
    events.forEach(f.receive)
    f.receive(completed())
    f.reject('protocol')
  }
})

test('failed turns, moderation and terminal errors discard even a complete answer',()=>{
  for(const [event,code] of [
    [completed('failed'),'failed'],[completed('interrupted'),'failed'],
    [completed('completed','u',{message:'internal'}),'failed'],
    [completed('failed','u',{codexErrorInfo:'usageLimitExceeded'}),'limit'],
    [{method:'error',params:{threadId:'t',turnId:'u',willRetry:false,error:{codexErrorInfo:'unauthorized'}}},'login']
  ] as const) {
    const f=fixture()
    f.active()
    f.receive(message(answer))
    f.receive(event)
    f.receive(completed())
    f.reject(code)
  }
  const f=fixture()
  f.active()
  f.receive(message({...answer,moderation:{moderated:true}}))
  f.receive(completed())
  f.reject('failed')
})

test('malformed, oversized, duplicate and unreviewed input is rejected before startup',()=>{
  for(const bad of [
    Buffer.from('wrong\n'),Buffer.of(0xff,10),Buffer.alloc(65_537,32),Buffer.concat([line(request),line(request)]),
    ...[{base:''},{developer:' '},{prompt:1},{extra:true},{sources:[]},
      ...['S0','S01','S65','S1','S2\n','pane','',42].map(id=>({sources:['S1',id]}))
    ].map(change=>line({...request,...change}))
  ]) {
    const f=fixture()
    f.run.input(bad)
    f.reject('protocol')
    assert.deepEqual(f.sent,[])
  }
  const f=fixture()
  f.start()
  f.run.input(line(request))
  f.reply(3,session)
  f.reject('protocol')
  assert.equal(f.sent.length,4)
})

test('UTF-8 framing, event size and early queue are bounded before parsing untrusted output',()=>{
  for(const bad of [
    Buffer.from('{oops}\n'),Buffer.concat([Buffer.from('{"notice":"'),Buffer.of(0xff),Buffer.from('"}\n')]),
    Buffer.alloc(256*1024+1,32),Buffer.concat(Array(33).fill(line(message(answer))))
  ]) {
    const f=fixture()
    f.ready()
    f.run.receive(bad)
    f.reject('protocol')
  }
})

test('strict report limits apply locally, including unique evidence, scalar length and no extra properties',()=>{
  for(const bad of [
    null,[],{...report,command:'open'},{...report,headline:' '},{...report,headline:'\ud800'},
    {...report,headline:'👋'.repeat(221)},{...report,items:[]},{...report,items:Array(7).fill(item)},
    ...[{kind:'other'},{url:'link'},{text:''},{text:'\u202eunsafe'},{text:'\x1b[31m'},
      {text:'👋'.repeat(461)},{sources:['S1','S1']},{sources:['S5']},{sources:[]},{sources:request.sources}
    ].map(change=>({...report,items:[{...item,...change}]}))
  ]) {
    const f=fixture()
    f.active()
    f.receive(message({...answer,text:JSON.stringify(bad)}))
    f.receive(completed())
    f.reject('protocol')
  }
  for(const text of ['\u0060\u0060\u0060json\n'+answer.text,'not JSON',' '.repeat(32*1024)+answer.text]) {
    const f=fixture()
    f.active()
    f.receive(message({...answer,text}))
    f.receive(completed())
    f.reject('protocol')
  }
  const valid={headline:'👋'.repeat(220),items:Array(6).fill({...item,text:'👋'.repeat(460),sources:['S1','S2','S3','S64']})}
  const f=fixture()
  f.active()
  f.receive(message({...answer,text:JSON.stringify(valid)}))
  f.receive(completed())
  assert.deepEqual(f.ended,[valid])
})

test('one absolute deadline spans initialization, login and the turn, including late buffered completions',()=>{
  const f=fixture()
  f.start()
  f.advance(89_999)
  f.reply(3,session)
  f.receive(message(answer))
  f.receive(completed())
  f.advance(1)
  f.reply(4,turn)
  f.reject('timeout')
  const g=fixture()
  g.start()
  g.advance(90_001)
  g.reply(3,session)
  g.reject('timeout')
  assert.equal(g.sent.length,4)
})

test('parent cancellation or child death is final, even if valid buffered events follow',()=>{
  for(const cancel of [true,false]) {
    const f=fixture()
    f.active()
    f.receive(message(answer))
    if(cancel)f.run.cancel()
    else f.run.fail('failed')
    f.receive(completed())
    f.run.fail('timeout')
    assert.deepEqual(f.ended,[cancel?null:{error:'failed'}])
  }
})
