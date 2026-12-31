import type {DesktopSnapshot,Pane,Review} from '../protocol/types.ts'

export interface PanePatch {
  generation:string; epoch:string; seq:string; layout:string; base:string
  publication:string; panes:Pane[]; reviews:Review[]
}

// Swift sends decimal UInt64 strings. Reject bad wire values before BigInt
// can throw and make the host disable patches for the rest of this document.
function isCounter(value:unknown):value is string {
  return typeof value==='string' && /^(?:0|[1-9]\d{0,19})$/.test(value) &&
    (value.length<20 || value<='18446744073709551615')
}

// Reject a truncated row before React can replace a working terminal view.
// The strips and cockpit read these fields on the very first render.
function canRender(p:Pane):boolean {
  return !!p && typeof p.id==='string' && isCounter(p.incarnation) &&
    typeof p.title==='string' && typeof p.cwd==='string' && typeof p.agent==='string' &&
    typeof p.status==='string' && typeof p.alias==='string' && typeof p.branch==='string' &&
    Array.isArray(p.questions) && p.questions.every(q=>typeof q==='string') &&
    Array.isArray(p.ports) && p.ports.every(Number.isInteger) &&
    (p.inbox===undefined || (!!p.inbox && Number.isInteger(p.inbox.count) && p.inbox.count>0 && p.inbox.count<=24 &&
      typeof p.inbox.latest==='string' && typeof p.inbox.sender==='string' &&
      typeof p.inbox.connected==='boolean' && typeof p.inbox.checking==='boolean')) &&
    [p.model,p.terminalTitle,p.sessionTitle,p.latestSummary,p.latestBrief,p.label,p.notice,p.conversation]
      .every(x=>x===undefined || typeof x==='string') &&
    (p.viewport===undefined || (!!p.viewport && isCounter(p.viewport.revision) &&
      Number.isSafeInteger(p.viewport.total) && Number.isSafeInteger(p.viewport.length) &&
      Number.isSafeInteger(p.viewport.offset) && p.viewport.length>0 && p.viewport.offset>=0 &&
      p.viewport.offset+p.viewport.length<=p.viewport.total)) &&
    (p.turns===undefined || (Array.isArray(p.turns) && p.turns.every(t=>
      !!t && typeof t.i==='number' && typeof t.p==='string' && typeof t.at==='number' &&
      (t.restored===undefined || (typeof t.restored==='boolean' && !(t.restored && t.run))) &&
      (t.row===undefined || (!!p.viewport && Number.isInteger(t.row) && t.row>=0 && t.row<p.viewport.total)) &&
      typeof t.tools==='number' && typeof t.run==='boolean'))) &&
    (p.focusedTurn===undefined || typeof p.focusedTurn==='number')
}

// A pane patch replaces complete rows on one exact document and layout.
// Reject the entire packet on a topology change. The host will resend in full.
export function applyPanePatch(prev:DesktopSnapshot|undefined, patch:PanePatch):DesktopSnapshot|undefined {
  if (!prev || !patch || prev.generation!==patch.generation || prev.epoch!==patch.epoch ||
      prev.layout!==patch.layout || prev.publication!==patch.base || prev.mode!=='terminal' ||
      !isCounter(patch.base) || !isCounter(patch.publication) || !isCounter(prev.seq) || !isCounter(patch.seq) ||
      !Array.isArray(patch.panes) || !Array.isArray(patch.reviews) ||
      !patch.reviews.every(r=>r && typeof r.target==='string' && typeof r.review==='string' &&
        typeof r.title==='string' && typeof r.digest==='string' && isCounter(r.incarnation) && isCounter(r.revision)) ||
      BigInt(patch.publication)!==BigInt(patch.base)+1n || BigInt(patch.seq)<BigInt(prev.seq)) return
  const replacements=new Map<string,Pane>()
  for(const p of patch.panes) {
    if(!canRender(p) || replacements.has(p.id))return
    replacements.set(p.id,p)
  }
  const workspaces=prev.workspaces.map(w=>{
    if(!w.panes.some(p=>replacements.has(p.id)))return w
    const panes=w.panes.map(old=>{
      const next=replacements.get(old.id)
      if(!next || !isCounter(old.incarnation) || BigInt(next.incarnation)<BigInt(old.incarnation))return old
      replacements.delete(old.id)
      return next
    })
    return {...w,panes}
  })
  if(replacements.size)return
  return {...prev,workspaces,seq:patch.seq,publication:patch.publication,reviews:patch.reviews}
}
