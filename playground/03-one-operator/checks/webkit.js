// Injected as the body of an IIFE by WebKit.swift after page load.
const paths=/*__PATHS__*/{}
let active='library',actions=0,issues=[]
const check=(val,detail)=>{if(!val)throw new Error(active+' / '+detail)}
const errors=()=>{check(problems.length===0,problems.join(' / '));check(performance.getEntriesByType('resource').length===0,'resource request')}
const click=selector=>{const el=$(selector);check(el&&!el.disabled,'missing or disabled '+selector);el.click();actions++;errors()}
const nav=cmd=>click('[data-nav="'+cmd+'"]')
const put=(el,value,event='change')=>{el.value=value;el.dispatchEvent(new Event(event,{bubbles:true}))}
const simulate=(a,v='')=>{
 const el=$('[data-a="'+a+'"]:not(button)')
 if(el){put(el,v);actions++;return}
 click('button[data-a="'+a+'"][data-v="'+v+'"]')
}
const key=(k,target=document.body)=>target.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}))
function inspect(when){
 errors()
 const w=document.documentElement.clientWidth
 if(document.documentElement.scrollWidth>w+1){
   const spots=$$('#app *').filter(n=>n.getBoundingClientRect().right>w+1&&!n.closest('#chapterlist')).slice(-3).map(n=>n.tagName+'.'+String(n.getAttribute('class')||n.textContent.slice(0,12)))
   issues.push(active+' '+when+' '+document.documentElement.scrollWidth+'>'+w+' '+spots.join(','))
 }
 if($('#experiment')){
   check(!/undefined|\bNaN\b/.test($('#experiment').textContent),'invalid value')
   check($$('button').every(b=>b.textContent.trim().length||b.getAttribute('aria-label')),'empty button label')
 }
}
function motionBlock(d,reduced){
 testMotion.matches=reduced
 testMotion.dispatchEvent(new Event('change'))
 mountStudy(d)
 simulate('begin')
 const n=current.s.schedule.length
 check(n===(reduced?4:[28,30].includes(d.id)?8:6),'condition count '+n)
 simulate('go');simulate('skip')
 check(current.s.skips===1&&current.s.history.length===0,'discarded trial counted')
 simulate('go');nav('notes');check(current.s.phase==='ready','notes interrupted clock');nav('close')
 for(let k=0;k<n;k++){
   check(current.s.phase==='ready','expected ready')
   const before=$('.trfield').getBoundingClientRect()
   simulate('go')
   check(Math.abs($('.trfield').getBoundingClientRect().top-before.top)<2,'trial shifted '+($('.trfield').getBoundingClientRect().top-before.top))
   const {condition,problem}=current.s
   const moving=['move','pulse','play','all','wave','comet'].includes(condition)
   if(condition==='comet'){
    check($$('.trheads rect').length===10,'missing paired comet geometry')
    check($('.trfinishglow').getAnimations().length===1,'missing glow transition')
   }
   if(condition==='move'){
     const here=$('.trstage').getBoundingClientRect()
     document.getAnimations().forEach(a=>{a.pause();a.currentTime=0})
     for(const pass of $$('[data-origin]')){
      const [x,y,w,h]=pass.dataset.origin.split(',').map(Number)
      const rect=$('.trsurface',pass).getBoundingClientRect()
      const limit=Math.max(Math.abs(rect.left-here.left-here.width*x/100),Math.abs(rect.top-here.top-here.height*y/100),Math.abs(rect.width-here.width*w/100),Math.abs(rect.height-here.height*h/100))
      check(limit<2,'incorrect moving footprint '+limit)
     }
   }
   check(!reduced||!moving,'reduced motion condition included')
   check(!moving||document.getAnimations().length>0,'missing transition '+condition)
   if(reduced)check(document.getAnimations().length===0,'animation running with reduced motion')
   const choice=k===0?(problem.answer+1)%problem.names.length:problem.answer
   if(k%2)key(trialLetters[choice])
   else simulate('answer',choice)
   check(current.s.phase==='checked'&&current.s.history.at(-1).correct===(k>0),'bad trial score')
   inspect('trial')
   simulate('advance')
 }
 check(current.s.phase==='finished','missing summary')
 check($$('.trstat').length===n/2,'condition summary')
 inspect('results')
}
function pointer(el,type,x,y){
 el.dispatchEvent(new PointerEvent(type,{pointerId:7,clientX:x,clientY:y,pointerType:'mouse',button:0,bubbles:true,cancelable:true}))
}
function drag(i,from,to){
 mountStudy(one(i))
 const handle=$('[data-drag="'+from+'"]'),dest=$('[data-drop="'+to+'"]')
 // Synthetic events have no hardware pointer to capture. Exercise geometry, preview and commit in the real DOM.
 handle.setPointerCapture=()=>{}
 handle.scrollIntoView({block:'center'})
 const h=handle.getBoundingClientRect()
 pointer(handle,'pointerdown',h.left+4,h.top+6)
 pointer(handle,'pointermove',h.left+18,h.top+17)
 check($('.lift')&&handle.classList.contains('lifting'),'no floating copy')
 dest.scrollIntoView({block:'center'})
 const r=dest.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2
 pointer(handle,'pointermove',x,y)
 check(dest.classList.contains('over'),'missing drop target')
 const relative=el=>{
  const r=el.getBoundingClientRect(),parent=$('.editorzone').getBoundingClientRect()
  return [r.x-parent.x,r.y-parent.y,r.width,r.height]
 }
 const predicted=i===31?relative($('.splitpreview')):null
 pointer(handle,'pointerup',x,y)
 check(!$('.lift')&&!$('.over'),'drag left residue')
 if(i===31){
  check(current.s.where===to,'wrong split direction')
  const final=relative($('.editorzone>.mockpane:last-child'))
  check(predicted.every((n,k)=>Math.abs(n-final[k])<1),'mismatch '+to+' '+predicted.join(',')+' landed '+final.join(','))
 }
 if(i===20)check(current.s.jobs[+from]===+to,'ticket not assigned')
}
try {
 if(modal.open)modal.close()
 Object.assign(query,{kind:'all',chapter:-1,saved:false,q:''})
 session.saved.clear();libraryY=0;showLibrary();activeHash=location.hash
 inspect('catalog')
 check($$('.catalogcard').length===42,'card count')
 put($('#search'),'clock','input')
 check($$('.catalogcard').length>0&&$$('.catalogcard').length<42,'search')
 put($('#search'),'','input')
 click('[data-chapter="4"]')
 check($$('.catalogcard').length===6,'chapter')
 nav('save-25');click('#bookmarkfilter')
 check($$('.catalogcard').length===1,'bookmark')
 click('#bookmarkfilter');click('[data-chapter="-1"]')
 nav('guide');check(modal.open,'guide');nav('close')
 nav('route-0');check(current.d.id===3,'route start');nav('go-7');check(current.d.id===7,'next route');nav('home')
 check($('#cards'),'library return')
 active='integrated desk'
 nav('desk')
 inspect('live desk')
 simulate('price',950)
 put($('[data-field=memo]'),'check rounding <abc>','input')
 $('[data-field=memo]').focus()
 $('[data-field=memo]').setSelectionRange(2,7)
 for(let j=0;j<6;j++)simulate('step')
 check(document.activeElement===$('[data-field=memo]')&&document.activeElement.selectionStart===2&&document.activeElement.selectionEnd===7,'lost review caret')
 document.activeElement.blur()
 simulate('open',6)
 check(!current.s.jobs[6].unread&&current.s.jobs[6].state==='approve','read granted permission')
 const prior=current.s.peek.rev
 simulate('jump')
 check(current.s.peek.rev===prior&&current.s.jobs[6].rev>prior,'concurrent edit replaced inspected version')
 check(!$('[data-a=allow]')&&!$('[data-a=hold]'),'action on stale content')
 check(current.s.jobs[2].workers===0&&current.s.jobs[2].failed,'final worker did not settle')
 simulate('open',6);simulate('hold',current.s.peek.rev)
 key('j');check(current.s.peek.i===1,'request jump')
 simulate('allow',current.s.peek.rev)
 simulate('open',2);simulate('return',current.s.peek.rev)
 check($('[data-field=memo]').value==='check rounding <abc>','resume memo lost')
 simulate('recap');check($('#message').dataset.tone==='ok','desk not resolved')
 inspect('debrief')
 simulate('other');check(current.s.mode==='Feed'&&!current.s.tick,'replay')
 simulate('play');nav('notes');check(!current.s.play,'timer under notes');nav('close')
 simulate('jump');simulate('open',6);simulate('allow',current.s.peek.rev)
 check(current.s.exposure===4000,'send consequences missing')
 simulate('recap');check($('#message').dataset.tone!=='ok','unsafe day passed')
 nav('home')
 for(const d of studies){
  active=d.id+' '+d.title
  mountStudy(d)
  inspect('initial')
  nav('notes');check(modal.open&&$('#memo'),'notes')
  put($('#memo'),'<strong>probe</strong>','input')
  nav('close');nav('notes')
  check($('#memo').value==='<strong>probe</strong>','note round trip')
  nav('close')
  if(d.chapter===4){
    motionBlock(d,false);motionBlock(d,true)
    testMotion.matches=false;testMotion.dispatchEvent(new Event('change'))
    continue
  }
  const path=paths[d.id]
  check(path,'no scenario')
  for(const pair of path){
   const [a,v='']=pair.split(':')
   simulate(a,v)
   // Deliberately finish animated layout changes before measuring edges.
   document.getAnimations().forEach(x=>x.finish())
   errors()
  }
  check($('#message').dataset.tone==='ok','incomplete '+$('#message').textContent)
  inspect('solved')
  if(!current.engine.noUndo){nav('undo');check($('#message').textContent.includes('undone'),'undo')}
  nav('reset');check(JSON.stringify(current.s)===JSON.stringify(current.engine.initial),'reset')
 }
 active='keyboard'
 mountStudy(one(33));key('o');key('p');key('d');check(current.s.at===3&&current.s.keyed.length===3,'shortcut mapping')
 mountStudy(one(32));key('ArrowUp');key('ArrowRight');key('ArrowDown');check(current.s.progress===3,'wheel key')
 mountStudy(one(31));simulate('pick','tab');key('Escape');check(!current.s.armed,'split escape')
 nav('hint');check($('#goal').textContent.includes('grip')&&current.discovery.hintMs>=0,'hint timing')
 nav('hint');check(!$('#goal').textContent.includes('grip'),'hint toggle')
 active='chart actions'
 for(const [id,field] of [[6,'pick'],[10,'helper'],[37,'pick'],[38,'pick']]){
  mountStudy(one(id))
  const action=$('[data-hit][data-v="1"]')
  check(action,'missing chart action '+id)
  action.dispatchEvent(new MouseEvent('click',{bubbles:true}))
  check(current.s[field]===1,'chart click '+id)
  const other=$$('[data-hit]').find(el=>el.dataset.v!=='1')
  key('Enter',other)
  check(current.s[field]===+other.dataset.v,'chart keyboard '+id)
 }
 active='pointer'
 drag(20,0,0)
 for(const to of ['top','bottom','left','right'])drag(31,'tab',to)
 mountStudy(one(32))
 const hub=$('.hub');hub.setPointerCapture=()=>{}
 pointer(hub,'pointerdown',100,110)
 pointer(hub,'pointermove',100,60)
 pointer(hub,'pointerup',100,60)
 check(current.s.log[0]?.includes('Pin'),'wheel stroke')
 active='session data'
 const json=JSON.stringify(sessionData()),record=JSON.parse(json)
 check(!json.includes('check rounding <abc>'),'private scratchpad in export')
 check(record.notes[3]==='<strong>probe</strong>','note missing in export')
 check(record.trials.some(t=>t.type==='discovery'&&t.finishedMs>=0),'no first-use trace')
 check(record.trials.some(t=>t.type==='shift'&&t.exposed===4000),'desk log missing')
 check(record.trials.some(t=>t.type==='day'&&t.decisions.length===12),'day record missing')
 check(record.trials.some(t=>t.ms>=0&&t.studyMs>=0&&!t.correct),'wrong trial not exported')
 let requested=false
 const actual=HTMLAnchorElement.prototype.click
 try{
  HTMLAnchorElement.prototype.click=function(){requested=this.href.startsWith('blob:')&&this.download.endsWith('.json')}
  exportSession()
 }finally{HTMLAnchorElement.prototype.click=actual}
 check(requested,'missing local export')
 errors()
 if(issues.length)return 'Layout errors '+uniq(issues).slice(0,8).join(' | ')
 return 'PASS '+innerWidth+'px · 42 scenarios · '+actions+' controls · both motion modes · pointer and keyboard · zero subresources'
}catch(e){return 'FAIL '+active+' · '+String(e)+' · '+String(e.stack).slice(0,340)}
