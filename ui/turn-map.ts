import type { Pane } from '../protocol/types.ts'

// A resumed prompt may still be readable even if its terminal rows are gone.
// Prefer a specific selection over inferring a turn from the scrollbar.
export function resolveTurnState(pane: Pick<Pane, 'turns' | 'focusedTurn' | 'viewport'>) {
  const turns = pane.turns ?? []
  const latest = turns[turns.length - 1]
  const view = pane.viewport
  const scrolled = !!view && view.offset + view.length < view.total
  const selected = pane.focusedTurn === undefined ? undefined : turns.find(t => t.i === pane.focusedTurn)
  const current = selected ?? (scrolled ? turns.find(t => t.row !== undefined) : undefined) ?? latest
  const currentPos = turns.indexOf(current)
  const navigatedAway = scrolled || current !== latest
  return { turns, latest, current, currentPos, navigatedAway }
}
