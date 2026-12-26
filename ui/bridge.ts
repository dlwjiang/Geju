import type { DesktopSnapshot, Pane, Space } from '../protocol/types.ts'

declare global {
  interface Window {
    gejuDocument:string
    gejuStyle:(css:string)=>void
    gejuReceive:(s:DesktopSnapshot)=>void
    gejuPatch:(patch:import('./publication').PanePatch)=>boolean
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
  post(action,{target:p.id,incarnation:p.incarnation,attention:p.attention,...(p.activity===undefined?{}:{activity:p.activity}),...params})
}
export const leaf = (path:string) => path.split('/').filter(Boolean).at(-1) ?? '/'
export const tilde = (path:string) => path.replace(/^\/Users\/[^/]+(?=\/|$)/,'~')
export function title(w:Space) {
  return w.name || leaf(w.home) || 'Workspace'
}
// Send the unoccupied parts of both title bars along with the pane geometry.
// macOS gets the original mouseDown for dragging. Buttons, form fields and the
// divider stay in WebKit, including on a narrow window or a hidden sidebar.
function titlebarSpans() {
  const spans:{x:number;end:number;h:number}[]=[]
  for (const el of document.querySelectorAll<HTMLElement>('[data-titlebar]')) {
    const r=el.getBoundingClientRect()
    const controls=Array.from(el.querySelectorAll('button,input,a,[tabindex],[draggable=true]'),
      item=>item.getBoundingClientRect()).filter(item=>item.width>0).sort((a,b)=>a.left-b.left)
    let x=Math.max(76,r.left)
    const take=(end:number)=>{
      if (end>x) spans.push({x,end,h:r.bottom})
    }
    for (const control of controls) {
      take(Math.min(r.right,control.left))
      x=Math.max(x,control.right)
    }
    take(r.right)
  }
  return spans
}

function handleSpans() {
  const spans:{id:string;axis:'x'|'y';x:number;y:number;w:number;h:number}[] = []
  document.querySelectorAll<HTMLElement>('.handle').forEach((el, idx) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return
    spans.push({
      id: el.dataset.handle || String(idx),
      axis: el.classList.contains('y') ? 'y' : 'x',
      x: r.x, y: r.y, w: r.width, h: r.height
    })
  })
  return spans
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
    const titlebar=titlebarSpans()
    const handles=handleSpans()
    const signature = JSON.stringify([current?.layout,width,height,frames,titlebar,handles])
    if (last === signature) return
    last = signature
    post('frames',{frames,titlebar,handles,width,height,batch:++batch,compact:!!document.querySelector('[data-compact="true"]')})
  }
  if (force || document.hidden) {
    if (scheduled) cancelAnimationFrame(scheduled)
    report()
  } else if (!scheduled) scheduled = requestAnimationFrame(report)
}
