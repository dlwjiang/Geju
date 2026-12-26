import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Icon, Tool } from '../../../ui/icons'
import { card } from '../../../ui/strips'
import type { Space as AppSpace } from '../../../protocol/types'
import {
  context, initial, space, parent, spaces, panes, book, history, around,
  latest, inRange, pane, items, until, elapsed, stamp, blurb, source
} from '../../05-manifold/src/model'
import type { View, Driver, Popup, Pane, Period, Space, Mode } from '../../05-manifold/src/model'
import { Overlays } from '../../05-manifold/src/chrome'
import { Briefing, SavedPanes } from '../../05-manifold/src/briefing'
import { Timeline } from '../../05-manifold/src/scale'
import { MemoryBrowser, locate } from '../../05-manifold/src/memory'
import { Inspector } from '../../05-manifold/src/inspector'
import { ChiefProvider, ChiefTerminal, useChief } from './chief'
import { WorkspaceStage } from './workspace-stage'

function Path({ text }: { text: string }) {
  const cut = Math.ceil(text.length * .55)
  return <span className="short-path" title={text}>
    <span className="truncate">{text.slice(0, cut)}</span>
    <span><span>{text.slice(cut)}</span></span>
  </span>
}

function DeckRail({
  stage,
  wsId,
  wsPaneId,
  onSelectChief,
  onSelectWorkspace,
  onSelectPane,
  onSearch,
  onToggleRail,
  onShow
}: {
  stage: 'chief' | 'workspace'
  wsId: string
  wsPaneId: string
  onSelectChief: () => void
  onSelectWorkspace: (w: Space) => void
  onSelectPane: (w: Space, p: Pane) => void
  onSearch: () => void
  onToggleRail: () => void
  onShow: (p: Popup) => void
}) {
  const { cli, tier, pendingCount } = useChief()
  const runningCount = panes.filter(p => !p.closed && history(p)[0]?.r.state === 'active').length

  return <aside className="rail" aria-label="Workspaces">
    <div className="lights" aria-hidden="true"><i/><i/><i/></div>
    <div className="rail-tools">
      <Tool name="sidebar" label="Hide sidebar  ⌘B" size={18} hit={onToggleRail}/>
      <div className="grow"/>
      <Tool name="search" size={16} label="Search history  ⌘K" hit={onSearch}/>
    </div>

    <div className="spaces">
      <div className={'chief-pin' + (stage === 'chief' ? ' selected' : '')}
        role="button" tabIndex={0} aria-current={stage === 'chief' ? 'true' : undefined}
        onClick={onSelectChief}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectChief() } }}>
        <div className="chief-pin-head">
          <span className="chief-mark"><Icon name="chief" size={12}/></span>
          <span className="chief-pin-title truncate">Chief</span>
          <span className="grow"/>
          {tier === 'staged' && pendingCount > 0 && <span className="badge blue">{pendingCount}</span>}
          <span className="chief-kbd">⌘0</span>
        </div>
        <div className="chief-pin-sub">
          <span className="dot ready"/>
          <span className="truncate">{cli} · ~ · {tier}</span>
        </div>
        <div className="chief-pin-stats">
          <span className="chief-pill">{spaces.length} repos</span>
          {runningCount > 0 && <span className="chief-pill hot">{runningCount} running</span>}
          {tier === 'staged' && pendingCount > 0 && <span className="chief-pill staged">{pendingCount} staged</span>}
        </div>
      </div>

      <div className="rail-sep">Workspaces</div>

      {spaces.map((w, idx) => <RailWorkspace key={w.id} w={w} idx={idx}
        selected={stage === 'workspace' && wsId === w.id}
        activePaneId={stage === 'workspace' && wsId === w.id ? wsPaneId : ''}
        onSelectWorkspace={() => onSelectWorkspace(w)}
        onSelectPane={p => onSelectPane(w, p)}/>)}
    </div>

    <div className="rail-footer">
      <button className="launch" onClick={onSelectChief} aria-pressed={stage === 'chief'}>
        <Icon name="chief" size={14}/>Chief Deck
      </button>
      <div className="grow"/>
      <small>LOCAL</small>
      <Tool name="lock" size={14} label="Snapshot sources" hit={() => onShow('sources')}/>
      <Tool name="gear" size={15} label="Display" hit={() => onShow('display')}/>
    </div>
  </aside>
}

