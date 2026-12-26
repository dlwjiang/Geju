import * as React from 'react'
import type { ChiefCli, ChiefGuardrail, DesktopSnapshot, Space } from '../protocol/types.ts'
import { act, measure, post, title } from './bridge'
import { Icon, Tool } from './icons'
import { PaneCockpit } from './cockpit'
import { MemoryIcicle } from './memory-icicle'
import { readyForScope } from './activity'
import { BriefingTab, PanesTab, SearchTab, TimelineTab, type ManifoldTab } from './manifold-views'

const GUARD_LABEL: Record<ChiefGuardrail, string> = {
  observe: 'Observer',
  direct: 'Manage'
}

const GUARD_DESC: Record<ChiefGuardrail, string> = {
  observe: 'Read-only across repos',
  direct: 'Writes memory & drafts to idle panes'
}

export function ChiefDeck({ s, w }: { s: DesktopSnapshot; w: Space }) {
  const deck = s.chiefDeck
  const cli: ChiefCli = deck?.cli || 'agy'
  const guardrail: ChiefGuardrail = deck?.guardrail === 'observe' ? 'observe' : 'direct'
  const split = deck?.split ?? 0.42
  const fullManifold = deck?.fullManifold ?? false
  const scopeId = deck?.scope ?? ''
  const memWsId = deck?.memoryWorkspace || w.id
  const chiefPane = deck?.pane ?? null
  const staged = (deck?.staged || []).filter(item => !scopeId || item.workspace === scopeId)
  const loading = !readyForScope(s.board,scopeId)
  // Native scope changes synchronously. Do not show the previous scope's
  // inbox, activity or memory while the new controller projection is in flight.
  const view = loading ? { ...s, board:{} } : s

  const [tab, setTab] = React.useState<ManifoldTab>('briefing')
  const [recallSeed, setRecallSeed] = React.useState<{ query: string; seq: number; workspace:string } | null>(null)
  const deckRef = React.useRef<HTMLDivElement>(null)
  const dragRef = React.useRef<{ id: number; startX: number; startRatio: number; width: number; value?: number } | null>(null)

  const scopeWs = scopeId ? s.workspaces.find(sp => sp.id === scopeId) ?? null : null
  const memWs = scopeWs ?? s.workspaces.find(sp => sp.id === memWsId) ?? w
  const mem = view.board.memory?.workspace === memWs.id ? view.board.memory : null

  const scopedApprovals = (view.board.approvals || []).filter(a => !scopeWs || a.workspace === scopeWs.id)
  const scopedReviews = s.reviews.filter(r => !scopeId || (r.workspace ?? s.current) === scopeId)
  const liveTasks = (view.board.tasks || []).filter(
    t => ['Pending', 'Claimed'].includes(t.state) && (!scopeWs || t.workspace === scopeWs.id)
  )
  const totals = view.board.fleet?.filter(row => !scopeId || row.workspace === scopeId)
  const pending = totals?.reduce((sum,row) => sum + row.pendingApprovals,0) ?? scopedApprovals.length
  const active = totals?.reduce((sum,row) => sum + row.activeTasks,0) ?? liveTasks.length
  const hasTray = staged.length > 0 || scopedReviews.length > 0 || scopedApprovals.length > 0

  const runningAgent = chiefPane?.agent
  const chiefExited = Boolean(chiefPane && chiefPane.notice.toLowerCase().includes('exited'))
  const chiefAtShell = Boolean(chiefPane && (chiefExited || runningAgent === 'shell'))
  const chiefMismatch = Boolean(chiefPane && !chiefAtShell && runningAgent && runningAgent !== cli)

  React.useLayoutEffect(() => {
    deckRef.current?.style.removeProperty('--deck-preview')
    measure(true)
  }, [split, fullManifold, chiefPane?.id, chiefPane?.incarnation])

  const onDividerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragRef.current || !deckRef.current) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const rect = deckRef.current.getBoundingClientRect()
    dragRef.current = { id: e.pointerId, startX: e.clientX, startRatio: split, width: Math.max(1, rect.width) }
    e.currentTarget.classList.add('dragging')
    post('trenchDrag', { id: 'deck', axis: 'x' })
  }

  const onDividerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current
    if (!st || st.id !== e.pointerId || !deckRef.current) return
    const next = Math.min(0.72, Math.max(0.25, st.startRatio + (e.clientX - st.startX) / st.width))
    const rounded = Math.round(next * 1000) / 1000
    if (st.value === rounded) return
    st.value = rounded
    deckRef.current.style.setProperty('--deck-preview', `${rounded * 100}%`)
    measure()
  }

  const onDividerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current
    if (!st || st.id !== e.pointerId) return
    if (e.type === 'pointerup') onDividerMove(e)
    dragRef.current = null
    e.currentTarget.classList.remove('dragging')
    post('trenchDrag', { id: '', axis: '' })
    if (e.type === 'pointerup' && st.value !== undefined && st.value !== split) {
      post('chiefSplit', { value: st.value })
    } else {
      deckRef.current?.style.removeProperty('--deck-preview')
      measure(true)
    }
  }

  const findPane = (wsId: string, paneId: string, incarnation:string) =>
    s.workspaces.find(sp => sp.id === wsId)?.panes.find(p => p.id === paneId && p.incarnation === incarnation)

  const handleScope = (id: string) => {
    setRecallSeed(null)
    post('chiefScope', { text: id })
  }

  const handleRecallMemory = (query: string) => {
    setRecallSeed(prev => ({ query, workspace:memWs.id, seq: (prev?.seq ?? 0) + 1 }))
    setTab('memory')
  }

  const tabs: { id: ManifoldTab; label: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
    { id: 'briefing', label: 'Briefing', icon: 'layers' },
    { id: 'timeline', label: 'Timeline', icon: 'clock' },
    { id: 'panes', label: 'Panes', icon: 'grid' },
    { id: 'memory', label: 'Memory', icon: 'chief' },
    { id: 'search', label: 'Search', icon: 'search' }
  ]

  return (
    <div
      ref={deckRef}
      className={'command-deck' + (fullManifold ? ' full-manifold' : '')}
      style={{ '--deck-split': `${split * 100}%` } as React.CSSProperties}
    >
      {!fullManifold && (
        <>
          <section className="chief-cli-col" aria-label="Global Chief Terminal">
            <div className="cli-head">
              <div className="cli-tab row">
                <Icon name="chief" size={13} />
                <span>Chief · ~</span>
              </div>
              {chiefAtShell ? (
                <button
                  className="cli-runtime-btn warn"
                  title={`Chief is ${chiefExited ? 'exited' : 'currently at shell'} — relaunch ${cli}`}
                  onClick={() => post('chiefRestart')}
                >
                  {chiefExited ? 'Exited' : 'At shell'} · Relaunch {cli}
                </button>
              ) : chiefMismatch ? (
                <button
                  className="cli-runtime-btn"
                  title={`Currently running ${runningAgent}; click to restart as ${cli}`}
                  onClick={() => post('chiefRestart')}
                >
                  Running {runningAgent} · Restart as {cli}
                </button>
              ) : (
                <span className="cli-role-tag">privileged</span>
              )}
              <div className="grow" />
              <select
                className="cli-select"
                aria-label="Chief CLI"
                value={cli}
                title="Preferred CLI for Chief (Restart Chief to launch a different CLI)"
                onChange={e => post('chiefCli', { text: e.target.value })}
              >
                <option value="agy">agy</option>
                <option value="claude">claude</option>
                <option value="codex">codex</option>
              </select>
              <Tool
                name="retry"
                size={14}
                label={`Restart Chief (${cli} in ~)`}
                hit={() => post('chiefRestart')}
              />
            </div>

            <div className="guardrail-strip">
              <span className="eyebrow">Mode</span>
              {(['observe', 'direct'] as const).map(tier => (
                <button
                  key={tier}
                  className={`guard-btn ${tier}${guardrail === tier ? ' on' : ''}`}
                  aria-pressed={guardrail === tier}
                  onClick={() => post('chiefGuardrail', { text: tier })}
                >
                  {GUARD_LABEL[tier]}
                </button>
              ))}
              <span className="guard-desc truncate" title={GUARD_DESC[guardrail]}>
                {GUARD_DESC[guardrail]}
              </span>
            </div>

            {chiefPane ? (
              <>
                <div
                  data-pane={chiefPane.id}
                  data-incarnation={chiefPane.incarnation}
                  className="terminal-rect chief-terminal-rect"
                  aria-hidden="true"
                />
                <PaneCockpit pane={chiefPane} active={true} />
              </>
            ) : (
              <div className="chief-starting">
                <Icon name="chief" size={20} />
                <b>Starting Chief ({cli} in ~)…</b>
                <p>Mounting privileged Ghostty session with fleet &amp; ChiefMem MCP access.</p>
                <button className="plain" onClick={() => post('chiefRestart')}>
                  Launch now
                </button>
              </div>
            )}
          </section>

          <div
            role="separator"
            tabIndex={0}
            aria-label="Resize Chief terminal and Manifold"
            aria-orientation="vertical"
            aria-valuenow={Math.round(split * 100)}
            aria-valuemin={25}
            aria-valuemax={72}
            data-handle="deck"
            className="handle x deck-handle"
            onPointerDown={onDividerDown}
            onPointerMove={onDividerMove}
            onPointerUp={onDividerEnd}
            onPointerCancel={onDividerEnd}
            onLostPointerCapture={onDividerEnd}
            onDoubleClick={() => post('chiefSplit', { value: 0.42 })}
            onKeyDown={e => {
              const delta = e.key === 'ArrowLeft' ? -0.04 : e.key === 'ArrowRight' ? 0.04 : 0
              if (!delta) return
              e.preventDefault()
              post('chiefSplit', { value: Math.min(0.72, Math.max(0.25, split + delta)) })
            }}
          />
        </>
      )}

      <section className="manifold-col" aria-label="Fleet Manifold">
        <div className="manifold-bar row">
          <label className="m-scope-select">
            <Icon name="folder" size={13} />
            <select
              aria-label="Manifold workspace scope"
              value={scopeId}
              onChange={e => handleScope(e.target.value)}
            >
              <option value="">All workspaces ({s.workspaces.length})</option>
              {s.workspaces.map(sp => (
                <option key={sp.id} value={sp.id}>
                  {title(sp)}
                </option>
              ))}
            </select>
            <Icon name="down" size={11} />
          </label>

          <div className="manifold-tabs row" role="tablist" aria-label="Manifold views">
            {tabs.map(t => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={'m-tab-btn' + (tab === t.id ? ' on' : '')}
                onClick={() => {
                  setRecallSeed(null)
                  setTab(t.id)
                }}
              >
                <Icon name={t.icon} size={13} />
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          <div className="grow" />

          <Tool
            name={fullManifold ? 'compress' : 'expand'}
            size={14}
            label={fullManifold ? 'Show Chief CLI split' : 'Expand Manifold full width'}
            on={fullManifold}
            hit={() => post('chiefFullManifold')}
          />
        </div>

        {s.controller.status !== 'ready' && (
          <div className="deck-banner warning">
            <Icon name="alert" size={14} />
            <span>{s.controller.hint || 'Controller reconnecting — Chief terminal remains live.'}</span>
            <button onClick={() => post('restart')}>Retry</button>
          </div>
        )}

        {loading && s.controller.status === 'ready' && <div className="deck-banner" role="status">Updating workspace data…</div>}
        {(pending > scopedApprovals.length || active > liveTasks.length) && (
          <div className="deck-banner warning" role="status">
            Showing {scopedApprovals.length} of {pending} approvals and {liveTasks.length} of {active} active tasks.
            {!scopeId && ' Select a workspace for its inbox.'}
          </div>
        )}

        {hasTray && (
          <div className="staged-tray" aria-label="Pending approvals and dispatches">
            {staged.map(item => {
              const targetPane = findPane(item.workspace, item.target, item.incarnation)
              return (
                <div key={item.id} className="staged-card">
                  <div className="staged-card-head">
                    <span className="dot approve" />
                    <span className="truncate">
                      Staged dispatch · {item.workspaceName} / {item.targetName}
                    </span>
                    <div className="grow" />
                    <span className="mono-meta">staged</span>
                  </div>
                  {item.reason && <div className="staged-card-reason">{item.reason}</div>}
                  <div className="staged-card-prompt">{item.text}</div>
                  <div className="staged-card-acts">
                    <button
                      className="staged-approve"
                      disabled={!targetPane}
                      onClick={() => post('chiefApproveDispatch', { dispatchId: item.id, workspace:item.workspace, target:item.target, incarnation:item.incarnation })}
                    >
                      Approve &amp; Stage
                    </button>
                    {targetPane && (
                      <button className="staged-ghost" onClick={() => act('select', targetPane)}>
                        Open Pane
                      </button>
                    )}
                    <button
                      className="staged-ghost"
                      onClick={() => post('chiefDismissDispatch', { dispatchId: item.id })}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )
            })}

            {scopedReviews.map(item => {
              const workspace = item.workspace ?? s.current
              const ws = s.workspaces.find(sp => sp.id === workspace)
              const targetPane = findPane(workspace,item.target,item.incarnation)
              return (
                <div key={item.review} className="staged-card">
                  <div className="staged-card-head">
                    <span className="dot approve" />
                    <span className="truncate">
                      Tool review · {ws ? title(ws) : 'Unavailable'} / {item.title}
                      {targetPane ? ` (${targetPane.alias || targetPane.title})` : ''}
                    </span>
                    <div className="grow" />
                    <span className="mono-meta">review</span>
                  </div>
                  <div className="staged-card-acts">
                    <button className="staged-approve" disabled={!targetPane} onClick={() => post('reviewTool', { ...item, workspace })}>
                      Review arguments…
                    </button>
                  </div>
                </div>
              )
            })}

            {scopedApprovals.map(item => {
              const wsObj = s.workspaces.find(sp => sp.id === item.workspace)
              const targetPane = wsObj?.panes.find(p => p.id === item.target && p.incarnation === item.incarnation)
              const decide = (choice: string) =>
                post('resolve', {
                  workspace: item.workspace,
                  choice,
                  approval: item.id,
                  target: item.target,
                  incarnation: item.incarnation,
                  digest: item.digest,
                  revision: item.revision
                })
              return (
                <div key={item.id} className="staged-card">
                  <div className="staged-card-head">
                    <span className="dot approve" />
                    <span className="truncate">
                      Inbox delivery · {wsObj ? title(wsObj) : 'Workspace'} / {targetPane?.alias || targetPane?.title || 'Unavailable'}
                    </span>
                    <div className="grow" />
                    <span className="mono-meta">inbox</span>
                  </div>
                  <div className="staged-card-prompt">{item.text}</div>
                  <div className="staged-card-acts">
                    <button className="staged-approve" disabled={!targetPane || targetPane.revision !== item.revision || s.controller.status !== 'ready'} onClick={() => decide('allow')}>
                      Send to inbox
                    </button>
                    <button className="staged-ghost" disabled={!targetPane || targetPane.revision !== item.revision || s.controller.status !== 'ready'} onClick={() => decide('deny')}>
                      Decline
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {liveTasks.length > 0 && (
          <details className="deck-inbox-bar">
            <summary className="row">
              <span className="eyebrow">Agent inbox</span>
              <span className="mono-meta">{liveTasks.length} in flight</span>
            </summary>
            <div className="deck-inbox-list">
              {liveTasks.map(task => {
                const wsObj = s.workspaces.find(sp => sp.id === task.workspace)
                const pane = wsObj?.panes.find(p => p.id === task.target)
                return (
                  <div key={task.id} className="deck-inbox-row">
                    <div className="row">
                      <b className="truncate">{pane?.alias || pane?.title || 'Session'}</b>
                      {wsObj && <span className="mem-tag">{title(wsObj)}</span>}
                      <span className="mono-meta">{task.state}</span>
                      <div className="grow" />
                      <Tool
                        name="close"
                        size={12}
                        label="Cancel inbox task"
                        hit={() => post('cancelTask', { workspace: task.workspace, task: task.id })}
                      />
                    </div>
                    <p>{task.text}</p>
                  </div>
                )
              })}
            </div>
          </details>
        )}

        <div className="manifold-body">
          {tab === 'briefing' && (
            <BriefingTab s={view} scopeWs={scopeWs} onSelectTab={setTab} onScope={handleScope} />
          )}
          {tab === 'timeline' && <TimelineTab key={scopeId} s={view} scopeWs={scopeWs} onScope={handleScope} />}
          {tab === 'panes' && <PanesTab s={s} scopeWs={scopeWs} onScope={handleScope} />}
          {tab === 'memory' && (
            <MemoryIcicle key={memWs.id} s={view} w={memWs} scopeWs={scopeWs} mem={mem} onScope={handleScope} recallSeed={recallSeed?.workspace === memWs.id ? recallSeed : null} />
          )}
          {tab === 'search' && (
            <SearchTab s={view} scopeWs={scopeWs} onSelectTab={setTab} onRecallMemory={handleRecallMemory} />
          )}
        </div>
      </section>
    </div>
  )
}
