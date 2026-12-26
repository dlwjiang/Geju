import * as React from 'react'

export interface Period {
  id:string; start:number; end:number; ask:string; say:string; askAt:number; sayAt:number
  ticks:number[]; state:'error'|'active'|'asked'|'reply'|'last'|'follow'
  seq?:number;topic?:string;summary?:string;weight?:number
}
export type Vendor='agy'|'codex'|'gemini'|'claude'|'shell'
export interface Session {
  id:string;current:boolean;title:string;agent:Vendor;start:number;end:number;turns:Period[]
}
export interface Pane {
  id:string;title:string;agent:Vendor;cwd:string;ports:number[];branch:string;closed:boolean;sessions:Session[]
}
export type Layout={tabs:string[],active:string}|{axis:'x'|'y';ratio:number;children:[Layout,Layout]}
export type Range={lo:number;hi:number;level:number}
export interface Chunk extends Range {text:string;enriched:boolean;pinned:boolean}
export interface Leaf {
  seq:number;kind:string;text:string;at:number;turn?:string;pane?:string;agent?:Vendor;origin?:string;redacted?:boolean;edited?:boolean
}
export interface Memory {
  leaves:Leaf[];blocks:Chunk[];wake:Range[];roots:Range[];chars:number
}
export interface Space {
  id:string;name:string;home:string;branch:string;pinned:boolean;active:string;tree:Layout|null;panes:Pane[];memory:Memory
}
export type Dataset={until:number;layoutAt:number;spaces:Space[];stored:Array<Memory&{id:string;name:string}>;stats:Record<string,number>}
export type Item={w:Space;p:Pane;s:Session;r:Period}
export type WindowRange={a:number;b:number}
export type Mode='Briefing'|'Timeline'|'Panes'|'Memory'
export type Zoom={lo:number;level:number}
export type View={
  mode:Mode;scope:string;range:WindowRange;pane:string;turn:string;includeClosed:boolean;quiet:boolean
  memory:string;path:Zoom[];leaf?:number;memTab:'Browse'|'Wake'|'Recall';query:string
}
export type Popup='sources'|'find'|'display'|'scope'|'panes'|''
export interface Driver {
  view:View;go:(patch:Partial<View>,replace?:boolean)=>void;select:(id:string)=>void
  inspect:(p:Pane,r?:Period,replace?:boolean)=>void;memory:(id?:string,r?:Period)=>void
  time:(w?:Space,r?:Period)=>void;show:(p:Popup)=>void;popup:Popup;back:()=>void;forward:()=>void
  canBack:boolean;canForward:boolean;rail:boolean;toggle:()=>void
}
export const context=React.createContext<Driver>(null as never)
export const useDesk=()=>React.useContext(context)
const input=document.getElementById('history-data')!
export const data:Dataset=JSON.parse(input.textContent!)
input.remove()
export const {until,spaces,stats}=data
export const min=60_000,hour=60*min,day=24*hour
export const names={agy:'Antigravity',codex:'Codex',claude:'Claude',gemini:'Gemini',shell:'Shell'}
export const panes=spaces.flatMap(w=>w.panes)
export const items=spaces.flatMap(w=>w.panes.flatMap(p=>p.sessions.flatMap(s=>s.turns.map(r=>({w,p,s,r}))))).sort((a,b)=>b.r.end-a.r.end)
export const oldest=items.reduce((a,i)=>Math.min(a,i.r.start),until-day)
export const turns=new Map(items.map(i=>[i.r.id,i]))
export const rows=new Map(panes.map(p=>[p.id,items.filter(i=>i.p===p)]))
export const parent=new Map(spaces.flatMap(w=>w.panes.map(p=>[p.id,w] as const)))
export const space=(id:string)=>spaces.find(w=>w.id===id)
export const pane=(id:string)=>panes.find(p=>p.id===id)
export const source=(id:string)=>data.stored.find(w=>w.id===id)
export const book=(id:string):Memory|undefined=>space(id)?.memory||source(id)
export const latest=items.find(i=>!i.p.closed)?.w||spaces[0]
export const history=(p:Pane)=>rows.get(p.id)||[]
export const inRange=(r:Period,t:WindowRange)=>r.end>=t.a&&r.start<=t.b
export const inside=(r:Period,t:WindowRange)=>r.end>=t.a&&r.end<=t.b
export const format=(n:number)=>n.toLocaleString('en-US')
export const clip=(s:string,n:number)=>s.length>n?s.slice(0,n-1).trimEnd()+'…':s
export const pad=(n:number)=>String(n).padStart(2,'0')
const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
export function date(t:number){
  const d=new Date(t)
  return months[d.getMonth()]+' '+d.getDate()
}
export function clock(t:number,seconds=false){
  const d=new Date(t)
  return pad(d.getHours())+':'+pad(d.getMinutes())+(seconds?':'+pad(d.getSeconds()):'')
}
export const stamp=(t:number)=>date(t)+' · '+clock(t)
export function span(t:WindowRange){
  if(date(t.a)===date(t.b))return date(t.a)+' · '+clock(t.a)+' – '+clock(t.b)
  return t.b-t.a<=day?date(t.a)+' '+clock(t.a)+' – '+date(t.b)+' '+clock(t.b):date(t.a)+' – '+date(t.b)
}
export function elapsed(d:number){
  const sec=Math.max(0,Math.floor(d/1000))
  return sec<1?'<1s':sec<60?sec+'s':sec<3600?Math.floor(sec/60)+'m':sec<86400?Math.floor(sec/3600)+'h':Math.floor(sec/86400)+'d'
}
export const when=(t:number)=>until-t<min?'Just now':until-t<day?elapsed(until-t)+' ago':date(t)
export const color=(w:Space)=>['#78cbb2','#88b9ec','#c8ef80','#c9a1f6','#deaa7e','#e394a4'][spaces.indexOf(w)%6]
export const style=(values:Record<string,string|number>)=>values as React.CSSProperties
export const widths=[3*hour,day,7*day,until-oldest]
export function clamp(a:number,b:number) {
  const width=Math.max(Math.min(b-a,until-oldest),min*2)
  const start=Math.max(oldest,Math.min(until-width,a))
  return {a:start,b:start+width}
}
export function around(r:Period){
  const width=Math.max(30*min,(r.end-r.start)*1.55)
  const mid=(r.start+r.end)/2
  return clamp(mid-width/2,mid+width/2)
}
export const tokens=(q:string)=>Array.from(q.trim().slice(0,160).toLowerCase().matchAll(/"([^"]+)"|(\S+)/g),m=>m[1]||m[2]).slice(0,8)
export const match=(str:string,words:string[])=>{
  const hay=str.toLowerCase()
  return words.every(w=>hay.includes(w))
}
export const action=(r:Period)=>r.state==='active'?'In progress':r.state==='error'?'Error reported':r.state==='follow'?'Follow-up':r.state==='asked'?'Question':r.state==='reply'?'Reply':r.say?'Last message':'Last signal'
export const blurb=({r,s}:Item)=>r.summary||r.say||r.ask||s.title
export const topic=({r,s,p}:Item)=>r.topic||r.ask||s.title||p.title
export function report(p:Pane,t:WindowRange,highlights=false){
  const choices=history(p).filter(i=>inside(i.r,t))
  const recent=choices.find(i=>i.r.ask||i.r.say)||choices[0]
  if(!recent)return
  // A follow-up explanation can come after the actual change. If both
  // have editorial summaries, let the brief lead with the change. A new
  // turn after a refresh always wins over a previous day's highlight.
  if(highlights&&recent.r.summary&&recent.r.state!=='active'){
    const candidates=choices.filter(i=>i.s===recent.s&&i.r.summary&&recent.r.end-i.r.end<day)
    return candidates.sort((a,b)=>(b.r.weight||0)-(a.r.weight||0))[0]||recent
  }
  return recent
}
export function modeRange(v:View){return v.range.b-v.range.a}
export const visible=(w:Space,v:View)=>w.panes.filter(p=>(!p.closed||v.includeClosed)&&(v.quiet||history(p).some(i=>inRange(i.r,v.range))))
export function byActivity(list:Space[],t:WindowRange){
  const last=(w:Space)=>items.find(i=>i.w===w&&!i.p.closed&&inRange(i.r,t))?.r.end??0
  return [...list].sort((a,b)=>last(b)-last(a))
}
export const initial:View={mode:'Briefing',range:clamp(until-7*day,until),scope:'',pane:'',turn:'',quiet:false,includeClosed:false,
  memory:latest.id,path:[],memTab:'Browse',query:''}
