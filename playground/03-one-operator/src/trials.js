// One trial with the same data-generating process per condition in each randomized block.
// All conditions take input immediately. Observation begins at the first presented change.
const trialLetters='ABCDEFGHIJKL'
const trMode=(id,label,moving=false)=>({id,label,moving})
const cueModes=[trMode('cut','Cut'),trMode('move','Glide',true),trMode('trail','Origin tags')]
const trCodes=['A17','A71','B37','B73','E49','E94','G62','G26','K31','K13','R52','R25']
const trSelect=(s,i,content,attrs='',cl='')=>{
 const live=s.phase==='live',mark=s.phase==='checked',p=s.problem
 const state=mark?(p.answer===i?'correct':s.selected===i?'incorrect':'faded'):''
 return btn('answer',`<i class="trkey">${trialLetters[i]}</i>${content}`,i,'troption '+state+' '+cl,!live,attrs+` aria-label="Option ${trialLetters[i]} · ${esc(p.names?.[i]||'')}"`)
}
const trSummary=(s,all)=>{
 const result=all.map(({id,label})=>{
  const trials=s.history.filter(x=>x.condition===id),right=trials.filter(x=>x.correct),med=median(right.map(x=>x.ms))
  return `<div class="trstat">${rail('<b>'+label+'</b>',code(right.length+' / '+trials.length))}<span>${med===null?'—':(med/1000).toFixed(2)+' s'}</span>${bar(100*right.length/(trials.length||1),'good')}</div>`
 })
 return `<div class="trstats">${join(result)}</div>`
}
function trial(config){
 const salt=(Date.now()^Math.floor(Math.random()*0xffffffff))>>>0
 let start=0,readyAt=0
 const modes=ctx=>config.modes.filter(m=>!m.moving||ctx.motion())
 function rounds(s,ctx){
  const r=rng(s.seed),ids=modes(ctx).map(m=>m.id)
  return times(2,()=>shuffle(ids,r)).flat().map((condition,i)=>({condition,seed:Math.floor(r()*0xffffffff)}))
 }
 function prep(s,ctx){
  // Reset attempts after an interruption using fresh, equally generated stimuli.
  const step=s.schedule[s.history.length]
  s.condition=step.condition
  s.itemSeed=(step.seed+s.skips*8191)>>>0
  s.problem=config.generate(rng(s.itemSeed))
  s.selected=null
  s.phase='ready'
 }
 function reset(s,ctx){
  s.seed=(s.seed+7919)>>>0
  s.history=[];s.skips=0
  s.schedule=rounds(s,ctx)
  prep(s,ctx)
 }
 function discard(s,ctx,why){
  if(s.phase!=='live')return
  s.skips++
  ctx.stop();prep(s,ctx);ctx.render(say(why+' That trial was discarded. Start again when ready.'))
 }
 return {
  noUndo:true,
  initial:{phase:'intro',problem:config.generate(rng(133)),history:[],seed:salt,skips:0,schedule:[]},
  draw(s,ctx){
   const intro=s.phase==='intro',ready=s.phase==='ready',live=s.phase==='live',checked=s.phase==='checked',finished=s.phase==='finished'
   const enabled=modes(ctx),n=s.schedule.length||2*enabled.length,k=Math.min(n,s.history.length+(checked||finished?0:1))
   if(finished)return panel(stack(rail(label('Session complete'),chip(s.history.filter(t=>t.correct).length+' / '+n+' correct','good')),
     '<h2>Accuracy first. Then time.</h2>',caption('Each condition shows correct answers / attempts and the median time for correct responses. A dash means no correct answers.'),trSummary(s,enabled),
     `<div class="trlog">${join(s.history.map((t,i)=>rail(row(code(pad(i+1)),enabled.find(m=>m.id===t.condition).label),row(chip(t.correct?'Correct':'Miss',t.correct?'good':'hot'),code(t.ms+' ms')))))}</div>`,
     caption('Two attempts per condition are exploratory. Learning, display speed and chance matter. '+s.skips+' interrupted attempts discarded. Session export includes all completed trials in this tab.'),
     actions(btn('begin','New block','','primary'),navbtn('export','Export session'))),'trfinish')
   const p=s.problem,instruction=intro||ready?p.cue:p.question
   const stationary=`<strong class="trtwin"><span>${instruction}</span><span aria-hidden="true">${intro||ready?p.question:p.cue}</span></strong>`
   const m=enabled.find(x=>x.id===s.condition)
   return stack(rail(row(label(intro?'Practice view':'Trial '+k+' of '+n),`<div class="trdots">${join(times(n,i=>`<i class="${s.history[i]?(s.history[i].correct?'hit':'miss'):!intro&&i===k-1?'now':''}"></i>`))}</div>`),
      intro?row(...enabled.map(x=>chip(x.label))):checked?chip(m.label+' · '+s.history.at(-1).ms+' ms'):chip(live?'Timing':'Ready','trtiming')),
     `<div class="trboard"><div class="trprompt">${stationary}
     ${intro?btn('begin','Set up '+n+' trials '+icon('next'),'','primary'):ready?btn('go',icon('play')+' Show change','','primary'):live?btn('skip','Discard trial','','flat'):btn('advance',k===n?'See results':'Next trial '+icon('next'),'','primary')}
     </div><div class="trfield">${config.scene(s,p,intro||ready)}</div></div>`,
     rail(caption(live?'Click a target or press its letter. Timing includes the transition.':checked?'Correct option · '+trialLetters[p.answer]+'  /  '+p.explain:'Study the starting view for as long as you like. Timing starts with the change.'),
      !ctx.motion()?chip('Moving conditions omitted'):caption('Two rounds per condition')))
  },
  act(s,a,v,ctx){
   if(a==='begin'){reset(s,ctx);return say('After the change, click a target or press its letter.')}
   if(a==='advance'&&s.phase==='checked'){
    if(s.history.length===s.schedule.length){s.phase='finished';return say('Compare misses before comparing speed.')}
    prep(s,ctx);return say('After the change, click a target or press its letter.')
   }
   if(a==='go'&&s.phase==='ready'){
    s.phase='live';s.studyMs=Math.max(0,Math.round(performance.now()-readyAt));return
   }
   if(a==='skip'&&s.phase==='live'){discard(s,ctx,'Paused.');return false}
   if(a==='answer'&&s.phase==='live'&&+v>=0&&+v<s.problem.names.length){
    const ms=Math.round(performance.now()-start)
    s.phase='checked';s.selected=+v
    const correct=+v===s.problem.answer
    const record={block:s.seed,index:s.history.length+1,stimulus:s.itemSeed,condition:s.condition,studyMs:s.studyMs,ms,correct,choice:trialLetters[+v],answer:trialLetters[s.problem.answer],width:ctx.root.clientWidth}
    s.history.push(record);ctx.log(record)
    return correct?okay('Correct. '+s.problem.explain):warn('You chose '+trialLetters[+v]+'. '+trialLetters[s.problem.answer]+' was the match. '+s.problem.explain)
   }
   return false
  },
  mount(s,ctx){
   if(s.phase==='ready'){
    const frame=$('.trboard',ctx.root)
    if(frame.getBoundingClientRect().bottom>innerHeight-8)frame.scrollIntoView({block:'center'})
    readyAt=performance.now()
   }
   if(s.phase==='live'){
    start=performance.now()
    if(ctx.motion())config.animate?.(s,ctx)
   }
   if(s.phase==='ready'||s.phase==='checked')$('.trprompt .primary',ctx.root)?.focus({preventScroll:true})
  },
  key(s,key){
   if(s.phase!=='live')return
   const k=trialLetters.indexOf(key.toUpperCase())
   if(k>=0&&k<s.problem.names.length)return ['answer',k]
   if(key==='Escape')return ['skip','']
  },
  hidden(s,ctx){discard(s,ctx,'The tab was hidden.')},
  interrupt(s,ctx){discard(s,ctx,'Field notes opened.')},
  motionChanged(s,ctx){
   if(s.phase==='intro')return
   reset(s,ctx);ctx.render(say('Motion preference changed. A fresh block is ready. Prior completed trials remain in the export.'))
  }
 }
}
// Letter keys stay fixed. The moving face is also clickable through its owning button.
function flyTiles(s,ctx){
 if(s.condition!=='move')return
 const frame=$('.trstage',ctx.root).getBoundingClientRect()
 const settings={duration:540,easing:'cubic-bezier(.34,.05,.19,1)'}
 const goals=$$('[data-origin]',ctx.root).map(el=>({el,to:el.getBoundingClientRect()}))
 for(const {el,to} of goals){
  const [x,y,w,h]=el.dataset.origin.split(',').map(Number)
  const dx=frame.left+(x+w/2)*frame.width/100-to.left-to.width/2
  const dy=frame.top+(y+h/2)*frame.height/100-to.top-to.height/2
  const sx=w*frame.width/(100*to.width),sy=h*frame.height/(100*to.height)
  // Preserve the source footprint while keeping the text free of geometric distortion.
  // The key and the hit area travel with the card. Keep the tracked family above crossings.
  const index=+el.parentElement.dataset.v
  const origin=s.problem.children?.[index][0]??s.problem.order[index]
  const zIndex=origin===s.problem.k?3:1
  el.parentElement.animate([{transform:`translate(${dx}px,${dy}px)`,zIndex},{transform:'translate(0,0)',zIndex}],settings)
  $('.trsurface',el).animate([{transform:`scale(${sx},${sy})`},{transform:'scale(1,1)'}],settings)
 }
}
const trLoc=(u,v,w,h)=>`left:${u}%;top:${v}%;width:${w}%;height:${h}%`
const trFlights=(from,body,cls='')=>`<span class="trpass ${cls}" data-origin="${from.join(',')}"><span class="trsurface" aria-hidden="true"></span>${body}</span>`
const trSource=(pos,body,on)=>`<div class="trsource ${on?'targeted':''}" style="${trLoc(...pos)}">${body}</div>`
const trTarget=(s,i,pos,body)=>trSelect(s,i,body,`style="${trLoc(...pos)}"`,'docked')
const trOrigin=(i,show)=>show?`<small>from ${i+1}</small>`:''
const trFrame=body=>`<div class="trstage">${body}</div>`
const trSignal=(s,ctx,selector)=>$$(selector,ctx.root).forEach(el=>el.animate([{boxShadow:'inset 0 0 0 0 #c8f16f'},{boxShadow:'inset 0 0 0 5px #c8f16f',offset:.35},{boxShadow:'inset 0 0 0 0 transparent'}],{duration:700}))
