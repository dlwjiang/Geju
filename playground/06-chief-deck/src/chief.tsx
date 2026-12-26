import * as React from 'react'
import { Icon } from '../../../ui/icons'
import {
  spaces, panes, items, history, parent, space, book, names,
  report, blurb, topic, when, stamp, clip, until
} from '../../05-manifold/src/model'
import type { Pane, Period, Space } from '../../05-manifold/src/model'

export type ChiefCLI = 'agy' | 'claude' | 'codex'
export type GuardTier = 'observe' | 'staged' | 'direct'

export interface StagedAction {
  id: string
  workspaceId: string
  paneId: string
  targetLabel: string
  reason: string
  prompt: string
  status: 'pending' | 'sent' | 'dismissed'
}

export interface ChiefEntry {
  id: string
  kind: 'user' | 'tool' | 'reply'
  text: string
  fn?: string
  res?: string
  links?: Array<{ label: string; kind: 'brief' | 'time' | 'memory' | 'pane'; wsId: string; paneId?: string }>
}

export interface ChiefState {
  cli: ChiefCLI
  setCli: (c: ChiefCLI) => void
  tier: GuardTier
  setTier: (t: GuardTier) => void
  entries: ChiefEntry[]
  staged: StagedAction[]
  draft: string
  setDraft: (s: string) => void
  runPrompt: (prompt: string) => void
  prefill: (text: string) => void
  tailPane: (p: Pane) => void
  approveStaged: (id: string) => void
  dismissStaged: (id: string) => void
  pendingCount: number
  inputRef: React.RefObject<HTMLInputElement | null>
}

export const ChiefContext = React.createContext<ChiefState>(null as never)
export const useChief = () => React.useContext(ChiefContext)

const CLI_META: Record<ChiefCLI, { provider: 'gemini' | 'claude' | 'openai'; glyph: string; model: string; effort: string; ctx: number; quota: string }> = {
  agy:    { provider: 'gemini', glyph: '✦', model: 'Gemini Neon',   effort: 'high', ctx: 38, quota: '84% · 2h' },
  claude: { provider: 'claude', glyph: '✳', model: 'Claude Opus',   effort: 'high', ctx: 34, quota: '91% · 3h' },
  codex:  { provider: 'openai', glyph: '◎', model: 'GPT-6.3-Astra', effort: 'high', ctx: 29, quota: '74% · 4h' }
}

function activeAndRecent() {
  const livePanes = panes.filter(p => !p.closed && p.agent !== 'shell')
  const running = livePanes.filter(p => history(p)[0]?.r.state === 'active')
  const latestItems = items.filter(i => !i.p.closed && (i.r.summary || i.r.say || i.r.ask))
  return { livePanes, running, latestItems }
}

function buildInitialState(): { entries: ChiefEntry[]; staged: StagedAction[] } {
  const { livePanes, running, latestItems } = activeAndRecent()
  const top3: Array<{ w: Space; p: Pane; r: Period }> = []
  const seen = new Set<string>()
  for (const it of latestItems) {
    if (seen.has(it.w.id)) continue
    seen.add(it.w.id)
    top3.push({ w: it.w, p: it.p, r: it.r })
    if (top3.length >= 3) break
  }

  const lines = top3.map((x, idx) =>
    `${idx + 1}. **${x.w.name}** · ${clip(x.p.title, 44)} (${when(x.r.end)})\n   ${clip(x.r.summary || x.r.say || x.r.ask, 130)}`
  )

  const target = running[0] || top3[0]?.p
  const targetWs = target ? parent.get(target.id)! : spaces[0]
  const targetTurn = target ? history(target)[0] : undefined
  const staged: StagedAction[] = target ? [{
    id: 'st-init-1',
    workspaceId: targetWs.id,
    paneId: target.id,
    targetLabel: `${targetWs.name} · ${clip(target.title, 42)}`,
    reason: targetTurn?.r.state === 'active'
      ? `Active session (${when(targetTurn.r.end)}) — checkpoint summary & next step.`
      : `Most recent session (${targetTurn ? when(targetTurn.r.end) : 'idle'}) — ready for follow-up.`,
    prompt: `Summarize current status in 4 bullets (what's verified, any open blockers, and next step) so Chief can update ${targetWs.name}'s briefing.`,
    status: 'pending'
  }] : []

  const entries: ChiefEntry[] = [
    {
      id: 'e-u0',
      kind: 'user',
      text: 'Give me a cross-workspace rollup from my real sessions and flag what needs attention.'
    },
    {
      id: 'e-t0',
      kind: 'tool',
      fn: 'geju.fleet_status({ includeMemory: true })',
      res: `${spaces.length} workspaces · ${livePanes.length} active agent panes · ${running.length} running · ${items.length.toLocaleString()} periods indexed`,
      text: ''
    },
    {
      id: 'e-r0',
      kind: 'reply',
      text: `Across **${spaces.length} workspaces** (${running.length} actively signaling right now), here are your latest fronts:\n\n${lines.join('\n\n')}\n\nClick any workspace or exchange on the right to inspect it, or hit **→ Ask Chief** in the Manifold bar to bring that exact context into this terminal.`,
      links: top3.map(x => ({ label: `Briefing · ${x.w.name}`, kind: 'brief' as const, wsId: x.w.id }))
    }
  ]

  return { entries, staged }
}

