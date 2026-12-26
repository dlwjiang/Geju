// The UI bundle imports only types from protocol. Contract tests compare this
// limit with both persisted text fields and check non-BMP input.
export const MEMORY_TEXT_LIMIT = 280
export const memoryLength = (text:string) => Array.from(text.trim().normalize('NFC')).length

export type EditTarget = { key:string; revision:string; seq?:number; level?:number; lo?:number }
export type Draft = { text:string; nonce?:string; error?:string }
export type EditDraft = Draft & EditTarget
export type MemoryDrafts = { note:Draft; edit?:EditDraft }
export type MemoryReceipt = {
  workspace:string; action:'memoryNote'|'memoryEdit'; nonce:string; ok:boolean; error?:string
}
const empty:MemoryDrafts = { note:{ text:'' } }
export const pending = (draft:Draft) => Boolean(draft.nonce && !draft.error)

export function saveError(error?:string) {
  switch (error) {
    case 'outcome_unknown': return 'No receipt. Retry to check the same save.'
    case 'stale': return 'This entry changed. Copy your draft and reopen the current entry.'
    case 'memory_text_too_long': return 'Shorten the text before saving.'
    case 'memory_full': return 'Memory is full. Make room and retry.'
    case 'controller_offline': return 'Controller offline. Retry after reconnecting.'
    case 'invalid_text': return 'Remove unsupported control characters and retry.'
    default: return error ? 'Save failed. Your draft is still here.' : ''
  }
}

// Native mirrors the draft in memory. Changing documents must not discard text
// or let a late receipt clear text typed into a different version of it.
export class MemoryDraftStore {
  private drafts = new Map<string, MemoryDrafts>()
  private listeners = new Set<() => void>()
  private mirror?:(workspace:string, draft:MemoryDrafts) => void
  constructor(mirror?:(workspace:string, draft:MemoryDrafts) => void) {
    this.mirror = mirror
  }
  restore(saved:Record<string,MemoryDrafts>) {
    // Never automatically replay a request whose receipt crossed a reload.
    const restoreDraft = <T extends Draft>(draft:T) => pending(draft)
      ? { ...draft, error:'outcome_unknown' } : draft
    for (const [workspace, entry] of Object.entries(saved)) {
      if (!entry?.note || this.drafts.has(workspace)) continue
      this.drafts.set(workspace,{ note:restoreDraft(entry.note), edit:entry.edit && restoreDraft(entry.edit) })
    }
  }
  subscribe = (notify:() => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }
  read(workspace:string) { return this.drafts.get(workspace) ?? empty }
  private update(workspace:string, patch:Partial<MemoryDrafts>) {
    const next = { ...this.read(workspace), ...patch }
    if (!next.note.text && !next.edit) this.drafts.delete(workspace)
    else this.drafts.set(workspace, next)
    // WebKit property-list messages cannot contain undefined fields.
    if (this.mirror) this.mirror(workspace, JSON.parse(JSON.stringify(next)))
    for (const notify of this.listeners) notify()
  }
  note(workspace:string, text:string) { this.update(workspace, { note:{ text } }) }
  edit(workspace:string, edit?:EditDraft) {
    this.update(workspace, { edit:edit && { ...edit, nonce:undefined, error:undefined } })
  }
  begin(workspace:string, action:MemoryReceipt['action'], makeID:() => string) {
    const scope = this.read(workspace)
    const draft = action === 'memoryNote' ? scope.note : scope.edit
    if (!draft || pending(draft)) return
    const text = draft.text.trim().normalize('NFC')
    if (!text || memoryLength(text) > MEMORY_TEXT_LIMIT) return
    const nonce = draft.nonce ?? makeID()
    const operation = { nonce, error:undefined }
    if (action === 'memoryNote') {
      this.update(workspace, { note:{ ...draft, ...operation } })
      return { text, nonce }
    }
    const target = scope.edit!
    this.update(workspace, { edit:{ ...target, ...operation } })
    const coords = target.seq === undefined
      ? { level:String(target.level), lo:String(target.lo) } : { seq:String(target.seq) }
    return { text, nonce, revision:target.revision, ...coords }
  }
  receipt({ workspace, action, nonce, ok, error }:MemoryReceipt) {
    if (!nonce) return
    const { note, edit } = this.read(workspace)
    const failure = error || 'outcome_unknown'
    if (action === 'memoryNote' && note.nonce === nonce) {
      this.update(workspace, { note:ok ? empty.note : { ...note, error:failure } })
    } else if (action === 'memoryEdit' && edit?.nonce === nonce) {
      this.update(workspace, { edit:ok ? undefined : { ...edit, error:failure } })
    }
  }
}
