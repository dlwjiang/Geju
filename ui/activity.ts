import type { ActivityMark, Board, Pane, Space } from '../protocol/types.ts'

export type WindowRange = { a:number; b:number }
export type Lane = { key:string; pane?:Pane; points:ActivityMark[] }

export function readyForScope(board:Partial<Board>, scope:string) {
  return board.chiefScope === scope && !!board.activity && !!board.fleet
}

export function recentActivity(marks:readonly ActivityMark[], limit:number) {
  return [...marks].sort((a,b) => b.at - a.at || b.id - a.id).slice(0,limit)
}

export function mergeActivity(recorded:readonly ActivityMark[], page:readonly ActivityMark[]) {
  const byID = new Map(recorded.map(point => [point.id,point]))
  for (const point of page) byID.set(point.id, point)
  return Array.from(byID.values())
}

export function historyWindow(earliest:number | undefined, now:number):WindowRange {
  const hour = 60 * 60 * 1000
  return { a:Math.min(earliest ?? now - 24 * hour, now - 3 * hour), b:now }
}

// Keep the live pane separate from the history. A matching surface alone
// cannot authorize jumping to a different incarnation or a legacy record.
export function groupActivity(workspaces:readonly Space[], marks:readonly ActivityMark[], hostEpoch:string) {
  const result = new Map<string, { lanes:Lane[]; points:ActivityMark[] }>()
  const byWorkspace = new Map<string, Map<string, Lane>>()
  const points = marks.filter(m => m.at > 0).sort((a,b) => a.at - b.at || a.id - b.id)
  const key = (id:string, incarnation?:string, epoch?:string) => JSON.stringify([id,incarnation,epoch])
  for (const ws of workspaces) {
    const index = new Map<string,Lane>()
    for (const pane of ws.panes) {
      const id = key(pane.id,pane.incarnation,hostEpoch)
      index.set(id,{ key:id, pane, points:[] })
    }
    byWorkspace.set(ws.id,index)
    result.set(ws.id,{ lanes:[], points:[] })
  }
  for (const point of points) {
    const index = byWorkspace.get(point.workspace)
    if (!index) continue
    const id = key(point.surface,point.incarnation,point.epoch)
    if (!index.has(id)) index.set(id,{ key:id, points:[] })
    index.get(id)!.points.push(point)
    result.get(point.workspace)!.points.push(point)
  }
  const latest = (l:Lane) => l.points.at(-1)?.at || l.pane?.changedAt || l.pane?.created || 0
  const rank = (l:Lane) => l.pane?.agent === 'shell' ? 0 : l.pane ? 2 : 1
  for (const [ws,index] of byWorkspace) {
    result.get(ws)!.lanes = Array.from(index.values()).sort((a,b) => rank(b) - rank(a) || latest(b) - latest(a))
  }
  return result
}

export function markKind(status:ActivityMark['status'], point?:ActivityMark) {
  if (status==='approve' || point?.attentionReason==='input') return 'error'
  if (point?.attentionReason==='failure' || point?.outcome==='failure') return 'failure'
  if (point?.attentionReason==='result') return 'result'
  if (point?.attentionReason==='manual' && status==='done') return 'manual'
  switch (status) {
    case 'Needs You': return 'error'
    case 'running': case 'swarm': case 'Live': return 'active'
    case 'shell': case 'serving': return 'faint'
    default: return 'normal'
  }
}

// Only extend working / blocked spans up to the next observed transition.
// Never infer work across different turns, nor completion from an idle mark.
export function endOfMark(points:readonly ActivityMark[], i:number) {
  const pt = points[i], next = points[i+1]
  const kind = markKind(pt.status,pt)
  if (!next || (kind !== 'active' && kind !== 'error') ||
      (pt.turn && next.turn && pt.turn !== next.turn)) return pt.at
  return next.at
}

export function buildBars(points:readonly ActivityMark[], t:WindowRange, res=800) {
  const width = Math.max(1, t.b - t.a)
  const unit = Math.max(1.5, (2.2 * 1000) / res)
  const bars:[number,number,string][] = []
  for (let i=0; i<points.length; i++) {
    const pt = points[i]
    const end = endOfMark(points,i)
    if (end < t.a || pt.at > t.b) continue
    const x = Math.min(1000-unit, 1000 * Math.max(0, (pt.at - t.a) / width))
    const right = Math.min(1000,Math.max(x + unit, 1000 * (end - t.a) / width))
    const kind = markKind(pt.status,pt)
    const prev = bars.at(-1)
    if (prev && prev[2] === kind && x - prev[1] < unit * 0.6) prev[1] = Math.max(prev[1],right)
    else bars.push([x,right,kind])
  }
  return bars
}
