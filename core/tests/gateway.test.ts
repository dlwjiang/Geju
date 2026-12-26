import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable, Duplex } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { gateway } from '../src/gateway.ts'
import { type Fields } from '../src/domain.ts'
import { boot, FakeHost } from '../../verification/fake.ts'
import { type SessionRecord } from '../../relay/src/auth.ts'
import { TermPrismManager } from '../../relay/src/termprism.ts'
import { WebSocketConnection } from '../../relay/src/ws.ts'

// No listeners or outbound connections. Deliver synthetic requests directly
// to the production request handler, including the real cookie and CSRF code.
function simulation(control=false, sessions:SessionRecord[]=[]) {
  const host = new FakeHost()
  const config = boot()
  config.relay={enabled:true,workspace:'project',control,base:'http://127.0.0.1:4382',secret:'s'.repeat(64),sessions}
  const calls:Fields[]=[]
  const handle=gateway(config,{
    async call(op,fields) {
      if(op==='sessions') {sessions=fields?.sessions as SessionRecord[];return {}}
      if(op==='reviews') return {reviews:[{review:'pending'}]}
      if(op==='review'){calls.push({op,...fields});return {ok:true}}
      return host.call(op,fields)
    }
  },()=>({
    tickets:[],tasks:[],approvals:[],chat:[],relayRunning:true,
    memory:{workspace:'project',revision:'0',leafCount:0,liveCount:0,redactedCount:0,nodeCount:0,
      wakeChars:0,budgetChars:3200,wake:[],roots:[],recent:[],focus:null,matches:null,disclosed:{}}
  }),async body=>{calls.push(body);return {ok:true}})
  handle.client.update(host.state)
  const {bridge}=handle
  async function http(url:string, body?:Fields, cookie='', extraHeaders:Fields={}) {
    assert.equal(bridge.server.listening,false)
    const req=Object.assign(Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]),{
      socket:{remoteAddress:'127.0.0.1'},url,method:body?'POST':'GET',
      headers:{host:'127.0.0.1:4382',origin:'http://127.0.0.1:4382','content-type':'application/json',cookie,...extraHeaders},
    })
    const result={status:0,body:{} as Fields,text:'',cookie:'',headers:{} as Record<string,string>}
    const res={
      writeHead(status:number,headers:Record<string,string>) {
        result.status=status;result.headers=headers
        result.cookie=(headers['Set-Cookie']||'').split(';')[0]
      },
      end(payload:Buffer|string) {
        result.text=payload?.toString()||''
        if (url.startsWith('/api/') && result.text) result.body=JSON.parse(result.text)
      }
    }
    await bridge.handleRequest(req as unknown as IncomingMessage,res as unknown as ServerResponse)
    assert.equal(bridge.server.listening,false)
    return result
  }
  async function pair() {
    const {code}=bridge.sessions.createPairingCode(120000)
    const reply=await http('/api/auth/pair/redeem',{code})
    assert.equal(reply.status,200,reply.text)
    assert.match(reply.cookie,/geju.*_session=/)
    assert.match(reply.headers['Set-Cookie'],/HttpOnly/i)
    assert.match(reply.headers['Set-Cookie'],/SameSite=Strict/i)
    return {cookie:reply.cookie,code}
  }
  return {host,http,pair,calls,saved:()=>sessions}
}

test('one-use phone pairing, same-origin writes and session handoff across a hot swap',async()=>{
  const app=simulation()
  assert.equal((await app.http('/api/state')).status,401)
  assert.equal((await app.http('/api/geju')).status,401)
  const {cookie,code}=await app.pair()
  assert.equal((await app.http('/api/auth/pair/redeem',{code})).status,401)
  assert.equal((await app.http('/api/geju',{},cookie,{origin:'https://elsewhere.invalid'})).status,403)
  assert.equal((await app.http('/api/geju',{},cookie,{'content-type':'text/plain'})).status,415)
  assert.equal(app.saved().length,1)
  const next=simulation(false,app.saved())
  const state=await next.http('/api/state',undefined,cookie)
  assert.equal(state.status,200,state.text)
  assert.equal(state.body.gejuControl,false)
  assert.equal(state.body.gejuPush,false)
  assert.ok(!state.text.includes('private'))
  const data=await next.http('/api/geju',undefined,cookie)
  assert.deepEqual(data.body.reviews,[])
  assert.equal((await next.http('/api/auth/logout',{},cookie)).status,200)
  assert.equal(next.saved().length,0)
  assert.equal((await next.http('/api/geju',undefined,cookie)).status,401)
  assert.equal((await simulation().http('/api/geju',undefined,cookie)).status,401)
})

