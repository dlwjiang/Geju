import * as React from 'react'
import { post } from './bridge'

type Move = {
  source:HTMLElement; list:HTMLElement; id:number; start:number; x:number; y:number
  marker?:HTMLElement; index?:number; moving?:boolean; frame?:number
}

// A local pointer drag avoids exporting workspace IDs or terminal text as a
// native pasteboard drag if the user crosses a Ghostty surface.
function indicate(move:Move) {
  const {source,list,x,y}=move
  const rect=list.getBoundingClientRect()
  move.marker?.removeAttribute('data-drop')
  move.index=undefined
  if (x<rect.left || x>rect.right || y<rect.top || y>rect.bottom) return
  const from=Number(source.dataset.index)
  const rows=Array.from(list.querySelectorAll<HTMLElement>('[data-space]')).filter(row=>
    row!==source && row.dataset.pinned===source.dataset.pinned)
  if (!rows.length) return
  const before=rows.find(row=>{
    const r=row.getBoundingClientRect()
    return y<r.top+r.height/2
  })
  const marker=before || rows[rows.length-1]
  const at=Number(marker.dataset.index)
  const index=at+(before?0:1)-(from<at?1:0)
  if (index!==from) {
    move.marker=marker
    move.index=index
    marker.dataset.drop=before?'before':'after'
  }
  const speed=Math.max(0,24-(rect.bottom-y))-Math.max(0,24-(y-rect.top))
  if (speed && !move.frame) {
    move.frame=requestAnimationFrame(()=>{
      move.frame=undefined
      const previous=list.scrollTop
      list.scrollTop+=speed
      if (previous!==list.scrollTop) indicate(move)
    })
  }
}

export function useReorder(disabled:boolean):React.HTMLAttributes<HTMLDivElement> {
  const drag=React.useRef<Move|undefined>(undefined)
  const suppress=React.useRef(false)
  function finish() {
    const move=drag.current
    if (!move) return
    drag.current=undefined
    if (move.frame) cancelAnimationFrame(move.frame)
    move.marker?.removeAttribute('data-drop')
    move.source.classList.remove('moving')
    suppress.current=!!move.moving
  }
  React.useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if (e.key==='Escape') finish()}
    document.addEventListener('keydown',escape)
    window.addEventListener('blur',finish)
    return ()=>{document.removeEventListener('keydown',escape);window.removeEventListener('blur',finish);finish()}
  },[])
  return {
    onPointerDown(e) {
      suppress.current=false
      if (disabled || e.button!==0 || drag.current || !e.isPrimary) return
      const target=e.target as HTMLElement
      const source=target.closest<HTMLElement>('[data-space]')
      if (!source || target.closest('input,.tool,.resume')) return
      const owner=target.closest('button') ?? source
      owner.setPointerCapture(e.pointerId)
      drag.current={source,list:e.currentTarget,id:e.pointerId,start:e.clientY,x:e.clientX,y:e.clientY}
    },
    onPointerMove(e) {
      const move=drag.current
      if (!move || move.id!==e.pointerId) return
      if (!move.moving && Math.abs(e.clientY-move.start)<5) return
      move.moving=true
      move.source.classList.add('moving')
      move.x=e.clientX
      move.y=e.clientY
      indicate(move)
    },
    onPointerUp(e) {
      const move=drag.current
      if (!move || move.id!==e.pointerId) return
      if (move.moving && move.source.isConnected) {
        move.x=e.clientX
        move.y=e.clientY
        indicate(move)
        if (move.index!==undefined) post('reorder',{target:move.source.dataset.space,index:move.index})
      }
      finish()
    },
    onClickCapture(e) {
      if (suppress.current && e.detail) { e.preventDefault();e.stopPropagation();suppress.current=false }
    },
    onLostPointerCapture:finish,onPointerCancel:finish,
  }
}
