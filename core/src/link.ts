import { createConnection } from 'node:net'
import type { Snapshot } from '../../protocol/types.ts'
import { type Fields, record, requireFact, checkSnapshot, u64, Rejected } from './domain.ts'

export interface RelayPolicy {
  sessions?:import('../../relay/src/auth.ts').SessionRecord[]
  push?:boolean
  enabled:boolean; workspace?:string; base?:string; secret?:string; control?:boolean
}
export interface Boot {
  v:1; socket:string; database:string; token:string; epoch:string; gen:string; port:number; relay:RelayPolicy
}
export type Packet = Fields & { binary?:Buffer }
export interface Transport { call(op:string,data?:Fields):Promise<Packet> }
export const frameLimit = 256*1024

export function bootstrapped(fields:Fields):Boot {
  requireFact(fields.type==='boot' && fields.v===1 && typeof fields.socket==='string' && fields.socket.startsWith('/') &&
    typeof fields.database==='string' && fields.database.startsWith('/') && typeof fields.token==='string' && fields.token.length>=64 &&
    typeof fields.epoch==='string' && (fields.port===4381||fields.port===4382),'invalid_boot')
  u64(fields.gen)
  const relay = record(fields.relay)
  if (relay.enabled) {
    requireFact(typeof relay.workspace==='string' && typeof relay.base==='string' &&
      typeof relay.secret==='string' && relay.secret.length>=64 && typeof relay.control==='boolean','invalid_policy')
  }
  return fields as unknown as Boot
}

export class ReplyDecoder {
  private header:Buffer[]=[]
  private size=0
  private body:Buffer[]=[]
  private length=0
  private reply?:Fields
  private needed=0
  push(chunk:Buffer):Packet|null {
    if(!this.reply) {
      const end=chunk.indexOf(10)
      const part=end===-1?chunk:chunk.subarray(0,end)
      this.size+=part.length
      requireFact(this.size<=frameLimit,'oversized_header')
      this.header.push(part)
      if(end===-1)return null
      const reply=record(JSON.parse(Buffer.concat(this.header,this.size).toString()))
      if(reply.ok!==true)throw new Rejected(typeof reply.error==='string'?reply.error:'request_rejected')
      this.reply=record(reply.result)
      const length=this.reply.byteLength??0
      requireFact(typeof length==='number' && Number.isInteger(length) && length>=0 && length<=131072,'oversized_frame')
      this.needed=length
      chunk=chunk.subarray(end+1)
    }
    this.length+=chunk.length
    requireFact(this.length<=this.needed,'invalid_frame')
    if(chunk.length) this.body.push(chunk)
    if(this.length<this.needed) return null
    if('byteLength' in this.reply) this.reply.binary=Buffer.concat(this.body,this.length)
    return this.reply
  }
}

// Never retry a mutating RPC. A timeout can mean the action already occurred.
export class HostLink implements Transport {
  private boot:Boot
  private inflight=0
  constructor(boot:Boot){this.boot=boot}
  async call(op:string,data:Fields={}):Promise<Packet> {
    const {socket,token,epoch,gen}=this.boot
    const request=Buffer.from(JSON.stringify({...data,v:1,op,role:'core',token,epoch,gen})+'\n')
    requireFact(request.length<=frameLimit && this.inflight<12,'busy')
    this.inflight++
    try {
      return await new Promise<Packet>((resolve,reject)=>{
        const stream=createConnection({path:socket})
        const response=new ReplyDecoder()
        const timeout=setTimeout(()=>stream.destroy(new Rejected('outcome_unknown')),1900)
        stream.once('connect',()=>stream.write(request))
        stream.once('error',reject)
        stream.once('close',()=>{clearTimeout(timeout);reject(new Rejected('outcome_unknown'))})
        stream.on('data',(data:Buffer)=>{
          try {
            const result=response.push(data)
            if(result){resolve(result);stream.destroy()}
          } catch(e){reject(e);stream.destroy()}
        })
      })
    } finally {this.inflight--}
  }
}

// Journal entries are invalidations, never side effects. The cut for each new
// state is taken atomically by the Swift registry on its single writer queue.
export class Mirror {
  private link:Transport
  private epoch:string
  private apply:(s:Snapshot)=>void
  value?:Snapshot
  synced=false
  gaps=0
  constructor(link:Transport,epoch:string,apply:(s:Snapshot)=>void){this.link=link;this.epoch=epoch;this.apply=apply}
  async open(){this.install(await this.link.call('ready'))}
  private install(raw:unknown) {
    const value=checkSnapshot(raw,this.epoch)
    requireFact(!this.value || u64(value.seq)>=u64(this.value.seq),'stale')
    this.apply(value)
    this.value=value
    this.synced=true
  }
  async refresh(force=false) {
    const prev=this.value
    const previouslySynced=this.synced
    this.synced=false
    if(prev && previouslySynced && !force) {
      const raw=await this.link.call('replay',{after:prev.seq})
      if(!raw.gap && Array.isArray(raw.events)) {
        let n=u64(prev.seq)
        let gap=false
        for(const event of raw.events) if(u64(event.seq)!==++n){gap=true;break}
        if(!gap && n===u64(prev.seq) && n===u64(raw.seq)){this.synced=true;return}
        if(gap || n>u64(raw.seq)) this.gaps++
      } else this.gaps++
    }
    this.install(await this.link.call('snapshot'))
  }
}