function RailWorkspace({
  w, idx, selected, activePaneId, onSelectWorkspace, onSelectPane
}: {
  w: Space; idx: number; selected: boolean; activePaneId: string
  onSelectWorkspace: () => void; onSelectPane: (p: Pane) => void
}) {
  const [fold, setFold] = React.useState(false)
  React.useEffect(() => { if (selected) setFold(false) }, [selected])
  const groups = React.useMemo(() => card({
    ...w,
    panes: w.panes.filter(p => !p.closed).map(p => {
      const r = history(p)[0]?.r
      const status = p.agent === 'shell' ? (p.ports.length ? 'serving' : 'shell')
        : r?.state === 'active' ? 'running' : (r?.state === 'reply' || r?.say) ? 'ready' : 'unknown'
      return { ...p, status, workers: 0 }
    })
  } as unknown as AppSpace), [w])
  const path = [groups.root, groups.branch].filter(Boolean).join(' · ')

  return <section data-space={w.id} className={'workspace' + (selected ? ' selected' : '') + (fold ? ' folded' : '')}>
    <div className="project">
      <button className="project-index" aria-expanded={!fold} onClick={() => setFold(!fold)}>
        <span>{idx + 1}</span><Icon name={fold ? 'right' : 'down'} size={13}/>
      </button>
      <button className="project-heading" title={`${w.name}  ⌘${idx + 1}`} onClick={() => { setFold(false); onSelectWorkspace() }}>
        <span className="project-name">
          {w.pinned && <Icon name="pin" size={11}/>}
          <b className="truncate">{w.name}</b>
          {!groups.root && w.branch && <span className="project-branch truncate">{w.branch}</span>}
        </span>
        {groups.root && <span className="project-path"><Path text={path}/></span>}
      </button>
    </div>
    {!fold && [groups.agents, groups.shells].map((list, n) => list.length > 0 && <div key={n} className="strip-group">
      {list.map(row => {
        const p = pane(row.p.id)!, i = history(p)[0], r = i?.r
        const isCurrent = activePaneId === p.id
        const st = r ? (r.state === 'active' ? 'running' : r.state === 'reply' ? 'ready' : r.say ? 'seen' : 'signal') : ''
        const label = p.agent === 'shell' ? (p.ports.length ? ':' + p.ports[0] : 'shell')
          : r ? st + (until - r.end < 60000 ? '' : ' · ' + elapsed(until - r.end)) : 'no signal'
        return <div key={p.id} className={'strip ' + row.status + (isCurrent ? ' current' : '')}>
          <button className="strip-body" onClick={() => onSelectPane(p)}
            title={[p.title, p.cwd, i && blurb(i), r && stamp(r.end)].filter(Boolean).join('\n')}>
            <i className="led"/>
            <span className={'strip-name truncate' + (n ? ' mono' : '')}>{p.title}</span>
            {row.path && <Path text={row.path}/>}
            <span className="grow"/>
            <span className="pill">{label}</span>
            <i className="focus-mark"/>
          </button>
        </div>
      })}
    </div>)}
  </section>
}

const TABS = [['Briefing', 'layers'], ['Timeline', 'clock'], ['Panes', 'grid'], ['Memory', 'chief']] as const

