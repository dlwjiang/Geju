import path from 'node:path'
import type { Snapshot,HostPane } from '../../protocol/types.ts'
import type {
  AgentActivityState, CmuxClient, CmuxEventFrame, HealthStatus, ReadScreenOptions, ScreenSnapshot,
  SendKeyOptions, SendTextOptions, StateSnapshot, WorkspaceSummary, NotificationItem
} from '../../relay/src/types.ts'
import { computeStateRevision, hashText } from '../../relay/src/cmux.ts'
import { type Workspace, type Fields, requireFact, Rejected, u64 } from './domain.ts'
import type { Transport } from './link.ts'

const activity = (p:HostPane):AgentActivityState => p.questions.length?'needs_input':p.stale?'unknown':
  p.workers || ['running','waiting'].includes(p.execution)?'working':p.execution==='idle'?'idle':'unknown'
const time = (stamp=Date.now())=>new Date(stamp).toISOString()
const health:HealthStatus={ok:true,mockMode:false,cmuxReachable:true,transport:'socket',version:'geju 1',socketMode:'scoped'}
export function projectRelay(w:Workspace):StateSnapshot {
  const agents=w.panes.filter(p=>p.agent!=='shell')
  const selected=w.panes.find(p=>p.id===w.active)??w.panes[0]
  const notifications:NotificationItem[]=w.panes.filter(p=>p.unread).map(p=>({
    id:[p.id,p.incarnation,p.attention].join('.'),workspaceRef:w.id,surfaceRef:p.id,
    title:p.title,body:p.questions[0]||p.notice||'New activity',timestamp:time(p.changedAt||p.created),isRead:false
  }))
  const status=agents.map(activity)
  const item:WorkspaceSummary={
    ref:w.id,uuid:w.id,title:w.name||path.basename(w.home)||'Workspace',selected:true,active:true,
    windowRef:'geju',unreadCount:notifications.length,
    status:status.includes('needs_input')?'needs_input':status.includes('working')?'working':status.includes('idle')?'idle':'unknown',
    justFinished:agents.some(p=>p.status==='done' && p.unread),
    sidebar:{available:true,cwd:w.home,gitBranch:selected.branch||undefined,
      ports:[...new Set(w.panes.flatMap(p=>p.ports))],statuses:[],logs:[],
      agents:agents.map(p=>({surfaceRef:p.id,kind:p.agent,status:activity(p),lastActivityAt:time(p.changedAt||p.created)}))},
    surfaces:w.panes.map(p=>({
      type:'terminal',role:p.agent==='shell'?p.ports.length?'server':'shell':'agent',
      title:p.title||p.agent,ref:p.id,uuid:p.id,workspaceRef:w.id,paneRef:p.id,windowRef:'geju',
      selected:p.id===w.active,focused:p.id===w.active,activity:activity(p),columns:p.cols,rows:p.rows
    }))
  }
  return {revision:computeStateRevision(health,[item],notifications),timestamp:time(),health,workspaces:[item],notifications}
}

type LastRead = {screen:ScreenSnapshot;cursor:string;at:number;incarnation:string;limit:number}
export class GejuClient implements CmuxClient {
  private api:Transport
  private workspace:string
  private control:boolean
  private state?:Workspace
  private listeners=new Set<(event:CmuxEventFrame)=>void>()
  private saved=new Map<string,LastRead>()
  private counters={reads:0,snapshots:0,skips:0,gaps:0}
  constructor(api:Transport,workspace:string,control:boolean) {
    this.api=api
    this.workspace=workspace
    this.control=control
  }
  update(snapshot:Snapshot) {
    this.state=snapshot.workspaces.find(w=>w.id===this.workspace)
    for (const [id,saved] of this.saved)
      if(!this.state?.panes.some(p=>p.id===id && p.incarnation===saved.incarnation))this.saved.delete(id)
    for(const fn of this.listeners) fn({name:'workspace.updated',category:'workspace',workspaceRef:this.workspace,receivedAt:time()})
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
    const cached=this.saved.get(target.surface)
    this.counters.reads++
    if (cached && cached.incarnation===target.incarnation && cached.limit===rows && Date.now()-cached.at < (this.control?7500:20000)) {
      // No credit is required for a head check. Incremental raw output is for
      // stream readers. A phone gets a canonical Ghostty grid after a redraw.
      const head=await this.api.call('read',{...target,cursor:cached.cursor,credit:0})
      if(head.gap) this.counters.gaps++
      else if (head.head===cached.cursor && head.cols===cached.screen.paneWidth && head.rows===cached.screen.paneHeight) {
        this.counters.skips++
        return {...cached.screen,fetchedAt:time()}
      }
    }
    const data=await this.api.call('screen',{...target,rows})
    requireFact(data.binary && typeof data.cursor==='string','screen_missing')
    u64(data.cursor)
    this.counters.snapshots++
    const text=data.binary.toString('utf8').replace(/\r\n/g,'\n')
    const permit=typeof data.permit==='string' && this.control?data.permit:undefined
    const screen:ScreenSnapshot={
      workspaceRef:target.workspace,surfaceRef:target.surface,text,permit,lines:text.split('\n').length,
      paneWidth:Number(data.cols),paneHeight:Number(data.rows),truncated:data.binary.length>=131072,
      hash:hashText([text,permit,target.incarnation,data.cols,data.rows].join('\0')),fetchedAt:time()
    }
    this.saved.delete(target.surface)
    if(this.saved.size>=12)this.saved.delete(this.saved.keys().next().value!)
    this.saved.set(target.surface,{screen,at:Date.now(),cursor:data.cursor,incarnation:target.incarnation,limit:rows})
    return screen
  }
  private async perform(op:string,o:SendTextOptions|SendKeyOptions,args:Fields) {
    requireFact(this.control && !o.force && o.permit,'read_only_or_stale')
    const target=this.resolve(o.workspace,o.surface)
    const cached=this.saved.get(o.surface)
    requireFact(cached?.screen.permit===o.permit,'stale_snapshot')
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
  async dispose(){this.saved.clear();this.listeners.clear()}
}
