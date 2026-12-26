import * as React from 'react'
import { Icon } from '../../../ui/icons'
import { history, pane, names, stamp, when, blurb } from '../../05-manifold/src/model'
import type { Layout, Pane, Space } from '../../05-manifold/src/model'

function cockpitInfo(p: Pane) {
  if (p.agent === 'codex') return { provider: 'openai', glyph: '◎', model: 'GPT-6.3-Astra', effort: 'high', ctx: 54, quota: '74%' }
  if (p.agent === 'claude') return { provider: 'claude', glyph: '✳', model: 'Claude Sonnet', effort: 'high', ctx: 41, quota: '91%' }
  return { provider: 'gemini', glyph: '✦', model: 'Gemini Neon', effort: 'high', ctx: 46, quota: '84%' }
}

function LeafPane({
  tabs,
  initialActive,
  focusedId,
  onFocus
}: {
  tabs: string[]
  initialActive: string
  focusedId: string
  onFocus: (id: string) => void
}) {
  const valid = tabs.map(id => pane(id)).filter((x): x is Pane => Boolean(x))
  const [picked, setPicked] = React.useState(initialActive)
  React.useEffect(() => {
    if (tabs.includes(focusedId)) setPicked(focusedId)
  }, [focusedId, tabs])
  const current = pane(picked) || valid[0]
  if (!current) return null
  const latest = history(current)[0]
  const ck = cockpitInfo(current)
  const isActive = current.id === focusedId

  return <div className={'ws-pane-box' + (isActive ? ' active' : '')} onMouseDown={() => onFocus(current.id)}>
    <div className="ws-pane-tabs">
      {valid.map(p => <button key={p.id} className={'ws-pane-tab' + (p.id === current.id ? ' picked' : '')}
        onClick={() => { setPicked(p.id); onFocus(p.id) }}>
        <Icon name={p.agent === 'shell' ? 'terminal' : 'agent'} size={12}/>
        <span className="truncate" style={{ maxWidth: 180 }}>{p.title}</span>
      </button>)}
      <div className="grow"/>
      {latest && <span style={{ font: '10px var(--mono)', color: 'var(--subtle)' }}>{when(latest.r.end)}</span>}
    </div>
    <div className="ws-pane-term">
      <div className="ws-pane-meta">
        {current.cwd || '~'}{current.branch ? ' · ' + current.branch : ''} · {names[current.agent]} (workspace-scoped worker)
      </div>
      {latest ? <>
        {latest.r.ask && <div className="ws-pane-ask"><span style={{ color: 'var(--focus)', marginRight: 6 }}>❯</span>{latest.r.ask}</div>}
        <div className="ws-pane-say">{latest.r.say || blurb(latest)}</div>
        <div style={{ marginTop: 14, color: 'var(--subtle)', fontSize: 10.5 }}>Last captured signal: {stamp(latest.r.end)}</div>
      </> : <div style={{ color: 'var(--subtle)' }}>
        {current.agent === 'shell' ? '$ interactive shell pane (clean Ghostty terminal)' : 'Ready agent pane — no recent message excerpt captured.'}
      </div>}
    </div>
    {current.agent !== 'shell' && <div className="deck-cockpit">
      <span className="ck-id">
        <span className={`ck-glyph ${ck.provider}`}>{ck.glyph}</span>
        <b>{ck.model}</b>
        <span className={`ck-effort ${ck.provider}`}>{ck.effort}</span>
      </span>
      <span>{current.branch || 'main'}</span>
      <span className="grow"/>
      <span><span className="ck-bar"><i style={{ width: ck.ctx + '%' }}/></span>{ck.ctx}%</span>
      <span>{ck.quota}</span>
    </div>}
  </div>
}

function SplitNode({ node, focusedId, onFocus }: { node: Layout; focusedId: string; onFocus: (id: string) => void }) {
  if ('tabs' in node) {
    return <LeafPane tabs={node.tabs} initialActive={node.active} focusedId={focusedId} onFocus={onFocus}/>
  }
  return <div className={'ws-split-wrap' + (node.axis === 'y' ? ' col' : '')}>
    <div style={{ flex: node.ratio, display: 'flex', minWidth: 0, minHeight: 0 }}>
      <SplitNode node={node.children[0]} focusedId={focusedId} onFocus={onFocus}/>
    </div>
    <div style={{ flex: 1 - node.ratio, display: 'flex', minWidth: 0, minHeight: 0 }}>
      <SplitNode node={node.children[1]} focusedId={focusedId} onFocus={onFocus}/>
    </div>
  </div>
}

export function WorkspaceStage({
  w,
  focusedPaneId,
  onFocusPane,
  onOpenChief,
  onOpenInManifold
}: {
  w: Space
  focusedPaneId: string
  onFocusPane: (id: string) => void
  onOpenChief: () => void
  onOpenInManifold: (mode: 'Briefing' | 'Timeline' | 'Memory') => void
}) {
  const fallbackTabs = w.panes.filter(p => !p.closed).map(p => p.id)
  const tree: Layout = w.tree || { tabs: fallbackTabs, active: w.active || fallbackTabs[0] || '' }

  return <main className="ws-term-main">
    <header className="toolbar">
      <div className="crumbs">
        <Icon name="folder" size={15}/>
        <b className="truncate">{w.name}</b>
        {w.branch && <span style={{ font: '11px var(--mono)', color: 'var(--muted)' }}>{w.branch}</span>}
      </div>
      <div className="grow"/>
      <button className="toolbar-button" onClick={() => onOpenInManifold('Briefing')}>
        <Icon name="layers" size={14}/><span>Briefing</span>
      </button>
      <button className="toolbar-button" onClick={() => onOpenInManifold('Timeline')}>
        <Icon name="clock" size={14}/><span>Timeline</span>
      </button>
      <button className="toolbar-button" onClick={() => onOpenInManifold('Memory')}>
        <Icon name="chief" size={14}/><span>Memory</span>
      </button>
      <div className="divider"/>
      <button className="ask-chief-btn" onClick={onOpenChief} title="Switch to Chief Command Deck  ⌘0">
        <Icon name="chief" size={13}/><span>Chief ⌘0</span>
      </button>
    </header>
    <div className="ws-split-wrap">
      <SplitNode node={tree} focusedId={focusedPaneId} onFocus={onFocusPane}/>
    </div>
  </main>
}
