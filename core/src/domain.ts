import { createHash, randomUUID } from 'node:crypto'
import type { HostPane, MemoryFrontierItem, MemoryLeaf, Snapshot, Space, TicketStatus } from '../../protocol/types.ts'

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
export function wellFormed(s:string):string {
  return s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,'\uFFFD')
}
export function sliceUnits(s:string,maxUnits:number):string {
  if (maxUnits<=0) return ''
  const safe = wellFormed(s)
  if (safe.length<=maxUnits) return safe
  let units = 0, out = ''
  for (const ch of safe) {
    if (units+ch.length>maxUnits) break
    out += ch
    units += ch.length
  }
  return out
}
export function clean(x:unknown,size=160):string {
  if (typeof x!=='string') return ''
  // Printable ASCII is already NFC, well-formed and free of controls.
  if (x.length<=size && !/[^\x20-\x7e]/.test(x)) return x.trim()
  const text=wellFormed(x.slice(0,size*4)).normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g,' ')
  // A string that fits in UTF-16 units also fits the code-point budget.
  return (text.length<=size ? text : Array.from(text).slice(0,size).join('')).trim()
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
    requireFact(isID(w.id) && Array.isArray(w.panes) && w.panes.length && typeof w.cooperate==='boolean' &&
      (w.memoryKey===undefined || isID(w.memoryKey)),'bad_workspace')
    for (const pane of w.panes) {
      requireFact(isID(pane.id) && !ids.has(pane.id) && ids.size<64 && typeof pane.title==='string' &&
        Array.isArray(pane.questions) && Array.isArray(pane.ports),'bad_pane')
      requireFact(['shell','agy','claude','codex','gemini'].includes(pane.agent) &&
        ['unknown','running','waiting','idle'].includes(pane.execution) &&
        ['foreground','stale','unread'].every(k=>typeof pane[k]==='boolean') &&
        (pane.attentionReason===undefined || ['','result','input','failure','manual','activity'].includes(pane.attentionReason)) &&
        (pane.activityUnread===undefined || typeof pane.activityUnread==='boolean') &&
        (pane.outcome===undefined || ['','result','failure'].includes(pane.outcome)) &&
        typeof pane.conversation==='string' && typeof pane.turn==='string' &&
        (pane.model===undefined || (typeof pane.model==='string' && pane.model.length<=128)) &&
        (pane.effort===undefined || (typeof pane.effort==='string' && pane.effort.length<=16)) &&
        (pane.mode===undefined || (typeof pane.mode==='string' && pane.mode.length<=24)) &&
        (pane.label===undefined || (typeof pane.label==='string' && Array.from(pane.label).length<=32)) &&
        (pane.hue===undefined || ['gold','cyan','violet','emerald','coral','sapphire','tangerine','teal'].includes(pane.hue)) &&
        (pane.contextPct===undefined || (Number.isInteger(pane.contextPct) && pane.contextPct>=0 && pane.contextPct<=100)) &&
        (pane.quotaPct===undefined || (Number.isInteger(pane.quotaPct) && pane.quotaPct>=0 && pane.quotaPct<=100)) &&
        pane.questions.length<=3 && pane.questions.every((x:unknown)=>typeof x==='string') &&
        pane.ports.length<=8 && pane.ports.every((x:number)=>Number.isInteger(x)&&x>0&&x<=65535),'bad_pane')
      ids.add(pane.id)
      u64(pane.incarnation);u64(pane.attention);u64(pane.revision);u64(pane.input)
      if(pane.activity!==undefined)u64(pane.activity)
    }
    requireFact(w.panes.some((p:HostPane)=>p.id===w.active),'invalid_selection')
    if (w.id===state.current) requireFact(w.active===state.active,'invalid_selection')
  }
  requireFact(spaces.has(String(state.current)),'invalid_selection')
  if (state.activityHead!==undefined) u64(state.activityHead)
  for(const id of [state.chiefScope,state.memoryWorkspace])
    if(id!==undefined && id!=='')requireFact(typeof id==='string' && spaces.has(id),'invalid_selection')
  return state as unknown as Snapshot
}

