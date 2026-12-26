study({id:28,slug:'signal-flash',title:'Pulse or presence?',kind:'A',ref:'limits',tone:'night',
 q:'Does Geju’s comet help you spot a result faster than its steady glow?',
 task:'One result arrives with seven worker updates. Find the finished session, marked ◆.',
 idea:'A localized onset can draw the eye. A steady outline can wait for the eye. Both should leave a legible state symbol once the event has passed.',
 test:'Compare the 1.2 s lime comet with its steady end state, a 700 ms pulse and a plain symbol. Time starts with the change. Repeat while reading another task in a separate study.',
 risk:'A cued result differs from an uncued one in salience as well as motion. A tile is smaller than a terminal. Repeat with the real pane geometry before changing the default.',
 need:'A single event trigger per new attention revision, a durable request symbol and a reduced-motion fallback. Never retrigger on focus changes.'},()=>trial({
 modes:[trMode('symbol','Symbol'),trMode('pulse','Pulse',true),trMode('ring','Steady glow'),trMode('comet','Comet → glow',true)],
 generate(r){
  const order=shuffle(times(12,i=>i),r)
  return {names:times(12,i=>order[0]===i?'Result':order.slice(1,8).includes(i)?'Workers':'Running'),answer:order[0],cue:'Watch for a single finished session.',question:'Which session returned a result?',explain:'The ◆ marks a result. The ≋ symbol means workers are still running.'}
 },
 scene(s,p,before){
  return `<div class="trsignals">${join(p.names.map((kind,i)=>{
   const target=!before&&kind==='Result',comet=s.condition==='comet'
   const glow=target&&s.phase==='live'&&(comet||s.condition==='ring')
   return trSelect(s,i,`<b>${before?'╱':target?'◆':kind==='Workers'?'≋':'╱'}</b>${glow?completionMark(comet):''}`,target?'data-alert="true"':'')
  }))}</div>`
 },animate(s,ctx){
  if(s.condition==='pulse')trSignal(s,ctx,'[data-alert]')
  if(s.condition!=='comet')return
  $('.trfinishglow',ctx.root).animate([{opacity:.1},{opacity:.2,offset:.58},{opacity:1}],1200)
  $('.trheads',ctx.root).animate([{opacity:0},{opacity:1,offset:.06},{opacity:1,offset:.72},{opacity:0}],1200)
  $$('.trheads rect',ctx.root).forEach(el=>el.animate([{strokeDashoffset:'100'},{strokeDashoffset:'0'}],{duration:1200,easing:'cubic-bezier(.28,.5,.36,1)'}))
 }
}))

// Local adaptation of the paired paths in ui/completion.tsx and ui/workspace.css.
function completionMark(comet){
 const paths=comet?join([28,78].map(head=>join([[26,.16],[16,.24],[9,.4],[4,.8],[1,1]].map(([length,alpha])=>
   `<rect width="100%" height="100%" rx="5" pathLength="100" stroke-dasharray="0 ${head-length} ${length} ${100-head}" opacity="${alpha}" stroke="${length===1?'white':'#c8f16f'}" stroke-width="${length===1?3.5:2}"/>`)))):''
 return `<span class="trfinishmark" aria-hidden="true"><span class="trfinishglow"></span>${comet?'<svg class="trheads" width="100%" height="100%" fill="none">'+paths+'</svg>':''}</span>`
}
