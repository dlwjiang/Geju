// One invocation per reviewed briefing. Keep both the input and app-server
// traffic out of the long-lived controller, logs, arguments and environment.
import { spawn } from 'node:child_process'
import { isAbsolute } from 'node:path'

type Failure='login'|'unsupported'|'protocol'|'failed'|'timeout'|'unavailable'|'limit'
type Request={base:string;developer:string;prompt:string;sources:string[]}
type Report={headline:string;items:{text:string;kind:'progress'|'decision'|'risk';sources:string[]}[]}
type Result=Report|{error:Failure}
type ObjectValue=Record<string,unknown>
const inputLimit=64*1024, outputLimit=32*1024, deadline=90_000
const object=(x:unknown):x is ObjectValue=>!!x && typeof x==='object' && !Array.isArray(x)
const text=(x:unknown):x is string=>typeof x==='string' && !!x.trim() && !/\p{Cs}/u.test(x)
const empty=(x:unknown)=>Array.isArray(x) && x.length===0
const kinds=['progress','decision','risk']

function providerError(error:unknown):Failure {
  const code=object(error)?error.codexErrorInfo:null
  if(code==='unauthorized')return 'login'
  if(code==='usageLimitExceeded' || code==='rateLimitExceeded' || code==='sessionBudgetExceeded')return 'limit'
  return 'failed'
}

function validRequest(x:unknown):x is Request {
  return object(x) && Object.keys(x).length===4 && text(x.base) && text(x.developer) && text(x.prompt) &&
    Array.isArray(x.sources) && x.sources.length>0 && x.sources.length<=64 &&
    x.sources.every(s=>typeof s==='string' && /^S(?:[1-9]|[1-5]\d|6[0-4])$/.test(s)) &&
    new Set(x.sources).size===x.sources.length
}

function outputSchema(sources:string[]) {
  return {
    type:'object',additionalProperties:false,required:['headline','items'],
    properties:{headline:{type:'string'},items:{
      type:'array',minItems:1,maxItems:6,items:{
        type:'object',additionalProperties:false,required:['text','kind','sources'],
        properties:{text:{type:'string'},kind:{type:'string',enum:kinds},
          sources:{type:'array',minItems:1,maxItems:4,items:{type:'string',enum:sources}}}
      }
    }}
  }
}

function validReport(x:unknown,sources:string[]):x is Report {
  const label=(s:unknown,max:number)=>text(s) && [...s].length<=max && !/[\p{Cc}\p{Bidi_Control}]/u.test(s)
  return object(x) && Object.keys(x).length===2 && label(x.headline,220) &&
    Array.isArray(x.items) && x.items.length>=1 && x.items.length<=6 &&
    x.items.every(item=>object(item) && Object.keys(item).length===3 && label(item.text,460) &&
      typeof item.kind==='string' && kinds.includes(item.kind) &&
      Array.isArray(item.sources) && item.sources.length>=1 && item.sources.length<=4 &&
      new Set(item.sources).size===item.sources.length && item.sources.every(s=>sources.includes(s)))
}

// Read bytes through LF before decoding. Codex echoes user input and sends
// deltas, so its event stream has a separate ceiling from the actual report.
class Lines {
  private held:Buffer[]=[]
  private size=0
  push(chunk:Buffer,limit:number,consume:(value:unknown)=>boolean) {
    while(chunk.length) {
      const stop=chunk.indexOf(10)
      const piece=stop<0 ? chunk : chunk.subarray(0,stop)
      this.size+=piece.length
      if(this.size>limit) throw new Error()
      this.held.push(piece)
      if(stop<0)return
      const line=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(this.held,this.size))
      this.size=0
      this.held=[]
      if(!consume(JSON.parse(line)))return
      chunk=chunk.subarray(stop+1)
    }
  }
}