export function ChiefProvider({
  children,
  onNavigate
}: {
  children: React.ReactNode
  onNavigate: (link: { kind: 'brief' | 'time' | 'memory' | 'pane'; wsId: string; paneId?: string }) => void
}) {
  const boot = React.useMemo(() => buildInitialState(), [])
  const [cli, setCli] = React.useState<ChiefCLI>('agy')
  const [tier, setTier] = React.useState<GuardTier>('staged')
  const [entries, setEntries] = React.useState<ChiefEntry[]>(boot.entries)
  const [staged, setStaged] = React.useState<StagedAction[]>(boot.staged)
  const [draft, setDraft] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement | null>(null)

  const push = (list: ChiefEntry[]) => setEntries(prev => [...prev, ...list])

  const prefill = (text: string) => {
    setDraft(text)
    setTimeout(() => {
      const el = inputRef.current
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) }
    }, 0)
  }

  const tailPane = (p: Pane) => {
    const w = parent.get(p.id)!
    const latest = history(p)[0]
    const uid = String(Date.now())
    const excerpt = latest ? clip(blurb(latest), 240) : 'No visible messages captured for this pane.'
    const ask = latest?.r.ask ? `\n\nLast prompt: "${clip(latest.r.ask, 140)}"` : ''
    push([
      { id: uid + 'u', kind: 'user', text: `Tail ${w.name} / ${p.title}` },
      {
        id: uid + 't',
        kind: 'tool',
        fn: `geju.tail_pane({ workspace: "${w.name}", pane: "${clip(p.title, 36)}" })`,
        res: latest ? `${names[latest.s.agent]} · ${stamp(latest.r.end)} · ${latest.r.state}` : 'no recent turns',
        text: ''
      },
      {
        id: uid + 'r',
        kind: 'reply',
        text: `**${w.name} · ${p.title}**\n${excerpt}${ask}`,
        links: [
          { label: 'On timeline', kind: 'time', wsId: w.id, paneId: p.id },
          { label: `Memory · ${w.name}`, kind: 'memory', wsId: w.id },
          { label: 'Open pane', kind: 'pane', wsId: w.id, paneId: p.id }
        ]
      }
    ])
  }

  const runPrompt = (raw: string) => {
    const q = raw.trim()
    if (!q) return
    setDraft('')
    const uid = String(Date.now())
    const lower = q.toLowerCase()

    // Try matching a specific workspace name mentioned in prompt
    const matchedWs = spaces.find(w => lower.includes(w.name.toLowerCase().split(' ')[0]))

    if (lower.includes('memory') || lower.includes('wake') || lower.includes('chiefmem') || lower.includes('ablate')) {
      const targetWs = matchedWs || spaces[0]
      const mem = book(targetWs.id)
      const wakeBlocks = mem ? mem.wake.slice(0, 4).map(r => {
        const blk = mem.blocks.find(b => b.level === r.level && b.lo === r.lo && b.hi === r.hi)
        return blk ? `• [L${blk.level} #${blk.lo}–${blk.hi}] ${clip(blk.text, 110)}` : `• [L${r.level} #${r.lo}–${r.hi}]`
      }).join('\n') : 'No ChiefMem blocks recorded yet.'
      push([
        { id: uid + 'u', kind: 'user', text: q },
        {
          id: uid + 't',
          kind: 'tool',
          fn: `geju.memory_wake({ workspace: "${targetWs.name}" })`,
          res: mem ? `${mem.leaves.length} leaves · ${mem.wake.length} wake ranges · ${mem.chars.toLocaleString()} chars` : 'empty',
          text: ''
        },
        {
          id: uid + 'r',
          kind: 'reply',
          text: `**ChiefMem Wake for ${targetWs.name}:**\n${wakeBlocks}\n\nOpen the **Memory** tab on the right to inspect the icicle pyramid, zoom into halves, or ablate old leaves.`,
          links: [{ label: `Open ${targetWs.name} Memory`, kind: 'memory', wsId: targetWs.id }]
        }
      ])
      onNavigate({ kind: 'memory', wsId: targetWs.id })
      return
    }

    if (lower.includes('stage') || lower.includes('nudge') || lower.includes('send') || lower.includes('tell ')) {
      const targetWs = matchedWs || spaces[0]
      const targetPane = targetWs.panes.find(p => !p.closed && p.agent !== 'shell') || targetWs.panes[0]
      const promptText = `Check current state on ${targetWs.name} (${targetPane.title}) and report concise status + next step.`
      if (tier === 'observe') {
        push([
          { id: uid + 'u', kind: 'user', text: q },
          { id: uid + 't', kind: 'tool', fn: 'geju.guardrail_check()', res: 'tier=observe (read-only PTY)', text: '' },
          {
            id: uid + 'r',
            kind: 'reply',
            text: `**Observe-only mode** — I didn't touch \`${targetPane.title}\`. Copy this into that pane if you want to send it:\n\n\`${promptText}\``
          }
        ])
      } else if (tier === 'staged') {
        const stId = 'st-' + uid
        setStaged(prev => [{
          id: stId,
          workspaceId: targetWs.id,
          paneId: targetPane.id,
          targetLabel: `${targetWs.name} · ${clip(targetPane.title, 40)}`,
          reason: 'Staged from Chief CLI — review before dispatching to worker PTY.',
          prompt: promptText,
          status: 'pending'
        }, ...prev])
        push([
          { id: uid + 'u', kind: 'user', text: q },
          { id: uid + 't', kind: 'tool', fn: `geju.stage_prompt({ target: "${targetWs.name}/${clip(targetPane.title, 28)}" })`, res: `queued ${stId} (awaiting approval)`, text: '' },
          { id: uid + 'r', kind: 'reply', text: `Staged a nudge for **${targetWs.name} · ${targetPane.title}**. Approve or dismiss it in the card below.` }
        ])
      } else {
        push([
          { id: uid + 'u', kind: 'user', text: q },
          { id: uid + 't', kind: 'tool', fn: `geju.send_pane({ target: "${targetWs.name}/${clip(targetPane.title, 28)}", mode: "direct" })`, res: 'dispatched to PTY · logged in timeline', text: '' },
          {
            id: uid + 'r',
            kind: 'reply',
            text: `**Direct dispatch:** Sent prompt immediately to **${targetWs.name} · ${targetPane.title}** and recorded an audit event.`,
            links: [{ label: 'Open pane', kind: 'pane', wsId: targetWs.id, paneId: targetPane.id }]
          }
        ])
      }
      return
    }

    if (matchedWs) {
      const wsPanes = matchedWs.panes.filter(p => !p.closed && p.agent !== 'shell')
      const summaryLines = wsPanes.slice(0, 4).map(p => {
        const rep = report(p, { a: 0, b: until }, true)
        return `• **${clip(p.title, 46)}** (${rep ? when(rep.r.end) : 'quiet'})\n  ${rep ? clip(blurb(rep), 120) : 'No visible message'}`
      }).join('\n')
      push([
        { id: uid + 'u', kind: 'user', text: q },
        {
          id: uid + 't',
          kind: 'tool',
          fn: `geju.read_briefing({ workspace: "${matchedWs.name}" })`,
          res: `${wsPanes.length} agent panes · ${matchedWs.memory.leaves.length} ChiefMem entries`,
          text: ''
        },
        {
          id: uid + 'r',
          kind: 'reply',
          text: `**${matchedWs.name}** (${matchedWs.home || matchedWs.branch}):\n${summaryLines || 'No active agent panes.'}`,
          links: [
            { label: `Briefing · ${matchedWs.name}`, kind: 'brief', wsId: matchedWs.id },
            { label: 'Timeline', kind: 'time', wsId: matchedWs.id },
            { label: 'Memory', kind: 'memory', wsId: matchedWs.id }
          ]
        }
      ])
      onNavigate({ kind: 'brief', wsId: matchedWs.id })
      return
    }

    // Default: keyword search across real captured history
    const needle = lower.split(/\s+/).filter(w => w.length > 2).slice(0, 4)
    const hits = items.filter(i => {
      const hay = `${i.w.name} ${i.p.title} ${i.r.topic || ''} ${i.r.summary || ''} ${i.r.ask} ${i.r.say}`.toLowerCase()
      return needle.length ? needle.every(w => hay.includes(w)) : true
    }).slice(0, 3)

    push([
      { id: uid + 'u', kind: 'user', text: q },
      {
        id: uid + 't',
        kind: 'tool',
        fn: `geju.search_fleet({ query: ${JSON.stringify(q)} })`,
        res: `${hits.length} top matching exchanges across ${spaces.length} workspaces`,
        text: ''
      },
      {
        id: uid + 'r',
        kind: 'reply',
        text: hits.length
          ? hits.map((h, i) => `${i + 1}. **${h.w.name} · ${clip(topic(h), 48)}** (${when(h.r.end)})\n   ${clip(blurb(h), 130)}`).join('\n\n')
          : `No exact keyword hits for "${q}" in the captured snapshot. Try asking about one of your workspaces (${spaces.slice(0, 4).map(w => w.name.split(' ')[0]).join(', ')}), or say "stage a nudge" / "audit memory".`,
        links: hits.map(h => ({ label: `${h.w.name} · ${clip(h.p.title, 20)}`, kind: 'pane' as const, wsId: h.w.id, paneId: h.p.id }))
      }
    ])
  }

  const approveStaged = (id: string) => {
    const item = staged.find(s => s.id === id)
    if (!item || item.status !== 'pending') return
    setStaged(prev => prev.map(s => s.id === id ? { ...s, status: 'sent' } : s))
    const uid = String(Date.now())
    push([
      {
        id: uid + 't',
        kind: 'tool',
        fn: `geju.dispatch_approved({ id: "${id}", target: "${item.targetLabel}" })`,
        res: 'delivered to worker PTY · logged in timeline',
        text: ''
      }
    ])
  }

  const dismissStaged = (id: string) => {
    setStaged(prev => prev.map(s => s.id === id ? { ...s, status: 'dismissed' } : s))
  }

  const pendingCount = staged.filter(s => s.status === 'pending').length

  return <ChiefContext.Provider value={{
    cli, setCli, tier, setTier, entries, staged, draft, setDraft,
    runPrompt, prefill, tailPane, approveStaged, dismissStaged, pendingCount, inputRef
  }}>
    {children}
  </ChiefContext.Provider>
}

