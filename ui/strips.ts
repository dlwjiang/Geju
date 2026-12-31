// Port of cmux-dark-trench/sidebars/flight-strips.js (MIT). Each pane
// already belongs to its session, so no title/path matching for identity.
import type { Pane, Space, Strip } from '../protocol/types.ts'

export function shortPath(path:string) {
  return path.replace(/^\/Users\/[^/]+(?=\/|$)/,'~').replace(/^~\/Documents\/GitHub(?=\/|$)/,'~/GitHub')
    .replace(/(.+)\/+$/,'$1')
}

function project(path:string) {
  return /^~\/GitHub\/[^/]+/.exec(path)?.[0] || path
}

function base(path:string) {
  return path.split('/').filter(Boolean).at(-1) || ''
}

export function workspaceRoot(panes:Pane[]) {
  const counts=new Map<string,number>()
  let total=0
  for (const p of panes) {
    if (!p.cwd) continue
    const key=project(shortPath(p.cwd))
    const weight=p.agent==='shell'?1:2
    counts.set(key,(counts.get(key)??0)+weight)
    total+=weight
  }
  for (const [path,weight] of counts) if (weight>total/2) return path
  return ''
}

function relativeDir(p:Pane,root:string) {
  const dir=shortPath(p.cwd)
  if (!root) return dir.replace(/^~\/GitHub\//,'')
  if (dir===root) return ''
  return dir.startsWith(root+'/') ? dir.slice(root.length+1) : dir
}

const bare=/^-?(zsh|bash|fish|sh|tcsh|nu)$/i
const boilerplate=/^(?:(?:openai )?codex|claude(?: code)?|gemini(?: cli)?|antigravity|agy|working[. …]*|ready(?: for input)?|idle|needs input|needs your input|action required)$/i

function cleanAgentTitle(p:Pane,raw:string|undefined,root=''):string {
  if (!raw) return ''
  const isFolder=(s:string)=>s===base(p.cwd) || (!!root && s===base(root))
  let name=raw.trim().replace(/^⚡\d+\s*·\s*/,'')
  if (p.agent==='codex') {
    name=name.replace(/^(?:[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]|\[ [!.] \] Action Required)\s*(?:\|\s*)?/,'')
    const last=name.lastIndexOf(' | ')
    if (last>=0 && isFolder(name.slice(last+3))) name=name.slice(0,last)
  }
  if (/^[●◆◈○]\s/.test(name)) name=name.split(' — ').slice(1).join(' — ')
  name=name.replace(/^(?:antigravity|agy|claude|codex|gemini)\s*[·:\-–]\s*/i,'')
    .replace(/^#+\s+|[*][*]|\x60/g,'').replace(/\s+/g,' ').trim()
  if (!name || isFolder(name) || bare.test(name) || boilerplate.test(name) ||
      /^(?:(?:agy|claude|codex|gemini)\s+(?:-|exec\b|resume\b|continue\b)|\/|~\/|…\/)/i.test(name)) return ''
  return name
}

export function stripName(p:Pane,root:string,fallback:string) {
  if (p.alias) return p.alias
  if (p.agent==='shell') {
    const name=(p.terminalTitle??p.title).trim()
    if (bare.test(name)) return name.replace(/^-/,'').toLowerCase()
    if (!name || name===base(p.cwd) || name===shortPath(p.cwd) || /^(?:\/|~(?:\/|$)|…\/|\.\.\.\/)/.test(name)) return 'zsh'
    return name
  }
  for (const raw of [p.sessionTitle,p.terminalTitle,p.title]) {
    const name=cleanAgentTitle(p,raw,root)
    if (name) return name
  }
  return fallback
}

// Secondary live summary for a single-agent pane header (most recent task,
// active question, or notice), suppressing duplicates of the displayed title.
export function paneSummary(p:Pane,displayTitle:string) {
  if (p.agent==='shell') return ''
  const shown=displayTitle.trim().toLowerCase()
  const fresh=(s:string)=>!!s && s.toLowerCase()!==shown
  const question=(p.questions[0]||'').replace(/\s+/g,' ').trim()
  if (question && !boilerplate.test(question) && fresh(question)) return question
  const latest=(p.latestSummary||'').replace(/\s+/g,' ').trim()
  if (latest && !boilerplate.test(latest) && fresh(latest)) return latest
  const notice=cleanAgentTitle(p,p.notice)
  if (fresh(notice)) return notice
  for (const raw of [p.sessionTitle,p.terminalTitle]) {
    const cleaned=cleanAgentTitle(p,raw)
    if (fresh(cleaned)) return cleaned
  }
  return ''
}

// Primary header label for a pane tab. Respects manual renames (alias);
// otherwise surfaces the freshest live agent description instead of a stale title.
export function paneHeaderTitle(p:Pane,fallback:string) {
  if (p.alias) return p.alias
  if (p.agent==='shell') return p.title || fallback
  return paneSummary(p,'') || p.title || fallback
}

// Secondary grey description in a single-agent pane header — only shown when
// the user manually renamed the tab so their custom label stays primary while
// the up-to-date description remains visible alongside it.
export function paneHeaderSummary(p:Pane,singleAgent:boolean) {
  if (!singleAgent || p.agent==='shell' || !p.alias) return ''
  return paneSummary(p,p.alias)
}

// The reason for asking a person to look is independent from execution.
// Old hosts expose only the original strip, so keep their labels and colors.
export type Signal = 'input' | 'result' | 'manual' | 'legacy'
export const needsInput = (p:Pane) => p.status==='approve' || p.questions.length>0 || p.attentionReason==='input'
export const actionable = (p:Pane) => p.unread && p.attentionReason!=='activity'
export const quietActivity = (p:Pane) => !actionable(p) && !!(p.activityUnread || p.attentionReason==='activity')
export function unreadSignal(p:Pane):Signal|undefined {
  if (!actionable(p)) return
  const reason=p.attentionReason
  if (reason==='failure') return 'result'
  if (reason && reason!=='activity') return reason
  return needsInput(p)?'input':'legacy'
}
export function paneSignal(p:Pane):Signal|undefined {
  return needsInput(p)?'input':unreadSignal(p)
}
export function effectiveStatus(p:Pane):Strip {
  if (p.status==='ready' && (p.tasks??0)>0 && !p.stale) return 'running'
  return p.status
}
// An unread result or an open question can coexist with independent work.
export function agentIsWorking(p:Pane) {
  return p.agent!=='shell' && !p.stale &&
    (p.status==='running' || p.status==='swarm' || p.workers>0 || (p.tasks??0)>0)
}
export function paneLabel(p:Pane) {
  const status=effectiveStatus(p)
  if (needsInput(p)) return 'Needs input'
  if (p.stale) return 'Paused'
  if (status==='swarm') return p.workers===1?'1 worker':p.workers+' workers'
  if (status==='running') return 'Working'
  if (unreadSignal(p)==='result') return 'Result ready'
  if (actionable(p) || (status==='done' && p.attentionReason===undefined)) return 'Unread'
  if (status==='serving') return 'Listening'
  if (status==='shell') return 'Shell'
  if (status==='unknown') return 'Connected'
  return 'Ready'
}

export function attentionSummary(panes:readonly Pane[]) {
  let unread=0, blocked=0, results=0, manual=0, legacy=0, inputs=0
  for (const p of panes) {
    if (needsInput(p)) blocked++
    const signal=unreadSignal(p)
    if (!signal) continue
    unread++
    if (signal==='input') inputs++
    if (signal==='result') results++
    if (signal==='legacy') legacy++
    if (signal==='manual') manual++
  }
  const badge:Signal|undefined=inputs?'input':results?'result':manual?'manual':legacy?'legacy':undefined
  const summary=[blocked && (blocked===1?'1 needs input':blocked+' need input'),legacy && legacy+' unread',
    results && results+' unread result'+(results===1?'':'s'),manual && manual+' marked unread'].filter(Boolean).join(' · ')
  return { unread, blocked, results, manual, legacy, summary, badge }
}

// High ports are typically agent IPC. Keep the unfiltered list in the footer.
export function serverPorts(p:Pane) {
  return p.agent==='shell' ? p.ports.filter(n=>n>=1 && n<49152) : []
}

const priority:Record<Strip,number>={approve:0,swarm:2,running:3,done:4,ready:5,unknown:6,serving:7,shell:8}
export function card(w:Space) {
  const root=workspaceRoot(w.panes)
  const here=w.panes.find(p=>p.id===w.active)!
  const inRoot=(p:Pane)=>project(shortPath(p.cwd))===root
  const branch=(!root || inRoot(here)) && here.branch || w.panes.find(p=>inRoot(p)&&p.branch)?.branch || ''
  const rows=w.panes.map(p=>{
    const ports=serverPorts(p)
    const raw=effectiveStatus(p)
    const status:Strip=raw==='serving' && !ports.length?'shell':raw
    const rank=needsInput(p)?0:priority[status]
    return {p,status,ports,path:relativeDir(p,root),rank}
  }).sort((a,b)=>a.rank-b.rank)
  const agents=rows.filter(row=>row.p.agent!=='shell')
  const shells=rows.filter(row=>row.p.agent==='shell')
  const stats=attentionSummary(w.panes)
  return {root,branch,agents,shells,...stats,cold:!stats.unread && !agents.length && !shells.some(row=>row.ports.length)}
}

export type Row=ReturnType<typeof card>['agents'][number]
export function statusLabel({p,status,ports}:Row,now:number) {
  const s=Math.max(0,Math.floor((now-(p.changedAt||p.created))/1000))
  const elapsed=s<60?s+'s':s<3600?Math.floor(s/60)+'m':s<172800?Math.floor(s/3600)+'h':Math.floor(s/86400)+'d'
  if (needsInput(p) && p.attentionReason!==undefined) return 'input · '+elapsed
  if (p.stale && status!=='approve') return 'paused'
  if (unreadSignal(p)==='manual' && status!=='running' && status!=='swarm') return 'unread'
  if (unreadSignal(p)==='result') return 'result'
  switch(status) {
    case 'approve': return 'approve · '+elapsed
    case 'swarm': return 'swarm×'+p.workers+' · '+elapsed
    case 'running': return 'running · '+elapsed
    case 'done': return p.agent==='shell'?'unread':'done'
    case 'ready': return 'ready'
    case 'serving': return ports.slice(0,2).map(n=>':'+n).join(' ')
    case 'unknown': return 'connected'
    case 'shell': return 'shell'
  }
}
