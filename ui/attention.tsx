import * as React from 'react'
import type { Pane } from '../protocol/types.ts'
import { paneLabel, quietActivity, unreadSignal } from './strips'

const SYNCED_ANIMATIONS = new Set(['pulse', 'glow-breathe'])

function alignAnimation(anim: Animation) {
  if (!anim.timeline) return
  const name = 'animationName' in anim ? (anim as CSSAnimation).animationName : ''
  if (!SYNCED_ANIMATIONS.has(name)) return
  if (anim.startTime !== 0) anim.startTime = 0
}

// Anchor every synced breathing CSS animation to document.timeline epoch 0 so
// all working glow bars, dots, "Working" labels, and sidebar running badges
// breathe in lockstep on the compositor thread with zero JS frame timers.
export function syncPulse(root?: Element | null) {
  if (typeof document === 'undefined') return
  const list = root ? root.getAnimations?.({ subtree: true }) : document.getAnimations?.()
  if (!list) return
  for (const anim of list) alignAnimation(anim)
}

if (typeof document !== 'undefined') {
  syncPulse()
  document.addEventListener('animationstart', e => {
    if (!SYNCED_ANIMATIONS.has(e.animationName)) return
    if (e.pseudoElement) {
      syncPulse()
      return
    }
    const target = e.target instanceof Element ? e.target : null
    if (!target?.getAnimations) return
    for (const anim of target.getAnimations({ subtree: true })) alignAnimation(anim)
  }, true)
}

export function AttentionDot({ pane, quietOnly=false }:{ pane:Pane; quietOnly?:boolean }) {
  const signal=unreadSignal(pane)
  if (signal && !quietOnly) {
    const label=signal==='manual'?'Marked unread':paneLabel(pane)
    return <i className="unread" data-signal={signal} role="img" aria-label={label} title={label}/>
  }
  if (quietActivity(pane)) {
    return <i className="activity-dot" role="img" aria-label="New terminal activity" title="New terminal activity"/>
  }
  return null
}

// Only a change in worker count animates. Initial mounting, clocks, metadata,
// and acknowledgements never replay the cue or shift neighboring content.
export function WorkerTick({count,children}:{count:number;children:React.ReactNode}) {
  const node=React.useRef<HTMLSpanElement>(null)
  const previous=React.useRef(count)
  React.useLayoutEffect(()=>{
    const changed=previous.current!==count
    previous.current=count
    if (!changed || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const animation=node.current?.animate([
      { opacity:.65, transform:'translateY(1px)' },
      { opacity:1, transform:'translateY(0)' },
    ],{duration:220,easing:'ease-out'})
    return ()=>animation?.cancel()
  },[count])
  return <span ref={node} className="worker-tick">{children}</span>
}
