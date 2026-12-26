const app=$('#app'), modal=$('#sheet'), session={saved:new Set(),seen:new Set(),solved:new Set(),notes:{},trials:[]}
const motionQuery=matchMedia('(prefers-reduced-motion: reduce)')
let motion=true, current=null, openRoute=[]
const activeMotion=()=>motion&&!motionQuery.matches
const brand=()=>`<span class="brand"><svg width="27" height="27" viewBox="0 0 30 30" aria-hidden="true"><path d="M11 5H5v20h6m8-20h6v20h-6M12 15h6" fill="none" stroke="currentColor" stroke-width="3"/></svg>geju</span>`
const swatch=(i,night=false)=>`--accent:${chapters[i][night?4:3]};--bright:${chapters[i][4]};--deep:${chapters[i][3]}`
const one=id=>studies.find(s=>s.id===Number(id))
function sheet(title,html) {
  modal.innerHTML=`<div class="sheet-bar">${label('Geju   /   Field notes')}${navbtn('close',icon('close'),'round','aria-label="Close"')}</div><h2>${esc(title)}</h2>${html}`
  if(!modal.open)modal.showModal()
  modal.scrollTop=0
}
function notes(d){
  if(current.discovery&&!current.discovery.finishedMs)current.discovery.notesOpened=true
  current.engine.interrupt?.(current.s,current.ctx)
  const [source,why,url]=sources[d.ref]
  sheet(d.title,`<div class="line">${chip(kinds[d.kind])}${chip('Study '+pad(d.id))}</div>
    <h3>What we are testing</h3><p>${d.idea}</p>
    <h3>How to compare</h3><p>${d.test}</p>
    <h3>What could go wrong</h3><p>${d.risk}</p>
    <h3>What Geju would need</h3><p>${d.need}</p>
    <h3>Research lead</h3><p>${why} <a href="${url}" target="_blank" rel="noopener noreferrer">${esc(source)} ↗</a></p>
    <label class="memo">My observation<textarea id="memo" rows="3" placeholder="What did you have to keep in your head?">${esc(session.notes[d.id])}</textarea></label>
    <p class="caption">Stored for this tab only. Export before leaving to keep your notes and trial data.${d.prompt?' This study logs simulated commands, hint use and elapsed time.':''}</p>
    ${navbtn('export',icon('download')+' Export session','primary')}`)
  $('#memo').oninput=e=>{session.notes[d.id]=e.target.value}
}
function sessionData(){
 return {
  project:'Geju · One operator', saved:[...session.saved].map(i=>one(i).title),visited:[...session.seen],
  positiveFeedback:[...session.solved],notes:session.notes, trials:session.trials
 }
}
function exportSession(){
 const blob=new Blob([JSON.stringify(sessionData(),null,2)],{type:'application/json'})
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob)
 a.download='geju-studies-'+new Date().toISOString().slice(0,10)+'.json'
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2500)
}
function status(outcome){
 const el=$('#message')
 if(!el) return
 el.dataset.tone=outcome?.tone||''
 el.innerHTML=icon(outcome?.tone==='ok'?'check':outcome?.tone==='warn'?'warning':'dot',15)+`<span>${esc(outcome?.text||current.d.q)}</span>`
 if(outcome?.tone==='ok')session.solved.add(current.d.id)
}
function syncMotion(changed=false){
 document.documentElement.classList.toggle('still',!activeMotion())
 if(!activeMotion())document.getAnimations().forEach(animation=>animation.cancel())
 const button=$('[data-nav="motion"]')
 if(button){
   button.disabled=motionQuery.matches
   button.setAttribute('aria-pressed',String(activeMotion()))
   button.innerHTML=icon('motion')+(motionQuery.matches?'Reduced motion':activeMotion()?'Motion on':'Motion off')
 }
 if(changed&&current?.engine.motionChanged)current.engine.motionChanged(current.s,current.ctx)
}
motionQuery.addEventListener('change',()=>syncMotion(true))
function clearDelays(c){c?.timers.forEach(clearTimeout);c?.timers.clear()}
function unmount(){
 if(!current)return
 clearDelays(current)
 current.engine.leave?.(current.s,current.ctx)
 current.abort.abort()
 current=null
}
function render(outcome,keepFocus=true){
 const c=current, {root,engine,s,ctx}=c
 const focus=keepFocus&&root.contains(document.activeElement)?document.activeElement:null
 const selection=focus?.dataset.field?[focus.selectionStart,focus.selectionEnd,focus.selectionDirection]:null
 const previous=new Map()
 if(ctx.motion())for(const el of $$('[data-move]',root))previous.set(el.dataset.move,el.getBoundingClientRect())
 const scroll=new Map($$('[data-scroll]',root).map((el,i)=>[el.dataset.scroll||i,[el.scrollLeft,el.scrollTop]]))
 root.innerHTML=engine.draw(s,ctx)
 $$('[data-scroll]',root).forEach((el,i)=>{const p=scroll.get(el.dataset.scroll||i);if(p)el.scrollTo(...p)})
 if(focus) {
   const next=$$('button,select,input,textarea,[data-hit]',root).find(e=>e.tagName===focus.tagName &&
    (focus.dataset.hit?e.dataset.hit===focus.dataset.hit&&e.dataset.v===focus.dataset.v:
      focus.dataset.a?(e.dataset.a===focus.dataset.a&&e.dataset.v===focus.dataset.v):focus.dataset.field&&e.dataset.field===focus.dataset.field))
   if(next&&!next.disabled){
    next.focus({preventScroll:true})
    if(selection)next.setSelectionRange(...selection)
   }
 }
 for(const el of $$('[data-move]',root)){
   const from=previous.get(el.dataset.move)
   if(!from)continue
   const to=el.getBoundingClientRect(),dx=from.x-to.x,dy=from.y-to.y
   if(Math.abs(dx)+Math.abs(dy)>1)el.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'translate(0,0)'}],{duration:365,easing:'cubic-bezier(.23,.7,.15,1)'})
 }
 const undo=$('[data-nav="undo"]')
 if(undo)undo.disabled=!c.history.length
 if(outcome!==undefined)status(outcome)
 engine.mount?.(s,ctx)
}
function act(a,v='',event){
 const c=current
 if(!c)return
 const {s,ctx,engine}=c
 const before=engine.noUndo?null:JSON.stringify(s)
 const outcome=engine.act(s,a,String(v),ctx,event)
 if(outcome===false)return
 if(c.discovery&&c.discovery.finishedMs===undefined){
  const ms=Math.round(performance.now()-c.opened)
  c.discovery.steps.push({action:a,ms,feedback:outcome?.tone||''})
  if(outcome?.tone==='ok')c.discovery.finishedMs=ms
 }
 if(before && before!==JSON.stringify(s)){
   c.history.push(before)
   if(c.history.length>48)c.history.shift()
 }
 render(outcome)
}
function enableDrag(root,abort){
 let drag=null
 const clean=()=>{
  if(!drag)return
  drag.node?.classList.remove('lifting')
  drag.over?.classList.remove('over')
  drag.clone?.remove()
  drag=null
 }
 abort.signal.addEventListener('abort',clean)
 window.addEventListener('blur',clean,{signal:abort.signal})
 root.addEventListener('pointerdown',e=>{
   const node=e.target.closest('[data-drag]')
   if(!node||drag||e.button!==0||node.disabled)return
   drag={node,id:e.pointerId,x:e.clientX,y:e.clientY,key:node.dataset.drag}
   node.setPointerCapture(e.pointerId)
 })
 root.addEventListener('pointermove',e=>{
   if(!drag||drag.id!==e.pointerId)return
   const {node}=drag
   if(!drag.clone){
     if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return
     const clone=node.cloneNode(true)
     clone.className='lift'
     clone.setAttribute('aria-hidden','true')
     clone.tabIndex=-1
     document.body.append(clone)
     drag.clone=clone; node.classList.add('lifting')
   }
   const copy=drag.clone
   copy.style.left=clamp(e.clientX+12,5,innerWidth-copy.offsetWidth-4)+'px'
   copy.style.top=clamp(e.clientY+13,5,innerHeight-copy.offsetHeight-4)+'px'
   drag.over?.classList.remove('over')
   drag.over=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-drop]')
   drag.over?.classList.add('over')
 })
 root.addEventListener('pointerup',e=>{
   if(!drag||drag.id!==e.pointerId)return
   const {key,clone,over}=drag
   clean()
   if(!clone)return
   const block=event=>{event.preventDefault();event.stopImmediatePropagation()}
   window.addEventListener('click',block,{capture:true,once:true})
   setTimeout(()=>window.removeEventListener('click',block,true),0)
   if(over)act('drop',key+'|'+over.dataset.drop,e)
   else status(say('Move cancelled. Release over a highlighted destination.'))
 })
 root.addEventListener('lostpointercapture',clean)
 root.addEventListener('pointercancel',clean)
 document.addEventListener('keydown',e=>{
   if(drag&&e.key==='Escape'){clean();status(say('Move cancelled.'))}
 },{signal:abort.signal})
}
function mountStudy(d){
 unmount()
 session.seen.add(d.id)
 const engine=d.make(), info=chapters[d.chapter], night=d.tone==='night'||d.tone==='ink'
 const route=openRoute.includes(d.id)?openRoute:studies.map(x=>x.id)
 const step=route.indexOf(d.id)
 const prev=route[step-1],next=route[step+1]
 document.title=d.title+' · Geju studies'
 app.className='workbench '+(d.tone||'paper')+(d.chrome?' livebox':'')
 app.style.cssText=swatch(d.chapter,night)
 app.innerHTML=d.chrome?d.chrome():`<header class="top"><div class="wrap line apart">
  <div class="line">${studies.length>1?navbtn('home',icon('back')+' Library','flat'):brand()}
  <span class="slash">/</span><span class="section-id">${info[0]} &nbsp; ${pad(d.id)}</span></div>
  <div class="line">
  ${studies.length>1?navbtn('save-'+d.id,icon('save'),'round',`aria-label="Save study" aria-pressed="${session.saved.has(d.id)}"`):''}
  ${navbtn('notes',icon('book')+' Field notes','soft')}
  ${studies.length>1?`<div class="stepper line">
  ${navbtn('go-'+(prev||d.id),icon('back'),'round','aria-label="Previous study" '+(!prev?'disabled':''))}
  <span>${step+1} / ${route.length}</span>
  ${next?navbtn('go-'+next,icon('next'),'round','aria-label="Next study"'):navbtn('home',icon('grid'),'round','aria-label="Finish route"')}</div>`:''}
  </div></div></header>
  <div class="wrap content">
  <section class="intro"><div><div class="eyebrow">${kinds[d.kind]} <i></i> Simulation</div><h1>${d.title}</h1><p id="goal">${d.prompt||d.task}</p></div>
  <div class="line tools">${d.prompt?navbtn('hint','Hint','soft','aria-pressed="false"'):''}${navbtn('motion',icon('motion')+'Motion','flat')}
  ${engine.noUndo?'':navbtn('undo',icon('undo')+'Undo','flat','disabled')}
  ${navbtn('reset',icon('reset')+'Reset','soft')}</div></section>
  <div class="feedback" id="message" role="status" aria-live="polite"></div>
  <div id="experiment" class="exp study-${d.id}"></div>
  <div class="line apart endline"><span>Local simulation &nbsp; / &nbsp; No live agents</span><div class="line">
   ${navbtn('notes','Hypothesis & test '+icon('up',14),'flat')}
   ${studies.length<2?'':next?navbtn('go-'+next,'Next · '+one(next).title+' '+icon('next',14),'soft'):navbtn('home','Back to library '+icon('grid',14),'soft')}
  </div></div>
  </div>`
 const root=$('#experiment'), abort=new AbortController()
 const c={d,engine,s:clone(engine.initial),history:[],root,abort,timers:new Set()}
 const ctx={root,act,render,status,motion:activeMotion,signal:abort.signal,
   log(data){session.trials.push({id:d.id,study:d.title,...data})},
   delay(ms,fn){const timer=setTimeout(()=>{c.timers.delete(timer);if(current===c)fn()},ms);c.timers.add(timer)},
   stop:()=>clearDelays(c)}
 c.ctx=ctx;current=c
 if(d.prompt){
  c.opened=performance.now()
  c.discovery={id:d.id,type:'discovery',study:d.title,steps:[]}
  session.trials.push(c.discovery)
 }
 root.onclick=e=>{
  const control=e.target.closest('button[data-a],[data-hit]')
  if(control&&!control.disabled)act(control.dataset.a||control.dataset.hit,control.dataset.v,e)
 }
 root.onkeydown=e=>{
  if(e.target.dataset.hit&&(e.key==='Enter'||e.key===' ')){
    e.preventDefault()
    if(!e.repeat)act(e.target.dataset.hit,e.target.dataset.v,e)
  }
 }
 root.oninput=e=>{
  const el=e.target
  if(el.dataset.field)c.s[el.dataset.field]=el.value
  if(el.type==='range')el.previousElementSibling.textContent=el.value+(el.dataset.unit||'')
 }
 root.onchange=e=>{const el=e.target;if(el.dataset.a&&!el.matches('button'))act(el.dataset.a,el.value,e)}
 document.addEventListener('keydown',e=>{
  if(modal.open||e.defaultPrevented||e.repeat||e.isComposing||e.metaKey||e.ctrlKey||e.altKey||e.target.closest?.('input,select,textarea,[contenteditable]'))return
  const pair=engine.key?.(c.s,e.key,e)
  if(pair){e.preventDefault();act(...pair)}
 },{signal:abort.signal})
 enableDrag(root,abort)
 document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)return
  if(c.discovery&&c.discovery.finishedMs===undefined)c.discovery.interrupted=true
  engine.hidden?.(c.s,ctx)
 },{signal:abort.signal})
 syncMotion()
 render(null,false)
}
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-nav]')
 if(!button||button.disabled)return
 const [cmd,key]=button.dataset.nav.split('-')
 if(cmd==='close')modal.close()
 if(cmd==='notes')notes(current.d)
 if(cmd==='hint'){
  const show=app.classList.toggle('guided')
  button.setAttribute('aria-pressed',String(show))
  button.textContent=show?'Hide hint':'Hint'
  $('#goal').textContent=show?current.d.task:current.d.prompt
  if(show&&current.discovery.finishedMs===undefined)current.discovery.hintMs??=Math.round(performance.now()-current.opened)
 }
 if(cmd==='export')exportSession()
 if(cmd==='motion'){motion=!motion;syncMotion(true)}
 if(cmd==='reset')mountStudy(current.d)
 if(cmd==='undo'&&current?.history.length){
   clearDelays(current)
   current.s=JSON.parse(current.history.pop())
   render(say('Last change undone.'))
 }
 if(cmd==='save'){
   const id=Number(key)
   session.saved.has(id)?session.saved.delete(id):session.saved.add(id)
   button.setAttribute('aria-pressed',String(session.saved.has(id)))
   if(!current)drawCards()
 }
 if(studies.length>1&&['go','home','guide','route','compare','mirror','clear','top','desk'].includes(cmd))navigate(cmd,key)
})
modal.addEventListener('click',e=>{
 if(e.target!==modal)return
 const b=modal.getBoundingClientRect()
 if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)modal.close()
})
