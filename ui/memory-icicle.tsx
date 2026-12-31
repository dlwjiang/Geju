import * as React from 'react'
import type { DesktopSnapshot, MemoryLeaf, MemoryNode, MemoryView, Space } from '../protocol/types.ts'
import { post, title } from './bridge'
import { Icon, Tool } from './icons'
import { MEMORY_TEXT_LIMIT, MemoryDraftStore, memoryLength, pending, saveError, type MemoryReceipt } from './memory-drafts'

export const drafts = new MemoryDraftStore((workspace,draft) => post('memoryDraft',{ workspace,draft }))
const timeouts = new Map<string, number>()
window.addEventListener('geju-memory-receipt', event => {
  const receipt = (event as CustomEvent<MemoryReceipt>).detail
  if (!receipt?.nonce) return
  window.clearTimeout(timeouts.get(receipt.nonce))
  timeouts.delete(receipt.nonce)
  drafts.receipt(receipt)
})

const nonce = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')

const TRACK_COLORS = ['#9b8ce8', '#6fb6e8', '#5ec9a7', '#e0a96d', '#e0899c', '#a8b878', '#7fa6e8', '#d49a74']
export function workspaceTrackColor(id: string): string {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return TRACK_COLORS[Math.abs(h) % TRACK_COLORS.length]
}

function fmtDate(ms: number | undefined): string {
  if (!ms || ms <= 0) return ''
  const d = new Date(ms)
  const mon = d.toLocaleString('en-US', { month: 'short' })
  return `${mon} ${d.getDate()}`
}

