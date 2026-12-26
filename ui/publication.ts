import type {DesktopSnapshot,Pane,Review} from '../protocol/types.ts'

export interface PanePatch {
  generation:string; epoch:string; seq:string; layout:string; base:string
  publication:string; panes:Pane[]; reviews:Review[]
}

// A pane patch replaces complete rows on one exact document and layout.
// Reject the entire packet on a topology change. The host will resend in full.
export function applyPanePatch(prev:DesktopSnapshot|undefined, patch:PanePatch):DesktopSnapshot|undefined {
  if (!prev || prev.generation!==patch.generation || prev.epoch!==patch.epoch ||
      prev.layout!==patch.layout || prev.publication!==patch.base || prev.mode!=='terminal' ||
      BigInt(patch.publication)!==BigInt(patch.base)+1n || BigInt(patch.seq)<BigInt(prev.seq)) return
  const replacements=new Map(patch.panes.map(p=>[p.id,p]))
  if(replacements.size!==patch.panes.length)return
  const workspaces=prev.workspaces.map(w=>{
    if(!w.panes.some(p=>replacements.has(p.id)))return w
    const panes=w.panes.map(old=>{
      const next=replacements.get(old.id)
      if(!next || BigInt(next.incarnation)<BigInt(old.incarnation))return old
      replacements.delete(old.id)
      return next
    })
    return {...w,panes}
  })
  if(replacements.size)return
  return {...prev,workspaces,seq:patch.seq,publication:patch.publication,reviews:patch.reviews}
}
