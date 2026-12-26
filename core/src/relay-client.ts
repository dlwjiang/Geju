import path from 'node:path'
import type { Snapshot,HostPane } from '../../protocol/types.ts'
import type {
  AgentActivityState, CmuxClient, CmuxEventFrame, HealthStatus, ReadScreenOptions, ScreenSnapshot,
  SendKeyOptions, SendTextOptions, StateSnapshot, WorkspaceSummary, NotificationItem
} from '../../relay/src/types.ts'
import { computeStateRevision, hashText } from '../../relay/src/cmux.ts'
import { type Workspace, type Fields, paneTelemetry, requireFact, Rejected, u64 } from './domain.ts'
import type { Packet, Transport } from './link.ts'

const activity = (p:HostPane):AgentActivityState => p.questions.length?'needs_input':p.stale?'unknown':
  p.workers || ['running','waiting'].includes(p.execution)?'working':p.execution==='idle'?'idle':'unknown'
const time = (stamp=Date.now())=>new Date(stamp).toISOString()
const health:HealthStatus={ok:true,mockMode:false,cmuxReachable:true,transport:'socket',version:'geju 1',socketMode:'scoped'}
export function projectRelay(w:Workspace):StateSnapshot {
  const agents=w.panes.filter(p=>p.agent!=='shell')
  const selected=w.panes.find(p=>p.id===w.active)??w.panes[0]
  const notifications:NotificationItem[]=w.panes.filter(p=>p.unread).map(p=>({
    id:[p.id,p.incarnation,p.attention].join('.'),workspaceRef:w.id,surfaceRef:p.id,
    title:p.title,body:p.questions[0] || (p.attentionReason==='failure'?'Agent stopped with an error':
      p.attentionReason==='result'?'Reply ready':p.attentionReason==='input'?'Needs your input':p.notice||'New activity'),
    timestamp:time(p.changedAt||p.created),isRead:false
  }))
  const status=agents.map(activity)
  const primaryTelem=paneTelemetry(selected) || agents.map(paneTelemetry).find(Boolean) || ''
  const item:WorkspaceSummary={
    ref:w.id,uuid:w.id,title:w.name||path.basename(w.home)||'Workspace',selected:true,active:true,
    windowRef:'geju',unreadCount:notifications.length,
    status:status.includes('needs_input')?'needs_input':status.includes('working')?'working':status.includes('idle')?'idle':'unknown',
    justFinished:agents.some(p=>p.unread && (p.attentionReason===undefined?p.status==='done':p.attentionReason==='result')),
    sidebar:{available:true,cwd:w.home,gitBranch:selected.branch||undefined,
      ports:[...new Set(w.panes.flatMap(p=>p.ports))],
      statuses:primaryTelem?[{key:'telemetry',value:primaryTelem}]:[],logs:[],
      agents:agents.map(p=>({surfaceRef:p.id,kind:p.agent,status:activity(p),lastActivityAt:time(p.changedAt||p.created)}))},
    surfaces:w.panes.map(p=>({
      type:'terminal',role:p.agent==='shell'?p.ports.length?'server':'shell':'agent',
      title:p.title||p.agent,ref:p.id,uuid:p.id,workspaceRef:w.id,paneRef:p.id,windowRef:'geju',
      selected:p.id===w.active,focused:p.id===w.active,activity:activity(p),
      telemetry:paneTelemetry(p)||undefined,columns:p.cols,rows:p.rows
    }))
  }
  return {revision:computeStateRevision(health,[item],notifications),timestamp:time(),health,workspaces:[item],notifications}
}

type LastRead = {screen:ScreenSnapshot;cursor:string;at:number;incarnation:string;limit:number;frame?:string;raw?:Buffer}
const byteCount=(n:unknown):n is number=>typeof n==='number' && Number.isInteger(n) && n>=0 && n<=131072

function screenBytes(data:Packet,base?:LastRead):Buffer {
  requireFact(data.binary && byteCount(data.binary.length),'screen_missing')
  if(data.base===undefined) {
    requireFact(data.prefix===undefined && data.suffix===undefined && data.length===undefined,'invalid_frame')
    return data.binary
  }
  const {prefix,suffix,length}=data
  requireFact(base?.raw && base.frame===data.base && data.frame && data.frame!==base.frame &&
    base.screen.paneWidth===data.cols && base.screen.paneHeight===data.rows && u64(data.cursor)>=u64(base.cursor) &&
    byteCount(prefix) && byteCount(suffix) && byteCount(length) && prefix+suffix<=base.raw.length &&
    prefix+data.binary.length+suffix===length,'invalid_frame')
  // A splice may start in a UTF-8 code point or between CR and LF.
  return Buffer.concat([base.raw.subarray(0,prefix),data.binary,base.raw.subarray(base.raw.length-suffix)],length)
}

