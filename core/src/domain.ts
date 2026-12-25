import { createHash, randomUUID } from 'node:crypto'
import type { HostPane, Snapshot, Space, TicketStatus } from '../../protocol/types.ts'

export type Fields = Record<string,unknown>
export class Rejected extends Error {
  constructor(code:string) { super(code); this.name = 'Rejected' }
}
export function requireFact(ok:unknown,code:string):asserts ok {
  if(!ok) throw new Rejected(code)
}
export function record(value:unknown):Fields {
  requireFact(value && typeof value==='object' && !Array.isArray(value),'invalid_fields')
  return value as Fields
}
export const id = ()=>randomUUID()
export const hash = (...values:unknown[])=>createHash('sha256').update(JSON.stringify(values)).digest('hex')
export const isID = (x:unknown):x is string=>typeof x==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x)
export function u64(value:unknown):bigint {
  requireFact(typeof value==='string' && /^(?:0|[1-9]\d{0,19})$/.test(value),'bad_sequence')
  const n = BigInt(value)
  requireFact(n<=18446744073709551615n,'bad_sequence')
  return n
}
export function clean(x:unknown,size=160):string {
  if (typeof x!=='string') return ''
  return Array.from(x.slice(0,size*2).normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g,' '))
    .slice(0,size).join('').trim()
}
export function message(x:unknown,limit=4096):string {
  requireFact(typeof x==='string' && x.trim() && Buffer.byteLength(x)<=limit &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(x),'invalid_text')
  return x.trim()
}
export function checkSnapshot(value:unknown,epoch:string):Snapshot {
  const state = record(value)
  requireFact(state.epoch===epoch && Array.isArray(state.workspaces) && state.workspaces.length<=64,'bad_snapshot')
  u64(state.seq)
  u64(state.layout)
  const ids = new Set<string>(), spaces = new Set<string>()
  for(const w of state.workspaces) {
    requireFact(!spaces.has(w.id),'duplicate_workspace')
    spaces.add(w.id)
    requireFact(isID(w.id) && Array.isArray(w.panes) && w.panes.length && typeof w.cooperate==='boolean','bad_workspace')
    for (const pane of w.panes) {
      requireFact(isID(pane.id) && !ids.has(pane.id) && ids.size<64 && typeof pane.title==='string' &&
        Array.isArray(pane.questions) && Array.isArray(pane.ports),'bad_pane')
      requireFact(['shell','agy','claude','codex','gemini'].includes(pane.agent) &&
        ['unknown','running','waiting','idle'].includes(pane.execution) &&
        ['foreground','stale','unread'].every(k=>typeof pane[k]==='boolean') &&
        typeof pane.conversation==='string' && typeof pane.turn==='string' &&
        pane.questions.length<=3 && pane.questions.every((x:unknown)=>typeof x==='string') &&
        pane.ports.length<=8 && pane.ports.every((x:number)=>Number.isInteger(x)&&x>0&&x<=65535),'bad_pane')
      ids.add(pane.id)
      u64(pane.incarnation);u64(pane.attention);u64(pane.revision);u64(pane.input)
    }
    requireFact(w.panes.some((p:HostPane)=>p.id===w.active),'invalid_selection')
    if (w.id===state.current) requireFact(w.active===state.active,'invalid_selection')
  }
  requireFact(spaces.has(String(state.current)),'invalid_selection')
  return state as unknown as Snapshot
}

export type Workspace = Space<HostPane>
export type Live = {workspace: Workspace; pane:HostPane}
export const statuses:TicketStatus[] = ['Todo','Live','Needs You','Review','Done','Interrupted']
export function facts(pane:HostPane) {
  const status:TicketStatus = pane.questions.length || pane.status==='approve' ? 'Needs You' :
    pane.stale ? 'Interrupted' : pane.workers || pane.execution==='running' || pane.execution==='waiting' ? 'Live' :
    pane.execution==='idle' || pane.unread ? 'Review' : 'Todo'
  return {
    title:clean(pane.alias || pane.title || pane.agent,140),
    status, note:clean(pane.questions[0] || pane.notice || pane.branch,140)
  }
}

export function wouldCycle(edges:readonly [string,string][],from:string,to:string):boolean {
  const outgoing = new Map<string,string[]>()
  for (const [a,b] of edges) { const xs=outgoing.get(a)||[];xs.push(b);outgoing.set(a,xs) }
  const todo = [to], seen = new Set<string>()
  while(todo.length) {
    const n = todo.pop()!
    if (n===from) return true
    if (seen.has(n)) continue
    seen.add(n)
    for(const next of outgoing.get(n)??[]) todo.push(next)
  }
  return false
}

export function summary(w:Workspace,q:string,pending:number,approvalCount:number):string {
  const panes = w.panes.filter(p=>p.agent!=='shell')
  const waiting = panes.filter(p=>p.questions.length || p.status==='approve')
  const live = panes.filter(p=>p.execution==='running'||p.execution==='waiting'||p.workers)
  const review = panes.filter(p=>facts(p).status==='Review')
  const list = (ps:HostPane[])=>ps.slice(0,8).map(p=>'\n• '+clean(p.title||p.agent,65)+(p.questions[0]?' — '+clean(p.questions[0],80):'')).join('')
  if (/task|inbox|delegate|任务/i.test(q)) return pending+' open task'+(pending!==1?'s':'')+' and '+approvalCount+' pending delivery review'+(approvalCount!==1?'s':'')+'. Open Tasks to inspect them.'
  if (/need|block|permission|approv|等待|审批/i.test(q)) {
    return (waiting.length?'These agents need your input.'+list(waiting):'No agent is waiting on a confirmed question.')+
      (approvalCount?'\n'+approvalCount+' task deliveries also need review.':'')
  }
  if (/running|working|active/i.test(q)) return live.length?'Active sessions'+list(live):'No confirmed work in progress.'
  const counts = [panes.length+' agents',live.length+' active',waiting.length+' waiting for you',review.length+' to review']
  return counts.join(' · ')+(waiting.length?list(waiting):review.length?list(review):
    !panes.length?'\nStart an agent in this workspace to track its activity.':'')+
    '\nLocal Chief reports session status. Use reviewed requests for open-ended questions.'
}