function fmtTime(ms: number | undefined): string {
  if (!ms || ms <= 0) return ''
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function fmtStamp(ms: number | undefined): string {
  if (!ms || ms <= 0) return ''
  return `${fmtDate(ms)} · ${fmtTime(ms)}`
}

function fmtNodeSpan(node: MemoryNode): string {
  const a = node.firstAt
  const b = node.lastAt
  if (a && b && a > 0 && b > 0) {
    const da = fmtDate(a)
    const db = fmtDate(b)
    if (da === db) {
      const ta = fmtTime(a)
      const tb = fmtTime(b)
      return ta === tb ? `${da} · ${ta}` : `${da} · ${ta}–${tb}`
    }
    return `${da} – ${db}`
  }
  return node.level > 0 ? plural(node.leafCount) : `Entry #${node.lo}`
}

function rangeTag(level: number, lo: number, hi: number): string {
  return level > 0 ? `#${lo}–${hi}` : `#${lo}`
}

function plural(n: number): string {
  return n === 1 ? '1 entry' : `${n.toLocaleString()} entries`
}

function IciclePyramid({
  mem,
  onZoom,
  onHover
}: {
  mem: MemoryView
  onZoom: (level: number, lo: number) => void
  onHover: (node?: MemoryNode) => void
}) {
  const focus = mem.focus
  const rangeLo = focus ? focus.node.lo : 0
  const rangeHi = focus ? focus.node.hi : Math.max(0, mem.leafCount - 1)
  const width = Math.max(1, rangeHi - rangeLo + 1)

  const nodeMap = React.useMemo(() => {
    const map = new Map<string, MemoryNode>()
    for (const r of mem.roots) map.set(`${r.level}:${r.lo}`, r)
    for (const n of mem.nodes || []) map.set(`${n.level}:${n.lo}`, n)
    if (focus) {
      map.set(`${focus.node.level}:${focus.node.lo}`, focus.node)
      for (const c of focus.children) map.set(`${c.level}:${c.lo}`, c)
    }
    return map
  }, [mem.roots, mem.nodes, focus])

  const cells = React.useMemo(() => {
    const list: MemoryNode[] = []
    if (mem.leafCount === 0) return list
    const maxLevel = Math.max(0, Math.floor(Math.log2(width)))
    const minLevel = Math.max(0, maxLevel - 5)
    for (let level = maxLevel; level >= minLevel; level--) {
      const step = 1 << level
      const startLo = Math.ceil(rangeLo / step) * step
      for (let lo = startLo; lo + step <= rangeHi + 1; lo += step) {
        if (focus && focus.node.level === level && focus.node.lo === lo && width === step && level !== 0) continue
        const found = nodeMap.get(`${level}:${lo}`)
        if (found) {
          list.push(found)
        } else if (level === 0) {
          const leaf = (focus?.leaves || mem.recent).find(l => l.seq === lo)
          if (leaf) {
            list.push({
              level: 0,
              lo: leaf.seq,
              hi: leaf.seq,
              summary: leaf.redacted ? '[ablated]' : leaf.text,
              tickets: leaf.tickets,
              surfaces: leaf.surfaces,
              agents: leaf.agents,
              tainted: leaf.tainted,
              redactedCount: leaf.redacted ? 1 : 0,
              leafCount: 1,
              pinned: false,
              enriched: false,
              subtreeRev: leaf.revision,
              revision: leaf.revision,
              updatedAt: leaf.updatedAt
            })
          }
        }
      }
    }
    return list
  }, [mem.leafCount, width, rangeLo, rangeHi, focus, nodeMap, mem.recent])

  const wakeKeys = React.useMemo(() => {
    const set = new Set<string>()
    for (const item of mem.wake) {
      set.add(`${item.kind === 'node' ? item.level : 0}:${item.lo}`)
    }
    return set
  }, [mem.wake])

  if (!cells.length) return null
  const topLevel = cells[0].level
  const bottomLevel = cells[cells.length - 1].level
  const rowCount = Math.max(1, topLevel - bottomLevel + 1)

  return (
    <div className="icicle-map">
      <div className="row icicle-edges">
        <span>{fmtStamp(focus?.node.firstAt ?? mem.firstAt) || `#${rangeLo}`}</span>
        <div className="grow" />
        <span>{fmtStamp(focus?.node.lastAt ?? mem.lastAt) || `#${rangeHi}`}</span>
      </div>
      <div className="icicle-rows" style={{ height: rowCount * 20 }} onMouseLeave={() => onHover(undefined)}>
        {cells.map(cell => {
          const span = 1 << cell.level
          const rel = ((cell.lo - rangeLo) * 100) / width
          const pct = (span * 100) / width
          const rowIdx = topLevel - cell.level
          const allAblated = cell.redactedCount >= cell.leafCount
          const inWake = !allAblated && wakeKeys.has(`${cell.level}:${cell.lo}`)
          const alpha = Math.max(0.18, (inWake ? 0.62 : 0.46) - rowIdx * 0.05)
          return (
            <button
              key={`${cell.level}:${cell.lo}`}
              className={'icicle-block' + (allAblated ? ' ablated' : '') + (inWake ? ' in-wake' : '')}
              title={`${rangeTag(cell.level, cell.lo, cell.hi)}${inWake ? ' · in active Wake cover' : ''} · ${cell.summary}`}
              aria-label={`Zoom into ${rangeTag(cell.level, cell.lo, cell.hi)}`}
              onMouseEnter={() => onHover(cell)}
              onFocus={() => onHover(cell)}
              onBlur={() => onHover(undefined)}
              onClick={() => {
                onHover(undefined)
                if (cell.level > 0) onZoom(cell.level, cell.lo)
              }}
              style={{
                left: `${rel}%`,
                width: `${pct}%`,
                top: `${rowIdx * 20}px`,
                '--alpha': alpha.toFixed(2)
              } as React.CSSProperties}
            >
              <i />
              {pct >= 14 && (
                <span className={pct < 26 ? 'narrow-block' : ''}>
                  {cell.level > 0 ? plural(span) : `#${cell.lo}`}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function MemoryIcicle({
  s,
  w,
  scopeWs,
  mem,
  onScope,
  recallSeed
}: {
  s: DesktopSnapshot
  w: Space
  scopeWs: Space | null
  mem: MemoryView | null
  onScope: (wsId: string) => void
  recallSeed?: { query: string; seq: number } | null
}) {
  const [subTab, setSubTab] = React.useState<'browse' | 'wake' | 'recall'>('browse')
  const [hot, setHot] = React.useState<MemoryNode | undefined>(undefined)
  const { note, edit } = React.useSyncExternalStore(drafts.subscribe, () => drafts.read(w.id))
  const noteLength = memoryLength(note.text)
  const editLength = edit ? memoryLength(edit.text) : 0
  const editBusy = !!edit && pending(edit)
  const [query, setQuery] = React.useState(mem?.matches?.query ?? '')
  const busy = s.controller.status !== 'ready' || !mem
  const track = workspaceTrackColor(w.id)
  const searchInputRef = React.useRef<HTMLInputElement>(null)

  const send = React.useCallback(
    (action: string, params: Record<string, unknown> = {}) => {
      post(action, { workspace: w.id, ...params })
    },
    [w.id]
  )

  React.useEffect(() => {
    setHot(undefined)
    setQuery(mem?.matches?.query ?? '')
  }, [w.id])

  React.useEffect(() => {
    if (!recallSeed?.query) return
    setSubTab('recall')
    setQuery(recallSeed.query)
    send('memoryInspect', { query: recallSeed.query })
  }, [recallSeed?.seq])

  React.useEffect(() => {
    if (subTab === 'recall') {
      window.requestAnimationFrame(() => searchInputRef.current?.focus())
    }
  }, [subTab])

  React.useEffect(() => {
    if (!mem || subTab !== 'recall') return
    const trimmed = query.trim()
    const active = mem.matches?.query ?? ''
    if (trimmed === active) return
    const timer = window.setTimeout(() => send('memoryInspect', { query: trimmed }), 160)
    return () => window.clearTimeout(timer)
  }, [query, !!mem, mem?.matches?.query, subTab, send])

  const save = (action:MemoryReceipt['action']) => {
    if (busy) return
    const request = drafts.begin(w.id, action, nonce)
    if (!request) return
    // A layout change may discard the request before native dispatch. Keep
    // its nonce so a retry after a lost response cannot duplicate a note.
    const id = request.nonce
    timeouts.set(id, window.setTimeout(() => {
      timeouts.delete(id)
      drafts.receipt({ workspace:w.id, action, nonce:id, ok:false, error:'outcome_unknown' })
    }, 15_000))
    send(action, request)
  }

  const zoomTo = (level: number, lo: number) => {
    setSubTab('browse')
    setQuery('')
    send('memoryInspect', { level: String(level), lo: String(lo), query: '' })
  }

  const zoomOut = () => {
    setSubTab('browse')
    setQuery('')
    send('memoryInspect', { level: '', query: '' })
  }

  const askChiefAbout = (summaryText: string, tag: string) => {
    const clipped = summaryText.length > 260 ? summaryText.slice(0, 260) + '…' : summaryText
    post('chiefAsk', {
      text: `Use \`geju memory wake --workspace ${w.id}\` (or ChiefMem MCP) to review ${title(w)} ${tag} and advise what still applies vs should be updated or ablated: "${clipped}"`
    })
  }

  const renderEditor = () =>
    edit ? (
      <div className="mem-editor">
        <textarea
          aria-label="Amend memory context"
          value={edit.text}
          autoFocus
          readOnly={editBusy}
          aria-invalid={editLength > MEMORY_TEXT_LIMIT}
          onChange={e => drafts.edit(w.id, { ...edit, text: e.target.value })}
          onKeyDown={e => {
            if (editBusy || e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              save('memoryEdit')
            } else if (e.key === 'Escape') {
              e.preventDefault()
              drafts.edit(w.id)
            }
          }}
        />
        <div className="row">
          <span className="mem-hint">{edit.seq !== undefined ? 'Entry #' + edit.seq : 'Block L' + edit.level + ' #' + edit.lo} · {editLength}/{MEMORY_TEXT_LIMIT} · ⌘↩ save</span>
          <span className="grow" />
          <button className="plain" disabled={editBusy} onClick={() => drafts.edit(w.id)}>Cancel</button>
          <button className="primary" disabled={busy || editBusy || !editLength || editLength > MEMORY_TEXT_LIMIT} onClick={() => save('memoryEdit')}>
            {editBusy ? 'Saving…' : edit.error ? 'Retry' : 'Save'}
          </button>
        </div>
        {(edit.error || editLength > MEMORY_TEXT_LIMIT) &&
          <span role="alert" className="mem-hint">{saveError(edit.error || 'memory_text_too_long')}</span>}
      </div>
    ) : null

  const blockInWake = (lo: number, hi: number) =>
    Boolean(mem?.wake.some(item => item.lo <= hi && item.hi >= lo))

  const renderLeafRow = (leaf: MemoryLeaf) => {
    const key = `leaf:${leaf.seq}`
    const inWake = blockInWake(leaf.seq, leaf.seq)
    return (
      <article key={key} className={'icicle-entry' + (leaf.redacted ? ' redacted' : '')}>
        <div className="icicle-entry-when">
          <time>{fmtStamp(leaf.createdAt) || '—'}</time>
          <code>#{leaf.seq}</code>
        </div>
        <div className="icicle-entry-copy">
          <div className="row icicle-entry-head">
            <span className="mem-tag">{leaf.kind}</span>
            {leaf.origin !== 'human' && <span className="mem-tag">{leaf.origin}</span>}
            {inWake && !leaf.redacted && <span className="mem-tag wake">wake</span>}
            {leaf.edited && <span className="mem-tag pin">amended</span>}
            {leaf.tainted && <span className="mem-tag warn">untrusted</span>}
            <span className="grow" />
            {!leaf.redacted && (
              <div className="mem-actions">
                <button
                  className="mem-link"
                  title="Draft in Chief CLI"
                  onClick={() => askChiefAbout(leaf.text, `#${leaf.seq}`)}
                >
                  Ask Chief
                </button>
                <Tool
                  name="pencil"
                  size={13}
                  label={`Amend leaf #${leaf.seq}`}
                  disabled={busy || !!edit}
                  hit={() => drafts.edit(w.id, { key, text: leaf.text, revision: leaf.revision, seq: leaf.seq })}
                />
                <Tool
                  name="trash"
                  size={13}
                  label={`Ablate leaf #${leaf.seq}`}
                  disabled={busy || !!edit}
                  hit={() => send('memoryRedact', { seq: String(leaf.seq), revision: leaf.revision })}
                />
              </div>
            )}
          </div>
          <p className="icicle-entry-text">{leaf.redacted ? '[ablated]' : leaf.text}</p>
        </div>
      </article>
    )
  }

  const focus = mem?.focus ?? null
  const chapterCards: MemoryNode[] = focus
    ? focus.children
    : (mem?.roots || []).filter(n => n.level >= 0)

  const visibleLeaves: MemoryLeaf[] = focus
    ? [...focus.leaves].reverse()
    : mem?.recent || []

  const canCompress = (n: MemoryNode) =>
    w.disclose && n.level >= 1 && !n.pinned && !n.enriched && n.redactedCount < n.leafCount

  return (
    <section className="m-screen m-memory" style={{ '--track': track } as React.CSSProperties}>
      <header className="m-head row">
        <div>
          <div className="eyebrow">ChiefMem · Dyadic Context Tree</div>
          <h1>Chief memory</h1>
        </div>
        <div className="grow" />
        <div className="m-segments">
          {(['browse', 'wake', 'recall'] as const).map(t => (
            <button
              key={t}
              aria-pressed={subTab === t}
              onClick={() => {
                setSubTab(t)
                if (t !== 'recall' && mem?.matches?.query) send('memoryInspect', { query: '' })
              }}
            >
              {t === 'recall' && <Icon name="search" size={12} />}
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </header>

      <div className="m-mem-bar row">
        <span className="m-mem-ws-badge row">
          <i className="m-chapter-led" />
          <b>{title(w)}</b>
        </span>
        {w.memoryKey && (
          <span className="mono-meta" title="Persisted by canonical git repository — survives closing and reopening workspaces">
            repo
          </span>
        )}
        {mem && (
          <span className="mono-meta">
            {plural(mem.liveCount)}
            {mem.redactedCount > 0 ? ` · ${mem.redactedCount} ablated` : ''}
          </span>
        )}
        <div className="grow" />
        {mem && (
          <span className="mono-meta">
            wake {mem.wakeChars.toLocaleString()}/{mem.budgetChars.toLocaleString()}c
          </span>
        )}
      </div>

      {!scopeWs && s.workspaces.length > 1 && (
        <div className="m-ws-strip row" aria-label="Switch workspace memory">
          <span className="mono-meta">Scope workspace:</span>
          {s.workspaces.map(sp => (
            <button
              key={sp.id}
              className={'m-ws-chip' + (sp.id === w.id ? ' on' : '')}
              onClick={() => onScope(sp.id)}
            >
              {title(sp)}
            </button>
          ))}
        </div>
      )}

      <div className="m-scroll">
        <div className="mem-note-bar m-note-input">
          <input
            aria-label="Pin high-level context"
            placeholder={`Pin thesis, decision, or constraint into ${title(w)} memory…`}
            key={w.id}
            value={note.text}
            readOnly={pending(note)}
            aria-invalid={noteLength > MEMORY_TEXT_LIMIT}
            onChange={e => drafts.note(w.id, e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                save('memoryNote')
              }
            }}
          />
          {note.text && <span className="mono-meta">{noteLength}/{MEMORY_TEXT_LIMIT}</span>}
          <button className="primary" disabled={busy || pending(note) || !noteLength || noteLength > MEMORY_TEXT_LIMIT} onClick={() => save('memoryNote')}>
            {pending(note) ? 'Saving…' : note.error ? 'Retry' : 'Pin context'}
          </button>
        </div>
        {(note.error || noteLength > MEMORY_TEXT_LIMIT) &&
          <span role="alert" className="mem-hint">{saveError(note.error || 'memory_text_too_long')}</span>}
        {renderEditor()}

        {!mem ? (
          <p className="m-empty">Loading workspace memory…</p>
        ) : mem.leafCount === 0 ? (
          <div className="mem-empty">
            <b>{title(w)} memory is clean</b>
            <p>
              Pin your thesis above or let Chief record notes via <code>memory_note</code>. Facts roll up into an O(log N)
              dyadic pyramid you can zoom, amend, or ablate at any level.
            </p>
          </div>
        ) : subTab === 'wake' ? (
          <div className="m-wake-list">
            <div className="row m-wake-head">
              <div>
                <h2>What Chief wakes up with</h2>
                <p>Dyadic ancestor summaries plus the verbatim recent tail within the {mem.budgetChars.toLocaleString()}-char budget.</p>
              </div>
              <div className="grow" />
              <button
                className="ask-chief-btn"
                onClick={() =>
                  post('chiefAsk', {
                    text: `Run \`geju memory wake --workspace ${w.id}\` (or ChiefMem MCP) and summarize active goals, constraints, and what is stale.`
                  })
                }
              >
                → Audit in Chief
              </button>
            </div>
            <div className="row m-wake-meter">
              <div>
                <span style={{ width: `${Math.min(100, (mem.wakeChars / Math.max(1, mem.budgetChars)) * 100)}%` }} />
              </div>
              <code>
                {mem.wakeChars.toLocaleString()} / {mem.budgetChars.toLocaleString()} chars
              </code>
            </div>
            {mem.wake.map(item => (
              <div key={`${item.kind}:${item.level}:${item.lo}`} className="m-wake-row">
                <div className="row">
                  <span className="mem-coord">{rangeTag(item.level, item.lo, item.hi)}</span>
                  <span className="mem-tag">
                    {item.kind === 'node' ? `L${item.level} · ${plural(1 << item.level)}` : 'verbatim leaf'}
                  </span>
                  {item.pinned && <span className="mem-tag pin">pinned</span>}
                  {item.tainted && <span className="mem-tag warn">untrusted</span>}
                  <div className="grow" />
                  {item.level > 0 && (
                    <button className="mem-link" onClick={() => zoomTo(item.level, item.lo)}>
                      Zoom <Icon name="right" size={11} />
                    </button>
                  )}
                </div>
                <p>{item.text}</p>
              </div>
            ))}
          </div>
        ) : subTab === 'recall' ? (
          <div className="m-recall">
            <div className="mem-search-bar m-recall-search">
              <Icon name="search" size={14} />
              <input
                ref={searchInputRef}
                aria-label="Recall memory"
                placeholder={`Recall live leaves in ${title(w)}…`}
                value={query}
                maxLength={120}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    send('memoryInspect', { query: query.trim() })
                  }
                }}
              />
              {query && (
                <Tool
                  name="close"
                  size={12}
                  label="Clear search"
                  hit={() => {
                    setQuery('')
                    send('memoryInspect', { query: '' })
                  }}
                />
              )}
            </div>
            {mem.matches ? (
              <>
                <div className="row section-bar">
                  <span className="eyebrow">
                    {mem.matches.total} match{mem.matches.total === 1 ? '' : 'es'} for “{mem.matches.query}”
                  </span>
                  <span className="mono-meta">Newest first</span>
                </div>
                {mem.matches.items.length ? (
                  <div className="icicle-entries">{mem.matches.items.map(renderLeafRow)}</div>
                ) : (
                  <p className="m-empty">No live memory leaves matched “{mem.matches.query}”.</p>
                )}
              </>
            ) : (
              <p className="m-empty">Type keywords to search across all {plural(mem.liveCount)} in {title(w)}.</p>
            )}
          </div>
        ) : (
          <>
            <div className="row icicle-crumbs">
              <button aria-current={!focus} onClick={zoomOut}>
                All history
              </button>
              {focus && (
                <>
                  <Icon name="right" size={11} />
                  <button aria-current="true">
                    L{focus.node.level} · {rangeTag(focus.node.level, focus.node.lo, focus.node.hi)}
                  </button>
                  <div className="grow" />
                  <button onClick={zoomOut}>
                    <Icon name="up" size={11} /> All levels
                  </button>
                </>
              )}
            </div>

            <div className="icicle-field">
              <IciclePyramid mem={mem} onZoom={zoomTo} onHover={setHot} />
              <div className="row icicle-caption-row">
                <div className={'icicle-caption' + (hot ? ' hot' : '')}>
                  {hot ? (
                    <>
                      <b>{rangeTag(hot.level, hot.lo, hot.hi)}</b> {hot.summary}
                    </>
                  ) : focus ? (
                    <>
                      <b>{fmtNodeSpan(focus.node)}</b> {focus.node.summary}
                    </>
                  ) : (
                    'Each block rolls up a power-of-two range of entries. Bright-capped blocks form Chief’s active Wake cover.'
                  )}
                </div>
              </div>
            </div>

            {focus && focus.node.level >= 1 && (
              <div className="icicle-focus-bar row">
                <span className="mem-coord">
                  L{focus.node.level} {rangeTag(focus.node.level, focus.node.lo, focus.node.hi)}
                </span>
                <span className="mem-tag">
                  {Math.max(0, focus.node.leafCount - focus.node.redactedCount)}/{focus.node.leafCount} live
                </span>
                {focus.node.pinned && <span className="mem-tag pin">pinned</span>}
                {focus.node.tainted && <span className="mem-tag warn">untrusted</span>}
                <div className="grow" />
                <button
                  className="mem-link"
                  onClick={() =>
                    askChiefAbout(focus.node.summary, rangeTag(focus.node.level, focus.node.lo, focus.node.hi))
                  }
                >
                  Ask Chief
                </button>
                <Tool
                  name="pencil"
                  size={13}
                  label="Amend & pin focused block"
                  disabled={busy || !!edit}
                  hit={() =>
                    drafts.edit(w.id, {
                      key: `node:${focus.node.level}:${focus.node.lo}`,
                      text: focus.node.summary,
                      revision: focus.node.revision,
                      level: focus.node.level,
                      lo: focus.node.lo
                    })
                  }
                />
                {(focus.node.pinned || focus.node.enriched) && (
                  <Tool
                    name="retry"
                    size={13}
                    label="Reset to automatic rollup"
                    disabled={busy}
                    hit={() =>
                      send('memoryForget', {
                        level: String(focus.node.level),
                        lo: String(focus.node.lo),
                        revision: focus.node.revision
                      })
                    }
                  />
                )}
                {canCompress(focus.node) && (
                  <Tool
                    name="bolt"
                    size={13}
                    label="Compress block with OpenAI"
                    disabled={busy}
                    hit={() =>
                      send('compressMemory', {
                        level: String(focus.node.level),
                        lo: String(focus.node.lo),
                        revision: focus.node.subtreeRev
                      })
                    }
                  />
                )}
                <Tool
                  name="trash"
                  size={13}
                  label="Ablate focused block"
                  disabled={busy || !!edit}
                  hit={() =>
                    send('memoryAblate', {
                      level: String(focus.node.level),
                      lo: String(focus.node.lo),
                      revision: focus.node.revision
                    })
                  }
                />
              </div>
            )}


            {chapterCards.length > 0 && (
              <div className="icicle-chapters">
                {chapterCards.map(node => {
                  const allAblated = node.redactedCount >= node.leafCount
                  const live = Math.max(0, node.leafCount - node.redactedCount)
                  return (
                    <div
                      key={`${node.level}:${node.lo}`}
                      className={'icicle-card' + (allAblated ? ' redacted' : '')}
                      onMouseEnter={() => setHot(node)}
                      onMouseLeave={() => setHot(undefined)}
                    >
                      <div className="row icicle-card-head">
                        <button
                          className="icicle-card-title"
                          disabled={node.level === 0 || allAblated}
                          onClick={() => node.level > 0 && zoomTo(node.level, node.lo)}
                        >
                          <b>{fmtNodeSpan(node)}</b>
                          {node.level > 0 && <Icon name="right" size={12} />}
                        </button>
                        <div className="grow" />
                        <code className="icicle-card-range">{rangeTag(node.level, node.lo, node.hi)}</code>
                        <span className="mono-meta">{live} live</span>
                        {!allAblated && node.level > 0 && (
                          <Tool
                            name="trash"
                            size={12}
                            label={`Ablate ${rangeTag(node.level, node.lo, node.hi)}`}
                            disabled={busy || !!edit}
                            hit={() =>
                              send('memoryAblate', {
                                level: String(node.level),
                                lo: String(node.lo),
                                revision: node.revision
                              })
                            }
                          />
                        )}
                      </div>
                      <p
                        className="icicle-card-body"
                        onClick={() => node.level > 0 && !allAblated && zoomTo(node.level, node.lo)}
                      >
                        {allAblated ? '[block ablated]' : node.summary}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="icicle-entries-wrap">
              <div className="row section-bar">
                <span className="eyebrow">
                  {focus ? `Entries in ${rangeTag(focus.node.level, focus.node.lo, focus.node.hi)}` : 'Recent entries'}
                  <span>{visibleLeaves.length}</span>
                </span>
                <span className="mono-meta">Newest first</span>
              </div>
              {visibleLeaves.length ? (
                <div className="icicle-entries">{visibleLeaves.map(renderLeafRow)}</div>
              ) : (
                <p className="m-empty">
                  Zoom into a smaller block (≤ 16 entries) to inspect, edit, or ablate individual leaves.
                </p>
              )}
            </div>

            <details className="mem-maint">
              <summary className="row">
                <span className="eyebrow">Maintenance</span>
                {mem.redactedCount > 0 && (
                  <span className="mono-meta">{mem.redactedCount} ablated tombstone{mem.redactedCount === 1 ? '' : 's'}</span>
                )}
                {mem.maxLeaves && mem.leafCount >= Math.floor(mem.maxLeaves * 0.85) && (
                  <span className="mono-meta">
                    Near capacity ({mem.leafCount.toLocaleString()} / {mem.maxLeaves.toLocaleString()})
                  </span>
                )}
                <div className="grow" />
                <span className="mono-meta">
                  {mem.maxLeaves
                    ? `${mem.leafCount.toLocaleString()} / ${mem.maxLeaves.toLocaleString()}`
                    : plural(mem.leafCount)}
                </span>
              </summary>
              <div className="mem-maint-acts row">
                {!!mem.undoPrune && (
                  <button
                    className="primary"
                    disabled={busy || !!edit || pending(note)}
                    title="Available until this memory changes, another pruning operation, or controller restart"
                    onClick={() => send('memoryClean', { mode: 'undo', revision: mem.revision })}
                  >
                    Restore {mem.undoPrune} older entries
                  </button>
                )}
                {mem.redactedCount > 0 && (
                  <button
                    className="plain"
                    disabled={busy || !!edit || pending(note)}
                    onClick={() => send('memoryClean', { mode: 'compact', revision: mem.revision })}
                  >
                    Compact ablated ({mem.redactedCount})
                  </button>
                )}
                {mem.liveCount > 256 && (
                  <button
                    className="plain"
                    disabled={busy || !!edit || pending(note)}
                    onClick={() => send('memoryClean', { mode: 'compact', keep: '256', revision: mem.revision })}
                  >
                    Keep latest 256 ({mem.liveCount - 256} older)…
                  </button>
                )}
                {mem.liveCount > 64 && (
                  <button
                    className="plain"
                    disabled={busy || !!edit || pending(note)}
                    onClick={() => send('memoryClean', { mode: 'compact', keep: '64', revision: mem.revision })}
                  >
                    Delete {mem.liveCount - 64} older entries…
                  </button>
                )}
                <div className="grow" />
                <button
                  className="subtle"
                  disabled={busy || !!edit || pending(note)}
                  onClick={() => send('memoryClean', { mode: 'clear', revision: mem.revision })}
                >
                  Reset memory…
                </button>
              </div>
            </details>
          </>
        )}
      </div>
    </section>
  )
}