// The transport supplies bytes and owns the lifetime of its process group.
// No retry or alternate transport can resubmit the user's prompt.
export function codexBrief(send:(packet:ObjectValue)=>void,finish:(result:Result|null)=>void,
                           now:()=>number=()=>performance.now()) {
  const ends=now()+deadline
  const parent=new Lines(), server=new Lines()
  let done=false, received=0, pending=0
  let request:Request, threadId='', turnId=''
  let answer:string|undefined
  const early:{method:string;params:ObjectValue}[]=[]
  function stop(result:Result|null) {
    if(done)return
    done=true
    finish(result)
  }
  function fail(error:Failure){stop({error})}
  function active() {
    if(!done && now()>=ends)fail('timeout')
    return !done
  }
  function rpc(id:number,method:string,params:ObjectValue) {
    pending=id
    send({id,method,params})
  }
  function start(value:unknown) {
    if(!validRequest(value))return fail('protocol')
    request=value
    rpc(1,'initialize',{clientInfo:{name:'geju',title:'Geju',version:'1'},
      capabilities:{experimentalApi:true,requestAttestation:false}})
  }
  function response(result:ObjectValue) {
    switch(pending) {
      case 1:
        send({method:'initialized'})
        return rpc(2,'account/read',{refreshToken:false})
      case 2:
        if(!object(result.account) || result.account.type!=='chatgpt')return fail('login')
        return rpc(3,'thread/start',{
          ephemeral:true,isolatedDynamicTools:true,dynamicTools:[],environments:[],
          modelProvider:'openai',sandbox:'read-only',approvalPolicy:'never',config:{web_search:'disabled'},
          baseInstructions:request.base,developerInstructions:request.developer
        })
      case 3: {
        // Older CLIs can silently ignore experimental request fields. Require
        // positive confirmation of the actual policy before sending any data.
        const t=result.thread
        if(result.isolatedDynamicTools!==true || result.modelProvider!=='openai' || !empty(result.instructionSources) ||
           !object(t) || t.ephemeral!==true || !empty(t.environments) ||
           (t.modelProvider!==undefined && t.modelProvider!=='openai') || t.path!=null ||
           (t.turns!==undefined && !empty(t.turns)))return fail('unsupported')
        if(!text(t.id))return fail('protocol')
        threadId=t.id
        return rpc(4,'turn/start',{threadId,input:[{type:'text',text:request.prompt,text_elements:[]}],
          outputSchema:outputSchema(request.sources)})
      }
      case 4: {
        if(!object(result.turn) || !text(result.turn.id))return fail('protocol')
        if(result.turn.status==='failed' || result.turn.status==='interrupted')return fail(providerError(result.turn.error))
        if(result.turn.status!=='inProgress' && result.turn.status!=='completed')return fail('protocol')
        turnId=result.turn.id
        pending=0
        // An event can beat the turn/start response on stdio. Bind these to
        // the acknowledged turn before interpreting any assistant messages.
        for(const event of early)if(active())turnEvent(event.method,event.params)
        early.length=0
        return
      }
      default:return fail('protocol')
    }
  }
  function turnEvent(method:string,p:ObjectValue) {
    if(method==='turn/completed') {
      if(!object(p.turn) || !text(p.turn.id))return fail('protocol')
      if(p.turn.id!==turnId)return
      if(p.turn.status!=='completed' || p.turn.error!=null)return fail(providerError(p.turn.error))
      if(answer===undefined)return fail('protocol')
      const report:unknown=JSON.parse(answer)
      if(!validReport(report,request.sources))return fail('protocol')
      if(Buffer.byteLength(JSON.stringify(report))+1>outputLimit)return fail('protocol')
      return stop(report)
    }
    if(!text(p.turnId))return fail('protocol')
    if(p.turnId!==turnId)return
    if(method==='error') {
      if(p.willRetry!==true)fail(providerError(p.error))
      return
    }
    const item=p.item
    if(!object(item))return fail('protocol')
    if(item.type==='userMessage' || item.type==='reasoning')return
    if(item.type!=='agentMessage')return fail('unsupported')
    if(method==='item/started' || item.phase==='commentary' || item.phase==='partial_answer')return
    // Legacy models omit phase. Accept only one unambiguous candidate, and
    // never publish a draft or combine text from different items or deltas.
    if((item.phase!=null && item.phase!=='final_answer') || answer!==undefined || !text(item.text))return fail('protocol')
    if(Buffer.byteLength(item.text)>outputLimit)return fail('protocol')
    if(object(item.moderation) && item.moderation.moderated===true)return fail('failed')
    answer=item.text
  }
  function packet(value:unknown) {
    if(!object(value))return fail('protocol')
    if('id' in value) {
      if('method' in value)return fail('unsupported') // never answer approvals or other server requests
      if(!pending || value.id!==pending)return fail('protocol')
      if('error' in value)return fail(pending===1 || pending===3?'unsupported':
        providerError(object(value.error)?value.error.data:null))
      if(!object(value.result))return fail('protocol')
      return response(value.result)
    }
    const {method,params}=value
    if(!text(method))return fail('protocol')
    if(method==='account/updated' && request && pending!==1 && pending!==2 &&
       (!object(params) || (params.authMode!=='chatgpt' && params.authMode!=='chatgptAuthTokens')))return fail('login')
    if(!['item/started','item/completed','turn/completed','error'].includes(method))return
    if(!object(params) || !text(params.threadId))return fail('protocol')
    if(!threadId || params.threadId!==threadId)return
    if(turnId)return turnEvent(method,params)
    if(early.length>=32)return fail('protocol')
    early.push({method,params})
  }
  function read(chunk:Buffer,fromParent:boolean) {
    if(!active())return
    if(fromParent && (request || chunk.indexOf(10)>=0 && chunk.indexOf(10)!==chunk.length-1))return fail('protocol')
    if(!fromParent && (received+=chunk.length)>8*1024*1024)return fail('protocol')
    try {
      const lines=fromParent?parent:server
      lines.push(chunk,fromParent?inputLimit:256*1024,value=>{
        if(active())(fromParent?start:packet)(value)
        return !done
      })
    } catch {fail('protocol')}
  }
  return {
    input:(chunk:Buffer)=>read(chunk,true),
    receive:(chunk:Buffer)=>read(chunk,false),
    cancel:()=>stop(null),fail
  }
}

