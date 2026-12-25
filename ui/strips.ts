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
const boilerplate=/^(?:(?:openai )?codex|claude(?: code)?|gemini(?: cli)?|antigravity|agy|working[. …]*|ready(?: for input)?|idle|needs input|action required)$/i
export function stripName(p:Pane,root:string,fallback:string) {
  if (p.alias) return p.alias
  if (p.agent==='shell') {
    const name=(p.terminalTitle??p.title).trim()
    if (bare.test(name)) return name.replace(/^-/,'').toLowerCase()
    if (!name || name===base(p.cwd) || name===shortPath(p.cwd) || /^(?:\/|~(?:\/|$)|…\/|\.\.\.\/)/.test(name)) return 'zsh'
    return name
  }
  const isFolder=(s:string)=>s===base(p.cwd) || s===base(root)
  for (const raw of [p.terminalTitle,p.title]) {
    if (!raw) continue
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
        /^(?:(?:agy|claude|codex|gemini)\s+(?:-|exec\b|resume\b|continue\b)|\/|~\/|…\/)/i.test(name)) continue
    return name
  }
  return fallback
}

const priority:Record<Strip,number>={approve:0,swarm:1,running:1,done:2,ready:3,unknown:4,serving:5,shell:6}
export function card(w:Space) {
  const root=workspaceRoot(w.panes)
  const here=w.panes.find(p=>p.id===w.active)!
  const inRoot=(p:Pane)=>project(shortPath(p.cwd))===root
  const branch=(!root || inRoot(here)) && here.branch || w.panes.find(p=>inRoot(p)&&p.branch)?.branch || ''
  const rows=w.panes.map(p=>{
    // High ports are typically agent IPC. Preserve raw ports in the terminal footer.
    const ports=p.agent==='shell'?p.ports.filter(n=>n>=1 && n<49152):[]
    const status:Strip=p.status==='serving' && !ports.length?'shell':p.status
    return {p,status,ports,path:relativeDir(p,root)}
  }).sort((a,b)=>priority[a.status]-priority[b.status] || b.p.workers-a.p.workers)
  const agents=rows.filter(row=>row.p.agent!=='shell')
  const shells=rows.filter(row=>row.p.agent==='shell')
  const unread=w.panes.filter(p=>p.unread).length
  const blocked=agents.filter(row=>row.status==='approve').length
  return {root,branch,agents,shells,unread,blocked,cold:!unread && !agents.length && !shells.some(row=>row.ports.length)}
}

export type Row=ReturnType<typeof card>['agents'][number]
export function statusLabel({p,status,ports}:Row,now:number) {
  const s=Math.max(0,Math.floor((now-(p.changedAt||p.created))/1000))
  const elapsed=s<60?s+'s':s<3600?Math.floor(s/60)+'m':s<172800?Math.floor(s/3600)+'h':Math.floor(s/86400)+'d'
  if (p.stale && status!=='approve') return 'paused'
  switch(status) {
    case 'approve': return 'approve · '+elapsed
    case 'swarm': return 'swarm×'+p.workers+' · '+elapsed
    case 'running': return 'running · '+elapsed
    case 'done': return p.agent==='shell'?'unread':'done · '+elapsed
    case 'ready': return s>=60?'ready · '+elapsed:'ready'
    case 'serving': return ports.slice(0,2).map(n=>':'+n).join(' ')
    case 'unknown': return 'connected'
    case 'shell': return 'shell'
  }
}
