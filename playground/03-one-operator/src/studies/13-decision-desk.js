study({id:13,slug:'decision-desk',title:'The decision desk',kind:'A',ref:'initiative',tone:'night',
 q:'What should you handle first when the newest request is the cheapest to delay?',
 task:'Schedule three reviews. Finish before every cutoff. Each review consumes its full duration.',
 idea:'Time remaining after review is often a better cue than age. Make downstream waiting visible without pretending to calculate a universal priority score.',
 test:'Start in newest order, then try deadline slack. Compare missed commitments and time to identify which delay blocks a team.',
 risk:'Urgency estimates can dominate importance. A visible deadline may push people into unsafe approvals. This desk schedules review time only.',
 need:'Known deadlines and their sources, manual review-time estimates and downstream dependencies. No permission should be granted by scheduling.'},()=>{
 const jobs=[['Select hero crop',3,15,1,'Design · 1 waiting'],['Verify refund',2,8,5,'Support · 3 waiting'],['Check export scope',4,5,9,'Data · 6 waiting']]
 const length=s=>sum(s.done.map(i=>jobs[i][1]))
 const time=n=>'10:'+pad(n)
 return {initial:{by:'Newest',done:[]},draw(s){
  const mins=length(s),pending=[0,1,2].filter(i=>!s.done.includes(i))
  if(s.by==='Slack')pending.sort((a,b)=>jobs[a][2]-jobs[a][1]-jobs[b][2]+jobs[b][1])
  let cur=0
  const timeline=svg(752,169,join(times(16,i=>path(`M${135+39*i} 18v123`,'var(--line)',1)+(i%3===0?txt(135+i*39,159,time(i),'var(--muted)',12,'text-anchor="middle"'):'')))+
    join([...s.done,...pending].map((i,n)=>{
     const [name,d,deadline]=jobs[i],x=135+39*cur,y=32+i*41;cur+=d
     return txt(0,y+5,name,'var(--text)',12)+box(x,y-14,d*39,28,cur>deadline?'var(--hot)':'var(--good)',4,`opacity="${n<s.done.length?1:.35}"`)+txt(x+9,y+5,d+'m',n<s.done.length?'var(--bg)':'var(--text)')+path('M'+(135+deadline*39)+' '+(y-18)+'v36','var(--warn)',3)
    }))+path('M'+(135+39*mins)+' 6v134','var(--text)',2),'Forecast in current queue order')
  return stack(rail(row(label('Review queue'),chip(time(mins)),chip(s.done.length+' / 3 complete')),seg('by',['Newest','Slack'],s.by)),group([...pending,...s.done].map(i=>{
   const [name,d,deadline,age,waiting]=jobs[i],done=s.done.includes(i),slack=deadline-(done?length({done:s.done.slice(0,s.done.indexOf(i)+1)}):mins+d)
   return `<div class="panel stack" data-move="case${i}">${rail(label(waiting),chip((age+mins)+'m old'))}<h3>${name}</h3>${rail(code(d+'m · due '+time(deadline)),chip(slack+'m slack',slack>=0?'good':'hot'))}${btn('review',done?'Reviewed':'Review now',i,done?'':'primary',done)}</div>`
  })),panel(stack(rail(label('Queue forecast'),caption('Solid • completed   /   Faint • projected   /   Gold • cutoff')),timeline)))
 },act(s,a,v){
  if(a==='by'){s.by=v;return say('Forecast follows the queue. Pick any remaining review to do it next.')}
  s.done.push(+v)
  if(s.done.some((i,n)=>length({done:s.done.slice(0,n+1)})>jobs[i][2]))return warn('A cutoff was missed. Undo to reschedule, or reset to replay the entire shift.')
  return s.done.length===3?okay('All three reviews fit. The oldest request needed you first.'):say(time(length(s))+' now. Check the time left after the next review.')
 }}
})
