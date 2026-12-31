import * as React from 'react'
import type { AttentionReason, Strip, Vendor } from '../protocol/types.ts'

export type SpriteProvider = 'gemini' | 'openai' | 'claude' | 'shell'
export type SpriteState = 'ready' | 'running' | 'approve' | 'done'

export function resolveSpriteProvider(agent: Vendor, model?: string): SpriteProvider {
  const m = (model ?? '').toLowerCase()
  if (m.includes('carbon') || m.includes('argon') || m.includes('neon') || m.includes('hydrogen') || m.includes('helium') || m.includes('gemini')) {
    return 'gemini'
  }
  if (m.includes('astra') || m.includes('sol') || m.includes('gpt') || m.includes('codex') || m.includes('o3') || m.includes('o4')) {
    return 'openai'
  }
  if (m.includes('opus') || m.includes('sonnet') || m.includes('haiku') || m.includes('claude')) {
    return 'claude'
  }
  if (agent === 'agy' || agent === 'gemini') return 'gemini'
  if (agent === 'codex') return 'openai'
  if (agent === 'claude') return 'claude'
  return 'shell'
}

export function resolveSpriteState(status: Strip, stale?: boolean, reason?: AttentionReason): SpriteState {
  if (status === 'approve') return 'approve'
  if (stale) return 'ready'
  if (status === 'running' || status === 'swarm' || status === 'serving') return 'running'
  if (status === 'done' && (reason === undefined || reason === 'result')) return 'done'
  return 'ready'
}

// Glyph Lab's Mascots use a 64-unit drawing with heavier features at 14–16 px.
// Keep provider ink independent of the surrounding tab's status and beacon.
const ink: Record<SpriteProvider, string> = {
  openai: '#65e2bb',
  claude: '#ff9169',
  gemini: '#79aaff',
  shell: 'var(--port, #d074ff)',
}
const face = 'color-mix(in srgb, currentColor 10%, #08090d)'

function Eyes({ x, y, width, height = 10, fill = face }: {
  x: number; y: number; width: number; height?: number; fill?: string
}) {
  return <g className="mascot-eyes" fill={fill}>
    <rect x={x - width/2} y={y - height/2} width={width} height={height} rx={width/2}/>
    <rect x={64 - x - width/2} y={y - height/2} width={width} height={height} rx={width/2}/>
  </g>
}

// The two wings hinge at the edges of the center panel. Overlap the fills
// so the fold never exposes a hairline at sidebar size.
function Wings() {
  const wing = <path className="mascot-wing"
    d="M27 6 21 17Q20 21 16 23L5 29Q-2 33 5 38L15 44Q19 45 20 48L27 59 31 44V20Z"/>
  return <>
    <path d="M27 6Q31.5 -1 36 6L40 32 36 59Q31.5 66 27 59L23 32Z"/>
    {wing}
    <g transform="translate(63 0) scale(-1 1)">{wing}</g>
  </>
}

function Claw() {
  return <g className="mascot-claw">
    <path d="M4 30H13V39H6Z"/>
    <path className="mascot-pincer" d="M4 33C-1 29 0 16 5 12L10 20 13 34Z"/>
    <path className="mascot-pincer inner" d="M10 20 16 12Q23 28 13 34H7Z"/>
  </g>
}

function Terminal({ small, running }: { small: boolean; running: boolean }) {
  const prompt = <path d="M18 22 27 30 18 38" fill="none" stroke="currentColor"
    strokeWidth={small ? 5.3 : 4.3} strokeLinecap="round" strokeLinejoin="round"/>
  const cursor = <rect x="32" y="35" width="14" height="4.8" rx="2"/>
  return <>
    <rect x="12" y="48" width="10" height="10" rx="3"/>
    <rect x="42" y="48" width="10" height="10" rx="3"/>
    <g className="mascot-case">
      <rect x="3" y="8" width="58" height="44" rx="8"/>
      <rect x="9" y="15" width="46" height="30" rx="4" fill={face}/>
      {running ?
        <svg x="9" y="15" width="46" height="30" viewBox="9 15 46 30" overflow="hidden" style={{ color:'inherit' }}>
          <g className="mascot-lines">
            <g className="mascot-prompt">{prompt}</g>
            <g className="mascot-code">
              <rect x="29" y="25.5" width="5" height="10" rx="1.4"/>
              <rect x="36.5" y="25.5" width="5" height="10" rx="1.4"/>
              <rect x="44" y="25.5" width="5" height="10" rx="1.4"/>
            </g>
            <g className="mascot-cursor">{cursor}</g>
            <g transform="translate(0 30)">{prompt}{cursor}</g>
          </g>
        </svg> : <>{prompt}{cursor}</>}
    </g>
  </>
}