function RichLine({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return <>{parts.map((part, idx) =>
    part.startsWith('**') && part.endsWith('**')
      ? <b key={idx}>{part.slice(2, -2)}</b>
      : <React.Fragment key={idx}>{part}</React.Fragment>
  )}</>
}

export function ChiefTerminal({
  widthPct,
  onNavigate
}: {
  widthPct: number
  onNavigate: (link: { kind: 'brief' | 'time' | 'memory' | 'pane'; wsId: string; paneId?: string }) => void
}) {
  const { cli, setCli, tier, setTier, entries, staged, draft, setDraft, runPrompt, approveStaged, dismissStaged, inputRef } = useChief()
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const meta = CLI_META[cli]
  const pending = staged.filter(s => s.status === 'pending')

  React.useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [entries.length, pending.length])

  const tierDesc: Record<GuardTier, string> = {
    observe: 'Read-only across repos · drafts copyable prompts only',
    staged:  'Default · 1-click approval card before touching any pane',
    direct:  'Autopilot · writes directly to worker PTYs + logs audit trail'
  }

  const firstWs = spaces[0]?.name.split(' ')[0] || 'Kanso'
  const secondWs = spaces[1]?.name.split(' ')[0] || 'Geju'

  return <section className="chief-cli-col" style={{ '--cli-w': widthPct + '%' } as React.CSSProperties} aria-label="Chief CLI">
    <div className="cli-head">
      <div className="cli-tab row">
        <Icon name="chief" size={13}/>
        <span>{cli} · ~</span>
      </div>
      <span className="cli-role-tag">privileged</span>
      <div className="grow"/>
      <select className="cli-select" aria-label="Preferred Chief CLI" value={cli} onChange={e => setCli(e.target.value as ChiefCLI)}>
        <option value="agy">CLI: agy</option>
        <option value="claude">CLI: claude</option>
        <option value="codex">CLI: codex</option>
      </select>
    </div>

    <div className="guardrail-strip">
      <span className="eyebrow">Guardrail</span>
      {(['observe', 'staged', 'direct'] as const).map((t, idx) =>
        <button key={t} className={`guard-btn ${t}${tier === t ? ' on' : ''}`} onClick={() => setTier(t)}>
          {idx + 1} · {t[0].toUpperCase() + t.slice(1)}
        </button>
      )}
      <span className="guard-desc truncate">{tierDesc[tier]}</span>
    </div>

    <div className="cli-scroll" ref={scrollRef}>
      <div className="cli-boot">
        <b>Global Chief Session</b> · normal <code>{cli}</code> tab in <code>~</code> with elevated <code>geju mcp --chief</code>.<br/>
        Connected to your real local snapshot ({spaces.length} workspaces). Queries below inspect your actual panes &amp; ChiefMem trees.
      </div>

      {entries.map(e => {
        if (e.kind === 'user') return <div key={e.id} className="cli-entry cli-user"><span className="caret">❯</span>{e.text}</div>
        if (e.kind === 'tool') return <div key={e.id} className="cli-tool"><span className="fn">{e.fn}</span> → <span className="ok">{e.res}</span></div>
        return <div key={e.id} className="cli-entry">
          <div className="cli-reply"><RichLine text={e.text}/></div>
          {e.links && e.links.length > 0 && <div className="cli-links">
            {e.links.map((lk, idx) =>
              <button key={idx} className="cli-link-btn" onClick={() => onNavigate(lk)}>{lk.label}</button>
            )}
          </div>}
        </div>
      })}

      {tier === 'staged' && pending.map(st => <div key={st.id} className="staged-card">
        <div className="staged-card-head">
          <span className="dot approve"/>
          <span className="truncate">Staged dispatch · {st.targetLabel}</span>
        </div>
        <div className="staged-card-reason">{st.reason}</div>
        <div className="staged-card-prompt">{st.prompt}</div>
        <div className="staged-card-acts">
          <button className="staged-approve" onClick={() => approveStaged(st.id)}>Approve &amp; Send</button>
          <button className="staged-ghost" onClick={() => onNavigate({ kind: 'pane', wsId: st.workspaceId, paneId: st.paneId })}>Open Pane</button>
          <button className="staged-ghost" onClick={() => dismissStaged(st.id)}>Dismiss</button>
        </div>
      </div>)}
    </div>

    <div className="cli-composer-box">
      <div className="cli-chips">
        <button className="cli-chip" onClick={() => runPrompt(`Brief me on ${firstWs}`)}>Brief {firstWs}</button>
        <button className="cli-chip" onClick={() => runPrompt(`Check ${secondWs} ChiefMem wake`)}>{secondWs} Memory</button>
        <button className="cli-chip" onClick={() => runPrompt(`Stage a status nudge for ${firstWs}`)}>Stage nudge</button>
      </div>
      <form className="cli-form" onSubmit={e => { e.preventDefault(); runPrompt(draft) }}>
        <span className="caret">❯</span>
        <input ref={inputRef} value={draft} onChange={e => setDraft(e.target.value)}
          placeholder={`Message ${cli} in ~ (try "${firstWs}", "memory", or "stage nudge")…`}/>
        <button type="submit" className="staged-ghost">Send ↩</button>
      </form>
    </div>

    <div className="deck-cockpit">
      <span className="ck-id">
        <span className={`ck-glyph ${meta.provider}`}>{meta.glyph}</span>
        <b>{meta.model}</b>
        <span className={`ck-effort ${meta.provider}`}>{meta.effort}</span>
      </span>
      <span>~</span>
      <span>chief-mcp</span>
      <span className="grow"/>
      <span><span className="ck-bar"><i style={{ width: meta.ctx + '%' }}/></span>{meta.ctx}%</span>
      <span>{meta.quota}</span>
    </div>
  </section>
}
