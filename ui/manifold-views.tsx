import * as React from 'react'
import type { ActivityMark as SignalPoint, DesktopSnapshot, Pane, Space, Tree } from '../protocol/types.ts'
import { AgentSprite } from './agent-sprite'
import { actionable, attentionSummary, hasFailure, needsInput, paneLabel, paneSignal } from './strips'
import { AttentionDot } from './attention'
import { CodexBrief } from './codex-brief'
import { act, agents, post, states, tilde, title } from './bridge'
import { Icon, Tool } from './icons'
import { workspaceTrackColor } from './memory-icicle'
import { buildBars, endOfMark, groupActivity, historyWindow, markKind, mergeActivity, recentActivity, type Lane, type WindowRange } from './activity'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export type ManifoldTab = 'briefing' | 'timeline' | 'panes' | 'memory' | 'search'

function findLastItem<T>(list: readonly T[], pred: (v: T) => boolean): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    if (pred(list[i])) return list[i]
  }
  return undefined
}

function fmtDate(ms: number): string {
  const d = new Date(ms)
  return `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}`
}

function fmtClock(ms: number, withSec = false): string {
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (!withSec) return `${hh}:${mm}`
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function fmtStamp(ms: number): string {
  return `${fmtDate(ms)} · ${fmtClock(ms)}`
}

function fmtRelative(ms: number, now: number): string {
  if (!ms || ms <= 0) return 'quiet'
  const diff = Math.max(0, now - ms)
  if (diff < MIN) return 'just now'
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m ago`
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`
  return `${Math.floor(diff / DAY)}d ago`
}

function fmtSpan(r: WindowRange): string {
  return fmtDate(r.a) === fmtDate(r.b)
    ? `${fmtDate(r.a)} · ${fmtClock(r.a)} – ${fmtClock(r.b)}`
    : `${fmtStamp(r.a)} – ${fmtStamp(r.b)}`
}

function paneName(p: Pane): string {
  return p.alias || p.title || agents[p.agent]
}

function paneTelem(p: Pane): string {
  const out: string[] = []
  if (p.model) out.push(p.effort ? `${p.model} ${p.effort}` : p.model)
  if (p.mode) out.push(p.mode)
  if (p.contextPct !== undefined) out.push(`${p.contextPct}% ctx`)
  if (p.quotaPct !== undefined && p.quotaPct <= 35) out.push(`${p.quotaPct}% quota`)
  return out.join(' · ')
}

function clip(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean
}

function laneName(lane:Lane) {
  return lane.pane ? paneName(lane.pane) : (lane.points.at(-1)?.title || 'Prior session')
}

function activityLabel(mark:SignalPoint) {
  const kind=markKind(mark.status,mark)
  if (kind==='failure') return 'Failed'
  if (kind==='result') return 'Result ready'
  if (kind==='manual') return 'Marked unread'
  if (kind==='error') return 'Needs input'
  return Object.hasOwn(states,mark.status) ? states[mark.status as Pane['status']] : mark.status
}

function historyLabel(s:DesktopSnapshot) {
  if (!s.board.activity) return 'History unavailable'
  return s.board.activityTruncated ? 'Partial history' : 'Recorded activity'
}

function useHistory(s:DesktopSnapshot, scopeWs:Space|null, marks = s.board.activity) {
  const spaces = React.useMemo(() => scopeWs ? [scopeWs] : s.workspaces, [scopeWs,s.workspaces])
  const groups = React.useMemo(() => groupActivity(spaces, marks ?? [], s.epoch), [spaces,marks,s.epoch])
  return { spaces, groups }
}

function fraction(n: number, t: WindowRange): number {
  const span = Math.max(1, t.b - t.a)
  return (n - t.a) / span
}

function clampRange(a: number, b: number, whole: WindowRange): WindowRange {
  const minWidth = Math.min(2 * MIN, Math.max(10_000, (whole.b - whole.a) * 0.02))
  let lo = Math.max(whole.a, Math.min(a, whole.b - minWidth))
  let hi = Math.min(whole.b, Math.max(b, lo + minWidth))
  if (hi - lo < minWidth) lo = Math.max(whole.a, hi - minWidth)
  return { a: Math.round(lo), b: Math.round(hi) }
}

function axisTicks(t: WindowRange, wide: boolean) {
  const duration = Math.max(1, t.b - t.a)
  const steps = [
    MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN,
    HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 6 * HOUR, 12 * HOUR,
    DAY, 2 * DAY, 4 * DAY, 7 * DAY, 14 * DAY
  ]
  const step = steps.find(st => st * (wide ? 8 : 5) >= duration) || 30 * DAY
  const start = new Date(t.a)
  start.setHours(0, 0, 0, 0)
  const ticks: { t: number; label: string; pos: number }[] = []
  for (let n = +start + Math.ceil((t.a - +start) / step) * step; n <= t.b; n += step) {
    const d = new Date(n)
    const label = step >= DAY || (d.getHours() === 0 && d.getMinutes() === 0) ? fmtDate(n) : fmtClock(n)
    ticks.push({ t: n, label, pos: fraction(n, t) })
  }
  return ticks
}

function AxisLines({ range, wide, labels = true }: { range: WindowRange; wide: boolean; labels?: boolean }) {
  const ticks = React.useMemo(() => axisTicks(range, wide), [range, wide])
  return (
    <div className={'tl-lines' + (labels ? ' marked' : '')} aria-hidden="true">
      {ticks.map(x => (
        <i key={x.t} style={{ left: `${x.pos * 100}%` }}>
          {labels && x.pos < 0.97 && (
            <span className={x.pos < 0.08 ? 'at-start' : x.pos > 0.9 ? 'at-end' : ''}>{x.label}</span>
          )}
        </i>
      ))}
    </div>
  )
}

function MarkSvg({ points, range, small = false }: { points: readonly SignalPoint[]; range: WindowRange; small?: boolean }) {
  const bars = React.useMemo(() => buildBars(points, range, small ? 280 : 850), [points, range, small])
  return (
    <svg viewBox="0 0 1000 14" preserveAspectRatio="none" className="tl-marks" aria-hidden="true">
      {bars.map(([a, b, kind], idx) => (
        <rect
          key={idx}
          x={a}
          y={kind === 'active' || kind === 'error' ? 0 : 1}
          width={Math.max(1.5, b - a)}
          height={kind === 'active' || kind === 'error' ? 14 : 12}
          rx={small ? 2 : 1.5}
          className={kind}
        />
      ))}
    </svg>
  )
}

/* ---------- 1. BRIEFING TAB ---------- */

export function BriefingTab({
  s,
  scopeWs,
  onSelectTab,
  onScope
}: {
  s: DesktopSnapshot
  scopeWs: Space | null
  onSelectTab: (tab: ManifoldTab) => void
  onScope: (wsId: string) => void
}) {
  const [order, setOrder] = React.useState<'highlights' | 'recent'>('highlights')
  const [windowHrs, setWindowHrs] = React.useState<number>(24)
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(t)
  }, [])
  const range: WindowRange = React.useMemo(() => ({ a: now - windowHrs * HOUR, b: now }), [now, windowHrs])
  const { spaces, groups } = useHistory(s, scopeWs)
  const counts = React.useMemo(() => new Map(s.board.fleet?.map(row => [row.workspace, row])), [s.board.fleet])

  const chapters = React.useMemo(() => {
    const list = spaces.map(ws => {
      const { points:wsSignals, lanes } = groups.get(ws.id)!
      const agentPanes = ws.panes.filter(p => p.agent !== 'shell')
      const running = agentPanes.filter(p => p.status === 'running' || p.status === 'swarm')
      const summary = attentionSummary(ws.panes)
      const stateChanges = wsSignals.filter(mark => mark.attentionReason!=='activity')
      const latestAt = Math.max(
        0,
        ...ws.panes.map(p => p.changedAt || p.created || 0),
        ...stateChanges.map(pt => pt.at)
      )
      const score =
        summary.blocked * 40 + summary.failed * 30 +
        running.length * 25 +
        summary.unread * 15 +
        (stateChanges.some(pt => pt.at >= range.a) ? 10 : 0)
      return { ws, wsSignals, lanes, agentPanes, running, summary, latestAt, score }
    })
    return list.sort((a, b) =>
      order === 'recent' ? b.latestAt - a.latestAt : b.score - a.score || b.latestAt - a.latestAt
    )
  }, [spaces, groups, range.a, order])

  const totalRunning = spaces.reduce(
    (n, ws) => n + ws.panes.filter(p => p.status === 'running' || p.status === 'swarm').length,
    0
  )
  const totalBlocked = chapters.reduce((n,c) => n+c.summary.blocked,0)
  const totalFailed = chapters.reduce((n,c) => n+c.summary.failed,0)
  const openMemory = (workspace:string) => {
    if (workspace!==scopeWs?.id) onScope(workspace)
    onSelectTab('memory')
  }

  return (
    <section className="m-screen m-briefing">
      <header className="m-head row">
        <div>
          <div className="eyebrow">
            {scopeWs ? `${tilde(scopeWs.home)} · Workspace brief` : `Fleet rollup · ${s.workspaces.length} workspaces`}
          </div>
          <h1>{scopeWs ? title(scopeWs) : 'Briefing'}</h1>
        </div>
        <div className="grow" />
        <div className="m-segments">
          {[3, 24, 168].map(hrs => (
            <button key={hrs} aria-pressed={windowHrs === hrs} onClick={() => setWindowHrs(hrs)}>
              {hrs === 168 ? '7d' : `${hrs}h`}
            </button>
          ))}
        </div>
        <button
          className="ask-chief-btn"
          title="Draft a prompt in the Chief terminal"
          onClick={() =>
            post('chiefAsk', {
              text: scopeWs
                ? `Brief me on ${title(scopeWs)} — run \`geju fleet\`, \`geju tail\` on any active panes, and \`geju memory wake --workspace ${scopeWs.id}\`.`
                : 'Give me a cross-workspace executive rollup using `geju fleet` and `geju memory` across active repos, and flag what needs attention.'
            })
          }
        >
          → Ask Chief CLI
        </button>
      </header>

      <div className="m-brief-key">
        <div className="row">
          <button className="brief-order" aria-pressed={order === 'highlights'} onClick={() => setOrder('highlights')}>
            Highlights
          </button>
          <button className="brief-order" aria-pressed={order === 'recent'} onClick={() => setOrder('recent')}>
            Most recent
          </button>
          <span className="grow" />
          <span className="mono-meta">
            {totalRunning} active{totalBlocked > 0 ? ` · ${totalBlocked} need input` : ''}{totalFailed > 0 ? ` · ${totalFailed} failed` : ''}
          </span>
        </div>
        <div className="brief-axis">
          <AxisLines range={range} wide={false} />
        </div>
      </div>

      <div className="m-scroll m-brief-scroll">
        <CodexBrief s={s} onMemory={openMemory}/>
        {chapters.map(({ ws, wsSignals, lanes, agentPanes, running, summary, latestAt }) => {
          const track = workspaceTrackColor(ws.id)
          const branch = ws.panes.find(p => p.branch)?.branch
          const totals = counts.get(ws.id)
          const highlights = [...agentPanes]
            .sort((a, b) => {
              const rank = (p: Pane) =>
                needsInput(p) ? 5 : hasFailure(p) ? 4 : p.status === 'running' || p.status === 'swarm' ? 3 : actionable(p) ? 2 : 1
              return rank(b) - rank(a) || (b.changedAt || b.created) - (a.changedAt || a.created)
            })
            .slice(0, scopeWs ? 8 : 3)
          const paneRows = lanes.filter(lane => lane.points.length).slice(0,4)

          return (
            <article key={ws.id} className="m-chapter" style={{ '--track': track } as React.CSSProperties}>
              <div className="m-chapter-copy">
                <div className="row m-chapter-title">
                  <button
                    className="m-chapter-btn"
                    onClick={() => onScope(scopeWs ? '' : ws.id)}
                    title={scopeWs ? 'Show all workspaces' : `Scope Manifold to ${title(ws)}`}
                  >
                    <i className="m-chapter-led" />
                    <b className="truncate">{title(ws)}</b>
                    {!scopeWs && <Icon name="right" size={12} />}
                  </button>
                  {summary.blocked > 0 && <span className="m-flag is-input">{summary.blocked} input</span>}
                  {summary.failed > 0 && <span className="m-flag is-failure">{summary.failed} failed</span>}
                  {running.length > 0 && <span className="m-flag is-working">{running.length} working</span>}
                  {summary.results > 0 && <span className="m-flag is-result">{summary.results} result{summary.results===1?'':'s'}</span>}
                  {summary.manual + summary.legacy > 0 && <span className="m-flag is-blue">{summary.manual + summary.legacy} unread</span>}
                  {branch && <span className="mono-meta truncate">{branch}</span>}
                  <div className="grow" />
                  <time>{fmtRelative(latestAt, now)}</time>
                </div>

                {highlights.length > 0 ? (
                  <div className="m-highlights">
                    {highlights.map(p => {
                      const detail = p.questions[0] || p.notice || paneTelem(p)
                      return (
                        <div key={p.id} className="m-highlight-row">
                          <button className="m-highlight" onClick={() => act('select', p)} title={`Jump to ${paneName(p)}`}>
                            <AgentSprite agent={p.agent} model={p.model} status={p.status} reason={p.attentionReason} stale={p.stale} size={14} calmIdle />
                            <AttentionDot pane={p} quietOnly/>
                            {p.hue && <i className="beacon-dot xs" data-hue={p.hue} />}
                            {p.label && <span className="strip-beacon" data-hue={p.hue || undefined}>{p.label}</span>}
                            <span className="m-summary-copy">
                              <b>{paneName(p)}</b> <span className="signal-label" data-signal={paneSignal(p)}>{paneLabel(p)}</span>{detail && ' · '+clip(detail, 130)}
                            </span>
                          </button>
                          <button
                            className="m-ask-mini"
                            title={`Ask Chief to inspect ${paneName(p)}`}
                            onClick={() =>
                              post('chiefAsk', {
                                text: `Run \`geju tail ${p.id}\` for "${paneName(p)}" in ${title(ws)} and tell me its status and whether it needs a nudge.`
                              })
                            }
                          >
                            Ask
                          </button>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="m-quiet-copy">
                    {ws.panes.length} shell{ws.panes.length === 1 ? '' : 's'} · no active coding agents
                  </p>
                )}

                <div className="row m-chapter-foot">
                  <span className="mono-meta">
                    {agentPanes.length} agent{agentPanes.length === 1 ? '' : 's'}
                    {totals?.openTickets ? ` · ${totals.openTickets} open` : ''}
                    {totals?.pendingApprovals ? ` · ${totals.pendingApprovals} pending approval` : ''}
                  </span>
                  <button
                    className="m-inline-link"
                    onClick={() => openMemory(ws.id)}
                  >
                    Memory
                  </button>
                  <button
                    className="m-inline-link"
                    onClick={() => {
                      onScope(ws.id)
                      onSelectTab('panes')
                    }}
                  >
                    Panes
                  </button>
                </div>
              </div>

              <div className="m-chapter-chart">
                <button
                  className="m-mini-plot"
                  title={`Open ${title(ws)} in Timeline`}
                  onClick={() => {
                    onScope(ws.id)
                    onSelectTab('timeline')
                  }}
                >
                  <AxisLines range={range} wide={false} labels={false} />
                  <span className="m-mini-stacks">
                    {paneRows.map(lane => (
                      <span key={lane.key}>
                        <MarkSvg points={lane.points} range={range} small />
                      </span>
                    ))}
                  </span>
                </button>
                <div className="row m-plot-cap">
                  <span>{s.board.activity ? wsSignals.filter(pt => pt.at >= range.a && pt.at <= range.b).length + (s.board.activityTruncated ? ' shown · partial' : ' recorded') : 'History unavailable'}</span>
                  <div className="grow" />
                  <button
                    onClick={() =>
                      post('chiefAsk', {
                        text: `Check ${title(ws)} via \`geju fleet\` + \`geju memory wake --workspace ${ws.id}\` and suggest the highest-leverage next step.`
                      })
                    }
                  >
                    → Chief
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

/* ---------- 2. TIMELINE TAB ---------- */

type HoverInfo = { x: number; y: number; lane: Lane; ws: Space; t: number; hit?: SignalPoint }
type BrushInfo = { x: number; start: number; end: number }

type HistoryPage = { workspace:string; nonce:string; activity:SignalPoint[]; more:boolean; error?:string }

// TimelineTab is keyed by native workspace scope. Page requests and retained
// history are local to the selected scope and discarded on navigation.
function useActivityPages(s:DesktopSnapshot, workspace:string) {
  const [page,setPage] = React.useState<{ marks:SignalPoint[]; more:boolean; first?:number }>()
  const [error,setError] = React.useState(false)
  const [request,setRequest] = React.useState<{ nonce:string; before?:SignalPoint; base:SignalPoint[] }>()
  const latest = s.board.activity
  const marks = React.useMemo(() => page ? mergeActivity(page.marks,latest ?? []) : latest, [latest,page])
  React.useEffect(() => {
    if (!request) return
    const { nonce, before, base } = request
    const failed = () => { setError(true); setRequest(undefined) }
    const receive = (event:Event) => {
      const reply = (event as CustomEvent<HistoryPage>).detail
      if (!reply || reply.workspace !== workspace || reply.nonce !== nonce) return
      if (reply.error || !Array.isArray(reply.activity)) { failed(); return }
      const rows = reply.activity.filter(pt => !workspace || pt.workspace === workspace)
      const first = rows.length ? Math.min(...rows.map(pt => pt.at)) : undefined
      setPage({ marks:mergeActivity(base,rows), more:!!reply.more && !!rows.length, first })
      setRequest(undefined)
    }
    window.addEventListener('geju-activity-page',receive)
    const timer = window.setTimeout(failed,15_000)
    post('activityPage', { workspace, nonce, beforeAt:before ? String(before.at) : '', beforeID:before ? String(before.id) : '' })
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('geju-activity-page',receive)
    }
  }, [workspace,request])
  const load = (before?:SignalPoint) => {
    if (request) return
    setError(false)
    const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,'0')).join('')
    setRequest({ nonce, before, base:marks ?? [] })
  }
  return { marks, first:page?.first, busy:!!request, error, load, more:page?.more ?? s.board.activityTruncated }
}

export function TimelineTab({
  s,
  scopeWs,
  onScope
}: {
  s: DesktopSnapshot
  scopeWs: Space | null
  onScope: (wsId: string) => void
}) {
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(t)
  }, [])
  const pages = useActivityPages(s, scopeWs?.id ?? '')
  const { spaces, groups } = useHistory(s, scopeWs, pages.marks)
  const scopedSignals = React.useMemo(
    () => Array.from(groups.values()).flatMap(group => group.points).sort((a,b) => a.at - b.at || a.id - b.id), [groups]
  )
  const firstSignal = scopedSignals[0]?.at
  const whole = React.useMemo(() => historyWindow(firstSignal, now), [firstSignal, now])

  const [range, setRange] = React.useState<WindowRange>(() => clampRange(whole.b - DAY, whole.b, whole))
  const [dragNav, setDragNav] = React.useState<WindowRange | null>(null)
  const [fold, setFold] = React.useState<Set<string>>(() => new Set())
  const hoverRef = React.useRef<(value?:HoverInfo) => void>(null)
  const setHover = (value?:HoverInfo) => hoverRef.current?.(value)
  const [brush, setBrush] = React.useState<BrushInfo | undefined>(undefined)
  const [cursor, setCursor] = React.useState<number | undefined>(undefined)
  const [selection, setSelectedMark] = React.useState<{ ws: Space; lane: Lane; pt: SignalPoint } | null>(null)
  const selectedLane = selection && groups.get(selection.ws.id)?.lanes.find(l => l.key === selection.lane.key)
  const selectedMark = selection && selectedLane?.points.some(pt => pt.id === selection.pt.id) ? selection : null
  const selectedPane = selectedMark && selectedLane?.pane
  const [wide, setWide] = React.useState(true)

  const navTrackRef = React.useRef<HTMLDivElement>(null)
  const navMoveRef = React.useRef<{ edge: string; pos: number; x: number; base: WindowRange; next: WindowRange } | null>(null)
  const laneDrawRef = React.useRef<BrushInfo | null>(null)
  const axisRef = React.useRef<HTMLDivElement>(null)
  const prevWholeB = React.useRef(whole.b)

  React.useEffect(() => {
    const delta = whole.b - prevWholeB.current
    prevWholeB.current = whole.b
    setRange(prev => {
      const wasPinned = prev.b >= whole.b - delta - 2 * MIN
      if (wasPinned && delta > 0) {
        return clampRange(prev.a + delta, whole.b, whole)
      }
      return clampRange(prev.a, prev.b, whole)
    })
  }, [whole.a, whole.b])

  React.useEffect(() => {
    const first = pages.first
    if (first !== undefined) setRange(prev => first < prev.a ? { a:first, b:prev.b } : prev)
  }, [pages.first])

  React.useLayoutEffect(() => {
    if (!axisRef.current) return
    const obs = new ResizeObserver(entries => setWide(entries[0].contentRect.width >= 480))
    obs.observe(axisRef.current)
    return () => obs.disconnect()
  }, [])

  const activeRange = dragNav || range

  const histBins = React.useMemo(() => {
    const count = 120
    const bins = Array.from({ length: count }, () => new Set<string>())
    for (const pt of scopedSignals) {
      if (pt.at < whole.a || pt.at > whole.b) continue
      const idx = Math.min(count - 1, Math.max(0, Math.floor(count * fraction(pt.at, whole))))
      bins[idx].add(pt.workspace + ':' + pt.surface + ':' + pt.incarnation + ':' + pt.epoch)
    }
    return bins.map(b => b.size)
  }, [scopedSignals, whole])
  const histMax = Math.max(1, ...histBins)

  const moments = React.useMemo(() => {
    const set = new Set<number>()
    for (const pt of scopedSignals) {
      if (pt.at >= activeRange.a && pt.at <= activeRange.b) set.add(pt.at)
    }
    return Array.from(set).sort((a, b) => a - b)
  }, [scopedSignals, activeRange])

  const prevMoment = cursor === undefined ? undefined : findLastItem(moments, n => n < cursor)
  const nextMoment = cursor === undefined ? undefined : moments.find(n => n > cursor)
  const allFolded = spaces.length > 0 && spaces.every(ws => fold.has(ws.id))

  const chooseDuration = (ms: number) => {
    if (ms <= 0) {
      setRange(whole)
      return
    }
    if (range.b >= whole.b - MIN) {
      setRange(clampRange(whole.b - ms, whole.b, whole))
    } else {
      const mid = (range.a + range.b) / 2
      setRange(clampRange(mid - ms / 2, mid + ms / 2, whole))
    }
  }

  const navPoint = (clientX: number) => {
    const r = navTrackRef.current!.getBoundingClientRect()
    const frac = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)))
    return Math.round(whole.a + frac * (whole.b - whole.a))
  }

  const onNavDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return
    const edge = (e.target as HTMLElement).closest<HTMLElement>('[data-edge]')?.dataset.edge || 'new'
    e.currentTarget.setPointerCapture(e.pointerId)
    navMoveRef.current = { edge, pos: navPoint(e.clientX), x: e.clientX, base: activeRange, next: activeRange }
  }

  const onNavMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = navMoveRef.current
    if (!m) return
    const x = navPoint(e.clientX)
    const d = x - m.pos
    if (m.edge === 'new') m.next = clampRange(Math.min(x, m.pos), Math.max(x, m.pos), whole)
    else if (m.edge === 'left') m.next = clampRange(Math.min(m.base.b - 2 * MIN, x), m.base.b, whole)
    else if (m.edge === 'right') m.next = clampRange(m.base.a, Math.max(m.base.a + 2 * MIN, x), whole)
    else m.next = clampRange(m.base.a + d, m.base.b + d, whole)
    setDragNav(m.next)
  }

  const onNavUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = navMoveRef.current
    if (!m) return
    if (m.edge === 'new' && Math.abs(m.x - e.clientX) < 3) {
      const half = (m.base.b - m.base.a) / 2
      m.next = clampRange(m.pos - half, m.pos + half, whole)
    }
    setRange(m.next)
    setDragNav(null)
    navMoveRef.current = null
  }

  const locateLane = (e: React.PointerEvent<HTMLDivElement>, ws: Space, lane: Lane, pts: SignalPoint[]): HoverInfo => {
    const r = e.currentTarget.getBoundingClientRect()
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)))
    const at = Math.round(activeRange.a + frac * (activeRange.b - activeRange.a))
    let best = Infinity
    let hit: SignalPoint | undefined
    for (let i=0; i<pts.length; i++) {
      const pt = pts[i], end = endOfMark(pts,i)
      if (end < activeRange.a || pt.at > activeRange.b) continue
      const diff = Math.max(0,pt.at-at,at-end)
      if (diff <= best) {
        best = diff
        hit = pt
      }
    }
    const close = (best / Math.max(1, activeRange.b - activeRange.a)) * r.width <= 12
    return { x: e.clientX, y: e.clientY, lane, ws, t: at, hit: close ? hit : undefined }
  }

  React.useEffect(() => {
    if (cursor !== undefined && (cursor < range.a || cursor > range.b)) setCursor(undefined)
  }, [cursor, range.a, range.b])

  const curDuration = range.b - range.a
  const presets: [string, number][] = [
    ['3h', 3 * HOUR],
    ['24h', DAY],
    ['7d', 7 * DAY],
    ['All', 0]
  ]

  return (
    <section className={'m-screen m-timeline' + (cursor !== undefined ? ' rewound' : '')}>
      <header className="m-head row">
        <div>
          <div className="eyebrow">{scopeWs ? title(scopeWs) : 'Across workspaces'}</div>
          <h1>Pane timeline</h1>
        </div>
        <div className="grow" />
        <button
          className="plain m-rewind-btn"
          aria-pressed={cursor !== undefined}
          onClick={() => setCursor(cursor !== undefined ? undefined : moments[Math.max(0, moments.length - 2)] ?? activeRange.b)}
        >
          <Icon name="clock" size={13} />
          Rewind
        </button>
        <div className="m-range-tools row">
          <Tool
            name="back"
            size={14}
            label="Earlier"
            disabled={range.a <= whole.a}
            hit={() => setRange(clampRange(range.a - curDuration, range.a, whole))}
          />
          <Tool
            name="arrow"
            size={14}
            label="Later"
            disabled={range.b >= whole.b}
            hit={() => setRange(clampRange(range.b, range.b + curDuration, whole))}
          />
          <div className="m-segments">
            {presets.map(([label, ms]) => (
              <button
                key={label}
                aria-pressed={ms === 0 ? Math.abs(curDuration - (whole.b - whole.a)) < MIN : Math.abs(curDuration - ms) < MIN}
                onClick={() => chooseDuration(ms)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            className="plain m-latest-btn"
            disabled={range.b >= whole.b - MIN}
            onClick={() => setRange(clampRange(whole.b - curDuration, whole.b, whole))}
          >
            Latest
          </button>
        </div>
      </header>

      <div className="tl-nav">
        <div
          className="tl-overview-track"
          ref={navTrackRef}
          onPointerDown={onNavDown}
          onPointerMove={onNavMove}
          onPointerUp={onNavUp}
          onPointerCancel={() => {
            navMoveRef.current = null
            setDragNav(null)
          }}
          title="Drag to zoom, slide window, or pull edges"
        >
          <svg preserveAspectRatio="none" viewBox="0 0 480 36" className="tl-volume" aria-hidden="true">
            {histBins.map((val, idx) => {
              const h = val ? 4 + (val / histMax) * 30 : 1
              return <rect key={idx} x={idx * 4} y={36 - h} width={3} height={h} rx="0.75" />
            })}
          </svg>
          <div
            className="tl-window-range"
            data-edge="move"
            style={{
              left: `${Math.max(0, Math.min(1, fraction(activeRange.a, whole))) * 100}%`,
              right: `${Math.max(0, Math.min(1, 1 - fraction(activeRange.b, whole))) * 100}%`
            }}
          >
            <i data-edge="left" />
            <i data-edge="right" />
          </div>
        </div>
        <div className="row tl-nav-key">
          <span>{fmtDate(whole.a)}</span>
          <span className="grow" />
          <span>{dragNav ? fmtSpan(dragNav) : pages.error ? 'Could not load history' :
            pages.more ? 'Partial history' : s.board.activityTruncated ? 'Retained history · gaps possible' : historyLabel(s)}</span>
          {pages.more && (
            <button className="m-inline-link" disabled={pages.busy || s.controller.status !== 'ready'}
              onClick={() => pages.load(scopedSignals[0])}>
              {pages.busy ? 'Loading…' : pages.error ? 'Retry' : 'Load older'}
            </button>
          )}
          <span className="grow" />
          <span>{fmtDate(whole.b)}</span>
        </div>
      </div>

      {cursor !== undefined && (
        <div className="tl-rewind-panel">
          <div className="row">
            <time>
              {fmtDate(cursor)} · {fmtClock(cursor, true)}
            </time>
            <Tool name="back" size={14} label="Previous change" disabled={prevMoment === undefined} hit={() => setCursor(prevMoment)} />
            <Tool name="arrow" size={14} label="Next change" disabled={nextMoment === undefined} hit={() => setCursor(nextMoment)} />
            <span className="grow" />
            <span className="mono-meta">Last recorded state at cursor</span>
            <span className="grow" />
            <Tool name="close" size={13} label="Exit rewind" hit={() => setCursor(undefined)} />
          </div>
          <input
            aria-label="Time cursor"
            type="range"
            min={activeRange.a}
            max={activeRange.b}
            step={1000}
            value={Math.max(activeRange.a, Math.min(activeRange.b, cursor))}
            onChange={e => setCursor(Number(e.target.value))}
          />
        </div>
      )}

      {selectedMark && (
        <div className="tl-selected-bar">
          <div className="row">
            <span className={'dot mark-' + markKind(selectedMark.pt.status,selectedMark.pt)} />
            <b className="truncate">
              {title(selectedMark.ws)} · {selectedMark.pt.title || laneName(selectedMark.lane)}
            </b>
            <span className="mem-tag">{activityLabel(selectedMark.pt)}</span>
            <time className="mono-meta">{fmtStamp(selectedMark.pt.at)}</time>
            <div className="grow" />
            {selectedPane && <button className="plain" onClick={() => act('select', selectedPane)}>
              Jump to pane
            </button>}
            <button className="plain" onClick={() => setCursor(selectedMark.pt.at)}>
              Rewind here
            </button>
            {selectedPane && <button
              className="ask-chief-btn"
              onClick={() =>
                post('chiefAsk', {
                  text: `Run \`geju tail ${selectedPane.id}\` for "${paneName(selectedPane)}" in ${title(selectedMark.ws)} — signal at ${fmtStamp(selectedMark.pt.at)} (${selectedMark.pt.status}: ${clip(selectedMark.pt.note, 90)}).`
                })
              }
            >
              → Ask Chief
            </button>}
            <Tool name="close" size={13} label="Close inspector" hit={() => setSelectedMark(null)} />
          </div>
          {selectedMark.pt.note && <p className="tl-selected-note">{selectedMark.pt.note}</p>}
        </div>
      )}

      <div className="m-scroll tl-scroll" onScroll={() => setHover(undefined)}>
        <div className="tl-grid">
          <div className="tl-axis-row">
            <button
              className="tl-caption"
              onClick={() => setFold(new Set(allFolded ? [] : spaces.map(ws => ws.id)))}
            >
              <Icon name={allFolded ? 'right' : 'down'} size={13} />
              {allFolded ? 'Expand all' : 'Collapse all'}
              <span className="grow" />
              <span className="mono-meta">{spaces.reduce((n, ws) => n + ws.panes.length, 0)} panes</span>
            </button>
            <div className="tl-axis" ref={axisRef}>
              <AxisLines range={activeRange} wide={wide} />
            </div>
          </div>

          <div className="tl-grid-bg">
            <AxisLines range={activeRange} wide={wide} labels={false} />
          </div>

          {spaces.map(ws => {
            const folded = fold.has(ws.id)
            const track = workspaceTrackColor(ws.id)
            const { lanes } = groups.get(ws.id)!
            return (
              <section key={ws.id} className="tl-ws" style={{ '--track': track } as React.CSSProperties}>
                <div className="tl-group">
                  <div className="tl-group-label">
                    <Tool
                      name={folded ? 'right' : 'down'}
                      size={13}
                      label={(folded ? 'Expand ' : 'Collapse ') + title(ws)}
                      hit={() => {
                        const next = new Set(fold)
                        if (next.has(ws.id)) next.delete(ws.id)
                        else next.add(ws.id)
                        setFold(next)
                      }}
                    />
                    <button
                      className="truncate"
                      onClick={() => onScope(scopeWs ? '' : ws.id)}
                      title={scopeWs ? 'Show all workspaces' : `Filter to ${title(ws)}`}
                    >
                      {title(ws)}
                    </button>
                    <span className="mono-meta">{lanes.length}</span>
                  </div>
                  <button
                    className="tl-overview-row"
                    aria-label={`Toggle ${title(ws)} lanes`}
                    onClick={() => {
                      const next = new Set(fold)
                      if (folded) next.delete(ws.id)
                      else next.add(ws.id)
                      setFold(next)
                    }}
                  >
                    <span className="m-mini-stacks">
                      {lanes.filter(lane => lane.points.length).slice(0, 4).map(lane => (
                        <span key={lane.key}>
                          <MarkSvg points={lane.points} range={activeRange} small />
                        </span>
                      ))}
                    </span>
                  </button>
                </div>

                {!folded &&
                  lanes.map(lane => {
                    const { pane:p, points:pSignals } = lane
                    const inWin = pSignals.some((pt,i) => endOfMark(pSignals,i) >= activeRange.a && pt.at <= activeRange.b)
                    const atCur = cursor !== undefined ? findLastItem(pSignals, pt => pt.at <= cursor) : undefined
                    const hot = cursor === undefined
                      ? p && (p.status === 'running' || p.status === 'swarm' || p.status === 'approve')
                      : atCur && ['active','error'].includes(markKind(atCur.status,atCur))
                    return (
                      <div key={lane.key} className={'tl-lane' + (hot ? ' hot' : '') + (!inWin ? ' dim' : '')}>
                        <button
                          className="tl-lane-name"
                          title={p ? `Jump to ${paneName(p)} (${tilde(p.cwd)})` : 'Historical session'}
                          disabled={!p}
                          onClick={() => p && act('select', p)}
                        >
                          {p && cursor===undefined ? (
                            <AgentSprite agent={p.agent} model={p.model} status={p.status} reason={p.attentionReason} stale={p.stale} size={14} calmIdle />
                          ) : (
                            <i className={'tl-led'+(atCur?' mark-'+markKind(atCur.status,atCur):'')} />
                          )}
                          {p?.hue && <i className="beacon-dot xs" data-hue={p.hue} />}
                          <span className="tl-lane-text">
                            <span className="truncate">{!p && 'Past · '}{atCur?.title || laneName(lane)}</span>
                            {cursor !== undefined && (
                              <span className="truncate tl-at-moment">
                                {atCur ? `${fmtClock(atCur.at)} · ${clip(activityLabel(atCur) + (atCur.note ? ' · ' + atCur.note : ''), 60)}` : 'No earlier record'}
                              </span>
                            )}
                          </span>
                        </button>

                        <div
                          className="tl-samples"
                          onPointerDown={e => {
                            if (e.button !== 0 || !e.isPrimary) return
                            e.currentTarget.setPointerCapture(e.pointerId)
                            const h = locateLane(e, ws, lane, pSignals)
                            laneDrawRef.current = { x: h.x, start: h.t, end: h.t }
                            setHover(undefined)
                          }}
                          onPointerMove={e => {
                            const h = locateLane(e, ws, lane, pSignals)
                            if (laneDrawRef.current) {
                              laneDrawRef.current.end = h.t
                              if (Math.abs(h.x - laneDrawRef.current.x) > 4) setBrush({ ...laneDrawRef.current })
                            } else {
                              setHover(h)
                            }
                          }}
                          onPointerUp={e => {
                            const m = laneDrawRef.current
                            if (!m) return
                            const h = locateLane(e, ws, lane, pSignals)
                            if (Math.abs(e.clientX - m.x) > 5) {
                              setRange(clampRange(Math.min(m.start, h.t), Math.max(m.start, h.t), whole))
                            } else if (cursor !== undefined) {
                              setCursor(h.hit ? h.hit.at : h.t)
                              if (h.hit) setSelectedMark({ ws, lane, pt: h.hit })
                            } else if (h.hit) {
                              setSelectedMark({ ws, lane, pt: h.hit })
                            } else {
                              setSelectedMark(null)
                              setCursor(h.t)
                            }
                            laneDrawRef.current = null
                            setBrush(undefined)
                          }}
                          onPointerCancel={() => {
                            laneDrawRef.current = null
                            setBrush(undefined)
                            setHover(undefined)
                          }}
                          onPointerLeave={() => setHover(undefined)}
                        >
                          {inWin ? (
                            <MarkSvg points={pSignals} range={activeRange} />
                          ) : (
                            <small>{p?.agent === 'shell' ? 'Shell' : 'No records in range'}</small>
                          )}
                        </div>
                      </div>
                    )
                  })}
              </section>
            )
          })}

          <HoverCard ref={hoverRef} range={activeRange} />
          {brush && (
            <div className="tl-measure">
                <div
                  className="tl-brush"
                  style={{
                    left: `${fraction(Math.min(brush.start, brush.end), activeRange) * 100}%`,
                    width: `${(Math.abs(brush.end - brush.start) / Math.max(1, activeRange.b - activeRange.a)) * 100}%`
                  }}
                />
            </div>
          )}

          {cursor !== undefined && (
            <div className="tl-measure">
              <div className="tl-after-cursor" style={{ left: `${fraction(cursor, activeRange) * 100}%` }} />
            </div>
          )}
        </div>
      </div>

      <footer className="row tl-foot">
        <span className="mono-meta">{fmtSpan(activeRange)}</span>
        <div className="grow" />
        <i className="tl-key-bar" />
        <span>Signal</span>
        <i className="tl-key-bar open" />
        <span>Working</span>
        <i className="tl-key-bar err" />
        <span>Input</span>
        <i className="tl-key-bar failure" />
        <span>Failed</span>
        <i className="tl-key-bar result" />
        <span>Result</span>
        <button className="subtle" onClick={() => setRange(whole)}>
          Reset zoom
        </button>
      </footer>


    </section>
  )
}

// Pointer movement only updates the overlay, never every chart and lane.
const HoverCard = React.forwardRef<(value?:HoverInfo) => void, { range:WindowRange }>(function HoverCard({ range }, ref) {
  const [hover, setHover] = React.useState<HoverInfo>()
  React.useImperativeHandle(ref, () => setHover, [])
  return (
    <>
      {hover && <div className="tl-measure"><i className="tl-hairline" style={{ left: `${fraction(hover.t, range) * 100}%` }} /></div>}
      {hover && (
        <div
          className={'tl-scrub-card' + (hover.hit ? ' detail' : '')}
          style={{
            left: Math.max(8, Math.min(window.innerWidth - (hover.hit ? 300 : 150), hover.x + 12)),
            top: hover.y > window.innerHeight - 140 ? 'auto' : hover.y + 14,
            bottom: hover.y > window.innerHeight - 140 ? window.innerHeight - hover.y + 10 : 'auto'
          }}
        >
          {hover.hit ? (
            <>
              <div className="row">
                <time>{fmtStamp(hover.hit.at)}</time>
                <div className="grow" />
                <span>{activityLabel(hover.hit)}</span>
              </div>
              <b className="truncate">
                {title(hover.ws)} · {hover.hit.title || laneName(hover.lane)}
              </b>
              <p>{hover.hit.note || activityLabel(hover.hit)}</p>
            </>
          ) : (
            <time>{fmtStamp(hover.t)}</time>
          )}
        </div>
      )}
    </>
  )
})

/* ---------- 3. PANES TAB ---------- */

function SplitPreview({
  node,
  ws,
  byID,
  now
}: {
  node: Tree
  ws: Space
  byID: Map<string, Pane>
  now: number
}) {
  if ('children' in node) {
    return (
      <div
        className={'pv-split ' + (node.axis === 'x' ? 'pv-x' : 'pv-y')}
        style={{
          gridTemplateColumns:
            node.axis === 'x' ? `${(node.ratio * 100).toFixed(1)}% minmax(0,1fr)` : 'minmax(0,1fr)',
          gridTemplateRows:
            node.axis === 'y' ? `${(node.ratio * 100).toFixed(1)}% minmax(0,1fr)` : 'minmax(0,1fr)'
        }}
      >
        <SplitPreview node={node.children[0]} ws={ws} byID={byID} now={now} />
        <SplitPreview node={node.children[1]} ws={ws} byID={byID} now={now} />
      </div>
    )
  }
  const pane = byID.get(node.tabs[node.tab]) || byID.get(node.tabs[0])
  if (!pane) return null
  const telem = paneTelem(pane)
  return (
    <div className={'pv-tile ' + pane.status}>
      <div className="row pv-tile-tabs">
        {node.tabs.map(id => {
          const t = byID.get(id)
          if (!t) return null
          return (
            <button
              key={id}
              className={'pv-tab' + (id === pane.id ? ' picked' : '')}
              onClick={() => act('select', t)}
              title={`Jump to ${paneName(t)}`}
            >
              <AgentSprite agent={t.agent} model={t.model} status={t.status} reason={t.attentionReason} stale={t.stale} size={13} calmIdle />
              <span className="truncate">{paneName(t)}</span>
              <AttentionDot pane={t}/>
            </button>
          )
        })}
      </div>
      <div className="pv-tile-body">
        <div className="row pv-tile-meta">
          {pane.label ? (
            <span className="pv-beacon-chip" data-hue={pane.hue || undefined}>
              {pane.hue && <i className="beacon-dot xs" />}
              {pane.label}
            </span>
          ) : pane.hue ? (
            <i className="beacon-dot xs" data-hue={pane.hue} />
          ) : null}
          <span className="mem-tag">{agents[pane.agent]}</span>
          <span className="mono-meta signal-label" data-signal={paneSignal(pane)}>{paneLabel(pane)}</span>
          {pane.branch && <span className="mono-meta truncate">{pane.branch}</span>}
          <div className="grow" />
          <time>{fmtRelative(pane.changedAt || pane.created, now)}</time>
        </div>
        <button className="pv-tile-title" onClick={() => act('select', pane)}>
          {paneName(pane)}
        </button>
        {telem && <div className="mono-meta pv-telem">{telem}</div>}
        {(pane.questions[0] || pane.notice) && <p className="pv-note">{pane.questions[0] || pane.notice}</p>}
        <div className="mono-meta pv-cwd truncate">{tilde(pane.cwd)}</div>
        {pane.ports.length > 0 && (
          <div className="pv-ports">
            {pane.ports.map(port => (
              <code key={port}>:{port}</code>
            ))}
          </div>
        )}
      </div>
      <div className="row pv-tile-foot">
        <button className="plain" onClick={() => act('select', pane)}>
          Jump
        </button>
        <button
          className="plain"
          title="Peek bounded live terminal output"
          onClick={() => act('chiefPeek', pane)}
        >
          Peek
        </button>
        <button
          className="ask-chief-btn"
          onClick={() =>
            post('chiefAsk', {
              text: `Run \`geju tail ${pane.id}\` for "${paneName(pane)}" in ${title(ws)} and summarize its current status.`
            })
          }
        >
          → Ask Chief
        </button>
      </div>
    </div>
  )
}

function PeekDrawer({ s }: { s: DesktopSnapshot }) {
  const peek = s.chiefDeck?.peek
  if (!peek) return null
  const ws = s.workspaces.find(sp => sp.id === peek.workspace)
  const pane = ws?.panes.find(p => p.id === peek.surface)
  return (
    <div className="pv-peek-card">
      <div className="row pv-peek-head">
        <span data-signal={pane && paneSignal(pane)} className={'dot ' + (pane?.status || 'shell')} />
        <b className="truncate">
          {ws ? `${title(ws)} · ` : ''}
          {peek.title}
        </b>
        <span className="mono-meta">live tail · {fmtClock(peek.at, true)}</span>
        <div className="grow" />
        {pane && (
          <>
            <button className="plain" onClick={() => act('chiefPeek', pane)}>
              Refresh
            </button>
            <button className="plain" onClick={() => act('select', pane)}>
              Jump
            </button>
            <button
              className="ask-chief-btn"
              onClick={() =>
                post('chiefAsk', {
                  text: `Run \`geju tail ${pane.id}\` for "${peek.title}"${ws ? ` in ${title(ws)}` : ''} and advise next steps.`
                })
              }
            >
              → Ask Chief
            </button>
          </>
        )}
        <Tool name="close" size={13} label="Close peek" hit={() => post('chiefPeek', { target: '' })} />
      </div>
      <pre className="pv-peek-pre">{peek.text.trimEnd() || '(empty terminal viewport)'}</pre>
    </div>
  )
}

export function PanesTab({
  s,
  scopeWs,
  onScope
}: {
  s: DesktopSnapshot
  scopeWs: Space | null
  onScope: (wsId: string) => void
}) {
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(t)
  }, [])
  if (scopeWs) {
    const byID = new Map(scopeWs.panes.map(p => [p.id, p]))
    return (
      <section className="m-screen m-panes" style={{ '--track': workspaceTrackColor(scopeWs.id) } as React.CSSProperties}>
        <header className="m-head row">
          <div>
            <div className="eyebrow">Live split topology · {tilde(scopeWs.home)}</div>
            <h1>{title(scopeWs)} panes</h1>
          </div>
          <div className="grow" />
          <button className="plain" onClick={() => onScope('')}>
            All workspaces
          </button>
          <button
            className="primary"
            onClick={() => {
              const target = scopeWs.panes.find(p => p.id === scopeWs.active) || scopeWs.panes[0]
              if (target) act('select', target)
            }}
          >
            Open workspace
          </button>
        </header>
        {s.chiefDeck?.peek?.workspace === scopeWs.id && <PeekDrawer s={s} />}
        <div className="m-scroll pv-scroll">
          <div className="pv-canvas">
            <SplitPreview node={scopeWs.tree} ws={scopeWs} byID={byID} now={now} />
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="m-screen m-panes">
      <header className="m-head row">
        <div>
          <div className="eyebrow">Fleet topology · {s.workspaces.length} workspaces</div>
          <h1>Live panes</h1>
        </div>
        <div className="grow" />
        <button
          className="ask-chief-btn"
          onClick={() =>
            post('chiefAsk', {
              text: 'Run `geju fleet` across all workspaces and tell me which sessions are blocked, idle, or running hot on context.'
            })
          }
        >
          → Inspect fleet
        </button>
      </header>
      <PeekDrawer s={s} />
      <div className="m-scroll m-fleet-scroll">
        {s.workspaces.map(ws => {
          const track = workspaceTrackColor(ws.id)
          return (
            <div key={ws.id} className="m-fleet-group" style={{ '--track': track } as React.CSSProperties}>
              <div className="row m-fleet-head">
                <i className="m-chapter-led" />
                <button className="m-fleet-ws" onClick={() => onScope(ws.id)}>
                  <b>{title(ws)}</b>
                </button>
                <span className="mono-meta truncate">{tilde(ws.home)}</span>
                <div className="grow" />
                <button className="mem-link" onClick={() => onScope(ws.id)}>
                  Layout ({ws.panes.length})
                </button>
              </div>
              <div className="fleet-table">
                {ws.panes.map(p => {
                  const telem = paneTelem(p)
                  return (
                    <div key={p.id} className={'fleet-row ' + p.status}>
                      <div className="row fleet-main">
                        <AgentSprite agent={p.agent} model={p.model} status={p.status} reason={p.attentionReason} stale={p.stale} size={14} calmIdle />
                        <AttentionDot pane={p} quietOnly/>
                        {p.label ? (
                          <span className="pv-beacon-chip" data-hue={p.hue || undefined}>
                            {p.hue && <i className="beacon-dot xs" />}
                            {p.label}
                          </span>
                        ) : p.hue ? (
                          <i className="beacon-dot xs" data-hue={p.hue} />
                        ) : null}
                        <button className="fleet-title truncate" onClick={() => act('select', p)}>
                          {paneName(p)}
                        </button>
                        <span className="mem-tag">{agents[p.agent]}</span>
                        <span className="mono-meta signal-label" data-signal={paneSignal(p)}>{paneLabel(p)}</span>
                        {telem && <span className="mono-meta truncate">· {telem}</span>}
                        <div className="grow" />
                        <button
                          className="mem-link"
                          title="Peek bounded live terminal output"
                          onClick={() => act('chiefPeek', p)}
                        >
                          Peek
                        </button>
                        <button
                          className="mem-link"
                          onClick={() =>
                            post('chiefAsk', {
                              text: `Run \`geju tail ${p.id}\` for "${paneName(p)}" in ${title(ws)} and summarize its current status.`
                            })
                          }
                        >
                          Ask Chief
                        </button>
                        <Tool name="pop" size={13} label={`Jump to ${paneName(p)}`} hit={() => act('select', p)} />
                      </div>
                      {(p.questions[0] || p.notice) && <p className="fleet-note">{p.questions[0] || p.notice}</p>}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/* ---------- 4. SEARCH TAB ---------- */

export function SearchTab({
  s,
  scopeWs,
  onSelectTab,
  onRecallMemory
}: {
  s: DesktopSnapshot
  scopeWs: Space | null
  onSelectTab: (tab: ManifoldTab) => void
  onRecallMemory: (query: string) => void
}) {
  const [query, setQuery] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const q = query.trim().toLowerCase()
  const tokens = q ? q.split(/\s+/).filter(Boolean) : []
  const matchesAll = (hay: string) => {
    if (!tokens.length) return true
    const low = hay.toLowerCase()
    return tokens.every(t => low.includes(t))
  }

  const spaces = scopeWs ? [scopeWs] : s.workspaces
  const paneHits = React.useMemo(() => {
    const list: { ws: Space; pane: Pane }[] = []
    for (const ws of spaces) {
      for (const pane of ws.panes) {
        const hay = [
          title(ws),
          ws.home,
          pane.title,
          pane.alias,
          pane.label || '',
          pane.label ? '#' + pane.label : '',
          pane.hue || '',
          pane.cwd,
          pane.branch,
          pane.model || '',
          paneLabel(pane),
          pane.notice,
          ...pane.questions,
          ...pane.ports.map(String)
        ].join(' ')
        if (matchesAll(hay)) list.push({ ws, pane })
      }
    }
    return list
  }, [spaces, q])

  const actHits = React.useMemo(() => {
    if (!tokens.length) return []
    return recentActivity((s.board.activity || [])
      .filter(m => (!scopeWs || m.workspace === scopeWs.id) &&
        matchesAll(`${m.title} ${m.note} ${m.status} ${activityLabel(m)}`)),24)
  }, [s.board.activity, scopeWs, q])

  const memWorkspace = scopeWs?.id ?? s.chiefDeck?.memoryWorkspace ?? s.current
  const mem = s.board.memory?.workspace === memWorkspace ? s.board.memory : undefined
  const memHits = React.useMemo(() => {
    if (!mem || !tokens.length) return []
    return mem.recent.filter(l => !l.redacted && matchesAll(`${l.text} ${l.kind} ${l.origin}`))
  }, [mem, q])

  const wsName = (id: string) => {
    const found = s.workspaces.find(x => x.id === id)
    return found ? title(found) : id.slice(0, 8)
  }

  return (
    <section className="m-screen m-search">
      <header className="m-head row">
        <div>
          <div className="eyebrow">{scopeWs ? title(scopeWs) : 'Across all workspaces'}</div>
          <h1>Search fleet</h1>
        </div>
        <div className="grow" />
        {q && (
          <button
            className="ask-chief-btn"
            onClick={() =>
              post('chiefAsk', {
                text: scopeWs
                  ? `Search ${title(scopeWs)} using \`geju fleet\` and \`geju memory recall "${query.trim()}" --workspace ${scopeWs.id}\` and summarize what you find.`
                  : `Search across our workspaces using \`geju fleet\` and \`geju memory recall "${query.trim()}"\` and summarize what you find.`
              })
            }
          >
            → Search in Chief
          </button>
        )}
      </header>

      <div className="m-search-box">
        <div className="mem-search-bar">
          <Icon name="search" size={15} />
          <input
            ref={inputRef}
            aria-label="Search fleet"
            placeholder="Filter panes, branches, ports, activity signals, or recent memory…"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          {query && <Tool name="close" size={13} label="Clear" hit={() => setQuery('')} />}
        </div>
      </div>

      <div className="m-scroll m-search-scroll">
        <div className="row section-bar">
          <span className="eyebrow">
            Live panes <span>{paneHits.length}</span>
          </span>
        </div>
        <div className="m-search-list">
          {paneHits.map(({ ws, pane }) => (
            <div key={pane.id} className={'m-search-row ' + pane.status}>
              <button className="m-search-main" onClick={() => act('select', pane)}>
                <div className="row">
                  <AgentSprite agent={pane.agent} model={pane.model} status={pane.status} reason={pane.attentionReason} stale={pane.stale} size={14} calmIdle />
                  <AttentionDot pane={pane} quietOnly/>
                  {pane.label ? (
                    <span className="pv-beacon-chip" data-hue={pane.hue || undefined}>
                      {pane.hue && <i className="beacon-dot xs" />}
                      {pane.label}
                    </span>
                  ) : pane.hue ? (
                    <i className="beacon-dot xs" data-hue={pane.hue} />
                  ) : null}
                  <b>{paneName(pane)}</b>
                  <span className="mem-tag">{title(ws)}</span>
                  <span className="mono-meta signal-label" data-signal={paneSignal(pane)}>{paneLabel(pane)}</span>
                  <div className="grow" />
                  {pane.branch && <span className="mono-meta">{pane.branch}</span>}
                </div>
                <span className="truncate m-search-sub">
                  {pane.questions[0] || pane.notice || tilde(pane.cwd)}
                </span>
              </button>
              <button
                className="mem-link"
                onClick={() =>
                  post('chiefAsk', {
                    text: `Run \`geju tail ${pane.id}\` for "${paneName(pane)}" in ${title(ws)}.`
                  })
                }
              >
                Ask Chief
              </button>
            </div>
          ))}
          {!paneHits.length && <p className="m-empty">No live panes matched “{query}”.</p>}
        </div>

        {tokens.length > 0 && (
          <>
            <div className="row section-bar" style={{ marginTop: 14 }}>
              <span className="eyebrow">
                {historyLabel(s)} · latest <span>{actHits.length}</span>
              </span>
            </div>
            <div className="m-search-list">
              {!actHits.length && <p className="m-empty">No matches among the loaded records.</p>}
              {actHits.map(m => (
                <div key={m.id} className="m-search-row">
                  <div className="m-search-main">
                    <div className="row">
                      <b>{m.title || agents[m.agent]}</b>
                      <span className="mem-tag">{wsName(m.workspace)}</span>
                      <span className="mono-meta">{activityLabel(m)}</span>
                      <div className="grow" />
                      <time>{fmtStamp(m.at)}</time>
                    </div>
                    {m.note && <span className="truncate m-search-sub">{m.note}</span>}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tokens.length > 0 && (
          <>
            <div className="row section-bar" style={{ marginTop: 14 }}>
              <span className="eyebrow">
                Recent memory · {wsName(memWorkspace)} <span>{memHits.length}</span>
              </span>
              <button className="mem-link" onClick={() => onRecallMemory(query.trim())}>
                Deep recall in Memory →
              </button>
            </div>
            {memHits.length > 0 ? (
              <div className="m-search-list">
                {memHits.map(l => (
                  <div key={l.seq} className="m-search-row">
                    <div className="m-search-main">
                      <div className="row">
                        <span className="mem-coord">#{l.seq}</span>
                        <span className="mem-tag">{l.kind}</span>
                        <div className="grow" />
                        <time>{fmtStamp(l.createdAt)}</time>
                      </div>
                      <span className="m-search-sub">{l.text}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="m-empty">
                No matches in {mem?.recent.length ?? 0} loaded entries of {wsName(memWorkspace)}. Use{' '}
                <button className="m-inline-link" onClick={() => onRecallMemory(query.trim())}>
                  Deep recall in Memory
                </button>{' '}
                to search all history.
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
