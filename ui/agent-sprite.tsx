import * as React from 'react'
import type { AttentionReason, Strip, Vendor } from '../protocol/types.ts'

export type SpriteProvider = 'gemini' | 'openai' | 'claude' | 'shell'
export type SpriteState = 'ready' | 'running' | 'approve' | 'done'

type Palette = Record<string, string>
type Frame = readonly string[]
type SpriteFrames = Record<SpriteState, readonly Frame[]>

const PALETTES: Record<SpriteProvider, Palette> = {
  gemini: {
    a: '#4c84f6', // deep sapphire
    b: '#7eb2ff', // bright iris
    c: '#c8e0ff', // star highlight
    d: '#13192b', // eye / dark detail
    s: '#f4d38c', // sparkle / gold glint
    r: '#ff6b68', // input
    w: '#ffffff',
  },
  openai: {
    a: '#1fa376', // deep emerald
    b: '#4adeaa', // bright mint
    c: '#b4f7de', // highlight
    d: '#0e1f1a', // visor dark
    s: '#facc15', // signal amber
    r: '#ff6b68', // input
    w: '#ffffff',
  },
  claude: {
    a: '#c9623b', // deep terracotta
    b: '#ec875e', // warm coral-copper
    c: '#ffd0b8', // warm highlight
    d: '#24140e', // eye dark
    s: '#f5b85c', // ember spark
    r: '#ff6b68', // input
    w: '#ffffff',
  },
  shell: {
    a: '#6d5ea8', // slate-violet bezel
    b: '#a78bfa', // serving violet
    c: '#ddd6fe', // prompt bright
    d: '#17151f', // screen dark
    s: '#34d399', // active cursor green
    r: '#ff6b68', // input
    w: '#ffffff',
  },
}

// 12×12 crisp pixel-art characters (one iconic silhouette per provider).
const GEMINI_STARLET: SpriteFrames = {
  ready: [
    [
      '.....c......',
      '....cbc.....',
      '...abbba....',
      '..abbbbba...',
      '.abdbbbdba..',
      '.abbbbbbbba.',
      '..abbbbba...',
      '...abbba....',
      '....aba.....',
      '....a.a.....',
      '............',
      '............',
    ],
    [
      '............',
      '.....c......',
      '....cbc.....',
      '...abbba....',
      '..abbbbba...',
      '.abdbbbdba..',
      '.abbbbbbbba.',
      '..abbbbba...',
      '...abbba....',
      '....a.a.....',
      '............',
      '............',
    ],
    [
      '.....c......',
      '....cbc.....',
      '...abbba....',
      '..abbbbba...',
      '.aabbbbaaa..',
      '.abbbbbbbba.',
      '..abbbbba...',
      '...abbba....',
      '....aba.....',
      '....a.a.....',
      '............',
      '............',
    ],
  ],
  running: [
    [
      's....c.....s',
      '....cbc.....',
      '...abbba....',
      '..abbbbba...',
      '.abwbbbwba..',
      '.abdbbbdba..',
      '..abbbbba...',
      '...abbba....',
      '...a...a....',
      '............',
      '.s........s.',
      '............',
    ],
    [
      '.....w......',
      '.s..cbc..s..',
      '...abbba....',
      '..abbbbba...',
      '.abdbbbdba..',
      '.abbbbbbbba.',
      '..abbbbba...',
      '...abbba....',
      '....a.a.....',
      's..........s',
      '............',
      '............',
    ],
  ],
  approve: [
    [
      '.....r......',
      '.....r......',
      '............',
      '.....c......',
      '...abbba....',
      '..abwbbwba..',
      '.abdbbbbdba.',
      '..abbbbba...',
      '...abbba....',
      '...a...a....',
      '............',
      '............',
    ],
    [
      '....r.r.....',
      '.....r......',
      '.....c......',
      '...abbba....',
      '..abwbbwba..',
      '.abdbbbbdba.',
      '..abbbbba...',
      '...abbba....',
      '....a.a.....',
      '............',
      '............',
      '............',
    ],
  ],
  done: [
    [
      '.s...c....s.',
      '....cbc.....',
      '...abbba....',
      '..abbbbba...',
      '.abdbdbdba..',
      '.abbbbbbbba.',
      '..abcbcba...',
      '...abbba....',
      '...a...a....',
      '............',
      '............',
      '............',
    ],
    [
      '.....w......',
      '....cbc...s.',
      '.s.abbba....',
      '..abbbbba...',
      '.abdbdbdba..',
      '.abbbbbbbba.',
      '..abcbcba...',
      '...abbba....',
      '....a.a.....',
      '............',
      '............',
      '............',
    ],
  ],
}

