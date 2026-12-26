import * as React from 'react'
import type { Pane } from '../protocol/types.ts'
import { paneLabel, quietActivity, unreadSignal } from './strips'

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