export class GejuClient implements CmuxClient {
  private api:Transport
  private workspace:string
  private control:boolean
  private state?:Workspace
  private listeners=new Set<(event:CmuxEventFrame)=>void>()
  private saved=new Map<string,LastRead>()
  private pending=new Map<string,{count:number;next:number;received:number}>()
  private conditional=false
  private epoch?:string
  private scopeKey=''
  private paneKeys=new Map<string,string>()
  private counters={reads:0,snapshots:0,skips:0,gaps:0}
  constructor(api:Transport,workspace:string,control:boolean) {
    this.api=api
    this.workspace=workspace
    this.control=control
  }
  update(snapshot:Snapshot) {
    const w=snapshot.workspaces.find(w=>w.id===this.workspace)
    if(this.epoch!==snapshot.epoch || this.conditional!==(snapshot.conditionalScreens===true)) {
      this.saved.clear()
      this.pending.clear()
      this.epoch=snapshot.epoch
      this.conditional=snapshot.conditionalScreens===true
    }
    this.state=w
    for (const [id,saved] of this.saved)
      if(!w?.panes.some(p=>p.id===id && p.incarnation===saved.incarnation))this.saved.delete(id)
    const scope=w ? JSON.stringify([snapshot.epoch,w.name,w.home,w.active,w.panes.map(p=>p.id)]) : ''
    const keys=new Map<string,string>()
    for(const p of w?.panes??[]) {
      // Fixed field order avoids false changes from Swift dictionary ordering.
      keys.set(p.id,JSON.stringify([p.incarnation,p.revision,p.input,p.agent,p.status,p.execution,p.stale,p.foreground,
        p.unread,p.attention,p.attentionReason,p.outcome,p.questions,p.notice,p.title,p.workers,p.created,p.changedAt,p.branch,p.ports,p.cols,p.rows,
        p.model,p.effort,p.mode,p.contextPct,p.quotaPct]))
    }
    for(const id of this.pending.keys()) if(!keys.has(id)) this.pending.delete(id)
    const emit=(surfaceRef?:string)=>{
      for(const fn of this.listeners) fn({name:surfaceRef?'surface.updated':'workspace.updated',
        category:surfaceRef?'surface':'workspace',workspaceRef:this.workspace,surfaceRef,receivedAt:time()})
    }
    if(scope!==this.scopeKey) emit()
    else for(const [id,key] of keys) if(key!==this.paneKeys.get(id)) emit(id)
    this.scopeKey=scope
    this.paneKeys=keys
  }
  private resolve(scope?:string,surface?:string) {
    requireFact(this.state && (!scope||scope===this.workspace),'not_shared')
    const p=this.state.panes.find(x=>x.id===surface)
    requireFact(p,'not_shared')
    return {surface:p.id,workspace:this.workspace,incarnation:p.incarnation}
  }
  async getHealth(){return {...health,observedAt:time()}}
  async getState(){requireFact(this.state,'not_shared');return projectRelay(this.state)}
  async readScreen(options:ReadScreenOptions):Promise<ScreenSnapshot> {
    const target=this.resolve(options.workspace,options.surface)
    const rows=Math.min(Math.max(options.lines??250,20),1500)
    const batch=this.pending.get(target.surface)??{count:0,next:0,received:0}
    const sequence=++batch.next
    batch.count++
    this.pending.set(target.surface,batch)
    try {
      return await this.readFrame(target,rows,()=>{
        requireFact(this.pending.get(target.surface)===batch && sequence>=batch.received &&
          this.resolve(target.workspace,target.surface).incarnation===target.incarnation,'stale_snapshot')
        batch.received=sequence
      })
    } finally {
      if(--batch.count===0 && this.pending.get(target.surface)===batch) this.pending.delete(target.surface)
    }
  }
  private async readFrame(target:{surface:string;workspace:string;incarnation:string},rows:number,current:()=>void) {
    const prior=this.saved.get(target.surface)
    const cached=prior?.incarnation===target.incarnation && prior.limit===rows ? prior : undefined
    this.counters.reads++
    const fields:Fields={...target,rows}
    if(this.conditional) {
      fields.conditional=true
      if(cached?.frame) Object.assign(fields,{frame:cached.frame,cursor:cached.cursor,permit:cached.screen.permit})
    } else if (cached && Date.now()-cached.at < (this.control?7500:20000)) {
      // No credit is required for a head check. Incremental raw output is for
      // stream readers. A phone gets a canonical Ghostty grid after a redraw.
      const head=await this.api.call('read',{...target,cursor:cached.cursor,credit:0})
      current()
      if(head.gap) this.counters.gaps++
      else if (head.head===cached.cursor && head.cols===cached.screen.paneWidth && head.rows===cached.screen.paneHeight) {
        this.counters.skips++
        return {...cached.screen,fetchedAt:time()}
      }
    }
    const data=await this.api.call('screen',fields)
    current()
    const permit=typeof data.permit==='string' && this.control?data.permit:undefined
    // A malformed or mismatched patch invalidates the base and its permit.
    // The next poll is a complete read. Never guess at missing screen bytes.
    this.saved.delete(target.surface)
    requireFact(typeof data.cursor==='string','screen_missing')
    u64(data.cursor)
    const frame=data.frame
    requireFact(frame===undefined || (this.conditional && typeof frame==='string' && frame.length>0 && frame.length<=128),'invalid_frame')
    if(data.unchanged===true) {
      requireFact(frame && cached?.frame===frame && data.cursor===cached.cursor && cached.screen.permit===permit &&
        cached.screen.paneWidth===data.cols && cached.screen.paneHeight===data.rows &&
        data.binary===undefined && data.base===undefined,'invalid_frame')
      this.saved.set(target.surface,cached)
      this.counters.skips++
      return {...cached.screen,fetchedAt:time()}
    }
    const raw=screenBytes(data,cached)
    this.counters.snapshots++
    const text=raw.toString('utf8').replace(/\r\n/g,'\n')
    const screen:ScreenSnapshot={
      workspaceRef:target.workspace,surfaceRef:target.surface,text,permit,lines:text.split('\n').length,
      paneWidth:Number(data.cols),paneHeight:Number(data.rows),truncated:raw.length>=131072,
      hash:hashText([text,permit,target.incarnation,data.cols,data.rows].join('\0')),fetchedAt:time()
    }
    if(this.saved.size>=12)this.saved.delete(this.saved.keys().next().value!)
    this.saved.set(target.surface,{screen,at:Date.now(),cursor:data.cursor,incarnation:target.incarnation,limit:rows,
      frame,raw:frame?raw:undefined})
    return screen
  }
  private async perform(op:string,o:SendTextOptions|SendKeyOptions,args:Fields) {
    requireFact(this.control && !o.force && o.permit,'read_only_or_stale')
    const target=this.resolve(o.workspace,o.surface)
    const cached=this.saved.get(o.surface)
    requireFact(cached?.screen.permit===o.permit,'stale_snapshot')
    this.pending.delete(o.surface)
    this.saved.delete(o.surface)
    await this.api.call(op,{...target,permit:o.permit,...args})
  }
  async sendText(o:SendTextOptions) {
    requireFact(o.submit===false && o.mode!=='send','local_submit_required')
    await this.perform('text',o,{text:o.text})
  }
  async sendKey(o:SendKeyOptions) { await this.perform('keys',o,{key:o.key}) }
  async selectWorkspace(scope:string){requireFact(scope===this.workspace,'not_shared')}
  async newWorkspace():Promise<never>{throw new Rejected('local_only')}
  async closeSurface():Promise<never>{throw new Rejected('local_only')}
  async markNotificationRead(o:{id?:string;workspace?:string;all?:boolean}) {
    requireFact(this.control && o.id,'specific_notification_required')
    const [surface,inc,attention]=o.id.split('.')
    const target=this.resolve(o.workspace,surface)
    requireFact(inc===target.incarnation && String(u64(attention))===attention,'stale')
    await this.api.call('ack',{...target,attention})
  }
  async dismissNotification(o:{id?:string}) {await this.markNotificationRead(o)}
  startEventStream(fn:(event:CmuxEventFrame)=>void){this.listeners.add(fn);return ()=>this.listeners.delete(fn)}
  getMetrics(){return {...this.counters}}
  async dispose(){this.state=undefined;this.pending.clear();this.saved.clear();this.listeners.clear()}
}
