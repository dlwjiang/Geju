study({id:5,slug:'notification-budget',title:'The interruption budget',kind:'B',ref:'breaks',tone:'ice',
 q:'What if you could spend interruptions as deliberately as money?',
 task:'Fit ninety minutes of work into three or fewer interruptions without missing a deadline.',
 idea:'Displaying the cost of a delivery rule before enabling it may let a person protect focus and preserve urgent exceptions.',
 test:'Vary the focus interval. Compare interrupted stretches, late requests and recall of the original task. Count bundles separately from individual items.',
 risk:'Real breakpoints are uncertain. A team can game an urgent label. The simulated deadlines omit time spent reading and acting.',
 need:'Explicit deadlines with provenance, user-set quiet periods, an escape hatch and a way to inspect deferred work.'},()=>{
 const events=[[4,'Build ready'],[7,'Copy ready'],[12,'Review budget',32],[16,'Search result'],[20,'Legal note'],[27,'Retry worker',47],[35,'Report ready'],[38,'Receipt'],[44,'Stop send',48],[51,'Image ready'],[68,'Reply drafted'],[81,'Survey ready']]
 function simulate(s){
  return events.map(([t,name,d])=>{
   const due=s.mode==='Now'?t:Math.min(90,Math.ceil(t/s.period)*s.period),at=s.guard&&d&&d<due?t:due
   return {t,at,name,d,late:at>d}
  })
 }
 return {simulate,initial:{mode:'Now',period:45,guard:false},draw(s){
  const list=simulate(s),timeslots=uniq(list.map(x=>x.at)).sort((a,b)=>a-b),cuts=timeslots.filter(x=>x<90),late=list.filter(x=>x.late),gaps=[0,...cuts,90]
  const x=t=>18+t*7
  const graph=svg(668,235,join(times(7,i=>path(`M${x(i*15)} 23v180`,'var(--line)',1)+txt(x(i*15),221,i*15,'var(--muted)',12,'text-anchor="middle"')))+
    join(list.map(e=>path(`M${x(e.t)} 50 C${x(e.t)} 104 ${x(e.at)} 112 ${x(e.at)} 169`,e.late?'var(--hot)':e.d?'var(--accent)':'var(--muted)',e.d?3:1.2)+point(x(e.t),48,e.d?6:3,e.d?'var(--accent)':'var(--muted)')))+
    join(timeslots.map(at=>point(x(at),175,11,'var(--text)')+txt(x(at),179,list.filter(e=>e.at===at).length,'var(--panel)',12,'text-anchor="middle"')))+
    txt(18,14,'Arrivals','var(--muted)',13)+txt(650,14,'Minutes →','var(--muted)',13,'text-anchor="end"'),timeslots.map(t=>'Minute '+t+' · '+list.filter(e=>e.at===t).length+' delivered').join('. '))
  return stack(metrics(metric('Interruptions',cuts.length,'End-of-block digest is free'),metric('Late',late.length,'3 deadlines',late.length?'hot':'good'),metric('Longest stretch',Math.max(...gaps.slice(1).map((n,i)=>n-gaps[i]))+'m','uninterrupted')),
   split(panel(stack(graph,caption('Thick paths have deadlines. Each dot at the bottom is one delivery. Red paths arrive too late.'))),panel(stack(head('Delivery rule'),seg('mode',['Now','Bundle'],s.mode),range('period','Bundle every',s.period,15,90,15,'m'),press('guard',icon('clock')+' Bypass for expiring requests','',s.guard),
   ...list.filter(x=>x.d).map(e=>rail('<b>'+e.name+'</b>',chip(e.at+'m / due '+e.d+'m',e.late?'hot':'good'))),btn('apply','Try this schedule','','primary')))))
 },act(s,a,v){
  if(a==='apply'){const list=simulate(s);return list.some(x=>x.late)?warn('A bundle misses a deadline. Try letting expiring requests through.'):uniq(list.map(x=>x.at).filter(x=>x<90)).length>3?warn('All deadlines met, but there are more than three interruptions.'):okay('Inside the budget. Would one urgent bundle still be too much to absorb?')}
  if(a==='guard'){s.guard=!s.guard;s.mode='Bundle'}else if(a==='period'){s.period=+v;s.mode='Bundle'}else s.mode=v
  return say('Preview recalculated. The 90-minute digest falls after focused work.')
 }}
})
