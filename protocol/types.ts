// All uint64s cross the JS boundary as canonical decimal strings.
export type U64 = string
export type Vendor = 'agy' | 'claude' | 'gemini' | 'codex' | 'shell'
export type Strip = 'approve' | 'swarm' | 'running' | 'done' | 'ready' | 'unknown' | 'serving' | 'shell'
export type Mode = 'terminal' | 'board' | 'settings'
export type Selected = { workspace: string; surface: string; incarnation: U64 }
export interface Identity extends Selected { conversation: string; turn: string; task: string; ticket: string }
export interface Envelope { seq: U64; surface: string; kind: string }
export interface Cut { epoch: string; seq: U64; layout: U64; current: string; active: string }
export type Tree = { key:string; tabs:string[]; tab:number } |
  { key:string; axis:'x'|'y'; children:[Tree,Tree]; ratio:number }
export interface Pane {
  id: string; incarnation: U64; revision: U64; attention: U64
  title: string; terminalTitle?:string; cwd: string; alias: string; agent: Vendor; status: Strip
  execution: 'unknown' | 'running' | 'idle' | 'waiting'
  ports: number[]; workers: number; unread: boolean; changedAt: number
  created: number; branch: string; questions: string[]; notice: string; stale: boolean; resumable: string
}
export interface HostPane extends Pane {
  conversation: string; turn: string; input: U64; cols: number; rows: number; foreground: boolean
}
export interface Space<T extends Pane = Pane> {
  id: string; name:string; home:string; pinned:boolean; active:string
  tree:Tree; panes:T[]; cooperate:boolean; cooperationId?:string; disclose:boolean
}
export interface Snapshot<T extends Pane = HostPane> extends Cut { workspaces: Space<T>[] }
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
export interface Board { tickets:Ticket[]; tasks:Task[]; approvals:Approval[]; chat:Chat[]; relayRunning:boolean }
export interface Review {
  review:string; target:string; incarnation:U64; title:string; revision:U64; digest:string
}
export interface DesktopSnapshot extends Snapshot<Pane> {
  profile:string; generation:string; mode:Mode; theme:'luminance'|'stone'|'sage'
  navigation?:{back:boolean;forward:boolean}; sidebar:number; sidebarVisible:boolean; chief:boolean; search:boolean; zoomed:boolean
  controller:{status:'stopped'|'ready'|'starting'|'retrying'|'failed'; gen:U64; hint:string; startup:number}
  board:Partial<Board>; relay:{enabled:boolean;workspace:string;running:boolean;control:boolean;push:boolean;port:number}
  composition:string; toolReview:boolean; reviews:Review[]; asking:boolean; toast:string; toastID:string
}
