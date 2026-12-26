study({id:32,slug:'marking-wheel',title:'The disappearing menu',kind:'D',ref:'marks',tone:'night',
 q:'Could the same motion be a menu for a novice and a shortcut for an expert?',
 prompt:'Pin the session, pause it and resume it, in that order.',
 task:'Use the center handle to pin, then pause, then resume. Hold for a guide or make a quick stroke.',
 idea:'A delayed radial menu can teach the direction of a fast gesture. Its geometry should be identical when the menu disappears.',
 test:'Measure first successful selection and next-day recall with and without the always-visible guide. Log slips and returns to center as well as speed.',
 risk:'Direction-only commands can be hard to recall, discover or perform. Keep a clickable, keyboard-accessible alternative. Reserve risky actions for explicit confirmation.',
 need:'Pointer capture, cancellation, a dead zone and fixed directions across contexts. Keep hover teaching optional.'},()=>{
 const dirs=[['Pin','↑','pin'],['Pause','→','pause'],['Resume','↓','play'],['Unpin','←','close']]
 return {initial:{mode:'Hold to learn',progress:0,log:[],pinned:false,paused:false},draw(s){
  return split(panel(stack(rail(label('Session 14 · Checkout'),seg('mode',['Hold to learn','Always show'],s.mode)),
   `<div class="wheel ${s.mode==='Always show'?'shown':''}"><div class="wheeltrack"></div>${join(dirs.map(([name,arrow,sym],i)=>`<span class="wheeldir d${i}">${icon(sym,19)} ${name}</span>`))}
   <button aria-label="Hold or stroke to choose a command" class="hub">${icon('grip',25)}<span>Hold</span></button></div>`,
   '<div class="wheelhint">'+caption('Press and hold for 300 ms, then slide. Release near the center to cancel.')+'</div>')),
   panel(stack(rail(label('Try in order'),chip(s.progress+' / 3')),row(...dirs.slice(0,3).map(([name],i)=>chip((i<s.progress?'✓ ':'')+name,i===s.progress?'warn':i<s.progress?'good':''))),
    '<h2>'+(s.paused?'Paused':'Running')+(s.pinned?' · pinned':'')+'</h2>',
    label('Click or use arrow keys'),group(dirs.map(([name,arrow],i)=>btn('choose',arrow+' '+name,i)),2),
    label('Gesture log'),s.log.length?join(s.log.slice(-4).map(t=>caption(t))):caption('No commands yet.'))))
 },mount(s,ctx){
  const el=$('.hub',ctx.root),wheel=$('.wheel',ctx.root)
  let drag=null,timer
  const stop=()=>{clearTimeout(timer);drag=null;wheel.classList.remove('open');$$('.wheeldir',wheel).forEach(d=>d.classList.remove('selected'))}
  el.onpointerdown=e=>{
    if(e.button||drag)return
    el.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,id:e.pointerId,dir:-1,t:performance.now()}
    timer=setTimeout(()=>{if(drag)wheel.classList.add('open')},300)
  }
  el.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return
    const x=e.clientX-drag.x,y=e.clientY-drag.y
    drag.dir=Math.hypot(x,y)<24?-1:(Math.round(Math.atan2(x,-y)/(Math.PI/2))+4)%4
    $$('.wheeldir',wheel).forEach((d,i)=>d.classList.toggle('selected',i===drag.dir))
  }
  el.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return
    const {dir,t}=drag;stop()
    if(dir<0)ctx.status(say('Released at center. Hold and slide toward a command.'))
    else ctx.act(performance.now()-t<300?'stroke':'held',dir)
  }
  el.onlostpointercapture=el.onpointercancel=stop
  el.onkeydown=e=>{if(e.key==='Escape')stop();if(e.key==='Enter'||e.key===' '){e.preventDefault();wheel.classList.toggle('open')}}
 },key(s,k){const idx=['ArrowUp','ArrowRight','ArrowDown','ArrowLeft'].indexOf(k);if(idx>=0)return ['key',idx]},
 act(s,a,v){
  if(a==='mode'){s.mode=v;return say('The four directions stay fixed.')}
  const i=+v
  if(i===0||i===3)s.pinned=i===0;else s.paused=i===1
  s.log.push(dirs[i][0]+' · '+({held:'guided stroke',stroke:'quick stroke',key:'keyboard',choose:'button'})[a])
  s.progress=i===0?1:i<3&&i===s.progress?s.progress+1:0
  return s.progress===3&&s.pinned?okay('Pinned, paused and resumed. Can you repeat those strokes without waiting for the guide?'):say('Applied '+dirs[i][0]+'. Next · '+dirs[s.progress][0])
 }}
})