const OPENAI_HEXBOT: SpriteFrames = {
  ready: [
    [
      '.....c......',
      '.....a......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abdcddcdba.',
      '.abddddddba.',
      '..abbbbbba..',
      '...aaaaaa...',
      '...aa..aa...',
      '............',
      '............',
    ],
    [
      '............',
      '.....c......',
      '.....a......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abdcddcdba.',
      '.abddddddba.',
      '..abbbbbba..',
      '...aa..aa...',
      '............',
      '............',
    ],
    [
      '.....c......',
      '.....a......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abddddddba.',
      '.abddddddba.',
      '..abbbbbba..',
      '...aaaaaa...',
      '...aa..aa...',
      '............',
      '............',
    ],
  ],
  running: [
    [
      '.....s......',
      '.....a......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abccddddba.',
      '.abddddddba.',
      '..abbbbbba..',
      '..aaa..aaa..',
      '..a......a..',
      '............',
      '............',
    ],
    [
      '....s.s.....',
      '.....a......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abddddccba.',
      '.abddddddba.',
      '..abbbbbba..',
      '...aaaaaa...',
      '....a..a....',
      '............',
      '............',
    ],
  ],
  approve: [
    [
      '.....r......',
      '.....r......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abdwddwdba.',
      '.abddddddba.',
      '..abbbbbba..',
      '.a.aaaaaa.a.',
      '...aa..aa...',
      '............',
      '............',
    ],
    [
      '....r.r.....',
      '.....a......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abdwddwdba.',
      '.abddddddba.',
      '.a.bbbbbb.a.',
      '...aaaaaa...',
      '...aa..aa...',
      '............',
      '............',
    ],
  ],
  done: [
    [
      '....c.c.....',
      '.....a......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abdcddcdba.',
      '.abddccddba.',
      '..abbbbbba..',
      '...aa..aa...',
      '............',
      '............',
      '............',
    ],
    [
      '...s...s....',
      '.....c......',
      '...aaaaaa...',
      '..abbbbbba..',
      '.abddddddba.',
      '.abdcddcdba.',
      '.abddccddba.',
      '..abbbbbba..',
      '..aa....aa..',
      '............',
      '............',
      '............',
    ],
  ],
}