function ManifoldToolbar({
  fullManifold,
  onToggleFull,
  onAskCurrent
}: {
  fullManifold: boolean
  onToggleFull: () => void
  onAskCurrent: () => void
}) {
  const { view: v, go, show, popup, rail, toggle, memory, select } = React.useContext(context)
  const change = (mode: Mode) => {
    if (mode === v.mode) return
    if (mode === 'Memory') memory(v.scope || v.memory)
    else go({ mode, scope: mode === 'Panes' ? v.scope || parent.get(v.pane)?.id || (v.memory && space(v.memory)?.id) || spaces[0].id : v.scope, pane: '', turn: '' })
  }
  const name = v.mode === 'Memory' ? (source(v.memory)?.name || space(v.memory)?.name) : space(v.scope)?.name
  return <header className="toolbar">
    {!rail && <Tool name="sidebar" label="Show sidebar  ⌘B" hit={toggle}/>}
    <button className="crumbs" title="Filter Manifold workspace scope" aria-expanded={popup === 'scope'} onClick={() => show('scope')}>
      <Icon name="folder" size={14}/><b className="truncate">{name || 'All workspaces'}</b><Icon name="down" size={12}/>
    </button>
    <div className="grow"/>
    <nav className="row modes" aria-label="Manifold views">{TABS.map(([mode, icon]) =>
      <button key={mode} data-mode={mode} className={'toolbar-button' + (mode === v.mode ? ' on' : '')} aria-pressed={mode === v.mode} onClick={() => change(mode)}>
        <Icon name={icon} size={14}/><span>{mode}</span>
      </button>
    )}</nav>
    <div className="divider"/>
    <button className="ask-chief-btn" onClick={onAskCurrent} title="Send current Manifold view/pane to Chief CLI">
      → Ask Chief
    </button>
    <Tool name={fullManifold ? 'compress' : 'expand'} size={15}
      label={fullManifold ? 'Restore Chief + Manifold split' : 'Expand Manifold full width'}
      on={fullManifold} hit={onToggleFull}/>
    <Tool name="search" size={15} label="Search history  ⌘K" on={popup === 'find'} hit={() => show('find')}/>
    {popup === 'scope' && <div className="menu-sheet scope-pick">
      <button onClick={() => { show(''); if (v.mode === 'Panes' || v.mode === 'Memory') go({ mode: 'Briefing', scope: '', pane: '', turn: '' }); else select('') }}>
        <Icon name="layers"/> All workspaces
      </button>
      {spaces.map(w => <button key={w.id} onClick={() => { show(''); select(w.id) }}>
        <Icon name="folder" size={14}/><span className="truncate">{w.name}</span>{v.scope === w.id && <Icon name="check" size={14}/>}
      </button>)}
    </div>}
  </header>
}

