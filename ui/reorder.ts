import * as React from 'react'
import { post } from './bridge'
import { computeSlotTops, peerShift, resolveTargetSlot, rubberBand } from './layout'

type Item = {
  el:HTMLElement
  id:string
  origIndex:number
  top:number
  height:number
}

type Move = {
  source:HTMLElement
  sourceId:string
  list:HTMLElement
  owner:HTMLElement
  id:number
  startX:number
  startY:number
  startScroll:number
  x:number
  y:number
  moving:boolean
  settling:boolean
  items:Item[]
  from:number
  target:number
  step:number
  slotTops:number[]
  slotEl?:HTMLDivElement
  frame?:number
  settleTimer?:number
  fallbackTimer?:number
  pendingCommit?:{ target:string; index:number }
}

const DRAG_THRESHOLD = 4
const HORIZONTAL_CANCEL_MARGIN = 150
const SETTLE_MS = 185

export function useReorder(disabled:boolean, orderKey = ''):React.HTMLAttributes<HTMLDivElement> {
  const drag = React.useRef<Move|undefined>(undefined)
  const suppress = React.useRef(false)

  function clearStyles(move:Move) {
    if (move.frame) cancelAnimationFrame(move.frame)
    if (move.settleTimer) clearTimeout(move.settleTimer)
    if (move.fallbackTimer) clearTimeout(move.fallbackTimer)
    move.frame = undefined
    move.settleTimer = undefined
    move.fallbackTimer = undefined
    move.list.classList.remove('reordering')
    move.source.classList.remove('moving', 'settling')
    move.source.style.transform = ''
    move.source.style.transition = ''
    for (const item of move.items) {
      if (item.el === move.source) continue
      item.el.classList.remove('reorder-peer')
      item.el.style.transform = ''
      item.el.style.transition = ''
    }
    move.slotEl?.remove()
    move.slotEl = undefined
  }

  function flushPending() {
    const move = drag.current
    if (!move) return
    const commit = move.pendingCommit
    move.pendingCommit = undefined
    drag.current = undefined
    clearStyles(move)
    if (commit) post('reorder', commit)
  }

  function applyPeerTransforms(move:Move) {
    for (let i = 0; i < move.items.length; i++) {
      if (i === move.from) continue
      const shift = peerShift(i, move.from, move.target, move.step)
      move.items[i].el.style.transform = shift ? `translate3d(0px, ${shift}px, 0px)` : ''
    }
    if (move.slotEl) {
      move.slotEl.style.transform = `translate3d(0px, ${move.slotTops[move.target]}px, 0px)`
    }
  }

  function beginDrag(move:Move) {
    const listRect = move.list.getBoundingClientRect()
    const rows = Array.from(move.list.querySelectorAll<HTMLElement>('[data-space]')).filter(
      row => row.dataset.pinned === move.source.dataset.pinned
    )
    const items:Item[] = rows.map(el => {
      const r = el.getBoundingClientRect()
      return {
        el,
        id: el.dataset.space || '',
        origIndex: Number(el.dataset.index),
        top: r.top - listRect.top + move.list.scrollTop,
        height: r.height,
      }
    })
    const from = items.findIndex(item => item.el === move.source)
    if (from < 0 || items.length < 2) return false

    const gap = items.length >= 2
      ? Math.max(0, Math.min(32, Math.round(items[1].top - (items[0].top + items[0].height))))
      : 8
    const src = items[from]

    move.moving = true
    move.items = items
    move.from = from
    move.target = from
    move.step = src.height + gap
    move.slotTops = computeSlotTops(items, from)

    move.list.classList.add('reordering')
    move.source.classList.add('moving')
    const detachedRect = move.source.getBoundingClientRect()

    // Create the recessed landing slot beneath the lifted card.
    const slot = document.createElement('div')
    slot.className = 'workspace-slot'
    slot.style.left = `${detachedRect.left - listRect.left + move.list.scrollLeft}px`
    slot.style.width = `${detachedRect.width}px`
    slot.style.height = `${src.height}px`
    slot.style.transform = `translate3d(0px, ${move.slotTops[from]}px, 0px)`
    move.list.appendChild(slot)
    move.slotEl = slot

    for (let i = 0; i < items.length; i++) {
      if (i !== from) items[i].el.classList.add('reorder-peer')
    }
    // Fade the landing recess in on the next frame so it feels silky, not abrupt.
    requestAnimationFrame(() => { if (drag.current === move && move.slotEl) move.slotEl.classList.add('visible') })
    return true
  }

  function updateDrag(move:Move) {
    if (!move.moving || move.settling) return
    const listRect = move.list.getBoundingClientRect()
    const rawDy = (move.y - move.startY) + (move.list.scrollTop - move.startScroll)
    const minDy = move.slotTops[0] - move.items[move.from].top
    const maxDy = move.slotTops[move.slotTops.length - 1] - move.items[move.from].top
    const dy = rubberBand(rawDy, minDy, maxDy)
    const dx = Math.max(-10, Math.min(10, (move.x - move.startX) * 0.16))

    move.source.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0px) scale(1.022)`

    const outOfCorridor = move.x < listRect.left - HORIZONTAL_CANCEL_MARGIN ||
      move.x > listRect.right + HORIZONTAL_CANCEL_MARGIN
    const nextTarget = outOfCorridor
      ? move.from
      : resolveTargetSlot(move.slotTops, move.items[move.from].top + rawDy)

    if (nextTarget !== move.target) {
      move.target = nextTarget
      applyPeerTransforms(move)
    }

    // Smooth edge auto-scroll when dragging near the top or bottom of the sidebar.
    const edge = 44
    const down = Math.max(0, edge - (listRect.bottom - move.y))
    const up = Math.max(0, edge - (move.y - listRect.top))
    const speed = Math.round(((down - up) / edge) * 10)
    if (speed && !move.frame) {
      move.frame = requestAnimationFrame(() => {
        move.frame = undefined
        if (drag.current !== move || move.settling) return
        const prev = move.list.scrollTop
        move.list.scrollTop += speed
        if (move.list.scrollTop !== prev) updateDrag(move)
      })
    }
  }

  function settle(cancel:boolean) {
    const move = drag.current
    if (!move) return
    if (move.settling) return
    if (!move.moving) {
      drag.current = undefined
      return
    }
    if (move.frame) { cancelAnimationFrame(move.frame); move.frame = undefined }
    move.settling = true
    suppress.current = true

    const finalTarget = cancel ? move.from : move.target
    if (finalTarget !== move.target) {
      move.target = finalTarget
      applyPeerTransforms(move)
    }
    const settleDy = move.slotTops[finalTarget] - move.items[move.from].top
    const changed = !cancel && finalTarget !== move.from && move.source.isConnected
    const commit = changed ? { target: move.sourceId, index: move.items[finalTarget].origIndex } : undefined
    move.pendingCommit = commit

    // Smoothly glide the lifted card into its exact landing slot.
    move.source.classList.add('settling')
    move.source.classList.remove('moving')
    move.source.style.transform = `translate3d(0px, ${settleDy.toFixed(2)}px, 0px) scale(1)`
    move.slotEl?.classList.remove('visible')
    move.list.classList.remove('reordering')

    move.settleTimer = window.setTimeout(() => {
      if (drag.current !== move) return
      move.settleTimer = undefined
      if (!commit) {
        drag.current = undefined
        clearStyles(move)
        return
      }
      // Freeze transitions while committing so the React DOM reorder clears
      // transforms on the exact paint frame with zero flicker or jump.
      move.source.style.transition = 'none'
      for (const item of move.items) {
        if (item.el !== move.source) item.el.style.transition = 'none'
      }
      move.pendingCommit = undefined
      post('reorder', commit)
      move.fallbackTimer = window.setTimeout(() => {
        if (drag.current !== move) return
        drag.current = undefined
        clearStyles(move)
      }, 450)
    }, SETTLE_MS)
  }

  // When React commits the reordered workspace array, synchronously clear all
  // settled inline transforms before paint so the handoff is invisible.
  React.useLayoutEffect(() => {
    const move = drag.current
    if (move && move.settling && !move.pendingCommit) {
      drag.current = undefined
      clearStyles(move)
    }
  }, [orderKey])

  React.useEffect(() => {
    const escape = (e:KeyboardEvent) => { if (e.key === 'Escape') settle(true) }
    const blur = () => settle(true)
    document.addEventListener('keydown', escape)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', escape)
      window.removeEventListener('blur', blur)
      flushPending()
    }
  }, [])

  return {
    onPointerDown(e) {
      suppress.current = false
      if (disabled || e.button !== 0 || !e.isPrimary) return
      if (drag.current) {
        if (drag.current.settling) flushPending()
        else return
      }
      const target = e.target as HTMLElement
      const source = target.closest<HTMLElement>('[data-space]')
      if (!source || target.closest('input,.tool,.resume,.project-index')) return
      const owner = target.closest('button') ?? source
      owner.setPointerCapture(e.pointerId)
      drag.current = {
        source,
        sourceId: source.dataset.space || '',
        list: e.currentTarget,
        owner,
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startScroll: e.currentTarget.scrollTop,
        x: e.clientX,
        y: e.clientY,
        moving: false,
        settling: false,
        items: [],
        from: 0,
        target: 0,
        step: 0,
        slotTops: [],
      }
    },
    onPointerMove(e) {
      const move = drag.current
      if (!move || move.id !== e.pointerId || move.settling) return
      move.x = e.clientX
      move.y = e.clientY
      if (!move.moving) {
        if (Math.hypot(e.clientX - move.startX, e.clientY - move.startY) < DRAG_THRESHOLD) return
        if (!beginDrag(move)) {
          drag.current = undefined
          return
        }
      }
      updateDrag(move)
    },
    onPointerUp(e) {
      const move = drag.current
      if (!move || move.id !== e.pointerId || move.settling) return
      move.x = e.clientX
      move.y = e.clientY
      if (move.moving) updateDrag(move)
      settle(false)
    },
    onClickCapture(e) {
      if (suppress.current && e.detail) {
        e.preventDefault()
        e.stopPropagation()
        suppress.current = false
      }
    },
    onLostPointerCapture() {
      const move = drag.current
      if (move && !move.settling) settle(false)
    },
    onPointerCancel() {
      settle(true)
    },
  }
}