const CLAUDE_PIP: SpriteFrames = {
  ready: [
    [
      '............',
      '............',
      '..bb....bb..',
      '..bbbbbbbb..',
      '.bbbbbbbbbb.',
      '.bbdbbbbdbb.',
      '.bbbbbbbbbb.',
      '.aabbbbbbaa.',
      '..a.a..a.a..',
      '............',
      '............',
      '............',
    ],
    [
      '............',
      '..bb....bb..',
      '..bbbbbbbb..',
      '.bbbbbbbbbb.',
      '.bbdbbbbdbb.',
      '.bbbbbbbbbb.',
      '.aabbbbbbaa.',
      '..a.a..a.a..',
      '............',
      '............',
      '............',
      '............',
    ],
    [
      '............',
      '............',
      '..bb....bb..',
      '..bbbbbbbb..',
      '.bbbbbbbbbb.',
      '.babbbbbbab.',
      '.bbbbbbbbbb.',
      '.aabbbbbbaa.',
      '..a.a..a.a..',
      '............',
      '............',
      '............',
    ],
  ],
  running: [
    [
      '..s......s..',
      '............',
      '.cbb....bbc.',
      '..bbbbbbbb..',
      '.bbwbbbbwbb.',
      '.bbdbbbbdbb.',
      '.bbbbbbbbbb.',
      '.a.aaaaaa.a.',
      '.a..a..a..a.',
      '............',
      '............',
      '............',
    ],
    [
      '.....s......',
      '..bb....bb..',
      '..bbbbbbbb..',
      '.bbbbbbbbbb.',
      '.bbdbbbbdbb.',
      '.bbbbbbbbbb.',
      '.aabbbbbbaa.',
      '...a....a...',
      '..a......a..',
      '............',
      '............',
      '............',
    ],
  ],
  approve: [
    [
      '.....r......',
      '.....r......',
      '..bb....bb..',
      '.cbbbbbbbbc.',
      '.bbwbbbbwbb.',
      '.bbdbbbbdbb.',
      '.aabbbbbbaa.',
      '..a.a..a.a..',
      '............',
      '............',
      '............',
      '............',
    ],
    [
      '....r.r.....',
      '.....r......',
      '.cbb....bbc.',
      '..bbbbbbbb..',
      '.bbwbbbbwbb.',
      '.bbdbbbbdbb.',
      '.aabbbbbbaa.',
      '.a..a..a..a.',
      '............',
      '............',
      '............',
      '............',
    ],
  ],
  done: [
    [
      '.s........s.',
      '..bb....bb..',
      '..bbbbbbbb..',
      '.bbbbbbbbbb.',
      '.bbdbdbdbbb.',
      '.bbbbcbbbbb.',
      '.aabbbbbbaa.',
      '..a.a..a.a..',
      '............',
      '............',
      '............',
      '............',
    ],
    [
      '...s....s...',
      '..bb....bb..',
      '..bbbbbbbb..',
      '.bbbbbbbbbb.',
      '.bbdbdbdbbb.',
      '.bbbbccbbbb.',
      '.aabbbbbbaa.',
      '...a....a...',
      '............',
      '............',
      '............',
      '............',
    ],
  ],
}