function Mascot({ provider, size, running }: { provider: SpriteProvider; size: number; running: boolean }) {
  const small = size <= 16
  switch (provider) {
    case 'openai': // Pico
      return <>
        <g className="mascot-antenna">
          <rect x="29" y="9" width="6" height="10"/>
          <circle cx="32" cy="9" r={small ? 5.8 : 4.8}/>
        </g>
        <rect x="7" y="15" width="50" height="39" rx={small ? 10 : 14}/>
        <rect className="mascot-ear" x="1" y="27" width="7" height="17" rx="3"/>
        <rect className="mascot-ear right" x="56" y="27" width="7" height="17" rx="3"/>
        <rect x="13" y="23" width="38" height="23" rx={small ? 5 : 10} fill={face}/>
        {running ? <g className="mascot-meter">
          <rect x="18.7" y="29.5" width="6.6" height="10" rx="3.3"/>
          <rect x="28.7" y="26" width="6.6" height="17" rx="3.3"/>
          <rect x="38.7" y="31.5" width="6.6" height="6" rx="3.3"/>
        </g> : <Eyes x={24} y={34.5} width={small ? 6.8 : 5.4} height={11} fill="currentColor"/>}
        {size > 12 && <>
          <rect x="16" y="51" width="9" height="7" rx="2"/>
          <rect x="39" y="51" width="9" height="7" rx="2"/>
        </>}
      </>
    case 'claude': { // Crab
      const claw = running ? <Claw/> : <path d="M4 33C-1 29 0 16 5 12L10 20 16 12Q23 28 13 34L13 39H6Z"/>
      return <g className="mascot-crab">
        {claw}
        <g className="mascot-right-claw" transform="translate(64 0) scale(-1 1)">{claw}</g>
        {small ? <>
          <rect x="12" y="45" width="11" height="12" rx="3"/>
          <rect x="41" y="45" width="11" height="12" rx="3"/>
        </> : <path d="M15 44 9 52Q7 57 11 58H15L22 48 22 56Q26 60 29 56V46H35V56Q38 60 42 56V48L49 58H53Q57 57 55 52L49 44Z"/>}
        <rect x="10" y="19" width="44" height="31" rx={small ? 7 : 10}/>
        <Eyes x={23} y={33} width={small ? 6 : 5}/>
      </g>
    }
    case 'gemini': // Wisp
      return <>
        <g className="mascot-wisp">
          {running ? <Wings/> : <path d="M27 6Q31 -1 35 6L42 18Q43 21 47 23L58 29Q65 33 58 38L46 44Q43 45 41 49L35 59Q31 66 27 59L20 48Q19 45 15 44L5 38Q-2 33 5 29L16 23Q20 21 21 17Z"/>}
          <Eyes x={24} y={33} width={small ? 6.5 : 5.2}/>
        </g>
        {!small && !running &&
          <path d="M53 2Q55 10 62 11Q55 13 53 20Q51 13 44 11Q51 9 53 2Z"/>
        }
      </>
    case 'shell': // Byte
      return <Terminal small={small} running={running}/>
  }
}

function Badge({ state, small }: { state: 'approve' | 'done'; small: boolean }) {
  const input = state === 'approve'
  return <g transform={small ? 'translate(47 47) scale(1.3)' : 'translate(51 51)'}>
    <g className="mascot-badge" fill="#151619" stroke="#151619" strokeLinecap="round" strokeLinejoin="round">
      <circle r="12" fill={input ? '#f8b855' : '#a2ed90'} stroke="none"/>
      {input ? <>
        <path d="M0 -7V1" strokeWidth="4"/>
        <circle cy="7" r="1.9" stroke="none"/>
      </> : <path d="M-6 0 -2 4 6 -5" fill="none" strokeWidth="3.4"/>}
    </g>
  </g>
}

// One visibility listener for all mascots. CSS handles motion preferences and
// animation frames without triggering React updates in every pane and strip.
if (typeof document !== 'undefined') {
  const syncVisibility = () => document.documentElement.toggleAttribute('data-mascots-paused', document.hidden)
  syncVisibility()
  document.addEventListener('visibilitychange', syncVisibility)
}

export interface AgentSpriteProps {
  agent: Vendor
  model?: string
  status: Strip
  reason?: AttentionReason
  stale?: boolean
  size?: number
  calmIdle?: boolean
  className?: string
}

export const AgentSprite = React.memo(function AgentSprite({
  agent,
  model,
  status,
  reason,
  stale,
  size = 14,
  calmIdle = true,
  className,
}: AgentSpriteProps) {
  const provider = resolveSpriteProvider(agent, model)
  const state = resolveSpriteState(status, stale, reason)
  const running = state === 'running'
  const badge = state === 'approve' || state === 'done'
  const isStale = stale && state !== 'approve'
  const inactive = state === 'ready' && status !== 'done'
  const tone = isStale ? 'is-stale' : inactive ? 'is-inactive' : 'is-active'

  return <svg className={['agent-sprite', tone, className].filter(Boolean).join(' ')}
    aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 64 64"
    style={{ color: ink[provider] }} fill="currentColor"
    data-provider={provider} data-state={state}
    data-awake={!calmIdle && !isStale && status === 'ready' ? true : undefined}>
    <g transform={badge ? 'translate(1 1) scale(.86)' : undefined}>
      <Mascot provider={provider} size={size} running={running}/>
    </g>
    {badge && <Badge state={state} small={size <= 16}/>}
  </svg>
})
