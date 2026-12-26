import * as React from 'react'
import {createRoot} from 'react-dom/client'
import {context,initial,space,parent,spaces,book,history,around,latest,inRange} from './model'
import type {View,Driver,Popup,Pane,Period,Space} from './model'
import {Rail,Toolbar,Overlays} from './chrome'
import {Briefing,SavedPanes} from './briefing'
import {Timeline} from './scale'
import {MemoryBrowser,locate} from './memory'
import {Inspector} from './inspector'

function App(){
  const [nav,setNav]=React.useState({pages:[initial],idx:0})
  const v=nav.pages[nav.idx]
  const [popup,setPopup]=React.useState<Popup>('')
  const [theme,setTheme]=React.useState('luminance')
  const [side,setSide]=React.useState(window.innerWidth>=930)
  const [width,resize]=React.useState(Math.min(404,Math.max(299,innerWidth*.267)))
  const [small,narrow]=React.useState(innerWidth<930)
  const [drag,setDrag]=React.useState(false)
  const handle=React.useRef<{id:number;x:number;width:number}|null>(null)
  const rail=side
  const show=(p:Popup)=>setPopup(old=>old===p?'':p)
  const toggle=()=>setSide(t=>!t)
  const go=(patch:Partial<View>,replace=false)=>{
    setPopup('')
    if(small)setSide(false)
    setNav(prev=>{
      const current=prev.pages[prev.idx]
      const next={...current,...patch}
      if(next.mode==='Panes'&&!space(next.scope))next.scope=latest.id
      if(JSON.stringify(current)===JSON.stringify(next))return prev
      if(replace){
        const pages=prev.pages.slice()
        pages[prev.idx]=next
        return {...prev,pages}
      }
      const pages=[...prev.pages.slice(0,prev.idx+1),next].slice(-90)
      return {pages,idx:pages.length-1}
    })
  }
  const back=()=>{setPopup('');setNav(t=>({...t,idx:Math.max(0,t.idx-1)}))}
  const forward=()=>{setPopup('');setNav(t=>({...t,idx:Math.min(t.pages.length-1,t.idx+1)}))}
  const select=(id:string)=>{
    if(id&&v.mode==='Memory')return memory(id)
    go({scope:id,pane:'',turn:'',mode:!id&&['Panes','Memory'].includes(v.mode)?'Briefing':v.mode})
  }
  const inspect=(p:Pane,r?:Period,replace=false)=>{
    const w=parent.get(p.id)!
    const focus=r||history(p).find(i=>i.s.current)?.r||history(p)[0]?.r
    const swap=v.scope&&w.id!==v.scope
    const patch:Partial<View>={pane:p.id,turn:focus?.id||'',includeClosed:v.includeClosed||p.closed}
    if(v.mode==='Memory'&&v.memory!==w.id)Object.assign(patch,{scope:w.id,memory:w.id,query:'',path:[],leaf:undefined,memTab:'Browse'})
    else if(swap)patch.scope=w.id
    if(v.mode==='Timeline'&&focus&&!inRange(focus,v.range))patch.range=around(focus)
    if(v.mode==='Timeline'&&!focus)patch.quiet=true
    go(patch,replace||!!v.pane)
  }
  const memory=(id?:string,r?:Period)=>{
    const target=id&&book(id)?id:latest.id
    const focus=r?.seq!==undefined?locate(book(target)!,r.seq):{query:'',path:[],leaf:undefined,memTab:'Browse' as const}
    go({mode:'Memory',scope:space(target)?.id||'',memory:target,pane:'',turn:'',...focus})
  }
  const time=(w?:Space,r?:Period)=>{
    const range=r?around(r):v.range
    go({mode:'Timeline',scope:w?.id||'',range,pane:'',turn:r?.id||''})
  }
  const driver:Driver={view:v,go,select,inspect,memory,time,show,popup,back,forward,canBack:nav.idx>0,canForward:nav.idx<nav.pages.length-1,rail,toggle}
  React.useEffect(()=>{
    const handle=()=>{
      const isSmall=innerWidth<930
      if(small!==isSmall){narrow(isSmall);setSide(!isSmall)}
    }
    window.addEventListener('resize',handle)
    return ()=>window.removeEventListener('resize',handle)
  },[small])
  React.useEffect(()=>{
    const down=(e:KeyboardEvent)=>{
      if(e.isComposing)return
      const mod=e.metaKey||e.ctrlKey
      if(e.key==='Escape'){
        e.preventDefault()
        if(popup)show('')
        else if(v.pane)go({pane:'',turn:''},true)
        else if(small&&side)setSide(false)
        else if(v.mode==='Memory'&&v.path.length)go({path:v.path.slice(0,-1),leaf:undefined})
        else if(v.scope)select('')
      }else if(mod&&e.key.toLowerCase()==='k'){e.preventDefault();show('find')}
      else if((e.target instanceof Element&&e.target.closest('input,select,textarea'))||popup)return
      else if(mod&&e.key.toLowerCase()==='b'){e.preventDefault();toggle()}
      else if((e.altKey||e.metaKey)&&['ArrowLeft','ArrowRight','[',']'].includes(e.key)){
        e.preventDefault();e.key==='ArrowLeft'||e.key==='['?back():forward()
      }else if(e.key==='/'&&!mod){e.preventDefault();show('find')}
      else if(mod&&/^[1-9]$/.test(e.key)&&spaces[Number(e.key)-1]){e.preventDefault();select(spaces[Number(e.key)-1].id)}
    }
    const pointer=(e:PointerEvent)=>{
      const el=e.target as Element
      if(popup==='scope'&&!el.closest('.scope-pick,.crumbs')||popup==='panes'&&!el.closest('.filter-holder'))setPopup('')
    }
    window.addEventListener('keydown',down);window.addEventListener('pointerdown',pointer)
    return ()=>{window.removeEventListener('keydown',down);window.removeEventListener('pointerdown',pointer)}
  })
  React.useLayoutEffect(()=>{
    if(!v.pane)return
    document.querySelector('.strip.current')?.scrollIntoView({block:'nearest'})
    if(v.mode==='Timeline')document.querySelector('.lane.focused')?.scrollIntoView({block:'nearest'})
  },[v.pane,v.mode])
  const change=(value:number)=>resize(Math.max(256,Math.min(520,innerWidth-540,value)))
  const resizeTo=(e:React.PointerEvent<HTMLDivElement>)=>{
    const m=handle.current
    if(m&&m.id===e.pointerId)change(m.width+e.clientX-m.x)
  }
  const appStyle={'--width':width+'px','--completion':'#c8f16f'} as React.CSSProperties
  return <context.Provider value={driver}>
    <div className="app history-app" data-theme={theme} style={appStyle}>
      {rail&&<>{small&&<button className="rail-scrim" onClick={toggle} aria-label="Dismiss workspaces"/>}<Rail/>
        {!small&&<div className={'handle x rail-handle'+(drag?' dragging':'')} role="separator" aria-orientation="vertical" aria-label="Resize sidebar" aria-valuenow={Math.round(width)}
          tabIndex={0} onDoubleClick={()=>resize(Math.min(404,innerWidth*.267))}
          onKeyDown={e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();change(width+(e.key==='ArrowRight'?10:-10))}}}
          onPointerDown={e=>{if(e.button===0&&e.isPrimary){
            handle.current={id:e.pointerId,x:e.clientX,width:e.currentTarget.previousElementSibling!.getBoundingClientRect().width}
            setDrag(true);e.currentTarget.setPointerCapture(e.pointerId)
          }}}
          onPointerMove={resizeTo}
          onPointerUp={e=>{resizeTo(e);handle.current=null;setDrag(false)}}
          onPointerCancel={()=>{if(handle.current)resize(handle.current.width);handle.current=null;setDrag(false)}}
          onLostPointerCapture={()=>{handle.current=null;setDrag(false)}}/>}</>}
      <main className="main">
        <Toolbar/>
        <div className="desk">
          <div className="viewport">
            {v.mode==='Briefing'?<Briefing key={v.scope}/>:v.mode==='Panes'?<SavedPanes/>:v.mode==='Timeline'?<Timeline key={v.scope}/>:<MemoryBrowser key={v.memory}/>}
          </div>
          {v.pane&&<><button className="drawer-scrim" aria-label="Dismiss pane history" onClick={()=>go({pane:'',turn:''},true)}/><Inspector key={v.pane}/></>}
        </div>
      </main>
      <Overlays theme={theme} update={setTheme}/>
    </div>
  </context.Provider>
}
createRoot(document.getElementById('root')!).render(<App/>)
