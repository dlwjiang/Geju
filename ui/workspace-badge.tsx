import * as React from 'react'
import { badgeDigits, badgeWidth } from './badge-digits'
import type { Signal } from './strips'

type Props = { count:number; signal?:Signal; summary:string }

function Numerals({count}:{count:number}) {
  const width=badgeWidth(count)
  return <svg width={width} height="15" aria-hidden="true" fill="currentColor" fillRule="evenodd">
    <g transform={`translate(${width/2} 3.25) scale(.85)`}>
      {badgeDigits(count).map((glyph,i)=><path key={i} {...glyph}/>)}
    </g>
  </svg>
}

// Keep the last count just long enough to roll out. Initial snapshots, rail
// filtering and ordinary status updates must not replay an arrival.
export const WorkspaceBadge=React.memo(function WorkspaceBadge({count,signal,summary}:Props) {
  const ref=React.useRef<HTMLSpanElement>(null)
  const [last,setLast]=React.useState({count,signal})
  const previous=last.count
  React.useLayoutEffect(()=>{
    if(count===previous && signal===last.signal) return
    const node=ref.current
    const settle=()=>setLast({count,signal})
    if(!node || count===previous || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      settle()
      return
    }
    const ease='cubic-bezier(.2,.72,.18,1)'
    const effects:Animation[]=[]
    if(!previous) {
      effects.push(node.animate([{opacity:0,transform:'scale(.8)'},{opacity:1,transform:'scale(1)'}],
        {duration:180,easing:ease}))
    } else if(!count) {
      effects.push(node.animate([{opacity:1},{opacity:0,transform:'scale(.86)'}],
        {duration:115,easing:'ease-in',fill:'forwards'}))
    } else {
      const direction=count>previous?1:-1
      const center={opacity:1,transform:'translateY(0)'}
      const offset=(sign:number)=>({opacity:0,transform:`translateY(${sign*33}%)`})
      effects.push(node.children[0].animate([offset(direction),center],{duration:170,easing:ease}))
      effects.push(node.children[1].animate([center,offset(-direction)],{duration:100,easing:'ease-out',fill:'forwards'}))
      if(badgeWidth(count)!==badgeWidth(previous)){
        effects.push(node.animate([{width:badgeWidth(previous)+'px'},{width:badgeWidth(count)+'px'}],{duration:165,easing:ease}))
      }
    }
    effects[0].onfinish=settle
    return ()=>{
      effects[0].onfinish=null
      for(const effect of effects) effect.cancel()
    }
  },[count,signal,last,previous])

  const visible=count||previous
  if(!visible) return null
  return <span ref={ref} className="badge signal" data-signal={count?signal:last.signal}
    style={{width:badgeWidth(visible)}} role="img" title={summary} aria-label={summary} aria-hidden={!count}>
    <Numerals count={visible}/>
    {!!count && !!previous && count!==previous && <Numerals count={previous}/>}
  </span>
})
