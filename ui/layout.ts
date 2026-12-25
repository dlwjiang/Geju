import type { Tree } from '../protocol/types.ts'

export const gap = 8
export const sidebar = { min:202, max:520, initial:448 }
export type Axis = 'x'|'y'
type Size = Record<Axis,number>
export type Track = { min:number; end:number }

// Each split owns its two tracks. Compute a minimum once per subtree so
// moving a divider cannot collapse a nested pane or force the UI into tabs.
export function sizeTree(tree:Tree) {
  const tracks = new Map<string,Track>()
  function size(node:Tree):Size {
    if ('tabs' in node) return {x:146,y:106}
    const [a,b] = node.children.map(size)
    const axis = node.axis
    const min = a[axis], end = b[axis]
    tracks.set(node.key,{min,end})
    // Keep each child's share within the persisted 10–90% ratio limits.
    const span = Math.ceil(Math.max(min+end+gap,(Math.max(min,end)+gap/2)/.9))
    return axis==='x'?{x:span,y:Math.max(a.y,b.y)}:{x:Math.max(a.x,b.x),y:span}
  }
  return {tracks,minimum:size(tree)}
}

export function limits(track:Track|undefined, extent:number) {
  if (!track) return sidebar
  return {min:Math.max(.1,(track.min+gap/2)/extent),max:Math.min(.9,1-(track.end+gap/2)/extent)}
}

export function clamp(value:number, range:{min:number;max:number}) {
  return Math.min(range.max,Math.max(range.min,value))
}