test('read-only Relay exposes one workspace and no terminal, agent, or device writes',async()=>{
  const app=simulation()
  const {cookie}=await app.pair()
  for(const route of ['geju','send','key','notifications/read','surfaces/close','workspaces','push/subscribe','caffeinate','termprism/setup']) {
    assert.equal((await app.http('/api/'+route,{surface:'a',key:'down'},cookie)).status,403,route)
  }
  assert.equal((await app.http('/api/fs/dirs',undefined,cookie)).status,403)
  assert.equal((await app.http('/api/diff?workspace=private',undefined,cookie)).status,404)
  const screen=await app.http('/api/screen?surface=a&workspace=project',undefined,cookie)
  assert.equal(screen.status,200,screen.text)
  assert.equal(screen.body.text,'hello')
  assert.equal(screen.body.permit,undefined)
  assert.equal(app.host.messages.length,0)
  assert.equal(app.calls.length,0)
})

test('interactive phone stages a draft once, scopes actions and forwards a bound tool decision',async()=>{
  const app=simulation(true)
  const {cookie}=await app.pair()
  const screen=await app.http('/api/screen?surface=a&workspace=project',undefined,cookie)
  assert.equal(screen.body.permit,'one')
  const draft={workspace:'project',surface:'a',text:'check the build',submit:false,permit:screen.body.permit}
  const sent=await app.http('/api/send',draft,cookie)
  assert.equal(sent.status,200,sent.text)
  assert.equal(app.host.messages[0].op,'text')
  assert.ok(!('submit' in app.host.messages[0]))
  assert.notEqual((await app.http('/api/send',draft,cookie)).status,200)
  assert.equal(app.host.messages.length,1)
  const decision={action:'reviewTool',target:'a',incarnation:'2',revision:'4',review:'pending',digest:'confirmed',choice:'deny'}
  assert.equal((await app.http('/api/geju',{...decision,workspace:'private',command:'not accepted'},cookie)).status,200)
  assert.deepEqual(app.calls[0],{op:'review',workspace:'project',surface:'a',incarnation:'2',revision:'4',
    review:'pending',digest:'confirmed',choice:'deny'})
  assert.equal((await app.http('/api/geju',{action:'askChief',text:'status',workspace:'private',nonce:'u',credentials:'ignored'},cookie)).status,200)
  assert.deepEqual(app.calls[1],{type:'phone',workspace:'project',action:'askChief',text:'status',nonce:'u'})
  assert.equal((await app.http('/api/geju',{action:'memoryNote',text:'ship v1',workspace:'private',nonce:'m1',seq:'0',mode:'clear'},cookie)).status,200)
  assert.deepEqual(app.calls[2],{type:'phone',workspace:'project',action:'memoryNote',text:'ship v1',nonce:'m1'})
})

test('the WebSocket transport emits one close and cannot send after disconnection',()=>{
  const frames:Buffer[]=[]
  const io=new Duplex({read(){},write(chunk,_enc,cb){frames.push(chunk);cb()}})
  const ws=new WebSocketConnection(io)
  let closed=0
  ws.on('close',()=>closed++)
  assert.equal(ws.isOpen,true)
  assert.equal(ws.sendText('hi'),true)
  ws.close()
  ws.close()
  assert.equal(ws.isOpen,false)
  assert.equal(ws.sendText('later'),false)
  assert.equal(closed,1)
  assert.deepEqual(frames.map(f=>f[0]&15),[1,8])
})

test('the bundled TermPrism worker loads its local model and reuses a parsed screen',async()=>{
  const prism=new TermPrismManager()
  try {
    assert.equal(prism.getStatus().source,'bundle')
    const text='› Inspect the files\n\n• Read src/main.ts\n\n  ✓ Done in 0.2s\n'
    const result=await prism.parseSurface('a',text,{paneWidth:90})
    assert.equal(prism.getStatus().loaded,true)
    assert.ok(result.blocks.length)
    const cached=await prism.parseSurface('a',text,{paneWidth:90})
    assert.deepEqual(cached.blocks,result.blocks)
  } finally { await prism.dispose() }
})
