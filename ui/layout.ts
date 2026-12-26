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
