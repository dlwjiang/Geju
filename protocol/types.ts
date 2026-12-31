// All uint64s cross the JS boundary as canonical decimal strings.
export type U64 = string
export type Vendor = 'agy' | 'claude' | 'gemini' | 'codex' | 'shell'
export type AttentionReason = 'result' | 'input' | 'failure' | 'manual' | 'activity' | ''
export type TurnOutcome = 'failure' | 'result' | ''
export type Strip = 'approve' | 'swarm' | 'running' | 'done' | 'ready' | 'unknown' | 'serving' | 'shell'
export type Mode = 'terminal' | 'chief' | 'board' | 'settings'
export type ChiefCli = 'agy' | 'claude' | 'codex'
export type ChiefGuardrail = 'observe' | 'direct'
export type PaneHue = 'gold' | 'cyan' | 'violet' | 'emerald' | 'coral' | 'sapphire' | 'tangerine' | 'teal'
export type Selected = { workspace: string; surface: string; incarnation: U64 }
export interface Identity extends Selected { conversation: string; turn: string; task: string; ticket: string }
export interface Envelope { seq: U64; surface: string; kind: string }
export interface Cut { epoch: string; seq: U64; layout: U64; current: string; active: string }
export type Tree = { key:string; tabs:string[]; tab:number } |
  { key:string; axis:'x'|'y'; children:[Tree,Tree]; ratio:number }
