study({id:30,slug:'parallel-deltas',title:'Six things changed',kind:'B',ref:'limits',tone:'sand',
 q:'When everything changes at once, does sequencing reduce the work of comparison?',
 task:'Identify the biggest increase in backlog. The largest ending backlog can be a decoy.',
 idea:'Sequencing may reduce simultaneous tracking demand, yet force people to wait. Explicit signed differences can externalize subtraction.',
 test:'Compare a cut, simultaneous bars, a staggered wave and retained deltas. Log total time from first change. Compare correct responses per minute alongside misses.',
 risk:'A stagger changes the earliest time a person can know the answer. Persistent deltas add information. A preference for a wave does not establish a productivity benefit.',
 need:'Aligned snapshots, a stable ordering and a way to keep a comparison available while work continues elsewhere.'},()=>trial({
 modes:[trMode('cut','Cut'),trMode('all','Together',true),trMode('wave','Stagger',true),trMode('diff','Signed change')],
 generate(r){
  const deltas=shuffle([17,-9,4,8,-5,1],r),start=times(6,()=>14+Math.floor(r()*50)),answer=deltas.indexOf(17)
  start[answer]=18+Math.floor(r()*13);start[deltas.indexOf(1)]=66
  return {answer,deltas,start,names:['Inbox','Drafts','Tests','Builds','Sales','Refunds'],cue:'Remember the starting backlogs.',question:'Which backlog grew the most?',explain:trialLetters[answer]+' grew by 17. The highest ending count grew by just one.'}
 },
 scene(s,p,before){
  const checked=s.phase==='checked'
  return `<div class="trbars">${join(p.start.map((n,i)=>{
    const dif=p.deltas[i],val=before?n:n+dif,delta=(dif>0?'+':'')+dif
    return trSelect(s,i,`<span>${p.names[i]}</span><span class="counttrack"><i style="transform:scaleX(${val/80})"></i></span><b>${val}</b><code>${!before&&(s.condition==='diff'||checked)?delta:''}</code>`)
  }))}</div>`
 },animate(s,ctx){
  if(!['all','wave'].includes(s.condition))return
  $$('.counttrack i',ctx.root).forEach((el,i)=>{
    const delay=s.condition==='wave'?125*i:0,n=s.problem.start[i]
    el.animate([{transform:'scaleX('+n/80+')'},{transform:'scaleX('+(n+s.problem.deltas[i])/80+')'}],{duration:410,delay,fill:'backwards',easing:'ease-in-out'})
  })
 }
}))
