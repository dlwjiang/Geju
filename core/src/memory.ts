import type {
  MemoryExpansion, MemoryFocus, MemoryFrontierItem, MemoryKind, MemoryLeaf, MemoryNode, MemoryOrigin, MemoryRecall, MemoryView
} from '../../protocol/types.ts'
import type { Ledger } from './database.ts'
import { clean, type Fields, hash, message, requireFact, sliceUnits, wellFormed } from './domain.ts'

export const WAKE_TAIL_LEAVES = 6
export const WAKE_BUDGET_CHARS = 3200
export const WAKE_MIN_BLOCK_CHARS = 36
export const MAX_AUTO_LEAVES = 65536
export const MAX_HUMAN_LEAVES = 66560
export const LEAF_LIMIT = 280
export const SUMMARY_LIMIT = 280
export const QUERY_LIMIT = 160
// Keep each serialized memory_export RPC page well below HostLink/Wire 256 KiB frameLimit.
export const EXPORT_PAGE_MAX_BYTES = 160 * 1024

// Explicit writes must never succeed with only a prefix of the supplied text.
// Count Unicode code points after NFC normalization, just like the editor.
function memoryText(raw:unknown, limit:number):string {
  requireFact(typeof raw === 'string' && wellFormed(raw) === raw, 'invalid_text')
  const text = raw.trim().normalize('NFC')
  requireFact(Array.from(text).length <= limit, 'memory_text_too_long')
  return message(text, 4 * limit)
}

const AGENT_WINDOW_MS = 60_000
const AGENT_RATE_LIMIT = 8

type MetaRow = { workspace:string; next_seq:number; revision:number }
type LeafRow = {
  workspace:string; seq:number; kind:MemoryKind; origin:MemoryOrigin; text:string
  tickets:string; surfaces:string; agents:string
  tainted:number; redacted:number; edited:number; revision:number; digest:string
  created_at:number; updated_at:number
}
type NodeRow = {
  workspace:string; level:number; lo:number; hi:number; summary:string
  tickets:string; surfaces:string; agents:string
  tainted:number; redacted_count:number; leaf_count:number
  pinned:number; enriched_rev:number; subtree_rev:number; revision:number; updated_at:number
}
type ChildFact = {
  summary:string; tickets:string[]; surfaces:string[]; agents:string[]
  tainted:number; redactedCount:number; leafCount:number
}

export interface AppendInput {
  workspace:string
  kind:MemoryKind
  origin:MemoryOrigin
  text:string
  tickets?:readonly string[]
  surfaces?:readonly string[]
  agents?:readonly string[]
  tainted:boolean
  dedupeKey?:string
  now:number
}

export interface InspectorCursor {
  zoom?:{ level:number; lo:number }
  query?:string
  expanded?:Set<string>
}

export interface PendingRollup {
  level:number
  lo:number
  hi:number
  subtreeRev:string
  left:string
  right:string
}

export interface MemoryExportLeaf {
  seq:number
  kind:MemoryKind
  origin:MemoryOrigin
  text:string
  tickets:string[]
  surfaces:string[]
  agents:string[]
  tainted:boolean
  edited:boolean
  createdAt:number
  updatedAt:number
}

export interface MemoryExportPinnedNode {
  level:number
  lo:number
  hi:number
  summary:string
  tainted?:boolean
}

export interface MemoryExportOptions {
  afterSeq?:number
  pinnedOffset?:number
  maxBytes?:number
  revision?:string
}

export interface MemoryExport {
  version:1
  workspace:string
  revision:string
  leafCount:number
  pinnedCount?:number
  leaves:MemoryExportLeaf[]
  pinnedNodes:MemoryExportPinnedNode[]
  hasMore?:boolean
  nextAfterSeq?:number
  nextPinnedOffset?:number
}

const MAX_EXPANDED_NODES = 32

function parseBlockKey(raw:string):{ level:number; lo:number }|null {
  const m = /^(\d{1,2}):(\d{1,6})$/.exec(raw.trim())
  if (!m) return null
  const level = Number(m[1]), lo = Number(m[2])
  if (!Number.isInteger(level) || level < 1 || level > 20 || !Number.isInteger(lo) || lo < 0) return null
  const span = 1 << level
  if (lo % span !== 0) return null
  return { level, lo }
}

function parseTags(raw:string):string[] {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x):x is string => typeof x==='string') : []
  } catch { return [] }
}

function uniqueTags(items:readonly string[]|undefined, limit:number):string[] {
  if (!items?.length) return []
  const out:string[] = [], seen = new Set<string>()
  for (const item of items) {
    const tag = clean(item, 64)
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
    if (out.length >= limit) break
  }
  return out
}

function clipClause(text:string, limit:number):string {
  if (limit <= 0) return ''
  const normalized = clean(text, limit * 2)
  if (normalized.length <= limit) return normalized
  if (limit === 1) return '…'
  const cut = sliceUnits(normalized, limit - 1)
  const boundary = Math.max(cut.lastIndexOf(' · '), cut.lastIndexOf(' '))
  const head = (boundary >= Math.floor(limit * 0.55) ? cut.slice(0, boundary) : cut).trim()
  return wellFormed((head || cut) + '…')
}

export function composeRollup(left:string, right:string, limit=SUMMARY_LIMIT):string {
  const a = clean(left, limit * 2), b = clean(right, limit * 2)
  if (!a) return clipClause(b, limit)
  if (!b) return clipClause(a, limit)
  const clauses:string[] = [], seen = new Set<string>()
  for (const part of [...a.split(' · '), ...b.split(' · ')]) {
    const c = part.trim()
    if (!c) continue
    const key = c.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    clauses.push(c)
  }
  const joined = clauses.join(' · ')
  if (joined.length <= limit) return joined
  const half = Math.floor((limit - 3) / 2)
  const leftPart = clipClause(a, half)
  const rightPart = clipClause(b, limit - 3 - leftPart.length)
  return clean(leftPart + ' · ' + rightPart, limit)
}

// Partition [0, count) into maximal aligned dyadic blocks (MSB to LSB of count).
export function dyadicBlocks(count:number):Array<{ level:number; lo:number; hi:number }> {
  const blocks:Array<{ level:number; lo:number; hi:number }> = []
  let cursor = 0, rem = Math.max(0, Math.floor(count))
  while (rem > 0) {
    const level = 31 - Math.clz32(rem)
    const span = 1 << level
    blocks.push({ level, lo:cursor, hi:cursor + span - 1 })
    cursor += span
    rem -= span
  }
  return blocks
}

const searchFields = ['text','kind','origin','tickets','surfaces','agents'] as const
const recallFields = [...searchFields,'seq','tainted','redacted','edited','revision','created_at','updated_at'] as const
type LeafFields = Pick<LeafRow,typeof recallFields[number]>

function toLeafView(row:LeafFields):MemoryLeaf {
  return {
    seq:row.seq, kind:row.kind, origin:row.origin,
    text:row.redacted ? '' : row.text,
    tickets:row.redacted ? [] : parseTags(row.tickets),
    surfaces:row.redacted ? [] : parseTags(row.surfaces),
    agents:row.redacted ? [] : parseTags(row.agents),
    tainted:row.redacted ? false : row.tainted !== 0,
    redacted:row.redacted !== 0,
    edited:row.edited !== 0,
    revision:String(row.revision),
    createdAt:row.created_at,
    updatedAt:row.updated_at
  }
}

function toNodeView(row:NodeRow):MemoryNode {
  const allRedacted = row.redacted_count >= row.leaf_count
  const enriched = !allRedacted && !row.pinned && row.enriched_rev > 0 && row.enriched_rev === row.subtree_rev
  return {
    level:row.level, lo:row.lo, hi:row.hi,
    summary:allRedacted ? '' : row.summary,
    tickets:allRedacted ? [] : parseTags(row.tickets),
    surfaces:allRedacted ? [] : parseTags(row.surfaces),
    agents:allRedacted ? [] : parseTags(row.agents),
    tainted:allRedacted ? false : (row.tainted !== 0 || enriched),
    redactedCount:row.redacted_count,
    leafCount:row.leaf_count,
    pinned:!allRedacted && row.pinned !== 0,
    enriched,
    subtreeRev:String(row.subtree_rev),
    revision:String(row.revision),
    updatedAt:row.updated_at
  }
}

function leafAsRootNode(leaf:LeafRow):MemoryNode {
  const view = toLeafView(leaf)
  return {
    level:0, lo:leaf.seq, hi:leaf.seq,
    summary:view.redacted ? '' : view.text,
    tickets:view.tickets, surfaces:view.surfaces, agents:view.agents,
    tainted:view.tainted,
    redactedCount:view.redacted ? 1 : 0,
    leafCount:1,
    pinned:false, enriched:false,
    subtreeRev:view.revision, revision:view.revision,
    updatedAt:leaf.updated_at
  }
}

type QueryToken = { text:string; quoted:boolean; stem:string }

