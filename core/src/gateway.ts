import { createBridgeServer } from '../../relay/src/server.ts'
import { loadConfig, validateStartupConfig } from '../../relay/src/config.ts'
import { GejuClient } from './relay-client.ts'
import { type Boot,type Transport } from './link.ts'
import { type Fields, requireFact, isID } from './domain.ts'
import type { Board } from '../../protocol/types.ts'

// The caller has already opted in on the Mac. Never source ambient BRIDGE_*,
// port, Tailscale identity headers or another app's cmux settings.
export function gateway(boot:Boot,api:Transport,board:()=>Board,perform:(body:Fields)=>Promise<Fields>) {
  const {workspace,base,secret,control}=boot.relay
  requireFact(boot.relay.enabled && base && secret && isID(workspace),'no_policy')
  const url = new URL(base)
  requireFact((url.protocol==='https:' && url.hostname.endsWith('.ts.net')) ||
    base==='http://127.0.0.1:'+boot.port,'invalid_origin')
  requireFact(!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/','invalid_origin')
  const config=loadConfig({
    HOST:'127.0.0.1',PORT:String(boot.port),PUBLIC_URL:base,BRIDGE_TOKEN:secret,
    ALLOW_TAILSCALE_HEADER:'0',COOKIE_SECURE:url.protocol==='https:'?'true':'false',
    MAX_SSE_CLIENTS:'8', MAX_SSE_PER_IDENTITY:'4',STATE_POLL_MS:'3500',
  })
  validateStartupConfig(config)
  const client=new GejuClient(api,workspace,control===true)
  const bridge=createBridgeServer(config,client,{
    geju:{control:control===true,board,
      restore:boot.relay.sessions,
      updateSessions:async sessions=>{await api.call('sessions',{workspace,sessions})},
      push:boot.relay.push===true,
      reviews:async()=> (await api.call('reviews',{workspace})).reviews,
      request:async req=>{
      requireFact(control===true,'read_only')
      if(req.action==='reviewTool') {
        const fields:Fields={workspace,surface:req.target}
        for (const name of ['review','digest','incarnation','revision','choice']) fields[name]=req[name]
        return api.call('review',fields)
      }
      const fields:Fields={type:'phone',workspace}
      for(const k of ['action','text','approval','digest','revision','ticket','status','choice','target','incarnation','nonce'])
        if(typeof req[k]==='string' && Buffer.byteLength(req[k])<=4096)fields[k]=req[k]
      return perform(fields)
    }}
  })
  return {client,bridge}
}
