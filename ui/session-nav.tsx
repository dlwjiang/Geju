import * as React from 'react'
import { useShortcuts } from './shortcut-labels'
import type { Pane } from '../protocol/types.ts'
import { act } from './bridge'
import { resolveTurnState } from './turn-map'

const BLOCK_TAG_NAMES = [
  'ADDITIONAL_METADATA',
  'CONTEXT_SUMMARY',
  'system-reminder',
  'ide_opened_file',
  'ide_selection',
  'ENVIRONMENT_CONTEXT',
]

export function cleanPromptDisplay(raw: string): string {
  let text = raw
  const openMatch = /<USER_REQUEST>/i.exec(text)
  if (openMatch) {
    const afterOpen = text.slice(openMatch.index + openMatch[0].length)
    const closeMatches = [...afterOpen.matchAll(/<\/USER_REQUEST>/gi)]
    if (closeMatches.length > 0) {
      const lastClose = closeMatches[closeMatches.length - 1]
      text = afterOpen.slice(0, lastClose.index)
    } else {
      text = afterOpen
    }
  } else {
    text = text.replace(/<\/?USER_REQUEST>/gi, '')
  }
  for (const name of BLOCK_TAG_NAMES) {
    const closedRe = new RegExp(`<${name}>[\\s\\S]*?<\\/${name}>`, 'gi')
    text = text.replace(closedRe, '')
    const unclosedRe = new RegExp(`<${name}>[\\s\\S]*$`, 'i')
    text = text.replace(unclosedRe, '')
    const strayCloseRe = new RegExp(`<\\/${name}>`, 'gi')
    text = text.replace(strayCloseRe, '')
  }
  text = text.trim()
  return text || raw.trim()
}

function oneLinePrompt(text: string): string {
  return cleanPromptDisplay(text).replace(/\s+/g, ' ').trim()
}

function anchorPayload(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

export const CodexTurnPill = React.memo(function CodexTurnPill({ pane }: { pane: Pane }) {
  const {hint} = useShortcuts()
  const { turns, latest, current, navigatedAway } = resolveTurnState(pane)
  if (!turns.length || !current) return null
  return (
    <span className="codex-turn-group">
      {navigatedAway && (
        <button
          type="button"
          className="codex-live-btn"
          title="Jump back to live bottom"
          onClick={e => {
            e.stopPropagation()
            act('scrollBottom', pane)
          }}
        >
          ⤓
        </button>
      )}
      <button
        type="button"
        className={'codex-turn-pill' + (navigatedAway ? ' is-away' : '')}
        title={`Viewing turn #${current.i} of ${latest.i}${current.restored ? ' (saved)' : navigatedAway ? ' (scrolled back)' : ' (live)'} — ${hint('open searchable outline','turnOutline')}`}
        onClick={e => {
          e.stopPropagation()
          act('turnOutline', pane, anchorPayload(e.currentTarget))
        }}
      >
        <span>#{current.i}/{latest.i}</span>
        <span className="turn-caret" aria-hidden="true">▾</span>
      </button>
    </span>
  )
})

export const PromptStrip = React.memo(function PromptStrip({
  pane,
  active,
}: {
  pane: Pane
  active: boolean
}) {
  const stripRef = React.useRef<HTMLDivElement>(null)
  const {hint} = useShortcuts()
  const { turns, latest, current, currentPos, navigatedAway } = resolveTurnState(pane)
  if (!turns.length || !current) return null
  const canPrev = currentPos > 0
  const canNext = currentPos < turns.length - 1 || navigatedAway
  const preview = oneLinePrompt(current.p)

  const toggleGlassSheet = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation()
    const anchor = anchorPayload(stripRef.current ?? e.currentTarget)
    act('expandPrompt', pane, { ...anchor, turn: current.i })
  }

  return (
    <div
      ref={stripRef}
      className={'prompt-strip' + (active ? ' is-active' : '') + (navigatedAway ? ' is-away' : '')}
      role="region"
      aria-label="Session prompt navigation"
    >
      <button
        type="button"
        className="turn-pill"
        title={`Turn #${current.i} of ${latest.i} — ${hint('open searchable turn outline','turnOutline')}`}
        onClick={e => {
          e.stopPropagation()
          act('turnOutline', pane, anchorPayload(e.currentTarget))
        }}
      >
        <span>#{current.i}/{latest.i}</span>
        <span className="turn-caret" aria-hidden="true">▾</span>
      </button>

      <button
        type="button"
        className="prompt-jump"
        title={`${preview}\n${current.restored ? 'View saved prompt' : 'Click to expand full prompt'}`}
        onClick={toggleGlassSheet}
      >
        <span className="prompt-text truncate">{preview}</span>
      </button>

      <div className="strip-actions">
        {navigatedAway && (
          <button
            type="button"
            className="strip-live"
            title="Snap back to bottom of terminal"
            onClick={e => {
              e.stopPropagation()
              act('scrollBottom', pane)
            }}
          >
            ⤓ Live
          </button>
        )}
        <button
          type="button"
          className="strip-btn strip-step"
          disabled={!canPrev}
          aria-label="Previous turn"
          title={hint('Previous turn','prevTurn')}
          onClick={e => {
            e.stopPropagation()
            act('prevTurn', pane)
          }}
        >
          ‹
        </button>
        <button
          type="button"
          className="strip-btn strip-step"
          disabled={!canNext}
          aria-label="Next turn"
          title={hint(currentPos === turns.length - 1 ? 'Return to live' : 'Next turn','nextTurn')}
          onClick={e => {
            e.stopPropagation()
            act('nextTurn', pane)
          }}
        >
          ›
        </button>
        <button
          type="button"
          className="strip-btn strip-expand"
          aria-label="Expand full prompt"
          title="Expand / collapse full prompt"
          onClick={toggleGlassSheet}
        >
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 4.25L6 7.75L9.5 4.25" />
          </svg>
        </button>
      </div>
    </div>
  )
})

