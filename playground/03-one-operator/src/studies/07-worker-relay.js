study({id:7,slug:'worker-relay',title:'The last worker',kind:'A',ref:'aware',tone:'night',
 q:'When the lead signs off, who still holds the work?',
 task:'Read the lead’s update early, then advance until the final worker settles. Review that final result.',
 idea:'A visible tail after the coordinator stops can explain why a session is still running. A separate unread marker can show when attention is owed.',
 test:'Freeze at each event. Ask whether work is active, whether there is a new receipt and what to expect next. Compare against one status word.',
 risk:'Some workers detach intentionally. An orphan can keep the entire session busy forever unless ownership and uncertainty are explicit.',
 need:'Parent and worker IDs, turn membership, settle events and a distinct read cursor for final receipts. This fixture models joined workers.'},()=>{
 const events=['Lead dispatches two checks','Screenshot comparison starts','Lead returns a summary','Unit tests pass','Diff still computing','Last worker returns one mismatch']
 const workers=[['Lead',0,2],['Unit tests',0,3],['Visual diff',1,5]]
 return {initial:{tick:2,early:false,seen:false},draw(s){
  const t=s.tick,last=t===5,live=workers.filter(([_,a,b])=>a<=t&&t<b).length
  const chart=svg(650,251,join(times(6,i=>path('M'+(155+90*i)+' 27v196','var(--line)',1,'stroke-dasharray="4 5"')+txt(155+90*i,17,'0'+i,'var(--muted)',12,'text-anchor="middle"')))+
   path('M155 64C155 108 245 75 245 192','var(--muted)',1.3)+
   join(workers.map(([name,a,b],i)=>{
    const y=64+64*i,x=155+90*a,w=(Math.min(b,t)-a)*90,c=b<=t?'var(--good)':'var(--info)'
    return txt(9,y+5,name,'var(--text)',16)+box(x,y-13,w,26,c,7,'opacity=".19"')+path('M'+x+' '+y+'h'+w,c,3)+point(x+w,y,8,c)+(t>=b?txt(x+w,y+4,'✓','var(--bg)',11,'text-anchor="middle"'):'')
   }))+path('M'+(155+t*90)+' 25v204','var(--warn)',2)+txt(155+t*90,245,'now','var(--warn)',12,'text-anchor="middle"'),
   workers.map(([w,a,b])=>w+(b<=t?' stopped':' running')).join('. '))
  return split(panel(stack(rail(label('Release check · turn 19'),chip(last?(s.seen?'Ready':'Done · unread'):'Running · '+live+' live',last?'good':'info')),chart,
   rail(code('Event '+(t+1)+' / 6'),btn('tick',icon('next')+' Next event','','primary',last)),caption('The gold line is now. A check means the worker returned.'))),
   stack(panel(stack(label('Latest event'),'<h2>'+events[t]+'</h2>',row(chip(s.early?'Lead seen':'New summary'),last?chip(s.seen?'Final seen':'New result','good'):chip('Final pending','warn')),
    btn('read',last?'Review final receipt':'Read lead update','','dark',last?s.seen:s.early),s.seen?caption('One mismatch in the receipt view. A finished run can contain failed checks.'):'')),
    panel(stack(label('Feed'),...events.slice(0,t+1).reverse().slice(0,4).map((e,i)=>row(code('0'+(t-i)),e))))))
 },act(s,a){
  if(a==='tick'){s.tick++;return say(s.tick===5?'A new result is waiting. An earlier read did not clear it.':events[s.tick]+'. Work continues.')}
  if(s.tick<5){s.early=true;return say('Summary seen. The session stays active while joined workers run.')}
  s.seen=true;return s.early?okay('You saw two separate receipts. The visual mismatch still needs a fix.'):say('Final result seen. Reset to test an early read during the tail.')
 }}
})