// Deterministic, linear-time ASCII English stemmer (zero backtracking RegExp).
// Only applied to unquoted Latin words >= 4 chars for recall inflection matching.
function stemWord(word:string):string {
  if (word.length < 4 || !/^[a-z]+$/.test(word)) return word
  let s = word
  if (s.length >= 5 && (s.endsWith('ies') || s.endsWith('ied'))) {
    return s.slice(0, -3) + 'y'
  }
  if (s.length >= 5 && (s.endsWith('shes') || s.endsWith('ches') || s.endsWith('xes') || s.endsWith('zes') || s.endsWith('ses'))) {
    s = s.slice(0, -2)
  } else if (s.length >= 4 && s.endsWith('s') && !s.endsWith('ss') && !s.endsWith('us') && !s.endsWith('is')) {
    s = s.slice(0, -1)
  }
  if (s.length >= 7 && s.endsWith('ation')) {
    s = s.slice(0, -5) + 'at'
    return s.length >= 3 ? s : word
  }
  if (s.length >= 6 && s.endsWith('tion')) {
    s = s.slice(0, -3)
    return s.length >= 3 ? s : word
  }
  if (s.length >= 7 && (s.endsWith('ment') || s.endsWith('ness'))) {
    return s.slice(0, -4)
  }
  if (s.length >= 6 && s.endsWith('ing')) {
    s = s.slice(0, -3)
    if (s.length >= 4 && s[s.length - 1] === s[s.length - 2] && /[bdfgklmnprtz]/.test(s[s.length - 1])) {
      s = s.slice(0, -1)
    }
    return s.length >= 3 ? s : word
  }
  if (s.length >= 5 && s.endsWith('ed')) {
    s = s.slice(0, -2)
    if (s.length >= 4 && s[s.length - 1] === s[s.length - 2] && /[bdfgklmnprtz]/.test(s[s.length - 1])) {
      s = s.slice(0, -1)
    }
    return s.length >= 3 ? s : word
  }
  if (s.length >= 5 && s.endsWith('er') && !s.endsWith('eer')) {
    s = s.slice(0, -2)
    if (s.length >= 4 && s[s.length - 1] === s[s.length - 2] && /[bdfgklmnprtz]/.test(s[s.length - 1])) {
      s = s.slice(0, -1)
    }
    return s.length >= 3 ? s : word
  }
  if (s.length >= 5 && s.endsWith('e') && !s.endsWith('ee') && !s.endsWith('ie')) {
    s = s.slice(0, -1)
  }
  return s.length >= 3 ? s : word
}

function tokenizeQuery(raw:string):QueryToken[] {
  const q = clean(raw, QUERY_LIMIT).toLowerCase()
  if (!q) return []
  const tokens:QueryToken[] = []
  const seen = new Set<string>()
  const pattern = /"([^"]+)"|(\S+)/g
  let match:RegExpExecArray|null
  while ((match = pattern.exec(q)) !== null) {
    const quoted = match[1] !== undefined
    const text = (match[1] || match[2] || '').trim()
    const key = (quoted ? '"' : '') + text
    if (text && !seen.has(key)) {
      seen.add(key)
      tokens.push({ text, quoted, stem: quoted ? text : stemWord(text) })
    }
    if (tokens.length >= 8) break
  }
  return tokens
}

function extractAsciiWords(hay:string):string[] {
  const words:string[] = []
  let start = -1
  for (let i = 0; i <= hay.length; i++) {
    const code = i < hay.length ? hay.charCodeAt(i) : 0
    const isLetter = code >= 97 && code <= 122
    if (isLetter) {
      if (start === -1) start = i
    } else if (start !== -1) {
      if (i - start >= 3) words.push(hay.slice(start, i))
      start = -1
    }
  }
  return words
}

function matchesTokenByStem(token:QueryToken, hay:string, words:string[]):boolean {
  if (hay.includes(token.text)) return true
  if (token.quoted || token.stem.length < 3 || !/^[a-z]+$/.test(token.text)) return false
  for (const w of words) {
    if (w.startsWith(token.stem) || stemWord(w) === token.stem) return true
  }
  return false
}

function intParam(value:unknown, min:number, max:number, code='bad_range'):number {
  const n = typeof value==='number' ? value : typeof value==='string' && /^-?\d+$/.test(value.trim()) ? Number(value.trim()) : NaN
  requireFact(Number.isInteger(n) && n >= min && n <= max, code)
  return n
}

export class ChiefMem {
  readonly db:Ledger
  private cursors = new Map<string, InspectorCursor>()
  // At most eight recent workspace/audience pairs. A cursor is replaced by
  // inspect(), while edits, redactions and compaction invalidate both views.
  private views = new Map<string, { cursor?:InspectorCursor; view:MemoryView }>()
  private agentRates = new Map<string, number[]>()

  constructor(db:Ledger) {
    this.db = db
    // One in-memory undo per controller. Keep it in the same transaction as
    // the prune so a rollback also rolls back the recovery point. Redacted
    // leaves already have empty text and anchors before they reach this path.
    db.run('CREATE TEMP TABLE IF NOT EXISTS prune_undo(workspace TEXT PRIMARY KEY,revision INTEGER,next_seq INTEGER,removed INTEGER)')
    db.run('CREATE TEMP TABLE IF NOT EXISTS prune_leaves AS SELECT * FROM memory_leaves WHERE 0')
    db.run('CREATE TEMP TABLE IF NOT EXISTS prune_tree AS SELECT * FROM memory_tree WHERE 0')
  }

  private invalidateUndo(workspace?:string) {
    const removed = workspace === undefined ? this.db.run('DELETE FROM temp.prune_undo') :
      this.db.run('DELETE FROM temp.prune_undo WHERE workspace=?',workspace)
    if (!removed) return
    this.db.run('DELETE FROM temp.prune_leaves')
    this.db.run('DELETE FROM temp.prune_tree')
    this.views.clear()
  }

  private meta(workspace:string):MetaRow {
    return this.db.one<MetaRow>('SELECT * FROM memory_meta WHERE workspace=?', workspace) ??
      { workspace, next_seq:0, revision:0 }
  }

  // One-time lossless migration from a transient workspace UUID into a
  // canonical repository memory key when the repository partition is empty.
  migrateKey(from:string, to:string):boolean {
    if (!from || !to || from === to) return false
    const src = this.db.one<MetaRow>('SELECT * FROM memory_meta WHERE workspace=?', from)
    if (!src || src.next_seq === 0) return false
    const dst = this.db.one<MetaRow>('SELECT * FROM memory_meta WHERE workspace=?', to)
    if (dst) return false
    const hasLeaves = this.db.one('SELECT 1 FROM memory_leaves WHERE workspace=? LIMIT 1', from)
    if (!hasLeaves) return false
    this.invalidateUndo(from)
    this.db.run('UPDATE memory_meta SET workspace=? WHERE workspace=?', to, from)
    this.db.run('UPDATE memory_leaves SET workspace=? WHERE workspace=?', to, from)
    this.db.run('UPDATE memory_tree SET workspace=? WHERE workspace=?', to, from)
    const cur = this.cursors.get(from)
    if (cur) {
      this.cursors.delete(from)
      if (!this.cursors.has(to)) this.cursors.set(to, cur)
    }
    this.views.delete('desktop:' + from)
    this.views.delete('relay:' + from)
    this.views.delete('desktop:' + to)
    this.views.delete('relay:' + to)
    return true
  }

  // One-time idempotent startup cleanup for historical system-generated
  // "Needs input — ..." approval-prompt leaves recorded before ephemeral
  // prompts were removed from ChiefMem. Preserves all human/agent notes,
  // decisions, tickets, tasks, and user-edited leaves, and rebuilds the
  // dyadic tree cleanly for every affected workspace.
  purgeLegacyInputNoise(nowOrClock:number | (() => number)):number {
    // Workspace selection must match the case-sensitive removal rule. A
    // false positive can compact unrelated tombstones and renumber live notes.
    const marker = ': Needs input — '
    const spaces = this.db.all<{ workspace:string }>(
      "SELECT DISTINCT workspace FROM memory_leaves WHERE kind='question' AND origin='system' AND edited=0 AND redacted=0 AND instr(text,?)>0",
      marker
    )
    if (spaces.length === 0) return 0
    const now = typeof nowOrClock === 'function' ? nowOrClock() : nowOrClock
    let removedTotal = 0
    this.db.transaction(() => {
      for (const { workspace } of spaces) {
        const allLeaves = this.db.all<LeafRow>(
          'SELECT * FROM memory_leaves WHERE workspace=? ORDER BY seq ASC',
          workspace
        )
        const survivors = allLeaves.filter(row => {
          if (row.redacted) return false
          return !(row.kind === 'question' && row.origin === 'system' && row.edited === 0 && row.text.includes(marker))
        })
        const removed = allLeaves.length - survivors.length
        if (removed <= 0) continue
        removedTotal += removed

        const pinnedNodes = this.db.all<Pick<NodeRow,'level'|'lo'|'hi'|'summary'>>(
          'SELECT level,lo,hi,summary FROM memory_tree WHERE workspace=? AND pinned=1 AND redacted_count=0 ORDER BY level ASC, lo ASC',
          workspace
        )
        this.cursors.delete(workspace)
        const { revision:rev } = this.bumpRevision(workspace, survivors.length)
        this.db.run('DELETE FROM memory_leaves WHERE workspace=?', workspace)
        this.db.run('DELETE FROM memory_tree WHERE workspace=?', workspace)
        const oldToNew = new Map<number,number>()
        for (let i = 0; i < survivors.length; i++) {
          const s = survivors[i]
          oldToNew.set(s.seq, i)
          this.db.run(
            'INSERT INTO memory_leaves(workspace,seq,kind,origin,text,tickets,surfaces,agents,tainted,redacted,edited,revision,digest,created_at,updated_at) '+
            'VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)',
            workspace, i, s.kind, s.origin, s.text, s.tickets, s.surfaces, s.agents,
            s.tainted, s.edited, rev, s.digest, s.created_at, s.updated_at
          )
          this.updateAncestorsFromLeaf(workspace, i, i + 1, 'append', rev, now)
        }
        for (const p of pinnedNodes) {
          const span = 1 << p.level
          const newLo = oldToNew.get(p.lo)
          const newHi = oldToNew.get(p.hi)
          if (newLo === undefined || newHi === undefined) continue
          if (newHi - newLo + 1 !== span || newLo % span !== 0 || newLo + span > survivors.length) continue
          const updated = this.db.run(
            'UPDATE memory_tree SET summary=?,pinned=1,enriched_rev=0,revision=?,updated_at=? WHERE workspace=? AND level=? AND lo=?',
            p.summary, rev, now, workspace, p.level, newLo
          )
          if (updated === 1) {
            this.updateAncestorsAboveNode(workspace, p.level, newLo, survivors.length, 'child_summary_changed', rev, now)
          }
        }
        this.db.audit(now, workspace, 'memory.purgeLegacyInputNoise', hash(removed, survivors.length, rev))
      }
    })
    return removedTotal
  }