function DeckShell({
  driver,
  stage,
  setStage,
  wsId,
  setWsId,
  wsPaneId,
  setWsPaneId,
  theme,
  setTheme
}: {
  driver: Driver
  stage: 'chief' | 'workspace'
  setStage: (s: 'chief' | 'workspace') => void
  wsId: string
  setWsId: (id: string) => void
  wsPaneId: string
  setWsPaneId: (id: string) => void
  theme: string
  setTheme: (t: string) => void
}) {
  const { prefill, tailPane } = useChief()
  const [railW, setRailW] = React.useState(Math.min(340, Math.max(272, Math.round(innerWidth * 0.21))))
  const [cliPct, setCliPct] = React.useState(41)
  const [fullManifold, setFullManifold] = React.useState(false)
  const [dragging, setDragging] = React.useState<'rail' | 'split' | null>(null)
  const dragRef = React.useRef<{ kind: 'rail' | 'split'; id: number; startX: number; initVal: number; deckW: number } | null>(null)
  const deckRef = React.useRef<HTMLDivElement>(null)
  const v = driver.view

  const navigateFromChief = (lk: { kind: 'brief' | 'time' | 'memory' | 'pane'; wsId: string; paneId?: string }) => {
    if (lk.kind === 'pane' && lk.paneId) {
      const p = pane(lk.paneId)
      if (p) { setStage('chief'); driver.inspect(p); return }
    }
    setStage('chief')
    if (lk.kind === 'brief') driver.go({ mode: 'Briefing', scope: lk.wsId, pane: '', turn: '' })
    else if (lk.kind === 'time') driver.time(space(lk.wsId))
    else if (lk.kind === 'memory') driver.memory(lk.wsId)
  }

  const askCurrentToChief = () => {
    setFullManifold(false)
    if (v.pane) {
      const p = pane(v.pane)
      if (p) { tailPane(p); return }
    }
    const w = space(v.mode === 'Memory' ? v.memory : v.scope)
    if (v.mode === 'Memory' && w) prefill(`Review ${w.name} ChiefMem wake and tell me what's stale: `)
    else if (w) prefill(`Brief me on ${w.name} — what should I prioritize next?`)
    else prefill('Give me a cross-workspace priority check across all repos: ')
  }

  const startDrag = (kind: 'rail' | 'split', e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      kind, id: e.pointerId, startX: e.clientX,
      initVal: kind === 'rail' ? railW : cliPct,
      deckW: deckRef.current?.getBoundingClientRect().width || 1000
    }
    setDragging(kind)
  }
  const moveDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.startX
    if (d.kind === 'rail') setRailW(Math.max(244, Math.min(430, d.initVal + dx)))
    else setCliPct(Math.max(28, Math.min(62, d.initVal + (dx / d.deckW) * 100)))
  }
  const endDrag = () => { dragRef.current = null; setDragging(null) }

  const activeWs = space(wsId) || spaces[0]

  return <div className="app history-app" data-theme={theme} style={{ '--width': railW + 'px', '--completion': '#c8f16f' } as React.CSSProperties}>
    {driver.rail && <>
      <DeckRail
        stage={stage}
        wsId={wsId}
        wsPaneId={wsPaneId}
        onSelectChief={() => setStage('chief')}
        onSelectWorkspace={w => { setStage('workspace'); setWsId(w.id); setWsPaneId(w.active || w.panes[0]?.id || '') }}
        onSelectPane={(w, p) => { setStage('workspace'); setWsId(w.id); setWsPaneId(p.id) }}
        onSearch={() => driver.show('find')}
        onToggleRail={driver.toggle}
        onShow={driver.show}
      />
      <div className={'handle x rail-handle' + (dragging === 'rail' ? ' dragging' : '')}
        role="separator" aria-orientation="vertical" aria-label="Resize sidebar"
        onPointerDown={e => startDrag('rail', e)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
        onDoubleClick={() => setRailW(296)}/>
    </>}

    {stage === 'chief' ? <div ref={deckRef} className={'command-deck' + (fullManifold ? ' full-manifold' : '')}>
      <ChiefTerminal widthPct={cliPct} onNavigate={navigateFromChief}/>
      <div className={'handle x deck-split-handle' + (dragging === 'split' ? ' dragging' : '')}
        role="separator" aria-orientation="vertical" aria-label="Resize Chief CLI and Manifold"
        title="Drag to resize · Double-click to reset"
        onPointerDown={e => startDrag('split', e)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
        onDoubleClick={() => setCliPct(41)}/>
      <section className="manifold-col" aria-label="Manifold">
        <ManifoldToolbar fullManifold={fullManifold} onToggleFull={() => setFullManifold(f => !f)} onAskCurrent={askCurrentToChief}/>
        <div className="desk">
          <div className="viewport">
            {v.mode === 'Briefing' ? <Briefing key={v.scope}/>
              : v.mode === 'Panes' ? <SavedPanes/>
              : v.mode === 'Timeline' ? <Timeline key={v.scope}/>
              : <MemoryBrowser key={v.memory}/>}
          </div>
          {v.pane && <>
            <button className="drawer-scrim" aria-label="Dismiss pane history" onClick={() => driver.go({ pane: '', turn: '' }, true)}/>
            <Inspector key={v.pane}/>
          </>}
        </div>
      </section>
    </div> : <WorkspaceStage
      w={activeWs}
      focusedPaneId={wsPaneId}
      onFocusPane={setWsPaneId}
      onOpenChief={() => setStage('chief')}
      onOpenInManifold={mode => {
        setStage('chief')
        if (mode === 'Memory') driver.memory(activeWs.id)
        else if (mode === 'Timeline') driver.time(activeWs)
        else driver.go({ mode: 'Briefing', scope: activeWs.id, pane: '', turn: '' })
      }}
    />}

    <Overlays theme={theme} update={setTheme}/>
  </div>
}

function App() {
  const [nav, setNav] = React.useState({ pages: [initial], idx: 0 })
  const v = nav.pages[nav.idx]
  const [stage, setStage] = React.useState<'chief' | 'workspace'>('chief')
  const [wsId, setWsId] = React.useState(spaces[0]?.id || '')
  const [wsPaneId, setWsPaneId] = React.useState(spaces[0]?.active || spaces[0]?.panes[0]?.id || '')
  const [popup, setPopup] = React.useState<Popup>('')
  const [theme, setTheme] = React.useState('luminance')
  const [rail, setRail] = React.useState(true)

  const show = (p: Popup) => setPopup(old => old === p ? '' : p)
  const toggle = () => setRail(r => !r)
  const go = (patch: Partial<View>, replace = false) => {
    setPopup('')
    setNav(prev => {
      const current = prev.pages[prev.idx]
      const next = { ...current, ...patch }
      if (next.mode === 'Panes' && !space(next.scope)) next.scope = latest.id
      if (JSON.stringify(current) === JSON.stringify(next)) return prev
      if (replace) {
        const pages = prev.pages.slice()
        pages[prev.idx] = next
        return { ...prev, pages }
      }
      const pages = [...prev.pages.slice(0, prev.idx + 1), next].slice(-90)
      return { pages, idx: pages.length - 1 }
    })
  }
  const back = () => { setPopup(''); setNav(t => ({ ...t, idx: Math.max(0, t.idx - 1) })) }
  const forward = () => { setPopup(''); setNav(t => ({ ...t, idx: Math.min(t.pages.length - 1, t.idx + 1) })) }
  const select = (id: string) => {
    if (id && v.mode === 'Memory') return memory(id)
    go({ scope: id, pane: '', turn: '', mode: !id && ['Panes', 'Memory'].includes(v.mode) ? 'Briefing' : v.mode })
  }
  const inspect = (p: Pane, r?: Period, replace = false) => {
    setStage('chief')
    const w = parent.get(p.id)!
    const focus = r || history(p).find(i => i.s.current)?.r || history(p)[0]?.r
    const swap = v.scope && w.id !== v.scope
    const patch: Partial<View> = { pane: p.id, turn: focus?.id || '', includeClosed: v.includeClosed || p.closed }
    if (v.mode === 'Memory' && v.memory !== w.id) Object.assign(patch, { scope: w.id, memory: w.id, query: '', path: [], leaf: undefined, memTab: 'Browse' })
    else if (swap) patch.scope = w.id
    if (v.mode === 'Timeline' && focus && !inRange(focus, v.range)) patch.range = around(focus)
    if (v.mode === 'Timeline' && !focus) patch.quiet = true
    go(patch, replace || !!v.pane)
  }
  const memory = (id?: string, r?: Period) => {
    const target = id && book(id) ? id : latest.id
    const focus = r?.seq !== undefined ? locate(book(target)!, r.seq) : { query: '', path: [], leaf: undefined, memTab: 'Browse' as const }
    go({ mode: 'Memory', scope: space(target)?.id || '', memory: target, pane: '', turn: '', ...focus })
  }
  const time = (w?: Space, r?: Period) => {
    const range = r ? around(r) : v.range
    go({ mode: 'Timeline', scope: w?.id || '', range, pane: '', turn: r?.id || '' })
  }

  const driver: Driver = {
    view: v, go, select, inspect, memory, time, show, popup,
    back, forward, canBack: nav.idx > 0, canForward: nav.idx < nav.pages.length - 1, rail, toggle
  }

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') {
        if (popup) { e.preventDefault(); show('') }
        else if (v.pane) { e.preventDefault(); go({ pane: '', turn: '' }, true) }
      } else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); show('find') }
      else if (mod && e.key === '0') { e.preventDefault(); setStage('chief') }
      else if (mod && /^[1-9]$/.test(e.key) && spaces[Number(e.key) - 1]) {
        e.preventDefault()
        const target = spaces[Number(e.key) - 1]
        setStage('workspace'); setWsId(target.id); setWsPaneId(target.active || target.panes[0]?.id || '')
      } else if ((e.target instanceof Element && e.target.closest('input,select,textarea')) || popup) return
      else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); toggle() }
      else if (e.key === '/' && !mod) { e.preventDefault(); show('find') }
    }
    const pointer = (e: PointerEvent) => {
      const el = e.target as Element
      if (popup === 'scope' && !el.closest('.scope-pick,.crumbs') || popup === 'panes' && !el.closest('.filter-holder')) setPopup('')
    }
    window.addEventListener('keydown', down)
    window.addEventListener('pointerdown', pointer)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('pointerdown', pointer) }
  })

  return <context.Provider value={driver}>
    <ChiefProvider onNavigate={lk => {
      setStage('chief')
      if (lk.kind === 'brief') go({ mode: 'Briefing', scope: lk.wsId, pane: '', turn: '' })
      else if (lk.kind === 'time') time(space(lk.wsId))
      else if (lk.kind === 'memory') memory(lk.wsId)
      else if (lk.kind === 'pane' && lk.paneId) {
        const p = pane(lk.paneId)
        if (p) inspect(p)
      }
    }}>
      <DeckShell
        driver={driver}
        stage={stage} setStage={setStage}
        wsId={wsId} setWsId={setWsId}
        wsPaneId={wsPaneId} setWsPaneId={setWsPaneId}
        theme={theme} setTheme={setTheme}
      />
    </ChiefProvider>
  </context.Provider>
}

createRoot(document.getElementById('root')!).render(<App/>)
