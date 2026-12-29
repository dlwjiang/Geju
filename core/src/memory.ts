import type {
  MemoryExpansion, MemoryFocus, MemoryFrontierItem, MemoryKind, MemoryLeaf, MemoryNode, MemoryOrigin, MemoryRecall, MemoryView
} from '../../protocol/types.ts'
import type { Ledger } from './database.ts'
import { clean, hash, message, requireFact, sliceUnits, wellFormed } from './domain.ts'

export const WAKE_TAIL_LEAVES = 6
export const WAKE_BUDGET_CHARS = 3200
export const MAX_AUTO_LEAVES = 4096
export const MAX_HUMAN_LEAVES = 4224
export const LEAF_LIMIT = 280
export const SUMMARY_LIMIT = 280
export const QUERY_LIMIT = 160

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

function toLeafView(row:LeafRow):MemoryLeaf {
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

function tokenizeQuery(raw:string):string[] {
  const q = clean(raw, QUERY_LIMIT).toLowerCase()
  if (!q) return []
  const tokens:string[] = []
  const pattern = /"([^"]+)"|(\S+)/g
  let match:RegExpExecArray|null
  while ((match = pattern.exec(q)) !== null) {
    const token = (match[1] || match[2] || '').trim()
    if (token && !tokens.includes(token)) tokens.push(token)
    if (tokens.length >= 8) break
  }
  return tokens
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
    const noisePredicate = "kind='question' AND origin='system' AND edited=0 AND text LIKE '%: Needs input — %'"
    const spaces = this.db.all<{ workspace:string }>(
      `SELECT DISTINCT workspace FROM memory_leaves WHERE ${noisePredicate}`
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
          return !(row.kind === 'question' && row.origin === 'system' && row.edited === 0 && row.text.includes(': Needs input — '))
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
    const candidates = this.db.all<Pick<NodeRow,'level'|'lo'|'hi'|'redacted_count'|'leaf_count'|'subtree_rev'>>(
      'SELECT level,lo,hi,redacted_count,leaf_count,subtree_rev FROM memory_tree '+
      'WHERE workspace=? AND level>=1 AND pinned=0 AND redacted_count<leaf_count AND enriched_rev<subtree_rev '+
      'ORDER BY level DESC, lo DESC',
      workspace
    )
    if (!candidates.length) return null
    const eligible:typeof candidates = []
    const pending = new Set<string>()
    for (const row of candidates) {
      if (row.redacted_count > 0) {
        const half = 1 << (row.level - 1)
        const left = this.childFactFromNode(workspace, row.level - 1, row.lo)
        const right = this.childFactFromNode(workspace, row.level - 1, row.lo + half)
        if (!left.summary || !right.summary) continue
      }
      eligible.push(row)
      pending.add(`${row.level}:${row.lo}`)
    }
    for (const row of eligible) {
      if (skip?.has(`${row.level}:${row.lo}:${row.subtree_rev}`)) continue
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

  wake(workspace:string, budgetChars=WAKE_BUDGET_CHARS):{ items:MemoryFrontierItem[]; chars:number } {
    const total = this.meta(workspace).next_seq
    if (total === 0 || budgetChars <= 0) return { items:[], chars:0 }
    const build = (tailLeaves:number):MemoryFrontierItem[] => {
      const tail = Math.min(total, Math.max(0, tailLeaves))
      const prefixCount = total - tail
      const out:MemoryFrontierItem[] = []
      for (const b of dyadicBlocks(prefixCount)) {
        if (b.level === 0) {
          const leaf = this.db.one<LeafRow>('SELECT * FROM memory_leaves WHERE workspace=? AND seq=?', workspace, b.lo)
          if (!leaf || leaf.redacted) continue
          const v = toLeafView(leaf)
          out.push({
            kind:'leaf', level:0, lo:b.lo, hi:b.lo, text:v.text,
            tickets:v.tickets, surfaces:v.surfaces, agents:v.agents,
            tainted:v.tainted, pinned:false, enriched:false, revision:v.revision
          })
        } else {
          const node = this.db.one<NodeRow>('SELECT * FROM memory_tree WHERE workspace=? AND level=? AND lo=?', workspace, b.level, b.lo)
          if (!node || node.redacted_count >= node.leaf_count) continue
          const v = toNodeView(node)
          out.push({
            kind:'node', level:v.level, lo:v.lo, hi:v.hi, text:v.summary,
            tickets:v.tickets, surfaces:v.surfaces, agents:v.agents,
            tainted:v.tainted, pinned:v.pinned, enriched:v.enriched, revision:v.subtreeRev
          })
        }
      }
      if (tail > 0) {
        const rows = this.db.all<LeafRow>(
          'SELECT * FROM memory_leaves WHERE workspace=? AND seq>=? ORDER BY seq ASC',
          workspace, prefixCount
        )
        for (const leaf of rows) {
          if (leaf.redacted) continue
          const v = toLeafView(leaf)
          out.push({
            kind:'leaf', level:0, lo:v.seq, hi:v.seq, text:v.text,
            tickets:v.tickets, surfaces:v.surfaces, agents:v.agents,
            tainted:v.tainted, pinned:false, enriched:false, revision:v.revision
          })
        }
      }
      return out
    }

    const measure = (items:readonly MemoryFrontierItem[]) =>
      items.reduce((sum, item) => sum + item.text.length + 18, 0)

    let items = build(WAKE_TAIL_LEAVES)
    let chars = measure(items)
    if (chars > budgetChars) {
      items = build(0)
      chars = measure(items)
      while (items.length > 1 && chars > budgetChars) {
        items.shift()
        chars = measure(items)
      }
      if (items.length === 1 && chars > budgetChars) {
        const room = Math.max(1, budgetChars - 18)
        items[0] = { ...items[0], text:clipClause(items[0].text, room) }
        chars = Math.min(budgetChars, measure(items))
      }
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
  recall(workspace:string, rawQuery:unknown, limit=24):MemoryRecall {
    const query = clean(rawQuery, QUERY_LIMIT)
    const tokens = tokenizeQuery(query)
    if (!tokens.length) return { query:'', total:0, items:[] }
    const capped = Math.min(48, Math.max(1, limit))
    const rows = this.db.all<LeafRow>(
      'SELECT * FROM memory_leaves WHERE workspace=? AND redacted=0 ORDER BY seq DESC',
      workspace
    )
    const items:MemoryLeaf[] = []
    let total = 0
    for (const row of rows) {
      const hay = (row.text + ' ' + row.kind + ' ' + row.origin + ' ' + row.tickets + ' ' + row.surfaces + ' ' + row.agents).toLowerCase()
      if (tokens.every(t => hay.includes(t))) {
        total++
        if (items.length < capped) items.push(toLeafView(row))
      }
    }
    return { query, total, items, truncated:total > items.length }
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