export interface PaneTurn {
  i: number; p: string; at: number; dur?: number; tools: number
  edited?: boolean; err?: boolean; run: boolean; row?: number; restored?: boolean
}
export interface TurnViewport {
  total: number; offset: number; length: number; revision: U64
}
export interface Pane {
  id: string; incarnation: U64; revision: U64; attention: U64
  attentionReason?:AttentionReason; activityUnread?:boolean; activity?:U64; outcome?:TurnOutcome
  title: string; terminalTitle?:string; sessionTitle?:string; latestSummary?:string; latestBrief?:string; cwd: string; alias: string; label?: string; hue?: PaneHue; agent: Vendor; status: Strip
  execution: 'unknown' | 'running' | 'idle' | 'waiting'
  ports: number[]; workers: number; tasks?: number; unread: boolean; changedAt: number
  created: number; branch: string; questions: string[]; notice: string; stale: boolean; resumable: string
  model?: string; effort?: string; mode?: string; contextPct?: number; exceeds200k?: boolean
  quotaPct?: number; quotaResetSec?: number; sandbox?: boolean; costUsd?: number; costEstimated?: boolean
  overdriveSince?: number
  conversation?: string
  turns?: PaneTurn[]
  viewport?: TurnViewport
  focusedTurn?: number
  inbox?: {count:number; latest:string; sender:string; connected:boolean; checking:boolean}
  unsupportedCallbacks?:number
}
export interface HostPane extends Pane {
  conversation: string; turn: string; input: U64; cols: number; rows: number; foreground: boolean
}
export type CoordinationMode = 'off' | 'manual' | 'auto'
export interface Space<T extends Pane = Pane> {
  id: string; name:string; home:string; pinned:boolean; active:string
  tree:Tree; panes:T[]; cooperate:boolean; cooperationId?:string; coordination?:CoordinationMode; disclose:boolean; memoryKey?:string
}
export interface Snapshot<T extends Pane = HostPane> extends Cut {
  workspaces: Space<T>[]; memoryWorkspace?: string
  // Omitted outside Chief, empty for the whole fleet.
  chiefScope?: string
  activityHead?: U64
  conditionalScreens?: boolean
  compactBoard?: boolean
}
export type TicketStatus = 'Todo' | 'Live' | 'Needs You' | 'Review' | 'Done' | 'Interrupted'
export interface Ticket {
  id:string; workspace:string; surface:string; incarnation:U64; title:string; status:TicketStatus
  revision:U64; pinned:boolean; summary:string; updated:number; agent:Vendor; message:string
}
export interface Task {
  id:string; workspace:string; target:string; sender:string; text:string
  state:'Pending'|'Claimed'|'Completed'|'Cancelled'|'Interrupted'|'Expired'
  result:string; expires:number
}
export interface Approval {
  id:string; workspace:string; target:string; incarnation:U64; digest:string; revision:U64
  text:string; expires:number
}
export interface Chat { id:string; workspace:string; role:'you'|'chief'|'provider'; text:string }
export type MemoryKind = 'note' | 'ticket' | 'task' | 'decision' | 'question'
export type MemoryOrigin = 'human' | 'system' | 'agent' | 'cli' | 'provider'
export interface MemoryLeaf {
  seq:number; kind:MemoryKind; origin:MemoryOrigin; text:string
  tickets:string[]; surfaces:string[]; agents:string[]
  tainted:boolean; redacted:boolean; edited:boolean; revision:U64
  createdAt:number; updatedAt:number
}
export interface MemoryNode {
  level:number; lo:number; hi:number; summary:string
  tickets:string[]; surfaces:string[]; agents:string[]
  tainted:boolean; redactedCount:number; leafCount:number
  pinned:boolean; enriched:boolean; subtreeRev:U64; revision:U64; updatedAt:number
  firstAt?:number; lastAt?:number
}
export interface MemoryFrontierItem {
  kind:'node'|'leaf'; level:number; lo:number; hi:number; text:string
  tickets:string[]; surfaces:string[]; agents:string[]
  tainted:boolean; pinned:boolean; enriched:boolean; revision:U64
}
export interface MemoryFocus { node:MemoryNode; children:MemoryNode[]; leaves:MemoryLeaf[]; truncated?:boolean }
export interface MemoryExpansion { children:MemoryNode[]; leaves:MemoryLeaf[]; truncated?:boolean }
export interface MemoryRecall {
  query:string; total:number; items:MemoryLeaf[]; truncated?:boolean
  offset?:number; matchMode?:'exact'|'stem'|'partial'
}
export interface MemoryView {
  undoPrune?:number
  workspace:string; revision:U64; leafCount:number; liveCount:number; redactedCount:number; nodeCount:number
  maxLeaves?:number
  wakeChars:number; budgetChars:number
  wake:MemoryFrontierItem[]; roots:MemoryNode[]; nodes?:MemoryNode[]; recent:MemoryLeaf[]
  firstAt?:number; lastAt?:number
  focus:MemoryFocus|null; matches:MemoryRecall|null
  disclosed:Record<string,MemoryExpansion>
}
export interface ActivityMark {
  id:number; workspace:string; surface:string; agent:Vendor
  attentionReason?:AttentionReason; activityUnread?:boolean; outcome?:TurnOutcome
  status:TicketStatus|Strip; title:string; note:string; at:number
  incarnation?:U64; turn?:string; epoch?:string
}
export type ActivityEvent = Omit<ActivityMark,'id'|'epoch'> & {seq:U64}
export interface FleetCounts {workspace:string;openTickets:number;activeTasks:number;pendingApprovals:number}
export interface ChiefStagedAction {
  id:string; workspace:string; workspaceName:string; target:string; targetName:string
  incarnation:U64; text:string; reason:string; createdAt:number; expiresAt:number
}
export interface ChiefPeek {
  surface:string; workspace:string; title:string; text:string; at:number
}
export interface ChiefDeckState {
  cli:ChiefCli; guardrail:ChiefGuardrail; split:number; fullManifold:boolean
  scope:string; memoryWorkspace:string; pane:Pane|null; staged:ChiefStagedAction[]
  peek?:ChiefPeek|null
}
export interface Board {
  inbox?:{workspace:string;policy:string;pending:number;claimed:number}
  tickets:Ticket[]; tasks:Task[]; approvals:Approval[]; chat:Chat[]
  memory:MemoryView; activity?:ActivityMark[]; relayRunning:boolean
  activityTruncated?:boolean; fleet?:FleetCounts[]; chiefScope?:string
}
export interface Review {
  workspace?:string
  review:string; target:string; incarnation:U64; title:string; revision:U64; digest:string
}
export interface CompletionColor { key:string; name:string; start:string; end:string }
export interface DesktopNotificationsState {
  enabled:boolean; sound:boolean; permission:'authorized'|'denied'|'notDetermined'|'unsupported'
}
export interface AgyIntegration {
  health:'ready'|'not_installed'|'needs_update'|'conflict'|'disabled'|'invalid_config'
  pluginInstalled:boolean; pluginUpToDate:boolean; pluginDisabled:boolean
  statusLine:'geju'|'cmux'|'custom'|'none'|'invalid'
  cmuxHooks:string[]; invalidFiles:string[]
  summary:string; detail:string
}
// Desktop only. The private review payload never enters a WebKit snapshot.
export interface BriefingState {
  workspace:string; enabled:boolean; count:number; busy:boolean; error?:string
  report?: {
    at:number; headline:string
    items:Array<{text:string;kind:'progress'|'decision'|'risk';sources:string[]}>
    sources:Array<{id:string;surface:string;incarnation:string;title:string}>
  }
}
// Setup is local to this desktop profile. Never include paths, account names,
// subprocess output or credentials in the WebKit projection.
export interface AgentSetupState {
  open:boolean; checking:boolean; installed:string[]
  codexAuth:'missing'|'chatgpt'|'apiKey'|'signedOut'|'unknown'
  preferred:ChiefCli; recommended?:ChiefCli; firstRun:boolean; running:boolean
}
export interface DevHotReloadState {
  state:'live'|'rebuild'|'paused'|'error'|'stopped'
  reason:string
  files:string[]
  updatedAt:number
}
export interface SummarySettingsState {
  provider:'auto'|'codex'|'agy'|'off'
  model:string
  target?:string
  disabled?:boolean
  failure?:'login'|'unsupported'|'timeout'|'unavailable'|'failed'|'limit'|'protocol'
  activeProvider?:string
  activeModel?:string
  available:string[]
}
export interface UserConfigShortcut {
  id:string
  label:string
  category:string
  binding:string
  display:string
  defaultBinding:string
  defaultDisplay:string
  custom:boolean
}
export interface UserConfigState {
  path:string
  exists:boolean
  state?:'missing'|'loaded'|'invalid'|'changed'
  ghosttyTheme:boolean
  scrollbackRestore:boolean
  claudeTeamsSplits:boolean
  rootDirectory?:string
  shortcuts:UserConfigShortcut[]
}
export interface DesktopSnapshot extends Snapshot<Pane> {
  settingsDestination?:'workspace'|'phone'|'app'|'advanced'|''
  settingsVisit?:string
  shortcutLabels?:Record<string,string>
  setup?:AgentSetupState
  briefing?:BriefingState
  summary?:SummarySettingsState
  userConfig?:UserConfigState
  devStatus?:DevHotReloadState
  publication?:U64
  profile:string; generation:string; mode:Mode; theme:'luminance'|'stone'|'sage'
  completionColor?:CompletionColor; completionPalette?:CompletionColor[]
  petsEnabled?:boolean
  desktopNotifications?:DesktopNotificationsState
  agyIntegration?:AgyIntegration
  paneMoves?:boolean; navigation?:{back:boolean;forward:boolean}; sidebar:number; sidebarVisible:boolean; chief:boolean; search:boolean; zoomed:boolean
  controller:{status:'stopped'|'ready'|'starting'|'retrying'|'failed'; gen:U64; hint:string; startup:number}
  board:Partial<Board>; relay:{enabled:boolean;workspace:string;running:boolean;control:boolean;push:boolean;port:number;revision?:string}
  composition:string; toolReview:boolean; reviews:Review[]; asking:boolean; toast:string; toastID:string
  chiefDeck?:ChiefDeckState
}
