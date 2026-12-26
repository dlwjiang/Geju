study({id:6,slug:'incident-braid',title:'One cause, many alerts',kind:'A',ref:'alert',tone:'ink',
 q:'Can twelve warnings shrink to three problems without hiding a separate incident?',
 task:'Trace the failed preview checks and contain their shared cause. Keep the payment warning visible.',
 idea:'A shared failed prerequisite is stronger evidence for grouping than similar language. Show every member and retain a way to detach it.',
 test:'Try grouping by text and by dependency. Measure alerts suppressed in error and actions needed to recognize the independent failure.',
 risk:'A stale dependency graph can make unrelated failures look equivalent. Containment here suspends retries and preserves provenance.',
 need:'Known job dependencies, trace IDs, a reversible mute limited to one root revision and independent tickets for unknowns.'},()=>{
 const clusters=['Preview token','Font bundle','Payment host']
 const jobs=['Web','Admin','Store','Docs','Search','Help','About','Mobile','Portal','Receipt','Invoice','Checkout']
 const origin=i=>i<9?0:i<11?1:2
 const groups=s=>s.by==='Dependency'?[[0,1,2,3,4,5,6,7,8],[9,10],[11]]:[[0,1,2,3,4,5,6,7,8,11],[9,10]]
 return {initial:{by:'Wording',pick:0,paused:[]},draw(s){
  const sets=groups(s),list=sets[s.pick],name=i=>s.by==='Dependency'?clusters[i]:['Unreachable','Missing asset'][i]
  const color=i=>['var(--info)','var(--warn)','var(--hot)'][origin(i)]
  return split(panel(stack(rail(label('Alert traffic'),seg('by',['Wording','Dependency'],s.by)),
   svg(545,360,join(sets.map((set,k)=>{
     const y=25+(k+.5)*310/sets.length
     return hit('pick',k,name(k)+' · '+set.length+' alerts',join(set.map(i=>{
       const z=25+i*28
       return `<g opacity="${s.paused.includes(i)?.25:k===s.pick?1:.55}">${txt(12,z+5,jobs[i],color(i),14)}${path(`M100 ${z} C240 ${z} 228 ${y} 352 ${y}`,color(i),2.4)}${point(100,z,3.5,color(i))}</g>`
     }))+box(343,y-22,194,44,k===s.pick?'var(--text)':'var(--base)',9)+txt(358,y+5,set.length+' × '+name(k),k===s.pick?'var(--panel)':'var(--text)',15),k===s.pick)
   })),'Alert groups by '+s.by),row(...sets.map((_,k)=>press('pick',name(k),k,s.pick===k,'small'))))),
   stack(metrics(metric('Live',12-s.paused.length),metric('Held',s.paused.length)),panel(stack(label('Inspect group · '+list.length),`<h2>${name(s.pick)}</h2>`,
    ...uniq(list.map(origin)).map(i=>rail(code('trace '+['A7','B3','Q2'][i]),'<b>'+clusters[i]+'</b>')),
    row(...list.map(i=>chip(jobs[i],s.paused.includes(i)?'muted':origin(i)===2?'hot':''))),
    btn('pause','Hold retries for this group','','primary',list.every(i=>s.paused.includes(i))),btn('resume','Restore all alerts','','',!s.paused.length)))))
 },act(s,a,v){
  if(a==='by'){s.by=v;s.pick=0;return say('Grouping changed. Check the trace IDs.')}
  if(a==='pick'){s.pick=+v;return say('Each trace ID represents a separate source.')}
  if(a==='resume'){s.paused=[];return say('All twelve alerts active.')}
  const set=groups(s)[s.pick];s.paused=uniq([...s.paused,...set])
  return s.paused.includes(11)?warn('Checkout disappeared with the previews. Restore alerts and group by dependency.'):s.paused.length===9&&s.paused.every(i=>origin(i)===0)?okay('Nine preview retries held. Checkout and two missing assets remain visible.'):warn('The font bundle is a separate incident. Restore and inspect the preview trace.')
 }}
})