const SHELL_CRT: SpriteFrames = {
  ready: [
    [
      '............',
      '.aaaaaaaaaa.',
      '.adddddddda.',
      '.adcddddddda',
      '.addcddddda.',
      '.adcddssdda.',
      '.adddddddda.',
      '.aaaaaaaaaa.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
    [
      '............',
      '.aaaaaaaaaa.',
      '.adddddddda.',
      '.adcddddddda',
      '.addcddddda.',
      '.adcdddddda.',
      '.adddddddda.',
      '.aaaaaaaaaa.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
  ],
  running: [
    [
      '.....b......',
      '.bbbbbbbbbb.',
      '.bddddddddb.',
      '.bdcddddddb.',
      '.bddcdddddb.',
      '.bdcddssddb.',
      '.bddddddddb.',
      '.bbbbbbbbbb.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
    [
      '....b.b.....',
      '.bbbbbbbbbb.',
      '.bddddddddb.',
      '.bdcddddddb.',
      '.bddcdddddb.',
      '.bdcddssddb.',
      '.bddddddddb.',
      '.bbbbbbbbbb.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
  ],
  approve: [
    [
      '.....r......',
      '.aaaaaaaaaa.',
      '.adddddddda.',
      '.addrddddda.',
      '.addrddddda.',
      '.adddddddda.',
      '.addrddddda.',
      '.aaaaaaaaaa.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
    [
      '............',
      '.aaaaaaaaaa.',
      '.adddddddda.',
      '.addrddddda.',
      '.addrddddda.',
      '.adddddddda.',
      '.addrddddda.',
      '.aaaaaaaaaa.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
  ],
  done: [
    [
      '...s....s...',
      '.bbbbbbbbbb.',
      '.bddddddddb.',
      '.bdddddsddb.',
      '.bdssdsdddb.',
      '.bddsdddddb.',
      '.bddddddddb.',
      '.bbbbbbbbbb.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
    [
      '.....s......',
      '.bbbbbbbbbb.',
      '.bddddddddb.',
      '.bdddddsddb.',
      '.bdssdsdddb.',
      '.bddsdddddb.',
      '.bddddddddb.',
      '.bbbbbbbbbb.',
      '...aa..aa...',
      '..aaaaaaaa..',
      '............',
      '............',
    ],
  ],
}

const SPRITES: Record<SpriteProvider, SpriteFrames> = {
  gemini: GEMINI_STARLET,
  openai: OPENAI_HEXBOT,
  claude: CLAUDE_PIP,
  shell: SHELL_CRT,
}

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

export function resolveSpriteState(status: Strip, stale?: boolean, reason?:AttentionReason): SpriteState {
  if (status === 'approve') return 'approve'
  if (stale) return 'ready'
  if (status === 'running' || status === 'swarm' || status === 'serving') return 'running'
  if (status === 'done' && (reason === undefined || reason === 'result')) return 'done'
  return 'ready'
}

// Single shared 320ms animation clock for all animated sprites in the app.
// Stops completely when zero animated sprites are mounted, when hidden, or
// when prefers-reduced-motion is enabled.
let clockTick = 0
let clockTimer: number | null = null
const listeners = new Set<() => void>()
let motionMedia: MediaQueryList | null = null

function reducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  motionMedia ??= window.matchMedia('(prefers-reduced-motion: reduce)')
  return motionMedia.matches
}

function syncClock() {
  const shouldRun = listeners.size > 0 && !reducedMotion() && (typeof document === 'undefined' || !document.hidden)
  if (shouldRun && clockTimer === null) {
    clockTimer = window.setInterval(() => {
      clockTick += 1
      for (const fn of listeners) fn()
    }, 320)
  } else if (!shouldRun && clockTimer !== null) {
    window.clearInterval(clockTimer)
    clockTimer = null
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', syncClock)
}

function subscribeClock(listener: () => void): () => void {
  listeners.add(listener)
  syncClock()
  return () => {
    listeners.delete(listener)
    syncClock()
  }
}

function noopSubscribe(): () => void {
  return () => {}
}

function getTick(): number {
  return clockTick
}

function getZero(): number {
  return 0
}

function drawFrame(canvas: HTMLCanvasElement, provider: SpriteProvider, frame: Frame, size: number) {
  const dpr = Math.max(1, Math.round(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1))
  const px = size * dpr
  if (canvas.width !== px || canvas.height !== px) {
    canvas.width = px
    canvas.height = px
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, px, px)
  const pal = PALETTES[provider]
  for (let y = 0; y < frame.length; y++) {
    const row = frame[y]
    const y0 = Math.round((y * px) / 12)
    const y1 = Math.round(((y + 1) * px) / 12)
    const h = Math.max(1, y1 - y0)
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]
      if (ch === '.' || ch === ' ') continue
      const color = pal[ch]
      if (!color) continue
      const x0 = Math.round((x * px) / 12)
      const x1 = Math.round(((x + 1) * px) / 12)
      ctx.fillStyle = color
      ctx.fillRect(x0, y0, Math.max(1, x1 - x0), h)
    }
  }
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
  const animate = !calmIdle || state !== 'ready'
  const tick = React.useSyncExternalStore(
    animate ? subscribeClock : noopSubscribe,
    animate ? getTick : getZero,
    getZero
  )
  const ref = React.useRef<HTMLCanvasElement>(null)

  React.useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const frames = SPRITES[provider][state]
    const speed = state === 'running' || state === 'approve' ? 1 : 2
    const idx = animate ? Math.floor(tick / speed) % frames.length : 0
    drawFrame(canvas, provider, frames[idx], size)
  }, [provider, state, size, animate, tick])

  const isStale = Boolean(stale && status !== 'approve')
  const isInactive = state === 'ready' && !isStale && status !== 'done'
  const isActive = !isStale && !isInactive

  return (
    <canvas
      ref={ref}
      className={
        'agent-sprite' +
        (isStale ? ' is-stale' : isInactive ? ' is-inactive' : isActive ? ' is-active' : '') +
        (className ? ' ' + className : '')
      }
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  )
})
