study({id:10,slug:'critical-path',title:'What unlocks Friday?',kind:'D',ref:'flow',tone:'night',
 q:'Where would an extra pair of hands actually change the finish time?',
 task:'Lend one helper to the right stage. Cut at least four hours from a 17-hour launch.',
 idea:'Recomputing a dependency forecast during selection can prevent a person optimizing the largest visible queue while a small prerequisite controls delivery.',
 test:'Compare a task list sorted by duration with the live network. Count guesses and ask which path now controls shipment.',
 risk:'Forecasts assume parallel staffing, no rework and known durations. A helper may create coordination costs. Show ranges in a real product.',
 need:'A dependency graph with cycle detection, earliest start estimates, explicit duration assumptions and observed error bars.'},()=>{
 const jobs=[['Brief',2,[],0],['Build',8,[0],4],['Copy',6,[0],3],['Test',5,[1],2],['Legal',2,[2],1],['Ship',2,[3,4],0]]
 function schedule(k){
  const end=[],start=[],len=[],path=[]
  jobs.forEach(([_,n,pre,g],i)=>{start[i]=Math.max(0,...pre.map(p=>end[p]));len[i]=n-(k===i?g:0);end[i]=start[i]+len[i]})
  for(let i=5;i!==undefined;){path.push(i);i=jobs[i][2].find(p=>end[p]===start[i])}
  return {end,start,len,path}
 }
 return {simulate:s=>schedule(s.helper),initial:{helper:-1},draw(s){
  const t=schedule(s.helper),x=v=>86+31*v
  const graph=svg(645,334,join(times(10,i=>path('M'+x(i*2)+' 36v280','var(--line)',1)+txt(x(i*2),21,i*2+'h','var(--muted)',12,'text-anchor="middle"')))+
   join(jobs.map(([name,_,deps],i)=>{
    const y=62+46*i,c=t.path.includes(i)?'var(--good)':'var(--muted)',pos=x(t.start[i])
    const item=txt(5,y+5,name,'var(--text)',15)+box(pos,y-15,t.len[i]*31,30,c,6)+txt(pos+15.5*t.len[i],y+5,t.len[i]+'h','var(--bg)',14,'text-anchor="middle"')
    return join(deps.map(j=>path(`M${x(t.end[j])} ${62+46*j}V${y}H${pos}`,t.path.includes(j)&&t.path.includes(i)?c:'var(--line)',2)))+
     (jobs[i][3]?hit('assign',i,'Toggle helper for '+name,item,s.helper===i):item)
   }))+path('M'+x(t.end[5])+' 35v282','var(--warn)',2,'stroke-dasharray="3 4"'),jobs.map(([n],i)=>n+' hours '+t.start[i]+' to '+t.end[i]).join('. '))
  return split(panel(stack(rail(label('Earliest feasible finish'),chip('Critical path · green','good')),graph,caption('Ship waits for both Test and Legal. The vertical line marks the forecast finish.'))),
   stack(metrics(metric('Finish',t.end[5]+'h'),metric('Saved',17-t.end[5]+'h','','good')),panel(stack(label('Assign one helper'),...jobs.flatMap(([name,_,__,benefit],i)=>benefit?[press('assign',name+'  −'+benefit+'h',i,s.helper===i)]:[]),
    caption('Controlling chain · '+[...t.path].reverse().map(i=>jobs[i][0]).join(' → ')),btn('plan','Use this plan','','primary',s.helper<0)))))
 },act(s,a,v){
  if(a==='assign'){s.helper=s.helper===+v?-1:+v;const h=17-schedule(s.helper).end[5];return say(h?'Forecast improves by '+h+'h. Check the other branch.':'The other branch still takes 17 hours.')}
  return s.helper===1?okay('13 hours. The copy branch now has only one hour of slack.'):warn('Still over 13 hours. Follow the longest connected chain.')
 }}
})
