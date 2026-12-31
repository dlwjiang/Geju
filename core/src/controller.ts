import { type Fields, record, requireFact, u64, Rejected } from './domain.ts'
import { type Boot, type Transport, Mirror } from './link.ts'
import { Store } from './store.ts'
import { Scheduler } from './scheduler.ts'
import type { gateway } from './gateway.ts'

export function rejectReason(e:unknown):string {
  return e instanceof Rejected ? e.message : 'controller_error'
}

type QueuedRefresh = {cut:Promise<void>;deadline:number}

export class Controller {
  private api:Transport
  private boot:Boot
  readonly mirror:Mirror
  private store?:Store
  private queue = new Scheduler()
  private relay?:ReturnType<typeof gateway>
  private expiry?:NodeJS.Timeout
  private refreshTail=Promise.resolve()
  private queuedRefresh?:QueuedRefresh
  private retryPublish=false
  private projectRequested=false
  private sending=false
  private last=''
  private closing=false
  private online=false
  private fail:()=>void
  constructor(boot:Boot,api:Transport,fail:()=>void) {
    this.boot=boot
    this.api=api
    this.fail=fail
    this.mirror=new Mirror(api,boot.epoch,(state,events,deadline)=>{
      requireFact(!this.closing,'controller_offline')
      this.store??=new Store(this.boot.database,this.boot.epoch,this.boot.gen)
      if (this.store.fold(state,events,deadline)) this.changed()
      this.relay?.client.update(state)
    })
  }

  async start() {
    await this.mirror.open()
    this.changed()
    if(!this.boot.relay.enabled) return
    try {
      // Load the network stack only after explicit opt-in.
      const {gateway}=await import('./gateway.ts')
      if(this.closing)return
      const ws=this.boot.relay.workspace
      const handle=gateway(this.boot,this.api,()=>this.store!.project(ws,this.online,'relay'),body=>this.call(body))
      this.relay=handle
      handle.client.update(this.mirror.value!)
      await handle.bridge.start()
      this.online=true
      this.changed()
    } catch {
      this.online=false
      await this.relay?.bridge.stop().catch(()=>{})
      this.relay=undefined
      await this.api.call('info',{text:'Cannot start Relay. Check the configured port and local assets.'})
    }
  }

  async pulse() {
    if (this.closing) return
    // Before the first board lands the host permits projection, but fences ping.
    if (this.retryPublish && !this.last) { this.changed(); return }
    try {
      const {seq}=await this.api.call('ping')
      if(!this.mirror.synced || seq!==this.mirror.value?.seq) await this.refresh()
    } catch(error) { if(!transient(error))throw error }
  }
  refresh(deadline=Infinity):Promise<void> {
    // Join a cut only before its read begins. Invalidations arriving during
    // the read schedule ONE subsequent cut without prolonging this waiter.
    if(this.queuedRefresh) {
      this.queuedRefresh.deadline=Math.min(this.queuedRefresh.deadline,deadline)
      return this.queuedRefresh.cut
    }
    const queued:QueuedRefresh={
      deadline,
      cut:this.refreshTail.then(async()=>{
        this.queuedRefresh=undefined
        if(!this.closing)await this.mirror.refresh(false,queued.deadline)
      })
    }
    this.queuedRefresh=queued
    this.refreshTail=queued.cut.catch(()=>{})
    return queued.cut
  }
  private changed() {
    if(this.closing || !this.store) return
    clearTimeout(this.expiry)
    const due=this.store.box.nextDeadline()
    if(due!==undefined) {
      this.expiry=setTimeout(()=>{
        try{this.store?.expire();this.changed()} catch{this.fail()}
      },Math.max(1,due-Date.now()))
      this.expiry.unref()
    }
    this.projectRequested=true
    if(!this.sending){this.sending=true;setImmediate(()=>void this.publish().catch(()=>this.fail()))}
  }
  private async publish() {
    try {
      while(this.projectRequested && !this.closing) {
        this.projectRequested=false
        this.retryPublish=false
        let serialized=''
        const body=this.store!.project(this.mirror.value!.current,this.online,'desktop',text=>{serialized=text})
        const inboxes=this.store!.box.pendingByPane(this.mirror.value!.workspaces,Date.now())
        serialized=JSON.stringify([this.mirror.value!.current,this.mirror.value!.chiefScope,inboxes])+serialized
        if(serialized===this.last)continue
        try {
          const reply=await this.api.call('project',{body,inboxes,seq:this.mirror.value?.seq,current:this.mirror.value?.current,
            chiefScope:this.mirror.value?.chiefScope})
          if(reply.applied===false) {
            this.last=''
            this.retryPublish=true
            await this.refresh()
            continue
          }
        } catch(error) {
          if(!transient(error))throw error
          this.retryPublish=true
          this.last=''
          continue
        }
        this.last=serialized
      }
    } finally {this.sending=false}
  }

  async call(body:Fields,deadline=Date.now()+1250):Promise<Fields> {
    try {
      if(body.type==='pair') {
        requireFact(this.relay && this.online,'relay_offline')
        return this.relay.bridge.sessions.createPairingCode(120000)
      }
      const actor=(body.type==='agent'||body.type==='cli')?String(body.actor):String(body.type)
      return await this.queue.enqueue(actor,Buffer.byteLength(JSON.stringify(body)),async()=>{
        requireFact(!this.closing && this.store,'controller_offline')
        requireFact(Date.now()<deadline,'expired')
        // Authority for mutations comes from a current host snapshot. Recheck
        // even on quiet workspaces to catch a lost invalidation or revocation.
        await this.refresh(deadline)
        requireFact(Date.now()<deadline,'expired')
        requireFact(this.mirror.synced && this.mirror.value && !this.closing,'resync_required')
        if (body.cut!==undefined) requireFact(u64(body.cut)<=u64(this.mirror.value.seq),'resync_required')
        const before=this.store.changes()
        const result=this.store.handle(body,deadline)
        if(body.action==='memoryInspect'||before!==this.store.changes())this.changed()
        return result
      })
    } catch(e){return {error:rejectReason(e)}}
  }
  async receive(fields:Fields) {
    if (fields.type==='invalidate') {
      try {await this.refresh()} catch(error) {if(!transient(error))throw error}
      return
    }
    if (fields.type==='call') {
      const body=await this.call(record(fields.body),typeof fields.deadline==='number'?fields.deadline:undefined)
      // A lost reply is recoverable by request ID. Never replay the write.
      try {await this.api.call('reply',{id:fields.id,body})}
      catch(error) {
        if (error instanceof Rejected && error.message==='oversized_frame') {
          try {await this.api.call('reply',{id:fields.id,body:{error:'oversized_reply'}})}
          catch(fallbackError) {if(!transient(fallbackError))throw fallbackError}
          return
        }
        if(!transient(error))throw error
      }
    }
  }
  async stop() {
    if(this.closing)return
    this.closing=true
    clearTimeout(this.expiry)
    await this.relay?.bridge.stop().catch(()=>{})
    this.store?.close()
  }
}

function transient(error:unknown) {
  return error instanceof Rejected && ['busy','outcome_unknown','slow_down'].includes(error.message)
}
