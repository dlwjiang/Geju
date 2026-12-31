import * as React from 'react'
import type { Pane, Vendor } from '../protocol/types.ts'
import { AgentSprite } from './agent-sprite'
import { effectiveStatus, needsInput, paneHeaderTitle, paneLabel, paneSummary } from './strips'
import { WorkerTick } from './attention'
import { act, agents, leaf, post, tilde } from './bridge'
import { Icon } from './icons'

interface ProviderIdentity {
  provider: string
  glyph: string
  color: string
  tone: string
}

function resolveIdentity(model: string | undefined, agent: Vendor): ProviderIdentity {
  const m = (model ?? '').toLowerCase()
  if (m.includes('carbon')) return { provider: 'Google Gemini', glyph: '✦', color: '#c79bf8', tone: 'Violet Orchid' }
  if (m.includes('argon')) return { provider: 'Google Gemini', glyph: '✦', color: '#8da4fb', tone: 'Periwinkle' }
  if (m.includes('neon')) return { provider: 'Google Gemini', glyph: '✦', color: '#5fd4f4', tone: 'Electric Cyan' }
  if (m.includes('hydrogen')) return { provider: 'Google Gemini', glyph: '✦', color: '#7cc4f5', tone: 'Sky Azure' }
  if (m.includes('helium') || m.includes('flash') || m.includes('lite')) {
    return { provider: 'Google Gemini', glyph: '✦', color: '#94d9c0', tone: 'Seafoam' }
  }
  if (m.includes('astra') || m.includes('6.3')) {
    return { provider: 'OpenAI', glyph: '◎', color: '#4ce0b3', tone: 'Mint-Jade' }
  }
  if (m.includes('sol') || m.includes('gpt') || m.includes('codex') || m.includes('o3') || m.includes('o4')) {
    return { provider: 'OpenAI', glyph: '◎', color: '#8fd48c', tone: 'Sage-Emerald' }
  }
  if (m.includes('opus')) return { provider: 'Anthropic Claude', glyph: '✳', color: '#f2855c', tone: 'Burnished Coral' }
  if (m.includes('haiku')) return { provider: 'Anthropic Claude', glyph: '✳', color: '#d8be8f', tone: 'Warm Sand' }
  if (m.includes('sonnet') || m.includes('claude')) {
    return { provider: 'Anthropic Claude', glyph: '✳', color: '#e5a176', tone: 'Terracotta' }
  }
  if (m.includes('gemini') || agent === 'agy' || agent === 'gemini') {
    return { provider: 'Google Gemini', glyph: '✦', color: '#5fd4f4', tone: 'Electric Cyan' }
  }
  if (agent === 'codex') return { provider: 'OpenAI', glyph: '◎', color: '#8fd48c', tone: 'Sage-Emerald' }
  if (agent === 'claude') return { provider: 'Anthropic Claude', glyph: '✳', color: '#e5a176', tone: 'Terracotta' }
  return { provider: agents[agent], glyph: '◆', color: '#9c9790', tone: 'Neutral' }
}

interface EffortMeta {
  label: string
  level: number
  total: number
  overdrive: boolean
  quiet: boolean
  color: string
}

const EFFORT_COLORS = ['#38f2ff', '#ffd426', '#ff4d38', '#ff1e9c'] as const

function normalizeEffort(effort: string | undefined, model?: string): EffortMeta {
  const e = (effort ?? '').trim().toLowerCase()
  if (!e) return { label: '', level: 0, total: 4, overdrive: false, quiet: true, color: '#a39f98' }
  const isCarbon = (model ?? '').toLowerCase().includes('carbon')
  if (e === 'low' || e === 'minimal') {
    return {
      label: e === 'minimal' ? 'min' : 'low',
      level: 1,
      total: isCarbon ? 3 : 4,
      overdrive: false,
      quiet: true,
      color: EFFORT_COLORS[0],
    }
  }
  if (e === 'medium' || e === 'med') {
    return { label: 'med', level: 2, total: isCarbon ? 3 : 4, overdrive: false, quiet: true, color: EFFORT_COLORS[1] }
  }
  if (e === 'high') {
    return { label: 'high', level: 3, total: isCarbon ? 3 : 4, overdrive: false, quiet: false, color: EFFORT_COLORS[2] }
  }
  if (e === 'xhigh' || e === 'extra high' || e === 'extra' || e === 'max' || e === 'ultra') {
    const label = e === 'extra high' || e === 'extra' ? 'XHIGH' : e.toUpperCase()
    return { label, level: 4, total: 4, overdrive: true, quiet: false, color: EFFORT_COLORS[3] }
  }
  if (e === 'persistent' || e === 'persist') {
    return { label: 'PERSISTENT', level: 4, total: 4, overdrive: true, quiet: false, color: EFFORT_COLORS[3] }
  }
  return { label: e, level: 0, total: 4, overdrive: false, quiet: false, color: '#a39f98' }
}