export type Workspace = Space<HostPane>
export const memoryKey = (w:Pick<Workspace,'id'|'memoryKey'>)=>w.memoryKey || w.id
export type Live = {workspace: Workspace; pane:HostPane}
export const statuses:TicketStatus[] = ['Todo','Live','Needs You','Review','Done','Interrupted']
export function facts(pane:HostPane) {
  const status:TicketStatus = pane.questions.length || pane.status==='approve' ? 'Needs You' :
    pane.stale ? 'Interrupted' :
    pane.outcome==='result' && pane.execution==='idle' ? 'Review' :
    pane.workers || pane.execution==='running' || pane.execution==='waiting' ? 'Live' :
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

export function paneTelemetry(pane:Pick<HostPane,'model'|'effort'|'mode'|'contextPct'|'quotaPct'>):string {
  const parts:string[]=[]
  if (pane.model) {
    const eff=pane.effort && ['xhigh','max'].includes(pane.effort)?` (${pane.effort})`:''
    parts.push(clean(pane.model,48)+eff)
  }
  if (pane.mode) parts.push(clean(pane.mode,16))
  if (typeof pane.contextPct==='number') parts.push(`${pane.contextPct}%`)
  if (typeof pane.quotaPct==='number' && pane.quotaPct<=25) parts.push(`${pane.quotaPct}% quota`)
  return parts.join(' · ')
}

export function extractDirective(raw:string):string|null {
  const text = raw.trim()
  if (!text) return null
  const tagged = /^(?:decision|directive|context|goal|constraint|priority|thesis|policy|architecture|rule|direction)\s*:\s*(.+)/is.exec(text)
  if (tagged) {
    const body = clean(tagged[1], 240)
    return body.length >= 4 ? body : null
  }
  if (text.endsWith('?')) return null
  if (/^(?:what|who|where|when|why|how|which|is|are|can|could|do|does|did|summarize|summary|status|show|list|check|tell\s+me|any\b|recall|remember|search|find|brief|prompt|steer|dispatch|assign|align|kick\s*off)\b/i.test(text)) {
    return null
  }
  if (/\b(?:we\s+(?:want|need|should|must|are|decided|prefer|will)|our\s+(?:goal|focus|priority|thesis|constraint|direction|plan|rule)|let's|lets|make\s+sure|do\s+not|don't|never\b|always\b|prioritize|focus\s+on|ship\b|replace\b|keep\b|avoid\b|target\b|ensure\b)\b/i.test(text)) {
    return clean(text, 240)
  }
  return null
}

export function summary(
  w:Workspace,
  q:string,
  pending:number,
  approvalCount:number,
  mem?:{
    liveCount:number
    wake:readonly MemoryFrontierItem[]
    matches:readonly MemoryLeaf[]
    recordedSeq?:number|null
    directive?:string|null
  }
):string {
  const panes = w.panes.filter(p=>p.agent!=='shell')
  const waiting = panes.filter(p=>p.questions.length || p.status==='approve')
  const live = panes.filter(p=>p.execution==='running'||p.execution==='waiting'||p.workers)
  const idle = panes.filter(p=>!waiting.includes(p) && !live.includes(p))
  const highCtx = panes.filter(p=>typeof p.contextPct==='number' && p.contextPct>=80)
  const paneName = (p:HostPane)=>clean(p.alias || p.title || p.agent, 48)
  const trustedPaneLabel = (p:HostPane)=>clean((p.alias || p.agent).replace(/[\[\]|:\r\n]+/g,' '), 36) || p.agent
  const formatPane = (p:HostPane)=>{
    const meta = paneTelemetry(p)
    return '\n• '+clean(p.alias||p.title||p.agent,65)+(meta?` (${meta})`:'')+(p.questions[0]?' — '+clean(p.questions[0],80):'')
  }
  const list = (ps:HostPane[])=>ps.slice(0,8).map(formatPane).join('')
  const formatFrontier = (items:readonly MemoryFrontierItem[])=>items.slice(-5).map(m=>
    '\n• '+(m.kind==='node'?`[${m.lo}..${m.hi}] `:`#${m.lo} `)+clean(m.text,140)+(m.tainted?' (untrusted)':'')
  ).join('')
  const formatMatches = (items:readonly MemoryLeaf[])=>items.slice(0,4).map(m=>
    `\n• #${m.seq} (${m.kind}): `+clean(m.text,140)+(m.tainted?' (untrusted)':'')
  ).join('')

  const directive = mem?.directive ?? null
  const wantsPrompts = Boolean(directive) ||
    /\b(?:prompt|steer|dispatch|assign|kick\s*off)\b|(?:brief|align)\s+(?:the\s+)?(?:sessions?|agents?|company|team|fleet)/i.test(q)

  if (!directive && !wantsPrompts) {
    if (/memory|remember|recall|history|decision|earlier|记忆|历史/i.test(q)) {
      if (!mem?.liveCount) return 'Workspace memory is empty. Share project goals or constraints here, or pin context in the Manifold to anchor Chief.'
      if (mem.matches.length) return `Memory matches (${mem.liveCount} active leaves):`+formatMatches(mem.matches)
      return `Workspace memory (${mem.liveCount} active leaves, ${mem.wake.length} wake blocks):`+formatFrontier(mem.wake)
    }
    if (/context\s*(?:%|window|usage)?|quota|model|usage|compact|token/i.test(q) && !/what\s+context\s+do\s+you\s+need|high[- ]level\s+context|missing\s+context/i.test(q)) {
      const withTelem = panes.filter(p=>paneTelemetry(p))
      if (!withTelem.length) return 'No model or context telemetry reported yet. Interactive agy and claude sessions stream live telemetry once active.'
      return 'Session telemetry:'+list(withTelem)+(highCtx.length?'\nConsider running /compact in sessions at 80%+ context.':'')
    }
    if (/^(?:tasks?|inbox)\b|delegate|任务/i.test(q)) {
      return pending+' open task'+(pending!==1?'s':'')+' and '+approvalCount+' pending delivery review'+(approvalCount!==1?'s':'')+'.'
    }
    if (/need\s+me|what\s+needs\s+me|block|permission|approv|等待|审批/i.test(q)) {
      return (waiting.length?'These sessions are waiting on your input:'+list(waiting):'No agent is waiting on a confirmed question.')+
        (approvalCount?'\n'+approvalCount+' inbox deliveries also await review.':'')+
        (waiting.length?'\nShare the policy rule you want applied so I can keep future turns aligned.':'')
    }
    if (/^(?:what'?s\s+)?(?:running|working|active)\b/i.test(q)) {
      return live.length?'Active sessions:'+list(live):'No confirmed work in progress.'
    }
  }

  // Proactive COO synthesis: anchor only on untainted human/pinned wake context when building company prompts.
  const trustedWake = (mem?.wake ?? []).filter(m=>!m.tainted && m.text.trim())
  const taintedWake = (mem?.wake ?? []).filter(m=>m.tainted)
  const lines:string[] = []

  if (mem?.recordedSeq !== null && mem?.recordedSeq !== undefined) {
    lines.push(`Recorded founder context (#${mem.recordedSeq}) into workspace memory.`)
  }

  const posture = [
    `${panes.length} session${panes.length===1?'':'s'}`,
    `${live.length} active`,
    `${waiting.length} waiting`,
    `${idle.length} ready`
  ]
  if (pending > 0) posture.push(`${pending} inbox task${pending===1?'':'s'}`)
  lines.push(posture.join(' · '))

  if (waiting.length) {
    lines.push('Needs policy / input:'+list(waiting))
  }
  if (highCtx.length) {
    lines.push('Context pressure: '+highCtx.map(p=>`${paneName(p)} (${p.contextPct}%)`).join(', ')+' — capture decisions to memory and run /compact.')
  }

  // Surface what Chief needs from the founder next (COO context hunting).
  const gaps:string[] = []
  if (!trustedWake.length) {
    if (taintedWake.length > 0) {
      gaps.push(`Memory has ${taintedWake.length} unverified agent/system block${taintedWake.length===1?'':'s'} but no human-pinned project thesis yet — pin valid takeaways in Manifold or share our primary goal.`)
    } else {
      gaps.push('No trusted project thesis or constraints in memory yet — what is our primary goal and what must the sessions avoid?')
    }
  }
  if (waiting.length) {
    const firstQ = waiting[0].questions[0]
    gaps.push(firstQ
      ? `${paneName(waiting[0])} is blocked on “${clean(firstQ,72)}” — how should we resolve this across the workspace?`
      : `${waiting.length} session${waiting.length===1?' is':'s are'} waiting for terminal approval.`)
  }
  if (taintedWake.length > 0 && trustedWake.length > 0) {
    gaps.push(`${taintedWake.length} wake block${taintedWake.length===1?'':'s'} came from unverified agent/system output — pin valid takeaways or ablate noise in Manifold.`)
  }
  if (!panes.length) {
    gaps.push('No live agent sessions are open in this workspace yet — launch an agent when ready to execute.')
  } else if (!wantsPrompts && idle.length > 0 && trustedWake.length > 0) {
    gaps.push(`${idle.map(paneName).slice(0,3).join(', ')} ${idle.length===1?'is':'are'} standing by — share the next milestone or ask me to prompt the company.`)
  }
  if (gaps.length) {
    lines.push('COO focus:\n• '+gaps.slice(0,3).join('\n• '))
  }

  if (mem?.matches.length && !directive) {
    lines.push('Relevant memory:'+formatMatches(mem.matches.slice(0,2)))
  } else if (trustedWake.length && !directive) {
    lines.push('Active trusted context:'+formatFrontier(trustedWake.slice(-2)))
  }

  if (wantsPrompts && panes.length > 0) {
    const explicitMatch = /\bsession\s+\[([a-zA-Z0-9_-]{1,128})\]/i.exec(q)
    const explicitPane = explicitMatch ? panes.find(p=>p.id===explicitMatch[1]) : undefined
    const targets = explicitMatch
      ? (explicitPane && !waiting.includes(explicitPane) ? [explicitPane] : [])
      : (idle.length ? idle : panes.filter(p=>!waiting.includes(p))).slice(0,3)
    const anchorItems = trustedWake.slice(-3).map(m=>clean(m.text.replace(/^Founder context:\s*/i,''),160))
    const primaryObjective = directive || anchorItems.at(-1) || ''
    if (!primaryObjective) {
      lines.push('Share a concrete goal or constraint first so I only dispatch prompts grounded in trusted founder context.')
    } else if (explicitMatch && !explicitPane) {
      lines.push('That target session is no longer active in this workspace.')
    } else if (!targets.length) {
      lines.push('Target session is currently waiting on terminal input; clear or answer its prompt before staging new directives.')
    } else {
      const priorContext = anchorItems.filter(x=>x !== primaryObjective).slice(-2)
      const contextClause = priorContext.length ? ` Standing context: ${priorContext.join(' | ')}.` : ''
      const coopClause = w.cooperate ? ' Record key decisions or blockers back with `geju memory note`.' : ''
      for (const p of targets) {
        const label = trustedPaneLabel(p)
        const promptBody = clean(
          `Objective: ${primaryObjective}.${contextClause} Inspect current codebase state, execute your part cleanly, and verify tests before reporting.${coopClause}`,
          520
        )
        lines.push(`[PROMPT ${p.id} | ${label}]: ${promptBody}`)
      }
    }
  }

  return lines.join('\n\n')
}
