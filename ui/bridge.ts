import type { DesktopSnapshot, Pane, Space } from '../protocol/types.ts'

declare global {
  interface Window {
    gejuDocument:string
    gejuStyle:(css:string)=>void
    gejuReceive:(s:DesktopSnapshot)=>void
    webkit:{messageHandlers:{geju:{postMessage:(x:unknown)=>void}}}
  }
}

export const agents = { agy:'Antigravity', codex:'Codex', claude:'Claude', gemini:'Gemini', shell:'Shell' }
export const states = { approve:'Needs input', swarm:'Workers', running:'Working', done:'Unread', ready:'Ready',
  serving:'Listening', shell:'Shell', unknown:'Connected' }
let current:DesktopSnapshot|undefined
let batch = 0
export function receive(s:DesktopSnapshot) { current=s }
export function post(action:string, params:Record<string,unknown> = {}) {
  window.webkit.messageHandlers.geju.postMessage({...params,action,generation:window.gejuDocument,layout:current?.layout ?? '0'})
}
export function act(action:string,p:Pane,params:Record<string,unknown> = {}) {
  post(action,{target:p.id,incarnation:p.incarnation,attention:p.attention,...params})
}
export const leaf = (path:string) => path.split('/').filter(Boolean).at(-1) ?? '/'
export const tilde = (path:string) => path.replace(/^\/Users\/[^/]+(?=\/|$)/,'~')
export function title(w:Space) {
  return w.name || leaf(w.home) || 'Workspace'
}
export function age(ts:number,now:number) {
  const diff = Math.max(0,Math.floor((now-ts)/1000))
  if (diff < 60) return 'now'
  if (diff < 3600) return Math.floor(diff/60)+'m'
  if (diff < 86400) return Math.floor(diff/3600)+'h'
  return Math.floor(diff/86400)+'d'
}

let scheduled = 0
let last = ''
export function measure(force = false) {
  if (force) last = ''
  const report = () => {
    scheduled = 0
    const width = window.innerWidth, height = window.innerHeight
    const frames = Array.from(document.querySelectorAll<HTMLElement>('[data-pane]'), el => {
      const r = el.getBoundingClientRect()
      return {key:el.dataset.pane,incarnation:el.dataset.incarnation,x:r.x,y:r.y,w:r.width,h:r.height}
    })
    const signature = JSON.stringify([current?.layout,width,height,frames])
    if (last === signature) return
    last = signature
    post('frames',{frames,width,height,batch:++batch,compact:!!document.querySelector('[data-compact="true"]')})
  }
  if (force || document.hidden) {
    if (scheduled) cancelAnimationFrame(scheduled)
    report()
  } else if (!scheduled) scheduled = requestAnimationFrame(report)
}