function formatDurationSec(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s >= 86400) {
    const d = Math.floor(s / 86400)
    const h = Math.floor((s % 86400) / 3600)
    return h > 0 ? `${d}d${h}h` : `${d}d`
  }
  if (s >= 3600) {
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    return m > 0 ? `${h}h${m}m` : `${h}h`
  }
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}m` : '<1m'
}

function formatElapsedMs(sinceMs: number | undefined, now: number): string | null {
  if (!sinceMs || sinceMs <= 0) return null
  const deltaSec = Math.max(0, Math.floor((now - sinceMs) / 1000))
  if (deltaSec < 60) return '<1m'
  return formatDurationSec(deltaSec)
}

function formatMode(mode: string | undefined): string {
  if (!mode) return ''
  if (mode === 'acceptEdits' || mode === 'accept-edits') return 'edits'
  return mode
}

function formatCost(usd: number, estimated?: boolean): string {
  const prefix = estimated ? '~' : ''
  return `${prefix}$${usd < 10 ? usd.toFixed(2) : usd.toFixed(1)}`
}

function contextColor(pct: number): string {
  if (pct >= 80) return '#e5656a'
  if (pct >= 65) return '#f5a524'
  return '#a39f98'
}

function quotaColor(pct: number): string {
  if (pct <= 10) return '#e5656a'
  if (pct <= 35) return '#f5a524'
  return '#a39f98'
}

function quotaGlyph(pct: number): string {
  if (pct <= 20) return '◔'
  if (pct <= 60) return '◑'
  return '◕'
}

function shortSessionId(id: string): string {
  return id.length <= 10 ? id : id.slice(0, 8)
}

function tailPath(path: string): string {
  const t = tilde(path).replace(/\/+$/, '') || '/'
  if (t === '/' || t === '~') return t
  const parts = t.split('/').filter(Boolean)
  if (parts.length <= 2) {
    return parts[0] === '~' ? parts.join('/') : '/' + parts.join('/')
  }
  return '/' + parts.slice(-2).join('/')
}

type TooltipRow = { label: string; value: string; color?: string }
interface TooltipPayload {
  glyph?: string
  title: string
  badge?: string
  accent?: string
  prism?: boolean
  body?: string
  bodyMono?: boolean
  barPct?: number
  barColor?: string
  rows: TooltipRow[]
  foot?: string
}

type SectionKey = 'model' | 'session' | 'posture' | 'context' | 'quota' | 'cost' | 'branch'

let activeTooltipOwner: string | null = null

export function hideCockpitTooltip(owner?: string) {
  if (owner && activeTooltipOwner !== owner) return
  activeTooltipOwner = null
  post('tooltip', { hide: true })
}

function buildPaneHeaderTooltip(pane: Pane): TooltipPayload {
  const title = paneHeaderTitle(pane, agents[pane.agent])
  const badge = paneLabel(pane)
  if (pane.agent === 'shell') {
    const rows: TooltipRow[] = [{ label: 'Folder', value: tilde(pane.cwd), color: '#f3f1eb' }]
    if (pane.branch) rows.push({ label: 'Branch', value: pane.branch, color: '#d3d1cc' })
    if (pane.ports.length > 0) {
      rows.push({ label: 'Listening', value: pane.ports.map(p => `:${p}`).join(' '), color: '#d074ff' })
    }
    return {
      title,
      badge,
      accent: '#9c9790',
      rows,
      foot: pane.resumable ? `Resumable ${pane.resumable} session saved for this pane.` : undefined,
    }
  }

  const id = resolveIdentity(pane.model, pane.agent)
  const lastTurn = pane.turns && pane.turns.length > 0 ? pane.turns[pane.turns.length - 1] : undefined
  const activeQuestion = (pane.questions[0] || '').replace(/\s+/g, ' ').trim()
  const brief = (pane.latestBrief || '').replace(/\s+/g, ' ').trim()
  const fallbackSummary = paneSummary(pane, '')
  const candidate = brief || fallbackSummary || (lastTurn?.p || '').replace(/\s+/g, ' ').trim()
  const body = candidate && (brief || candidate.toLowerCase() !== title.toLowerCase() || candidate.length > 24)
    ? candidate
    : undefined

  const rows: TooltipRow[] = []
  if (activeQuestion && activeQuestion !== body) {
    rows.push({ label: 'Asking', value: activeQuestion, color: '#ff6b68' })
  }
  if (effectiveStatus(pane) === 'running' && lastTurn?.run) {
    const currentPrompt = lastTurn.p.replace(/\s+/g, ' ').trim()
    if (currentPrompt && currentPrompt !== body) {
      rows.push({ label: 'Current', value: currentPrompt, color: '#f3f1eb' })
    }
  }
  if (!body && rows.length === 0) {
    rows.push({ label: 'Model', value: pane.model || agents[pane.agent], color: id.color })
  }

  const location = [tilde(pane.cwd), pane.branch].filter(Boolean).join(' · ')
  return {
    glyph: id.glyph,
    title,
    badge,
    accent: needsInput(pane) ? '#ff6b68' : id.color,
    body,
    rows,
    foot: location || undefined,
  }
}

export function showPaneHeaderTooltip(pane: Pane, el: HTMLElement, ownerId: string, onlyIfActive = false) {
  if (onlyIfActive && activeTooltipOwner !== ownerId) return
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return
  activeTooltipOwner = ownerId
  post('tooltip', {
    x: r.left,
    y: r.top,
    w: r.width,
    h: r.height,
    side: 'below',
    ...buildPaneHeaderTooltip(pane),
  })
}

function buildTooltip(section: SectionKey, pane: Pane, id: ProviderIdentity, now: number, copied = false): TooltipPayload {
  const eff = normalizeEffort(pane.effort, pane.model)
  const modelName = pane.model || agents[pane.agent]

  if (section === 'session') {
    const sid = pane.conversation ?? ''
    const rows: TooltipRow[] = [
      { label: 'Session ID', value: sid, color: '#f3f1eb' },
      { label: 'CLI', value: agents[pane.agent] },
    ]
    return {
      glyph: '#',
      title: 'Agent Session',
      badge: copied ? 'COPIED' : shortSessionId(sid),
      accent: copied ? '#6dc99a' : id.color,
      rows,
      foot: 'Click to copy the full session ID to your clipboard.',
    }
  }

  if (section === 'model') {
    const reasoningText = eff.label
      ? eff.level > 0
        ? `${eff.label.toLowerCase()} (${eff.level}/${eff.total})`
        : eff.label.toLowerCase()
      : 'default'
    const modeLabel = formatMode(pane.mode) || 'default'
    const rows: TooltipRow[] = [
      { label: 'Provider', value: id.provider, color: id.color },
      { label: 'CLI', value: agents[pane.agent] },
      { label: 'Reasoning', value: reasoningText, color: eff.level > 0 ? eff.color : id.color },
      { label: 'State', value: paneLabel(pane) },
      { label: 'Approval', value: modeLabel, color: needsInput(pane) ? '#ff6b68' : undefined },
      {
        label: 'Sandbox',
        value: pane.sandbox === true ? 'Enabled' : pane.sandbox === false ? 'Disabled (host)' : 'Not reported',
        color: pane.sandbox === false ? '#f5a524' : pane.sandbox === true ? '#6dc99a' : undefined,
      },
    ]
    if (pane.conversation) {
      rows.push({ label: 'Session', value: shortSessionId(pane.conversation) })
    }
    const elapsed = eff.overdrive ? formatElapsedMs(pane.overdriveSince, now) : null
    if (elapsed) {
      rows.splice(3, 0, { label: 'Overdrive armed', value: elapsed, color: '#e0c078' })
    }
    return {
      glyph: id.glyph,
      title: modelName,
      badge: eff.overdrive ? `${eff.label} OVERDRIVE` : (eff.label || paneLabel(pane)),
      accent: id.color,
      prism: eff.overdrive,
      rows,
      foot: eff.overdrive
        ? 'Chromatic top hairline stays lit while rare overdrive effort is armed. Drop back to high after deep passes.'
        : pane.sandbox === false
          ? 'Commands run directly on the host without sandbox isolation.'
          : 'Direct CLI telemetry. High stays calm in provider hue; overdrive animates the top hairline.',
    }
  }

  if (section === 'posture') {
    const modeLabel = formatMode(pane.mode) || 'default'
    const rows: TooltipRow[] = [
      { label: 'Approval', value: modeLabel, color: needsInput(pane) ? '#ff6b68' : undefined },
      {
        label: 'Sandbox',
        value: pane.sandbox === true ? 'Enabled' : pane.sandbox === false ? 'Disabled (host)' : 'Not reported',
        color: pane.sandbox === false ? '#f5a524' : pane.sandbox === true ? '#6dc99a' : undefined,
      },
      { label: 'Execution', value: pane.stale ? 'Suspended' : pane.execution },
    ]
    if (pane.workers > 0) {
      rows.push({ label: 'Sub-agents', value: `${pane.workers} active`, color: '#facc15' })
    }
    if ((pane.tasks ?? 0) > 0) {
      const n = pane.tasks ?? 0
      rows.push({ label: 'Background', value: `${n} ${n === 1 ? 'task' : 'tasks'}`, color: '#70c6c8' })
    }
    if (pane.questions[0]) {
      rows.push({ label: 'Prompt', value: pane.questions[0], color: '#f3f1eb' })
    }
    return {
      glyph: needsInput(pane) ? '◉' : '◈',
      title: 'Autonomy & Posture',
      badge: needsInput(pane) ? 'NEEDS INPUT' : modeLabel,
      accent: needsInput(pane) ? '#ff6b68' : pane.sandbox === false ? '#f5a524' : '#6dc99a',
      rows,
      foot: pane.sandbox === false
        ? 'Commands run directly on the host without sandbox isolation.'
        : needsInput(pane)
          ? 'The agent needs your input in this pane.'
          : 'Live permission and execution posture from session hooks.',
    }
  }

  if (section === 'context') {
    const pct = pane.contextPct ?? 0
    const color = contextColor(pct)
    const rows: TooltipRow[] = [
      { label: 'Used', value: `${pct}%`, color },
      { label: 'Headroom', value: `${Math.max(0, 100 - pct)}%` },
    ]
    if (pane.exceeds200k !== undefined) {
      rows.push({
        label: '200k threshold',
        value: pane.exceeds200k ? 'Exceeded (200k+)' : 'Under 200k',
        color: pane.exceeds200k ? '#f5a524' : undefined,
      })
    }
    return {
      glyph: '▤',
      title: 'Context Window',
      badge: `${pct}%`,
      accent: color,
      barPct: pct,
      barColor: color,
      rows,
      foot: pct >= 80
        ? 'Context is running high — compact or branch a fresh session to keep latency and quality sharp.'
        : 'Reported directly from the active CLI context window.',
    }
  }

  if (section === 'quota') {
    const pct = pane.quotaPct ?? 0
    const color = quotaColor(pct)
    const rows: TooltipRow[] = [
      { label: 'Remaining', value: `${pct}%`, color },
      { label: 'Model', value: modelName },
    ]
    if (pane.quotaResetSec !== undefined) {
      rows.splice(1, 0, { label: 'Resets in', value: formatDurationSec(pane.quotaResetSec) })
    }
    return {
      glyph: quotaGlyph(pct),
      title: 'Provider Quota',
      badge: `${pct}% left`,
      accent: color,
      barPct: pct,
      barColor: color,
      rows,
      foot: pct === 0
        ? 'Quota bucket exhausted until the next reset window.'
        : 'Direct remaining fraction from the CLI quota feed.',
    }
  }

  if (section === 'cost') {
    const formatted = formatCost(pane.costUsd ?? 0, pane.costEstimated)
    return {
      glyph: '$',
      title: 'Session Spend',
      badge: formatted,
      accent: '#d8b98c',
      rows: [
        { label: 'Total', value: formatted, color: '#f3f1eb' },
        { label: 'Source', value: pane.costEstimated ? 'CLI estimate' : 'Metered API total' },
        { label: 'Model', value: modelName },
      ],
      foot: 'Displayed only when the CLI reports real session cost. No synthetic multipliers.',
    }
  }

  const rows: TooltipRow[] = []
  if (pane.branch) rows.push({ label: 'Git branch', value: pane.branch, color: '#d3d1cc' })
  if (pane.ports.length > 0) rows.push({ label: 'Listening', value: pane.ports.map(p => `:${p}`).join(' '), color: 'var(--port, #d074ff)' })
  return {
    glyph: '⎇',
    title: pane.branch ? 'Workspace & Git' : 'Working Directory',
    badge: pane.branch || leaf(pane.cwd),
    accent: '#a39f98',
    body: pane.cwd || undefined,
    bodyMono: !!pane.cwd,
    rows,
    foot: pane.resumable
      ? `Click to open in Finder. Resumable ${pane.resumable} bookmark saved for this pane.`
      : 'Click to open this folder in Finder.',
  }
}

export const PaneCockpit = React.memo(function PaneCockpit({ pane, active }: { pane: Pane; active: boolean }) {
  const id = resolveIdentity(pane.model, pane.agent)
  const eff = normalizeEffort(pane.effort, pane.model)
  const showPosture = needsInput(pane) || pane.workers > 0 || (pane.tasks ?? 0) > 0
  const showCost = pane.costUsd !== undefined && pane.costUsd > 0
  const pathLabel = pane.cwd ? tailPath(pane.cwd) : pane.branch
  const ownerId = `cockpit:${pane.id}`

  const hoverRef = React.useRef<{ section: SectionKey; el: HTMLElement } | null>(null)
  const [copied, setCopied] = React.useState(false)
  const copiedTimer = React.useRef<number | undefined>(undefined)

  React.useEffect(() => {
    setCopied(false)
    if (copiedTimer.current !== undefined) {
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = undefined
    }
  }, [pane.conversation])

  React.useEffect(() => () => {
    if (copiedTimer.current !== undefined) window.clearTimeout(copiedTimer.current)
  }, [])

  const pushTooltip = React.useCallback((section: SectionKey, el: HTMLElement, copiedState = copied) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return
    activeTooltipOwner = ownerId
    const payload = buildTooltip(section, pane, id, Date.now(), copiedState)
    post('tooltip', {
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      ...payload,
    })
  }, [ownerId, pane, id, copied])

  const copySessionId = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!pane.conversation) return
    post('copyText', { text: pane.conversation })
    setCopied(true)
    if (copiedTimer.current !== undefined) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => {
      copiedTimer.current = undefined
      setCopied(false)
    }, 1500)
    if (hoverRef.current?.section === 'session') {
      pushTooltip('session', e.currentTarget, true)
    }
  }

  // Refresh live tooltip content if telemetry updates while truly hovered
  React.useEffect(() => {
    const cur = hoverRef.current
    if (!cur || activeTooltipOwner !== ownerId) return
    if (!cur.el.isConnected || !cur.el.matches(':hover')) {
      hoverRef.current = null
      hideCockpitTooltip(ownerId)
      return
    }
    pushTooltip(cur.section, cur.el)
  }, [pane, ownerId, pushTooltip])

  // Clear hover state if window loses focus or pointer leaves document
  React.useEffect(() => {
    const clear = () => {
      if (!hoverRef.current) return
      hoverRef.current = null
      hideCockpitTooltip(ownerId)
    }
    window.addEventListener('blur', clear)
    document.addEventListener('mouseleave', clear)
    return () => {
      window.removeEventListener('blur', clear)
      document.removeEventListener('mouseleave', clear)
      hoverRef.current = null
      hideCockpitTooltip(ownerId)
    }
  }, [ownerId])

  const enter = (section: SectionKey) => (e: React.MouseEvent<HTMLElement>) => {
    hoverRef.current = { section, el: e.currentTarget }
    pushTooltip(section, e.currentTarget)
  }

  const leave = () => {
    hoverRef.current = null
    hideCockpitTooltip(ownerId)
  }

  const modelName = pane.model || agents[pane.agent]
  const ctxColor = pane.contextPct !== undefined ? contextColor(pane.contextPct) : '#a39f98'
  const qColor = pane.quotaPct !== undefined ? quotaColor(pane.quotaPct) : '#a39f98'

  return (
    <div
      className={'pane-cockpit' + (eff.overdrive ? ' overdrive' : '') + (active ? ' is-active' : '')}
      style={{ '--provider': id.color } as React.CSSProperties}
      onMouseLeave={leave}
    >
      {/* Zone 1: Model & Reasoning Identity */}
      <div className="cockpit-left">
        <div className="cockpit-hit cockpit-model" onMouseEnter={enter('model')} onMouseLeave={leave}>
          <AgentSprite
            agent={pane.agent}
            model={pane.model}
            status={effectiveStatus(pane)}
            reason={pane.attentionReason}
            stale={pane.stale}
            size={16}
            calmIdle={!active}
            className="cockpit-sprite"
          />
          <span className="cockpit-name truncate">{modelName}</span>
          {eff.label && (
            <span className="cockpit-effort-wrap" data-level={eff.level || undefined}>
              {eff.level > 0 && (
                <span className={'cockpit-bars' + (eff.overdrive ? ' is-overdrive' : '')} aria-hidden="true">
                  {Array.from({ length: eff.total }, (_, i) => (
                    <i
                      key={i}
                      className={'cockpit-bar bar-' + (i + 1) + (i < eff.level ? ' is-on' : '')}
                    />
                  ))}
                </span>
              )}
              <span
                className={eff.overdrive ? 'cockpit-prism' : 'cockpit-effort' + (eff.quiet ? ' quiet' : '')}
                style={eff.overdrive || eff.level === 0 ? undefined : { color: eff.color }}
              >
                {eff.label}
              </span>
            </span>
          )}
        </div>
        {pane.conversation && (
          <button
            type="button"
            className={'cockpit-hit cockpit-session' + (copied ? ' is-copied' : '')}
            aria-label={`Copy session ID ${pane.conversation}`}
            onMouseEnter={enter('session')}
            onMouseLeave={leave}
            onClick={copySessionId}
          >
            <Icon name={copied ? 'check' : 'copy'} size={10} />
            <span>{copied ? 'copied' : shortSessionId(pane.conversation)}</span>
          </button>
        )}
      </div>

      {/* Zone 2: Live Activity & Input Alerts */}
      <div className="cockpit-mid">
        {showPosture && (
          <div className="cockpit-hit cockpit-posture" onMouseEnter={enter('posture')} onMouseLeave={leave}>
            {needsInput(pane) && <span className="cockpit-flag is-input">input</span>}
            {pane.workers > 0 && <span className="cockpit-flag is-gold"><WorkerTick count={pane.workers}>{pane.workers}w</WorkerTick></span>}
            {(pane.tasks ?? 0) > 0 && <span className="cockpit-flag is-teal">{pane.tasks}bg</span>}
          </div>
        )}
      </div>

      {/* Zone 3: Context, Quota, Spend, Branch */}
      <div className="cockpit-right">
        {pane.contextPct !== undefined && (
          <div className="cockpit-hit cockpit-ctx" onMouseEnter={enter('context')} onMouseLeave={leave}>
            <span className="cockpit-meter" aria-hidden="true">
              <i style={{ width: `${Math.min(100, Math.max(0, pane.contextPct))}%`, background: ctxColor }} />
            </span>
            <span style={{ color: pane.contextPct >= 65 ? ctxColor : undefined }}>{pane.contextPct}%</span>
            {pane.exceeds200k && <span className="cockpit-200k">200k+</span>}
          </div>
        )}
        {pane.quotaPct !== undefined && (
          <div className="cockpit-hit cockpit-quota" onMouseEnter={enter('quota')} onMouseLeave={leave} style={{ color: qColor }}>
            <span>{quotaGlyph(pane.quotaPct)}</span>
            <span>{pane.quotaPct}%</span>
            {pane.quotaPct <= 35 && pane.quotaResetSec !== undefined && (
              <span className="cockpit-quota-reset">· {formatDurationSec(pane.quotaResetSec)}</span>
            )}
          </div>
        )}
        {showCost && (
          <div className="cockpit-hit cockpit-cost" onMouseEnter={enter('cost')} onMouseLeave={leave}>
            {formatCost(pane.costUsd!, pane.costEstimated)}
          </div>
        )}
        {pathLabel && (
          <button
            type="button"
            className="cockpit-hit cockpit-branch"
            aria-label={`Open ${tilde(pane.cwd)} in Finder`}
            onMouseEnter={enter('branch')}
            onMouseLeave={leave}
            onClick={() => {
              leave()
              act('revealInFinder', pane)
            }}
          >
            <span className="truncate">{pathLabel}</span>
          </button>
        )}
      </div>
    </div>
  )
})
