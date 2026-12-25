import { type Fields, record, requireFact, u64, Rejected } from './domain.ts'
import { type Boot, type Transport, Mirror } from './link.ts'
import { Store } from './store.ts'
import { Scheduler } from './scheduler.ts'
import type { gateway } from './gateway.ts'

export function rejectReason(e:unknown):string {
  return e instanceof Rejected ? e.message : 'controller_error'
}

export class Controller {
  private api:Transport
  private boot:Boot
  readonly mirror:Mirror
  private store?:Store
  private queue = new Scheduler()
  private relay?:ReturnType<typeof gateway>
  private expiry?:NodeJS.Timeout
  private dirty=false
  private refreshing?:Promise<void>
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
    this.mirror=new Mirror(api,boot.epoch,state=>{
      this.store??=new Store(this.boot.database,this.boot.epoch,this.boot.gen)
      this.store.fold(state)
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
      const handle=gateway(this.boot,this.api,()=>this.store!.project(ws,this.online),body=>this.call(body))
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
    const {seq}=await this.api.call('ping')
    if(!this.mirror.synced || seq!==this.mirror.value?.seq) await this.refresh()
  }
  async refresh() {
    this.dirty=true
    if(!this.refreshing) this.refreshing=this.drain().finally(()=>{this.refreshing=undefined})
    await this.refreshing
  }
  private async drain() {
    while(this.dirty && !this.closing) {
      this.dirty=false
      await this.mirror.refresh()
      this.changed()
    }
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
        // Limit chat, tasks and tickets to the selected workspace before
        // applying SQL limits. Other workspaces cannot crowd out its history.
        const body=this.store!.project(this.mirror.value!.current,this.online)
        const serialized=JSON.stringify(body)
        if(serialized===this.last)continue
        await this.api.call('project',{body,seq:this.mirror.value?.seq})
        this.last=serialized
      }
    } finally {this.sending=false}
  }

  async call(body:Fields):Promise<Fields> {
    try {
      if(body.type==='pair') {
        requireFact(this.relay && this.online,'relay_offline')
        return this.relay.bridge.sessions.createPairingCode(120000)
      }
      const actor=body.type==='agent'?String(body.actor):String(body.type)
      return await this.queue.enqueue(actor,Buffer.byteLength(JSON.stringify(body)),async()=>{
        requireFact(!this.closing && this.store,'controller_offline')
        // Authority for mutations comes from a current host snapshot. Recheck
        // even on quiet workspaces to catch a lost invalidation or revocation.
        await this.refresh()
        requireFact(this.mirror.synced && this.mirror.value && !this.closing,'resync_required')
        if (body.cut!==undefined) requireFact(u64(body.cut)<=u64(this.mirror.value.seq),'resync_required')
        const result=this.store.handle(body)
        this.changed()
        return result
      })
    } catch(e){return {error:rejectReason(e)}}
  }
  async receive(fields:Fields) {
    if (fields.type==='invalidate')return this.refresh()
    if (fields.type==='call') {
      const body=await this.call(record(fields.body))
      await this.api.call('reply',{id:fields.id,body})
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