function main() {
  process.umask(0o077)
  const executable=process.argv[2]
  let group:number|undefined
  let write:((message:string)=>void)|undefined
  function cleanup() {
    if(!group)return
    // Codex may be an npm wrapper around a native executable. Signal only
    // the private group created here, including if the wrapper has exited.
    try {process.kill(-group,'SIGKILL')}catch{}
    group=undefined
  }
  function send(packet:ObjectValue) {
    if(!write) {
      if(!executable || !isAbsolute(executable))return run.fail('unavailable')
      const {PATH,HOME,TMPDIR,LANG}=process.env
      try {
        const child=spawn(executable,['app-server','--listen','stdio://'],{
          env:{PATH,HOME,TMPDIR,LANG},stdio:['pipe','pipe','ignore'],detached:true
        })
        group=child.pid
        child.on('error',()=>run.fail('unavailable'))
        child.once('exit',cleanup)
        child.stdin.on('error',()=>run.fail('failed'))
        child.stdout.on('error',()=>run.fail('failed'))
        child.stdout.on('data',run.receive)
        child.stdout.on('end',()=>run.fail('failed'))
        write=message=>child.stdin.write(message)
      } catch {return run.fail('unavailable')}
    }
    write(JSON.stringify(packet)+'\n')
  }
  const run=codexBrief(send,result=>{
    cleanup()
    if(!result)process.exit(0)
    process.stdout.write(JSON.stringify(result)+'\n',()=>process.exit(0))
  })
  process.on('exit',cleanup)
  for(const signal of ['SIGTERM','SIGINT','SIGHUP'])process.on(signal,run.cancel)
  process.on('uncaughtException',()=>run.fail('failed'))
  process.on('unhandledRejection',()=>run.fail('failed'))
  process.stdout.on('error',()=>process.exit(1))
  process.stdin.on('error',run.cancel)
  process.stdin.on('end',run.cancel)
  process.stdin.on('close',run.cancel)
  process.stdin.on('data',run.input)
  setTimeout(()=>run.fail('timeout'),deadline)
}

// Node 23 supports TypeScript stripping but predates import.meta.main.
if(import.meta.main ?? process.argv[1]===import.meta.filename)main()
