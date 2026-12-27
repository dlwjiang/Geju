import type { Tree } from '../protocol/types.ts'

export const gap = 2
export const sidebar = { min:202, max:520, initial:448 }
export type Axis = 'x'|'y'
type Size = Record<Axis,number>
export type Track = { min:number; end:number }

// Each split owns its two tracks. Compute a minimum once per subtree so
// moving a divider cannot collapse a nested pane or force the UI into tabs.
type EdgeMove = {source:string; destination:string; whole:boolean; axis:Axis}
export function sizeTree(tree:Tree,edge?:EdgeMove) {
  const tracks = new Map<string,Track>()
  const leaf = {x:146,y:106}
  function join(axis:Axis,a:Size,b:Size,key?:string):Size {
    const min = a[axis], end = b[axis]
    if (key) tracks.set(key,{min,end})
    // Keep each child's share within the persisted 10–90% ratio limits.
    const span = Math.ceil(Math.max(min+end+gap,(Math.max(min,end)+gap/2)/.9))
    return axis==='x'?{x:span,y:Math.max(a.y,b.y)}:{x:Math.max(a.x,b.x),y:span}
  }
  // For an edge preview, account for both the space released by the
  // source and the space needed at the destination. A successful drop
  // should never hide all the splits by triggering compact mode.
  function size(node:Tree):Size|undefined {
    if ('tabs' in node) {
      if (!edge) return leaf
      if ((edge.whole || node.tabs.length===1) && node.tabs.includes(edge.source)) return
      if (node.tabs[node.tab]===edge.destination) return join(edge.axis,leaf,leaf)
      return leaf
    }
    const a=size(node.children[0]), b=size(node.children[1])
    return a && b ? join(node.axis,a,b,node.key) : a ?? b
  }
  return {tracks,minimum:size(tree) ?? leaf}
}

export function limits(track:Track|undefined, extent:number) {
  if (!track) return sidebar
  return {min:Math.max(.1,(track.min+gap/2)/extent),max:Math.min(.9,1-(track.end+gap/2)/extent)}
}

export function clamp(value:number, range:{min:number;max:number}) {
  return Math.min(range.max,Math.max(range.min,value))
}

// Use proportions so a narrow pane still has a center target. At a corner
// prefer the nearest edge, measured as a share of the corresponding axis.
export function paneZone(x:number,y:number) {
  if (x<0 || y<0 || x>1 || y>1 || !Number.isFinite(x+y)) return null
  const horizontal=Math.min(x,1-x), vertical=Math.min(y,1-y)
  if (Math.min(horizontal,vertical)>=.25) return 'center'
  if (horizontal<=vertical) return x<.5?'left':'right'
  return y<.5?'top':'bottom'
}

export interface SlotBox { top:number; height:number }

// Compute the exact scroll-space Y coordinate where a dragged card (at `from`)
// lands for every candidate target slot 0..items.length-1 across variable heights.
export function computeSlotTops(items:readonly SlotBox[], from:number):number[] {
  const srcH = items[from].height
  return items.map((item, k) => k > from ? item.top + item.height - srcH : item.top)
}

// Monotonic, hysteresis-free target slot resolution against original slot geometry.
export function resolveTargetSlot(slotTops:readonly number[], dragTop:number):number {
  let target = 0
  for (let k = 0; k < slotTops.length - 1; k++) {
    if (dragTop >= (slotTops[k] + slotTops[k + 1]) / 2) target = k + 1
    else break
  }
  return target
}

export function peerShift(index:number, from:number, target:number, step:number):number {
  if (target > from && index > from && index <= target) return -step
  if (target < from && index >= target && index < from) return step
  return 0
}

export function rubberBand(value:number, min:number, max:number, limit = 26, factor = 0.22):number {
  if (value < min) return min - Math.min(limit, (min - value) * factor)
  if (value > max) return max + Math.min(limit, (value - max) * factor)
  return value
}
