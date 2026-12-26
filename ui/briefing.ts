import type { BriefingState, DesktopSnapshot, Space } from '../protocol/types.ts'

export type BriefReport = NonNullable<BriefingState['report']>

// A fleet view still briefs just one workspace. A stale selection must never
// fall through to the current workspace, even while rebuilding the board.
export function briefingTarget(s:Pick<DesktopSnapshot,'current'|'workspaces'|'briefing'>, scope:string) {
  const workspace=scope || s.current
  if (!s.briefing || s.briefing.workspace!==workspace) return
  const w=s.workspaces.find(space=>space.id===workspace)
  if (w) return {w,state:s.briefing}
}

// Only native source metadata can identify a pane. Report text and item
// references from Codex are never interpreted as commands or surface IDs.
export function briefingSources(w:Space, report:BriefReport) {
  const panes=new Map(w.panes.map(p=>[p.id,p]))
  return new Map(report.sources.map(source=>{
    const memory=source.surface==='' && source.incarnation===''
    const pane=panes.get(source.surface)
    const live=source.incarnation && pane?.incarnation===source.incarnation ? pane : undefined
    return [source.id,{title:source.title,pane:live,memory}]
  }))
}