  private bumpRevision(workspace:string, nextSeq?:number):{ nextSeq:number; revision:number } {
    this.invalidateUndo(workspace)
    this.views.delete('desktop:' + workspace)
    this.views.delete('relay:' + workspace)
    const cur = this.meta(workspace)
    const seq = nextSeq === undefined ? cur.next_seq : nextSeq
    const rev = cur.revision + 1
    this.db.run('INSERT OR REPLACE INTO memory_meta(workspace,next_seq,revision) VALUES(?,?,?)', workspace, seq, rev)
    return { nextSeq:seq, revision:rev }
  }

  private childFactFromLeaf(workspace:string, seq:number):ChildFact {
    const row = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)
    requireFact(row, 'corrupt_memory_tree')
    if (row.redacted) {
      return { summary:'', tickets:[], surfaces:[], agents:[], tainted:0, redactedCount:1, leafCount:1 }
    }
    return {
      summary:row.text,
      tickets:parseTags(row.tickets),
      surfaces:parseTags(row.surfaces),
      agents:parseTags(row.agents),
      tainted:row.tainted ? 1 : 0,
      redactedCount:0,
      leafCount:1
    }
  }

  private childFactFromNode(workspace:string, level:number, lo:number):ChildFact {
    if (level === 0) return this.childFactFromLeaf(workspace, lo)
    const row = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)
    requireFact(row, 'corrupt_memory_tree')
    if (row.redacted_count >= row.leaf_count) {
      return { summary:'', tickets:[], surfaces:[], agents:[], tainted:0, redactedCount:row.redacted_count, leafCount:row.leaf_count }
    }
    const modelTainted = !row.pinned && row.enriched_rev > 0 && row.enriched_rev === row.subtree_rev
    return {
      summary:row.summary,
      tickets:parseTags(row.tickets),
      surfaces:parseTags(row.surfaces),
      agents:parseTags(row.agents),
      tainted:(row.tainted || modelTainted) ? 1 : 0,
      redactedCount:row.redacted_count,
      leafCount:row.leaf_count
    }
  }

  private recomputeNode(
    workspace:string,
    level:number,
    lo:number,
    mode:'append'|'leaf_changed'|'child_summary_changed'|'forget',
    rev:number,
    now:number
  ) {
    const span = 1 << level
    const half = span >> 1
    const hi = lo + span - 1
    const left = this.childFactFromNode(workspace, level - 1, lo)
    const right = this.childFactFromNode(workspace, level - 1, lo + half)
    const existing = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)
    const leafCount = left.leafCount + right.leafCount
    const redactedCount = left.redactedCount + right.redactedCount
    const allRedacted = redactedCount >= leafCount
    const tainted = allRedacted ? 0 : (left.tainted | right.tainted)
    const tickets = allRedacted ? [] : uniqueTags([...left.tickets, ...right.tickets], 8)
    const surfaces = allRedacted ? [] : uniqueTags([...left.surfaces, ...right.surfaces], 8)
    const agents = allRedacted ? [] : uniqueTags([...left.agents, ...right.agents], 6)

    // Leaf edits, redactions, and explicit forget always drop cached custom/model
    // summaries so redacted secrets or stale facts never survive in ancestors.
    // Any change to child summaries also advances subtree_rev so consumed ancestor CAS tokens cannot be replayed.
    const keepPinned = mode === 'child_summary_changed' && !!existing?.pinned && !allRedacted
    const summary = allRedacted ? '' : keepPinned ? existing!.summary : composeRollup(left.summary, right.summary)
    const pinned = keepPinned ? 1 : 0
    const subtreeRev = rev
    const enrichedRev = 0

    this.db.run(
      'INSERT OR REPLACE INTO memory_tree(workspace,level,lo,hi,summary,tickets,surfaces,agents,tainted,'+
      'redacted_count,leaf_count,pinned,enriched_rev,subtree_rev,revision,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      workspace, level, lo, hi, summary,
      JSON.stringify(tickets), JSON.stringify(surfaces), JSON.stringify(agents),
      tainted, redactedCount, leafCount, pinned, enrichedRev, subtreeRev, rev, now
    )
  }

  private updateAncestorsFromLeaf(workspace:string, seq:number, total:number, mode:'append'|'leaf_changed', rev:number, now:number) {
    for (let level = 1; (1 << level) <= total; level++) {
      const span = 1 << level
      const lo = (seq >> level) << level
      const hi = lo + span - 1
      if (hi >= total) break
      this.recomputeNode(workspace, level, lo, mode, rev, now)
    }
  }

  private updateAncestorsAboveNode(
    workspace:string,
    startLevel:number,
    startLo:number,
    total:number,
    mode:'leaf_changed'|'child_summary_changed'|'forget',
    rev:number,
    now:number
  ) {
    for (let level = startLevel + 1; (1 << level) <= total; level++) {
      const span = 1 << level
      const lo = (startLo >> level) << level
      const hi = lo + span - 1
      if (hi >= total) break
      this.recomputeNode(workspace, level, lo, mode === 'forget' ? 'leaf_changed' : mode, rev, now)
    }
  }

  checkAgentRate(workspace:string, actor:string, now:number) {
    const key = workspace + '/' + actor
    const recent = (this.agentRates.get(key) ?? []).filter(t => now - t < AGENT_WINDOW_MS)
    requireFact(recent.length < AGENT_RATE_LIMIT, 'rate_limited')
    recent.push(now)
    this.agentRates.set(key, recent)
    if (this.agentRates.size > 256) {
      for (const [k, ts] of this.agentRates) {
        if (ts.every(t => now - t >= AGENT_WINDOW_MS)) this.agentRates.delete(k)
      }
    }
  }

  // Returns appended leaf seq, or null if deduplicated / auto-cap reached.
  append(input:AppendInput, strictCap=false):number|null {
    const text = clean(input.text, LEAF_LIMIT)
    if (!text) return null
    const cur = this.meta(input.workspace)
    const cap = input.origin === 'human' ? MAX_HUMAN_LEAVES : MAX_AUTO_LEAVES
    if (cur.next_seq >= cap) {
      requireFact(!strictCap, 'memory_full')
      return null
    }
    const tickets = uniqueTags(input.tickets, 6)
    const surfaces = uniqueTags(input.surfaces, 6)
    const agents = uniqueTags(input.agents, 4)
    const tainted = input.origin === 'human' ? (input.tainted ? 1 : 0) : 1
    const digest = hash(input.kind, input.dedupeKey ?? text.toLowerCase(), tickets, surfaces)
    const dup = this.db.one<{ seq:number }>(
      'SELECT seq FROM memory_leaves WHERE workspace=? AND digest=? AND redacted=0 AND seq>=? LIMIT 1',
      input.workspace, digest, Math.max(0, cur.next_seq - 24)
    )
    if (dup) return null

    const seq = cur.next_seq
    const { nextSeq, revision } = this.bumpRevision(input.workspace, seq + 1)
    this.db.run(
      'INSERT INTO memory_leaves(workspace,seq,kind,origin,text,tickets,surfaces,agents,tainted,redacted,edited,revision,digest,created_at,updated_at) '+
      'VALUES(?,?,?,?,?,?,?,?,?,0,0,?,?,?,?)',
      input.workspace, seq, input.kind, input.origin, text,
      JSON.stringify(tickets), JSON.stringify(surfaces), JSON.stringify(agents),
      tainted, revision, digest, input.now, input.now
    )
    this.updateAncestorsFromLeaf(input.workspace, seq, nextSeq, 'append', revision, input.now)
    return seq
  }

  note(workspace:string, origin:'human'|'agent'|'cli', rawText:unknown, now:number, anchors?:{
    tickets?:readonly string[]; surfaces?:readonly string[]; agents?:readonly string[]
  }):MemoryLeaf {
    const validated = memoryText(rawText, LEAF_LIMIT)
    const cur = this.meta(workspace)
    const cap = origin === 'human' ? MAX_HUMAN_LEAVES : MAX_AUTO_LEAVES
    requireFact(cur.next_seq < cap, 'memory_full')
    const tickets = uniqueTags(anchors?.tickets, 6)
    const surfaces = uniqueTags(anchors?.surfaces, 6)
    const agents = uniqueTags(anchors?.agents, 4)
    const tainted = origin === 'human' ? 0 : 1
    const seq = cur.next_seq
    const { nextSeq, revision } = this.bumpRevision(workspace, seq + 1)
    const digest = hash('note', origin, validated.toLowerCase(), seq)
    this.db.run(
      'INSERT INTO memory_leaves(workspace,seq,kind,origin,text,tickets,surfaces,agents,tainted,redacted,edited,revision,digest,created_at,updated_at) '+
      "VALUES(?,?,'note',?,?,?,?,?,?,0,0,?,?,?,?)",
      workspace, seq, origin, validated,
      JSON.stringify(tickets), JSON.stringify(surfaces), JSON.stringify(agents),
      tainted, revision, digest, now, now
    )
    this.updateAncestorsFromLeaf(workspace, seq, nextSeq, 'append', revision, now)
    this.db.audit(now, workspace, 'memory.note', hash(seq, origin, revision))
    return toLeafView(this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)!)
  }

  editLeaf(workspace:string, rawSeq:unknown, expectedRevision:unknown, rawText:unknown, now:number):MemoryLeaf {
    const cur = this.meta(workspace)
    requireFact(cur.next_seq > 0, 'unknown_leaf')
    const seq = intParam(rawSeq, 0, cur.next_seq - 1, 'unknown_leaf')
    const row = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)
    requireFact(row && !row.redacted, 'unknown_leaf')
    requireFact(String(row.revision) === String(expectedRevision), 'stale')
    const text = memoryText(rawText, LEAF_LIMIT)
    const { revision } = this.bumpRevision(workspace)
    const digest = hash(row.kind, text.toLowerCase(), row.tickets, row.surfaces)
    const changed = this.db.run(
      'UPDATE memory_leaves SET text=?,edited=1,revision=?,digest=?,updated_at=? WHERE workspace=? AND seq=? AND revision=? AND redacted=0',
      text, revision, digest, now, workspace, seq, row.revision
    )
    requireFact(changed === 1, 'stale')
    this.updateAncestorsFromLeaf(workspace, seq, cur.next_seq, 'leaf_changed', revision, now)
    this.db.audit(now, workspace, 'memory.edit_leaf', hash(seq, revision))
    return toLeafView(this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)!)
  }

  // Upgrade an auto-captured agent leaf with a concise AI summary once the
  // background CLI worker finishes. Never overwrites human edits, redactions,
  // or repacked/unrelated leaves (enforced by matching the original dedupe digest).
  refineCapturedLeaf(workspace:string, rawSeq:unknown, rawDedupe:unknown, surface:string, rawText:unknown, now:number):boolean {
    const text = clean(typeof rawText === 'string' ? rawText : '', LEAF_LIMIT)
    const dedupe = typeof rawDedupe === 'string' ? clean(rawDedupe, 128) : ''
    if (!text || !dedupe || !surface) return false
    const cur = this.meta(workspace)
    const seq = typeof rawSeq === 'number' ? rawSeq : Number(rawSeq)
    if (!Number.isInteger(seq) || seq < 0 || seq >= cur.next_seq) return false
    const row = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)
    if (!row || row.origin !== 'agent' || row.redacted || row.edited) return false
    const expectedDigest = hash('note', 'stop:' + dedupe, [], uniqueTags([surface], 6))
    if (row.digest !== expectedDigest) return false
    if (row.text === text) return true
    const { revision } = this.bumpRevision(workspace)
    const changed = this.db.run(
      'UPDATE memory_leaves SET text=?,tainted=1,revision=?,updated_at=? WHERE workspace=? AND seq=? AND revision=? AND redacted=0 AND edited=0',
      text, revision, now, workspace, seq, row.revision
    )
    if (changed !== 1) return false
    this.updateAncestorsFromLeaf(workspace, seq, cur.next_seq, 'leaf_changed', revision, now)
    this.db.audit(now, workspace, 'memory.refine', hash(seq, revision))
    return true
  }

  // Discard a provisional auto-captured agent leaf once the background summarizer
  // determines the turn held only routine status chatter (empty/null memory).
  // When the leaf is still at the tail (seq === next_seq - 1), pops it cleanly
  // with zero tombstone and removes only power-of-two ancestors ending at seq.
  // Otherwise safely tombstones it with digest + unedited guards intact.
  dropCapturedLeaf(workspace:string, rawSeq:unknown, rawDedupe:unknown, surface:string, now:number):{ dropped:boolean; popped:boolean } {
    const dedupe = typeof rawDedupe === 'string' ? clean(rawDedupe, 128) : ''
    if (!dedupe || !surface) return { dropped:false, popped:false }
    const cur = this.meta(workspace)
    const seq = typeof rawSeq === 'number' ? rawSeq : Number(rawSeq)
    if (!Number.isInteger(seq) || seq < 0 || seq >= cur.next_seq) return { dropped:false, popped:false }
    const row = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)
    if (!row || row.origin !== 'agent' || row.redacted || row.edited) return { dropped:false, popped:false }
    const expectedDigest = hash('note', 'stop:' + dedupe, [], uniqueTags([surface], 6))
    if (row.digest !== expectedDigest) return { dropped:false, popped:false }

    if (seq === cur.next_seq - 1) {
      const removed = this.db.run(
        'DELETE FROM memory_leaves WHERE workspace=? AND seq=? AND revision=? AND redacted=0 AND edited=0',
        workspace, seq, row.revision
      )
      if (removed !== 1) return { dropped:false, popped:false }
      this.db.run('DELETE FROM memory_tree WHERE workspace=? AND hi>=?', workspace, seq)
      const { revision } = this.bumpRevision(workspace, seq)
      const cursor = this.cursors.get(workspace)
      if (cursor) {
        if (cursor.zoom && cursor.zoom.lo + (1 << cursor.zoom.level) > seq) cursor.zoom = undefined
        if (cursor.expanded) {
          for (const k of [...cursor.expanded]) {
            const parsed = parseBlockKey(k)
            if (!parsed || parsed.lo + (1 << parsed.level) > seq) cursor.expanded.delete(k)
          }
          if (!cursor.expanded.size) cursor.expanded = undefined
        }
        if (!cursor.zoom && !cursor.query && !cursor.expanded) this.cursors.delete(workspace)
      }
      this.db.audit(now, workspace, 'memory.drop_trivial', hash(seq, revision, 'pop'))
      return { dropped:true, popped:true }
    }

    const { revision } = this.bumpRevision(workspace)
    const changed = this.db.run(
      "UPDATE memory_leaves SET text='',tickets='[]',surfaces='[]',agents='[]',tainted=0,redacted=1,edited=0,revision=?,digest='',updated_at=? "+
      'WHERE workspace=? AND seq=? AND revision=? AND redacted=0 AND edited=0',
      revision, now, workspace, seq, row.revision
    )
    if (changed !== 1) return { dropped:false, popped:false }
    this.updateAncestorsFromLeaf(workspace, seq, cur.next_seq, 'leaf_changed', revision, now)
    this.db.audit(now, workspace, 'memory.drop_trivial', hash(seq, revision, 'tombstone'))
    return { dropped:true, popped:false }
  }

  redactLeaf(workspace:string, rawSeq:unknown, expectedRevision:unknown, now:number):MemoryLeaf {
    const cur = this.meta(workspace)
    requireFact(cur.next_seq > 0, 'unknown_leaf')
    const seq = intParam(rawSeq, 0, cur.next_seq - 1, 'unknown_leaf')
    const row = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)
    requireFact(row, 'unknown_leaf')
    requireFact(!row.redacted, 'already_redacted')
    requireFact(String(row.revision) === String(expectedRevision), 'stale')
    const { revision } = this.bumpRevision(workspace)
    const changed = this.db.run(
      "UPDATE memory_leaves SET text='',tickets='[]',surfaces='[]',agents='[]',tainted=0,redacted=1,edited=0,revision=?,digest='',updated_at=? "+
      'WHERE workspace=? AND seq=? AND revision=? AND redacted=0',
      revision, now, workspace, seq, row.revision
    )
    requireFact(changed === 1, 'stale')
    this.updateAncestorsFromLeaf(workspace, seq, cur.next_seq, 'leaf_changed', revision, now)
    this.db.audit(now, workspace, 'memory.redact', hash(seq, revision))
    return toLeafView(this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, seq)!)
  }

  editNode(workspace:string, rawLevel:unknown, rawLo:unknown, expectedRevision:unknown, rawText:unknown, now:number):MemoryNode {
    const cur = this.meta(workspace)
    const level = intParam(rawLevel, 1, 20, 'unknown_node')
    const span = 1 << level
    requireFact(cur.next_seq >= span, 'unknown_node')
    const lo = intParam(rawLo, 0, cur.next_seq - span, 'unknown_node')
    requireFact(lo % span === 0, 'unknown_node')
    const row = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)
    requireFact(row && row.redacted_count < row.leaf_count, 'unknown_node')
    requireFact(String(row.revision) === String(expectedRevision), 'stale')
    const summary = memoryText(rawText, SUMMARY_LIMIT)
    const half = span >> 1
    const left = this.childFactFromNode(workspace, level - 1, lo)
    const right = this.childFactFromNode(workspace, level - 1, lo + half)
    const tainted = left.tainted | right.tainted
    const { revision } = this.bumpRevision(workspace)
    const changed = this.db.run(
      'UPDATE memory_tree SET summary=?,tainted=?,pinned=1,enriched_rev=0,subtree_rev=?,revision=?,updated_at=? '+
      'WHERE workspace=? AND level=? AND lo=? AND revision=?',
      summary, tainted, revision, revision, now, workspace, level, lo, row.revision
    )
    requireFact(changed === 1, 'stale')
    this.updateAncestorsAboveNode(workspace, level, lo, cur.next_seq, 'leaf_changed', revision, now)
    this.db.audit(now, workspace, 'memory.edit_node', hash(level, lo, revision))
    return toNodeView(this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)!)
  }

  forgetNode(workspace:string, rawLevel:unknown, rawLo:unknown, expectedRevision:unknown, now:number):MemoryNode {
    const cur = this.meta(workspace)
    const level = intParam(rawLevel, 1, 20, 'unknown_node')
    const span = 1 << level
    requireFact(cur.next_seq >= span, 'unknown_node')
    const lo = intParam(rawLo, 0, cur.next_seq - span, 'unknown_node')
    requireFact(lo % span === 0, 'unknown_node')
    const row = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)
    requireFact(row, 'unknown_node')
    requireFact(expectedRevision !== undefined && expectedRevision !== '' && String(row.revision) === String(expectedRevision), 'stale')
    const { revision } = this.bumpRevision(workspace)
    this.recomputeNode(workspace, level, lo, 'forget', revision, now)
    this.updateAncestorsAboveNode(workspace, level, lo, cur.next_seq, 'forget', revision, now)
    this.db.audit(now, workspace, 'memory.forget', hash(level, lo, revision))
    return toNodeView(this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)!)
  }

  // Ablate an entire dyadic subtree [lo..hi]: atomically tombstones every live leaf in [lo..hi],
  // clears all cached summaries/tags/pins/enrichments inside [lo..hi], and rebuilds all ancestor
  // summaries and taint bits so no ablated context survives at any level of the tree.
  ablateNode(workspace:string, rawLevel:unknown, rawLo:unknown, expectedRevision:unknown, now:number):MemoryNode {
    const cur = this.meta(workspace)
    const level = intParam(rawLevel, 1, 20, 'unknown_node')
    const span = 1 << level
    requireFact(cur.next_seq >= span, 'unknown_node')
    const lo = intParam(rawLo, 0, cur.next_seq - span, 'unknown_node')
    requireFact(lo % span === 0, 'unknown_node')
    const hi = lo + span - 1
    const row = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)
    requireFact(row, 'unknown_node')
    requireFact(row.redacted_count < row.leaf_count, 'already_redacted')
    requireFact(expectedRevision !== undefined && expectedRevision !== '' && String(row.revision) === String(expectedRevision), 'stale')
    const { revision } = this.bumpRevision(workspace)
    const changed = this.db.run(
      "UPDATE memory_tree SET summary='',tickets='[]',surfaces='[]',agents='[]',tainted=0,redacted_count=leaf_count,pinned=0,enriched_rev=0,subtree_rev=?,revision=?,updated_at=? "+
      'WHERE workspace=? AND level=? AND lo=? AND revision=? AND redacted_count<leaf_count',
      revision, revision, now, workspace, level, lo, row.revision
    )
    requireFact(changed === 1, 'stale')
    if (level > 1) {
      this.db.run(
        "UPDATE memory_tree SET summary='',tickets='[]',surfaces='[]',agents='[]',tainted=0,redacted_count=leaf_count,pinned=0,enriched_rev=0,subtree_rev=?,revision=?,updated_at=? "+
        'WHERE workspace=? AND level<? AND lo>=? AND hi<=?',
        revision, revision, now, workspace, level, lo, hi
      )
    }
    this.db.run(
      "UPDATE memory_leaves SET text='',tickets='[]',surfaces='[]',agents='[]',tainted=0,redacted=1,edited=0,revision=?,digest='',updated_at=? "+
      'WHERE workspace=? AND seq>=? AND seq<=? AND redacted=0',
      revision, now, workspace, lo, hi
    )
    const cursor = this.cursors.get(workspace)
    if (cursor?.expanded) {
      for (const k of [...cursor.expanded]) {
        const parsed = parseBlockKey(k)
        if (parsed && parsed.level <= level && parsed.lo >= lo && parsed.lo + (1 << parsed.level) - 1 <= hi) {
          cursor.expanded.delete(k)
        }
      }
      if (!cursor.expanded.size) cursor.expanded = undefined
      if (!cursor.zoom && !cursor.query && !cursor.expanded) this.cursors.delete(workspace)
    }
    this.updateAncestorsAboveNode(workspace, level, lo, cur.next_seq, 'leaf_changed', revision, now)
    this.db.audit(now, workspace, 'memory.ablate', hash(level, lo, revision))
    return toNodeView(this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)!)
  }

  // Optimistic CAS for reviewed BYOK compression (G15/G16). Rejects if any leaf
  // in [lo..hi] changed, if already enriched at subtree_rev, or if human-pinned.
  // Model-generated summaries always taint the block and its ancestors until forgotten or human-edited.
  enrichNode(workspace:string, rawLevel:unknown, rawLo:unknown, expectedSubtreeRev:unknown, rawText:unknown, now:number):MemoryNode {
    const cur = this.meta(workspace)
    const level = intParam(rawLevel, 1, 20, 'stale')
    const span = 1 << level
    requireFact(cur.next_seq >= span, 'stale')
    const lo = intParam(rawLo, 0, cur.next_seq - span, 'stale')
    requireFact(lo % span === 0, 'stale')
    const summary = memoryText(rawText, SUMMARY_LIMIT)
    const { revision } = this.bumpRevision(workspace)
    const changed = this.db.run(
      'UPDATE memory_tree SET summary=?,tainted=1,enriched_rev=subtree_rev,revision=?,updated_at=? '+
      'WHERE workspace=? AND level=? AND lo=? AND CAST(subtree_rev AS TEXT)=? AND enriched_rev<subtree_rev AND pinned=0 AND redacted_count<leaf_count',
      summary, revision, now, workspace, level, lo, String(expectedSubtreeRev)
    )
    requireFact(changed === 1, 'stale')
    this.updateAncestorsAboveNode(workspace, level, lo, cur.next_seq, 'child_summary_changed', revision, now)
    this.db.audit(now, workspace, 'memory.enrich', hash(level, lo, expectedSubtreeRev, summary))
    return toNodeView(this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)!)
  }

  // Pick the next internal dyadic block eligible for background AI synthesis.
  // Strictly bottom-up (children must already be enriched, pinned, or have no
  // pair to synthesize) and highest-ready-level, newest-first so newly
  // completed power-of-two spines cascade cleanly without CAS collisions.
  nextPendingRollup(workspace:string, skip?:ReadonlySet<string>):PendingRollup|null {
    // Partial redaction may leave a child empty. Only check availability
    // here, using the children's primary-key ranges. Load the actual summaries
    // below for the chosen pair. A missing child makes the subquery yield NULL.
    type Candidate = Pick<NodeRow,'level'|'lo'|'hi'|'subtree_rev'> & { pair:number|null }
    const candidates = this.db.all<Candidate>(
      `SELECT level,lo,hi,subtree_rev,
        CASE WHEN redacted_count=0 THEN 1
          WHEN level=1 THEN (
            SELECT min(redacted=0 AND text<>'') FROM memory_leaves AS leaf
            WHERE leaf.workspace=n.workspace AND leaf.seq BETWEEN n.lo AND n.hi HAVING count(*)=2
          )
          ELSE (
            SELECT min(redacted_count<leaf_count AND summary<>'') FROM memory_tree AS child
            WHERE child.workspace=n.workspace AND child.level=n.level-1 AND child.lo BETWEEN n.lo AND n.hi HAVING count(*)=2
          )
        END AS pair
      FROM memory_tree AS n
      WHERE workspace=? AND level>=1 AND pinned=0 AND redacted_count<leaf_count AND enriched_rev<subtree_rev
      ORDER BY level DESC, lo DESC`,
      workspace
    )
    if (!candidates.length) return null
    const pending = new Set<string>()
    for (const row of candidates) {
      requireFact(row.pair !== null, 'corrupt_memory_tree')
      if (row.pair) pending.add(`${row.level}:${row.lo}`)
    }
    for (const row of candidates) {
      if (!row.pair || skip?.has(`${row.level}:${row.lo}:${row.subtree_rev}`)) continue
      const half = 1 << (row.level - 1)
      if (row.level > 1) {
        if (pending.has(`${row.level - 1}:${row.lo}`) || pending.has(`${row.level - 1}:${row.lo + half}`)) continue
      }
      const left = this.childFactFromNode(workspace, row.level - 1, row.lo)
      const right = this.childFactFromNode(workspace, row.level - 1, row.lo + half)
      if (!left.summary || !right.summary) continue
      return {
        level:row.level,
        lo:row.lo,
        hi:row.hi,
        subtreeRev:String(row.subtree_rev),
        left:left.summary,
        right:right.summary
      }
    }
    return null
  }

  // Clean workspace memory:
  // - 'compact': drops all redacted tombstones (and optionally keeps only latest `keep` live leaves),
  //   repacks live leaves into 0..M-1, rebuilds dyadic tree atomically, and bumps monotonic revision.
  // - 'clear': deletes all workspace leaves & tree nodes and bumps monotonic revision (preventing ABA CAS).
  clean(workspace:string, mode:unknown, rawKeep:unknown, expectedRevision:unknown, now:number):{ leafCount:number; revision:string } {
    requireFact(mode === 'compact' || mode === 'clear' || mode === 'undo', 'invalid_mode')
    const before = this.meta(workspace)
    requireFact(expectedRevision !== undefined && expectedRevision !== '' && String(before.revision) === String(expectedRevision), 'stale')
    if (mode === 'undo') {
      const saved = this.db.one<{next_seq:number}>('SELECT next_seq FROM temp.prune_undo WHERE workspace=? AND revision=?',workspace,before.revision)
      requireFact(saved,'stale')
      this.db.run('DELETE FROM memory_leaves WHERE workspace=?',workspace)
      this.db.run('DELETE FROM memory_tree WHERE workspace=?',workspace)
      this.db.run('INSERT INTO memory_leaves SELECT * FROM temp.prune_leaves WHERE workspace=?',workspace)
      this.db.run('INSERT INTO memory_tree SELECT * FROM temp.prune_tree WHERE workspace=?',workspace)
      const {revision} = this.bumpRevision(workspace,saved.next_seq)
      // In-flight edits and enrichment for either earlier tree are stale.
      this.db.run('UPDATE memory_leaves SET revision=? WHERE workspace=?',revision,workspace)
      this.db.run('UPDATE memory_tree SET revision=?,subtree_rev=?,enriched_rev=CASE WHEN enriched_rev=subtree_rev THEN ? ELSE 0 END WHERE workspace=?',
        revision,revision,revision,workspace)
      this.cursors.delete(workspace)
      this.db.audit(now,workspace,'memory.undoPrune',hash(revision))
      return {leafCount:saved.next_seq,revision:String(revision)}
    }
    this.cursors.delete(workspace)
    if (mode === 'clear') {
      this.db.run('DELETE FROM memory_leaves WHERE workspace=?', workspace)
      this.db.run('DELETE FROM memory_tree WHERE workspace=?', workspace)
      const { revision } = this.bumpRevision(workspace, 0)
      this.db.audit(now, workspace, 'memory.clear', hash(revision))
      return { leafCount:0, revision:String(revision) }
    }
    const keep = rawKeep !== undefined && rawKeep !== '' ? intParam(rawKeep, 1, MAX_HUMAN_LEAVES, 'bad_range') : MAX_HUMAN_LEAVES
    const pinnedNodes = this.db.all<Pick<NodeRow,'level'|'lo'|'hi'|'summary'>>(
      'SELECT level,lo,hi,summary FROM memory_tree WHERE workspace=? AND pinned=1 AND redacted_count=0 ORDER BY level ASC, lo ASC',
      workspace
    )
    const live = this.db.all<LeafRow>(
      'SELECT * FROM memory_leaves WHERE workspace=? AND redacted=0 ORDER BY seq ASC',
      workspace
    )
    const survivors = live.slice(-keep)
    const { revision:rev } = this.bumpRevision(workspace, survivors.length)
    if (live.length > keep) {
      this.invalidateUndo()
      this.db.run('INSERT INTO temp.prune_undo VALUES(?,?,?,?)',workspace,rev,before.next_seq,live.length-keep)
      this.db.run('INSERT INTO temp.prune_leaves SELECT * FROM memory_leaves WHERE workspace=?',workspace)
      this.db.run('INSERT INTO temp.prune_tree SELECT * FROM memory_tree WHERE workspace=?',workspace)
    }
    this.db.run('DELETE FROM memory_leaves WHERE workspace=?', workspace)
    this.db.run('DELETE FROM memory_tree WHERE workspace=?', workspace)
    const oldToNew = new Map<number,number>()
    for (let i = 0; i < survivors.length; i++) {
      const s = survivors[i]
      oldToNew.set(s.seq, i)
      this.db.run(
        'INSERT INTO memory_leaves(workspace,seq,kind,origin,text,tickets,surfaces,agents,tainted,redacted,edited,revision,digest,created_at,updated_at) '+
        'VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)',
        workspace, i, s.kind, s.origin, s.text, s.tickets, s.surfaces, s.agents,
        s.tainted, s.edited, rev, s.digest, s.created_at, now
      )
      this.updateAncestorsFromLeaf(workspace, i, i + 1, 'append', rev, now)
    }
    for (const p of pinnedNodes) {
      const span = 1 << p.level
      const newLo = oldToNew.get(p.lo)
      const newHi = oldToNew.get(p.hi)
      if (newLo === undefined || newHi === undefined) continue
      if (newHi - newLo + 1 !== span || newLo % span !== 0 || newLo + span > survivors.length) continue
      const updated = this.db.run(
        'UPDATE memory_tree SET summary=?,pinned=1,enriched_rev=0,revision=?,updated_at=? WHERE workspace=? AND level=? AND lo=?',
        p.summary, rev, now, workspace, p.level, newLo
      )
      if (updated === 1) {
        this.updateAncestorsAboveNode(workspace, p.level, newLo, survivors.length, 'child_summary_changed', rev, now)
      }
    }
    this.db.audit(now, workspace, 'memory.compact', hash(survivors.length, rev))
    return { leafCount:survivors.length, revision:String(rev) }
  }

  inspect(workspace:string, rawLevel:unknown, rawLo:unknown, rawQuery:unknown, rawToggle?:unknown, rawCollapse?:unknown) {
    const prev = this.cursors.get(workspace) ?? {}
    const next:InspectorCursor = {}
    const cur = this.meta(workspace)
    if (rawLevel === '') {
      next.zoom = undefined
    } else if (rawLevel !== undefined && rawLo !== undefined && rawLo !== '') {
      const level = intParam(rawLevel, 0, 20, 'unknown_node')
      const span = 1 << level
      if (cur.next_seq >= span) {
        const lo = intParam(rawLo, 0, cur.next_seq - span, 'unknown_node')
        if (lo % span === 0) next.zoom = { level, lo }
      }
    } else if (prev.zoom) {
      const span = 1 << prev.zoom.level
      if (cur.next_seq >= prev.zoom.lo + span) next.zoom = prev.zoom
    }
    if (rawQuery !== undefined) {
      if (typeof rawQuery === 'string' && rawQuery.trim()) next.query = clean(rawQuery, QUERY_LIMIT)
    } else if (prev.query) {
      next.query = prev.query
    }
    const expanded = new Set<string>()
    if (rawCollapse !== 'all' && prev.expanded) {
      for (const key of prev.expanded) {
        const parsed = parseBlockKey(key)
        if (parsed && cur.next_seq >= parsed.lo + (1 << parsed.level)) expanded.add(key)
      }
    }
    if (typeof rawToggle === 'string' && rawToggle.trim()) {
      const parsed = parseBlockKey(rawToggle)
      requireFact(parsed, 'unknown_node')
      const span = 1 << parsed.level
      requireFact(cur.next_seq >= parsed.lo + span, 'unknown_node')
      const canonical = `${parsed.level}:${parsed.lo}`
      if (expanded.has(canonical)) {
        const hi = parsed.lo + span - 1
        for (const key of [...expanded]) {
          const child = parseBlockKey(key)
          if (child && child.level <= parsed.level && child.lo >= parsed.lo && child.lo + (1 << child.level) - 1 <= hi) {
            expanded.delete(key)
          }
        }
      } else {
        while (expanded.size >= MAX_EXPANDED_NODES) {
          const oldest = expanded.values().next().value
          if (oldest === undefined) break
          expanded.delete(oldest)
        }
        expanded.add(canonical)
      }
    }
    if (expanded.size > 0) next.expanded = expanded
    if (next.zoom || next.query || next.expanded) this.cursors.set(workspace, next)
    else this.cursors.delete(workspace)
  }

  private expandBlock(workspace:string, level:number, lo:number):MemoryExpansion|null {
    const span = 1 << level
    const half = span >> 1
    if (level >= 2) {
      const left = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level - 1, lo)
      const right = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level - 1, lo + half)
      if (!left && !right) return null
      const children:MemoryNode[] = []
      if (left) children.push(toNodeView(left))
      if (right) children.push(toNodeView(right))
      return { children, leaves:[] }
    }
    if (level === 1) {
      const leaves = this.db.all<LeafRow>(
        'SELECT * FROM memory_leaves WHERE workspace=? AND seq>=? AND seq<=? ORDER BY seq ASC',
        workspace, lo, lo + 1
      ).map(toLeafView)
      return leaves.length ? { children:[], leaves } : null
    }
    return null
  }

  private loadFrontierBlock(workspace:string, level:number, lo:number):MemoryFrontierItem|null {
    if (level === 0) {
      const leaf = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, lo)
      if (!leaf || leaf.redacted) return null
      const v = toLeafView(leaf)
      return {
        kind:'leaf', level:0, lo:v.seq, hi:v.seq, text:v.text,
        tickets:v.tickets, surfaces:v.surfaces, agents:v.agents,
        tainted:v.tainted, pinned:false, enriched:false, revision:v.revision
      }
    }
    const node = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)
    if (!node || node.redacted_count >= node.leaf_count) return null
    const v = toNodeView(node)
    return {
      kind:'node', level:v.level, lo:v.lo, hi:v.hi, text:v.summary,
      tickets:v.tickets, surfaces:v.surfaces, agents:v.agents,
      tainted:v.tainted, pinned:v.pinned, enriched:v.enriched, revision:v.subtreeRev
    }
  }

  private compactFrontierToBudget(items:MemoryFrontierItem[], budgetChars:number):{ items:MemoryFrontierItem[]; chars:number } {
    const measure = (list:readonly MemoryFrontierItem[]) =>
      list.reduce((sum, item) => sum + item.text.length + 18, 0)

    const out = items.map(item => ({ ...item }))
    // Only evict oldest roots if even the minimum readable floor per root cannot fit.
    while (out.length > 1 && out.length * (WAKE_MIN_BLOCK_CHARS + 18) > budgetChars) {
      out.shift()
    }
    if (out.length === 1) {
      if (measure(out) > budgetChars) {
        const room = Math.max(1, budgetChars - 18)
        out[0] = { ...out[0], text:clipClause(out[0].text, room) }
      }
      return { items:out, chars:Math.min(budgetChars, measure(out)) }
    }

    const totalTextBudget = Math.max(out.length, budgetChars - out.length * 18)
    const n = out.length
    // Recency-weighted water-filling: older roots stay present with a clean summary
    // prefix while newer roots keep maximum fidelity, preserving 100% range coverage.
    const weights = out.map((_, i) => n + i)
    const locked = new Array<boolean>(n).fill(false)
    const caps = new Array<number>(n).fill(0)
    let remaining = totalTextBudget
    while (true) {
      let weightSum = 0
      for (let i = 0; i < n; i++) if (!locked[i]) weightSum += weights[i]
      if (weightSum <= 0) break
      let newlyLocked = false
      for (let i = 0; i < n; i++) {
        if (locked[i]) continue
        const share = Math.max(1, Math.floor((remaining * weights[i]) / weightSum))
        if (out[i].text.length <= share) {
          caps[i] = out[i].text.length
          remaining -= caps[i]
          locked[i] = true
          newlyLocked = true
        }
      }
      if (!newlyLocked) {
        let assigned = 0
        const active:number[] = []
        for (let i = 0; i < n; i++) {
          if (locked[i]) continue
          active.push(i)
          caps[i] = Math.max(1, Math.floor((remaining * weights[i]) / weightSum))
          assigned += caps[i]
        }
        let leftover = remaining - assigned
        // Give rounding remainder to newest active items first.
        for (let k = active.length - 1; k >= 0 && leftover > 0; k--) {
          const idx = active[k]
          if (caps[idx] < out[idx].text.length) {
            caps[idx] += 1
            leftover -= 1
          }
        }
        break
      }
    }

    for (let i = 0; i < n; i++) {
      if (out[i].text.length > caps[i]) {
        out[i] = { ...out[i], text:clipClause(out[i].text, caps[i]) }
      }
    }
    let chars = measure(out)
    while (chars > budgetChars) {
      let longestIdx = -1
      for (let i = 0; i < out.length; i++) {
        if (out[i].text.length > 1 && (longestIdx === -1 || out[i].text.length > out[longestIdx].text.length)) {
          longestIdx = i
        }
      }
      if (longestIdx === -1) break
      out[longestIdx] = { ...out[longestIdx], text:clipClause(out[longestIdx].text, out[longestIdx].text.length - 1) }
      chars = measure(out)
    }
    return { items:out, chars }
  }

  // Logarithmic wake frontier with top-down greedy rightmost splitting:
  // starts from the coarsest dyadic cover of [0, total) and progressively splits
  // the rightmost internal block while within budgetChars until WAKE_TAIL_LEAVES
  // verbatim live leaves are exposed. If even the coarsest cover exceeds budgetChars,
  // compacts older blocks proportionally rather than evicting early history.
  wake(workspace:string, budgetChars=WAKE_BUDGET_CHARS):{ items:MemoryFrontierItem[]; chars:number } {
    const total = this.meta(workspace).next_seq
    if (total === 0 || budgetChars <= 0) return { items:[], chars:0 }

    const measure = (list:readonly MemoryFrontierItem[]) =>
      list.reduce((sum, item) => sum + item.text.length + 18, 0)

    const items:MemoryFrontierItem[] = []
    for (const b of dyadicBlocks(total)) {
      const loaded = this.loadFrontierBlock(workspace, b.level, b.lo)
      if (loaded) items.push(loaded)
    }
    if (!items.length) return { items:[], chars:0 }

    let chars = measure(items)
    if (chars > budgetChars) {
      return this.compactFrontierToBudget(items, budgetChars)
    }

    const trailingLeafCount = (list:readonly MemoryFrontierItem[]):number => {
      let count = 0
      for (let i = list.length - 1; i >= 0 && list[i].level === 0; i--) count++
      return count
    }

    // Bound iterations defensively (a split reduces max level and exposes at most WAKE_TAIL_LEAVES leaves).
    for (let step = 0; step < 64 && trailingLeafCount(items) < WAKE_TAIL_LEAVES; step++) {
      let splitIdx = -1
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].level > 0) {
          splitIdx = i
          break
        }
      }
      if (splitIdx === -1) break
      const target = items[splitIdx]
      const childLevel = target.level - 1
      const half = 1 << childLevel
      const replacement:MemoryFrontierItem[] = []
      const left = this.loadFrontierBlock(workspace, childLevel, target.lo)
      const right = this.loadFrontierBlock(workspace, childLevel, target.lo + half)
      if (left) replacement.push(left)
      if (right) replacement.push(right)

      const delta = measure(replacement) - (target.text.length + 18)
      if (chars + delta > budgetChars) break
      items.splice(splitIdx, 1, ...replacement)
      chars += delta
    }

    return { items, chars }
  }

  private attachSpan(workspace:string, node:MemoryNode):MemoryNode {
    const span = this.db.one<{ firstAt:number|null; lastAt:number|null }>(
      'SELECT min(created_at) AS firstAt, max(created_at) AS lastAt FROM memory_leaves WHERE workspace=? AND seq>=? AND seq<=?',
      workspace, node.lo, node.hi
    )
    return {
      ...node,
      firstAt: span?.firstAt ?? undefined,
      lastAt: span?.lastAt ?? undefined
    }
  }

  zoom(workspace:string, rawLevel:unknown, rawLo:unknown):MemoryFocus {
    const cur = this.meta(workspace)
    requireFact(cur.next_seq > 0, 'unknown_node')
    const level = intParam(rawLevel, 0, 20, 'unknown_node')
    const span = 1 << level
    requireFact(cur.next_seq >= span, 'unknown_node')
    const lo = intParam(rawLo, 0, cur.next_seq - span, 'unknown_node')
    requireFact(lo % span === 0, 'unknown_node')
    if (level === 0) {
      const leaf = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, lo)
      requireFact(leaf, 'unknown_node')
      return { node:{ ...leafAsRootNode(leaf), firstAt:leaf.created_at, lastAt:leaf.created_at }, children:[], leaves:[toLeafView(leaf)] }
    }
    const row = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level, lo)
    requireFact(row, 'unknown_node')
    const node = this.attachSpan(workspace, toNodeView(row))
    const half = span >> 1
    const children:MemoryNode[] = []
    if (level >= 2) {
      const left = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level - 1, lo)
      const right = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, level - 1, lo + half)
      if (left) children.push(this.attachSpan(workspace, toNodeView(left)))
      if (right) children.push(this.attachSpan(workspace, toNodeView(right)))
    }
    // Include raw leaves directly for blocks up to 16 leaves (level <= 4); larger blocks step through dyadic children.
    const leaves = level <= 4
      ? this.db.all<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq>=? AND seq<=? ORDER BY seq ASC', workspace, lo, row.hi).map(toLeafView)
      : []
    return { node, children, leaves }
  }

  // Guaranteed O(N * |tokens|) linear-time search without backtracking RegExp (ReDoS-safe).
  // Ranks exact-AND matches first (newest-first), then inflection/stem-AND matches, and
  // falls back to scored partial matching on multi-token queries when strict AND yields 0 hits.
  recall(workspace:string, rawQuery:unknown, limit=24, offset=0):MemoryRecall {
    const query = clean(rawQuery, QUERY_LIMIT)
    const tokens = tokenizeQuery(query)
    if (!tokens.length) return { query:'', total:0, items:[] }
    const capped = Math.min(48, Math.max(1, Math.floor(limit)))
    const safeOffset = Math.max(0, Math.floor(offset))
    const rows = this.db.tuples(
      'SELECT '+recallFields.join(',')+' FROM memory_leaves WHERE workspace=? AND redacted=0 ORDER BY seq DESC',workspace
    )
    const toLeaf = (row:unknown[]):MemoryLeaf => {
      const leaf:Fields = {}
      for (let i = 0; i < recallFields.length; i++) leaf[recallFields[i]] = row[i]
      return toLeafView(leaf as LeafFields)
    }

    const exactRows:unknown[][] = []
    const stemRows:unknown[][] = []
    const partialRows:Array<{ row:unknown[]; score:number }> = []
    const canPartial = tokens.length >= 2
    const minPartial = tokens.length === 2 ? 1 : Math.ceil(tokens.length / 2)
    const hasStemCandidate = tokens.some(t => !t.quoted && t.stem.length >= 3 && /^[a-z]+$/.test(t.text))

    for (const row of rows) {
      const hay = row.slice(0, searchFields.length).join(' ').toLowerCase()
      let exactCount = 0
      let quotedOk = true
      for (const t of tokens) {
        if (hay.includes(t.text)) {
          exactCount++
        } else if (t.quoted) {
          quotedOk = false
          break
        }
      }
      if (!quotedOk) continue
      if (exactCount === tokens.length) {
        exactRows.push(row)
        continue
      }
      if (hasStemCandidate) {
        const words = extractAsciiWords(hay)
        let stemMatched = 0
        let substantiveMatched = 0
        for (const t of tokens) {
          if (matchesTokenByStem(t, hay, words)) {
            stemMatched++
            if (t.text.length >= 3) substantiveMatched++
          }
        }
        if (stemMatched === tokens.length) {
          stemRows.push(row)
          continue
        }
        if (canPartial && stemMatched >= minPartial && (tokens.length >= 3 || substantiveMatched >= 1)) {
          partialRows.push({ row, score:stemMatched })
        }
      } else if (canPartial && exactCount >= minPartial) {
        let substantive = 0
        for (const t of tokens) if (t.text.length >= 3 && hay.includes(t.text)) substantive++
        if (tokens.length >= 3 || substantive >= 1) {
          partialRows.push({ row, score:exactCount })
        }
      }
    }

    let ordered:unknown[][]
    let matchMode:'exact'|'stem'|'partial'|undefined
    if (exactRows.length > 0 || stemRows.length > 0) {
      ordered = stemRows.length ? [...exactRows, ...stemRows] : exactRows
      matchMode = exactRows.length > 0 ? 'exact' : 'stem'
    } else if (partialRows.length > 0) {
      partialRows.sort((a, b) => b.score - a.score)
      ordered = partialRows.map(x => x.row)
      matchMode = 'partial'
    } else {
      ordered = []
    }

    const total = ordered.length
    const page = ordered.slice(safeOffset, safeOffset + capped).map(toLeaf)
    const out:MemoryRecall = { query, total, offset:safeOffset, items:page, truncated:safeOffset + page.length < total }
    if (matchMode) out.matchMode = matchMode
    return out
  }

  // Export non-redacted leaves and pinned summaries in chronological order.
  // Ablated/redacted entries are never included. When maxBytes is specified,
  // enforces a strict UTF-8 JSON byte budget and revision-consistent pagination.
  exportLog(workspace:string, options?:MemoryExportOptions):MemoryExport {
    const cur = this.meta(workspace)
    const revStr = String(cur.revision)
    if (options?.revision !== undefined) {
      requireFact(options.revision === revStr, 'revision_changed')
    }
    const afterSeq = options?.afterSeq ?? -1
    const pinnedOffset = options?.pinnedOffset ?? 0
    const budget = options?.maxBytes !== undefined ? Math.max(4096, options.maxBytes) : Number.POSITIVE_INFINITY

    const totalLeaves = Number(this.db.one<{ n:number }>(
      'SELECT COUNT(*) AS n FROM memory_leaves WHERE workspace=? AND redacted=0',
      workspace
    )?.n ?? 0)
    const totalPinned = Number(this.db.one<{ n:number }>(
      'SELECT COUNT(*) AS n FROM memory_tree WHERE workspace=? AND pinned=1 AND redacted_count=0',
      workspace
    )?.n ?? 0)

    const shellBytes = Buffer.byteLength(JSON.stringify({
      version:1,
      workspace,
      revision:revStr,
      leafCount:totalLeaves,
      pinnedCount:totalPinned,
      leaves:[],
      pinnedNodes:[],
      hasMore:true,
      nextAfterSeq:Math.max(afterSeq, 1_000_000),
      nextPinnedOffset:Math.max(pinnedOffset, 1_000_000)
    }), 'utf8')
    let bytes = shellBytes

    const leaves:MemoryExportLeaf[] = []
    let cursorSeq = afterSeq
    let moreLeaves = false
    if (pinnedOffset === 0) {
      const CHUNK = 512
      leafLoop: while (true) {
        const batch = this.db.all<LeafRow>(
          'SELECT * FROM memory_leaves WHERE workspace=? AND redacted=0 AND seq>? ORDER BY seq ASC LIMIT ?',
          workspace, cursorSeq, CHUNK
        )
        if (!batch.length) break
        for (const row of batch) {
          const leaf:MemoryExportLeaf = {
            seq:row.seq,
            kind:row.kind,
            origin:row.origin,
            text:row.text,
            tickets:parseTags(row.tickets),
            surfaces:parseTags(row.surfaces),
            agents:parseTags(row.agents),
            tainted:row.tainted !== 0,
            edited:row.edited !== 0,
            createdAt:row.created_at,
            updatedAt:row.updated_at
          }
          const itemBytes = Buffer.byteLength(JSON.stringify(leaf), 'utf8') + (leaves.length > 0 ? 1 : 0)
          if (bytes + itemBytes > budget && leaves.length > 0) {
            moreLeaves = true
            break leafLoop
          }
          leaves.push(leaf)
          bytes += itemBytes
          cursorSeq = row.seq
        }
        if (batch.length < CHUNK) break
      }
    }

    const pinnedNodes:MemoryExportPinnedNode[] = []
    let nextPinned = pinnedOffset
    let morePinned = false
    if (!moreLeaves) {
      const PCHUNK = 256
      pinnedLoop: while (true) {
        const batch = this.db.all<Pick<NodeRow,'level'|'lo'|'hi'|'summary'|'tainted'>>(
          'SELECT level,lo,hi,summary,tainted FROM memory_tree WHERE workspace=? AND pinned=1 AND redacted_count=0 ORDER BY level ASC, lo ASC LIMIT ? OFFSET ?',
          workspace, PCHUNK, nextPinned
        )
        if (!batch.length) break
        for (const n of batch) {
          const item:MemoryExportPinnedNode = {
            level:n.level, lo:n.lo, hi:n.hi, summary:n.summary, tainted:n.tainted !== 0
          }
          const itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8') + (pinnedNodes.length > 0 ? 1 : 0)
          if (bytes + itemBytes > budget && (leaves.length > 0 || pinnedNodes.length > 0)) {
            morePinned = true
            break pinnedLoop
          }
          pinnedNodes.push(item)
          bytes += itemBytes
          nextPinned++
        }
        if (batch.length < PCHUNK) break
      }
    }

    const hasMore = moreLeaves || morePinned
    const out:MemoryExport = {
      version:1,
      workspace,
      revision:revStr,
      leafCount:totalLeaves,
      pinnedCount:totalPinned,
      leaves,
      pinnedNodes,
      hasMore
    }
    if (hasMore) {
      out.nextAfterSeq = cursorSeq
      out.nextPinnedOffset = nextPinned
    }
    return out
  }

  // Import a portable ChiefMem export snapshot into a workspace, preserving
  // deduplication, taint boundaries, and aligned pinned summaries.
  importLog(workspace:string, raw:unknown, now:number):{ imported:number; skipped:number; leafCount:number; revision:string } {
    requireFact(raw && typeof raw === 'object' && !Array.isArray(raw), 'invalid_export')
    const data = raw as Record<string, unknown>
    requireFact(Array.isArray(data.leaves), 'invalid_export')
    const validKinds = new Set<MemoryKind>(['note', 'ticket', 'task', 'decision', 'question'])
    const validOrigins = new Set<MemoryOrigin>(['human', 'system', 'agent', 'cli', 'provider'])
    const wasEmpty = this.meta(workspace).next_seq === 0
    const oldToNew = new Map<number, number>()
    let imported = 0
    let skipped = 0

    for (const item of data.leaves) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) { skipped++; continue }
      const rec = item as Record<string, unknown>
      const kind = validKinds.has(rec.kind as MemoryKind) ? (rec.kind as MemoryKind) : 'note'
      const origin = validOrigins.has(rec.origin as MemoryOrigin) ? (rec.origin as MemoryOrigin) : 'human'
      const text = clean(rec.text, LEAF_LIMIT)
      if (!text) { skipped++; continue }
      const seq = this.append({
        workspace,
        kind,
        origin,
        text,
        tickets: Array.isArray(rec.tickets) ? rec.tickets.filter((x):x is string => typeof x === 'string') : undefined,
        surfaces: Array.isArray(rec.surfaces) ? rec.surfaces.filter((x):x is string => typeof x === 'string') : undefined,
        agents: Array.isArray(rec.agents) ? rec.agents.filter((x):x is string => typeof x === 'string') : undefined,
        tainted: origin === 'human' ? Boolean(rec.tainted) : true,
        now: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) && rec.createdAt > 0 ? Math.floor(rec.createdAt) : now
      })
      if (seq === null) {
        skipped++
      } else {
        imported++
        if (typeof rec.seq === 'number' && Number.isInteger(rec.seq)) oldToNew.set(rec.seq, seq)
      }
    }

    const cur = this.meta(workspace)
    if (wasEmpty && Array.isArray(data.pinnedNodes) && cur.next_seq > 1) {
      for (const rawNode of data.pinnedNodes) {
        if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) continue
        const p = rawNode as Record<string, unknown>
        const level = typeof p.level === 'number' && Number.isInteger(p.level) && p.level >= 1 && p.level <= 20 ? p.level : 0
        const oldLo = typeof p.lo === 'number' && Number.isInteger(p.lo) ? p.lo : -1
        const oldHi = typeof p.hi === 'number' && Number.isInteger(p.hi) ? p.hi : -1
        const summary = clean(p.summary, SUMMARY_LIMIT)
        if (!level || oldLo < 0 || oldHi < oldLo || !summary) continue
        const span = 1 << level
        const newLo = oldToNew.get(oldLo)
        const newHi = oldToNew.get(oldHi)
        if (newLo === undefined || newHi === undefined) continue
        if (newHi - newLo + 1 !== span || newLo % span !== 0 || newLo + span > cur.next_seq) continue
        const { revision } = this.bumpRevision(workspace)
        const updated = this.db.run(
          'UPDATE memory_tree SET summary=?,pinned=1,enriched_rev=0,revision=?,updated_at=? WHERE workspace=? AND level=? AND lo=?',
          summary, revision, now, workspace, level, newLo
        )
        if (updated === 1) {
          this.updateAncestorsAboveNode(workspace, level, newLo, cur.next_seq, 'child_summary_changed', revision, now)
        }
      }
    }
    const finalMeta = this.meta(workspace)
    this.db.audit(now, workspace, 'memory.import', hash(imported, skipped, finalMeta.revision))
    return { imported, skipped, leafCount:finalMeta.next_seq, revision:String(finalMeta.revision) }
  }

  roots(workspace:string):MemoryNode[] {
    const total = this.meta(workspace).next_seq
    if (total === 0) return []
    const out:MemoryNode[] = []
    for (const b of dyadicBlocks(total)) {
      if (b.level === 0) {
        const leaf = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, b.lo)
        if (leaf) out.push({ ...leafAsRootNode(leaf), firstAt:leaf.created_at, lastAt:leaf.created_at })
      } else {
        const node = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, b.level, b.lo)
        if (node) out.push(this.attachSpan(workspace, toNodeView(node)))
      }
    }
    return out
  }

  project(workspace:string, audience:'desktop'|'relay'='desktop'):MemoryView {
    if (!workspace) {
      return {
        workspace:'', revision:'0', leafCount:0, liveCount:0, redactedCount:0, nodeCount:0,
        maxLeaves:MAX_AUTO_LEAVES,
        wakeChars:0, budgetChars:WAKE_BUDGET_CHARS, wake:[], roots:[], nodes:[], recent:[], focus:null, matches:null, disclosed:{}
      }
    }
    const cur = this.meta(workspace)
    const cursor = audience === 'desktop' ? this.cursors.get(workspace) : undefined
    const cacheKey = audience + ':' + workspace
    const cached = this.views.get(cacheKey)
    if (cached && cached.cursor === cursor && cached.view.revision === String(cur.revision)) return cached.view
    const counts = this.db.one<{ redacted:number; firstAt:number|null; lastAt:number|null }>(
      'SELECT coalesce(sum(redacted),0) AS redacted, min(created_at) AS firstAt, max(created_at) AS lastAt FROM memory_leaves WHERE workspace=?',
      workspace
    )
    const redactedCount = Number(counts?.redacted ?? 0)
    const liveCount = Math.max(0, cur.next_seq - redactedCount)
    const nodeCount = Number(this.db.one<{ n:number }>('SELECT count(*) AS n FROM memory_tree WHERE workspace=?', workspace)?.n ?? 0)
    const { items:wake, chars:wakeChars } = this.wake(workspace, WAKE_BUDGET_CHARS)
    // The phone renders Wake. Local history, searches and zoom state stay on the Mac.
    const roots = audience === 'desktop' ? this.roots(workspace) : []
    const recent = audience === 'desktop' ? this.db.all<LeafRow>(
      'SELECT * FROM memory_leaves WHERE workspace=? ORDER BY seq DESC LIMIT 32',
      workspace
    ).map(toLeafView) : []

    let focus:MemoryFocus|null = null
    if (cursor?.zoom) {
      try { focus = this.zoom(workspace, cursor.zoom.level, cursor.zoom.lo) }
      catch { focus = null }
    }
    let nodes:MemoryNode[] = []
    if (audience === 'desktop' && cur.next_seq > 1) {
      const rangeLo = focus ? focus.node.lo : 0
      const rangeHi = focus ? focus.node.hi : cur.next_seq - 1
      const span = Math.max(1, rangeHi - rangeLo + 1)
      const maxLevel = Math.max(1, Math.floor(Math.log2(span)))
      const minLevel = Math.max(1, maxLevel - 5)
      nodes = this.db.all<NodeRow>(
        'SELECT * FROM memory_tree WHERE workspace=? AND level>=? AND level<=? AND lo>=? AND hi<=? ORDER BY level DESC, lo ASC LIMIT 128',
        workspace, minLevel, maxLevel, rangeLo, rangeHi
      ).map(toNodeView)
    }
    const matches = cursor?.query ? this.recall(workspace, cursor.query, 24) : null
    const disclosed:Record<string,MemoryExpansion> = {}
    if (cursor?.expanded) {
      for (const key of cursor.expanded) {
        const parsed = parseBlockKey(key)
        if (!parsed || cur.next_seq < parsed.lo + (1 << parsed.level)) continue
        const block = this.expandBlock(workspace, parsed.level, parsed.lo)
        if (block) disclosed[key] = block
      }
    }

    const view:MemoryView = {
      workspace,
      revision:String(cur.revision),
      leafCount:cur.next_seq,
      liveCount,
      redactedCount,
      nodeCount,
      maxLeaves:MAX_AUTO_LEAVES,
      wakeChars,
      budgetChars:WAKE_BUDGET_CHARS,
      wake,
      roots,
      nodes,
      recent,
      firstAt:counts?.firstAt ?? undefined,
      lastAt:counts?.lastAt ?? undefined,
      focus,
      matches,
      disclosed
    }
    if (audience === 'desktop') {
      const undo = this.db.one<{removed:number}>('SELECT removed FROM temp.prune_undo WHERE workspace=? AND revision=?',workspace,cur.revision)
      if (undo) view.undoPrune = undo.removed
    }
    if (this.views.size >= 8 && !this.views.has(cacheKey)) {
      const oldest = this.views.keys().next().value
      if (oldest !== undefined) this.views.delete(oldest)
    }
    this.views.set(cacheKey, { cursor, view })
    return view
  }
}
