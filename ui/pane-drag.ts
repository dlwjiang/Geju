import * as React from 'react'
import type { Pane, Tree } from '../protocol/types.ts'
import { act, post } from './bridge'
import { paneZone, sizeTree } from './layout'

type Drop = {destination:string; zone:NonNullable<ReturnType<typeof paneZone>>|'tabs'; index?:number; blocked?:boolean}
interface Drag {
  handle:HTMLElement; pane:Pane; canvas:HTMLElement; tree:Tree; whole:boolean; pointer:number
  sourceHasAgent:boolean; sourceSingleTab:boolean
  startX:number; startY:number; viewW:number; viewH:number; moving:boolean; preview?:Drop; marker?:HTMLElement; scroll?:number
  source:HTMLElement
}

// The pointer remains captured by the tab even while crossing native views.
// Hit-test the real WebKit layout beneath those views. No OS pasteboard
// payload is created, so a missed drop cannot paste text into a terminal.
function destination(d:Drag,x:number,y:number,scroll:boolean):Drop|undefined {
  const leaf=document.elementFromPoint(x,y)?.closest<HTMLElement>('.leaf')
  if (!leaf || !d.canvas.contains(leaf)) return
  const terminal=leaf.querySelector<HTMLElement>('[data-pane]')!
  const id=terminal.dataset.pane!
  const r=terminal.getBoundingClientRect()
  const same=leaf.contains(d.handle)
  if (same && (d.whole || leaf.querySelectorAll('.tab').length===1)) return
  const noTabStack=d.sourceHasAgent || leaf.hasAttribute('data-agent-group')
  if (y>=r.top) {
    const zone=paneZone((x-r.left)/r.width,(y-r.top)/r.height)
    if (!zone || (same && zone==='center')) return
    if (zone==='center') {
      if (noTabStack && !d.whole && !d.sourceSingleTab) return
      return {destination:id,zone}
    }
    if (d.preview?.destination===id && d.preview.zone===zone) return d.preview
    const {minimum}=sizeTree(d.tree,{source:d.pane.id,destination:id,whole:d.whole,
      axis:zone==='left' || zone==='right'?'x':'y'})
    return {destination:id,zone,blocked:minimum.x>d.canvas.clientWidth || minimum.y>d.canvas.clientHeight}
  }
  if (noTabStack) return
  const list=leaf.querySelector<HTMLElement>('.tabs')!
  const items=Array.from(list.querySelectorAll<HTMLElement>('.tab'))
  if (scroll && list.scrollWidth>list.clientWidth) {
    const bounds=list.getBoundingClientRect()
    const speed=x<bounds.left+18?-8:x>bounds.right-18?8:0
    if (speed) d.scroll=requestAnimationFrame(()=>{
      d.scroll=undefined
      const before=list.scrollLeft
      list.scrollLeft+=speed
      if (before!==list.scrollLeft) preview(d,x,y)
    })
  }
  const before=items.findIndex(item=>{
    const box=item.getBoundingClientRect()
    return x<box.left+box.width/2
  })
  const index=before<0?items.length:before
  if (same) {
    const from=items.findIndex(item=>item.contains(d.handle))
    if (index===from || index===from+1) return
  }
  if (scroll) {
    const marker=items[index] ?? items[items.length-1]
    if (d.marker!==marker) d.marker?.removeAttribute('data-insert')
    d.marker=marker
    const side=before<0?'after':'before'
    if (marker.dataset.insert!==side) marker.dataset.insert=side
  }
  return {destination:id,zone:'tabs',index}
}

function preview(d:Drag,x:number,y:number) {
  if (d.scroll) cancelAnimationFrame(d.scroll)
  const next=destination(d,x,y,true)
  if (d.preview?.destination===next?.destination && d.preview?.zone===next?.zone && d.preview?.index===next?.index) return
  if (next?.zone!=='tabs') {
    d.marker?.removeAttribute('data-insert')
    d.marker=undefined
  }
  d.preview=next
  post('previewPaneDrop',next)
}

export function usePaneDrag(enabled:boolean,layout:string,panes:Map<string,Pane>,tree:Tree):React.HTMLAttributes<HTMLDivElement> {
  const current=React.useRef<Drag|undefined>(undefined)
  const suppress=React.useRef(false)
  function finish(drop?:Drop) {
    const d=current.current
    if (!d) return
    current.current=undefined
    if (d.scroll) cancelAnimationFrame(d.scroll)
    d.marker?.removeAttribute('data-insert')
    d.source.removeAttribute('data-drag-source')
    d.canvas.classList.remove('moving-pane')
    suppress.current=d.moving
    if (d.moving) post(drop?'dropPane':'cancelPaneDrag',drop)
  }
  React.useLayoutEffect(()=>{
    if (!enabled) return
    const cancel=()=>finish()
    const resize=()=>{
      const d=current.current
      if (d && (window.innerWidth!==d.viewW || window.innerHeight!==d.viewH)) finish()
    }
    const escape=(e:KeyboardEvent)=>{
      if (current.current?.moving && e.key==='Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
    }
    window.addEventListener('keydown',escape,true)
    window.addEventListener('blur',cancel)
    window.addEventListener('resize',resize)
    return ()=>{
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('blur',cancel)
      window.removeEventListener('resize',resize)
      cancel()
    }
  },[layout,enabled])
  if (!enabled) return {}
  return {
    onPointerDown(e) {
      suppress.current=false
      if (current.current || e.button!==0 || !e.isPrimary) return
      const handle=(e.target as Element).closest<HTMLElement>('[data-move]')
      const pane=handle && panes.get(handle.dataset.move!)
      if (!handle || !pane) return
      const whole=handle.hasAttribute('data-stack')
      if (whole && !('children' in tree)) return
      handle.setPointerCapture(e.pointerId)
      const sourceLeaf=handle.closest<HTMLElement>('.leaf')!
      const sourceSingleTab=sourceLeaf.querySelectorAll('.tab').length===1
      const sourceHasAgent=whole ? sourceLeaf.hasAttribute('data-agent-group') : pane.agent!=='shell'
      const source=whole ? handle.closest<HTMLElement>('.tab-row')! : handle
      current.current={handle,source,pane,canvas:e.currentTarget,tree,whole,
        sourceHasAgent,sourceSingleTab,
        pointer:e.pointerId,startX:e.clientX,startY:e.clientY,
        viewW:window.innerWidth,viewH:window.innerHeight,moving:false}
    },
    onPointerMove(e) {
      const d=current.current
      if (!d || e.pointerId!==d.pointer) return
      if (!d.moving) {
        if (Math.hypot(e.clientX-d.startX,e.clientY-d.startY)<3) return
        d.moving=true
        d.source.dataset.dragSource=''
        d.canvas.classList.add('moving-pane')
        act('beginPaneDrag',d.pane,{whole:d.whole,fromLayout:layout})
      }
      preview(d,e.clientX,e.clientY)
    },
    onPointerUp(e) {
      const d=current.current
      if (d && e.pointerId===d.pointer) finish(d.moving?destination(d,e.clientX,e.clientY,false):undefined)
    },
    onPointerCancel(e) { if (current.current?.pointer===e.pointerId) finish() },
    onLostPointerCapture(e) { if (current.current?.pointer===e.pointerId) finish() },
    onClickCapture(e) {
      if (suppress.current && e.detail) { e.preventDefault();e.stopPropagation();suppress.current=false }
    },
    onDoubleClickCapture(e) {
      if (suppress.current && e.detail) { e.preventDefault();e.stopPropagation() }
    },
  }
}
