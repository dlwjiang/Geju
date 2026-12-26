study({id:23,slug:'review-bottleneck',title:'The review bottleneck',kind:'D',ref:'flow',tone:'night',
 q:'What happens when you double the workers but you are still the only reviewer?',
 task:'Finish at least ten items in an hour. Keep the peak waiting queue at two or less.',
 idea:'Visualizing the queue behind the reviewer makes the cost of extra parallelism visible. A cap on unfinished work can protect throughput and attention together.',
 test:'Find two staffing policies with identical throughput and different queue lengths. Compare age, waiting time and the number of items in flight.',
 risk:'The simulation uses deterministic durations, a single reviewer and equal-value work. It omits fatigue, context switches and correlated errors.',
 need:'Start, ready and reviewed timestamps with a shared unit of work. Estimate service distributions separately by type and display uncertainty.'},()=>{
 function run(s){
  const log=[],building=[],queue=[],ages=[]
  let reviewing=null,num=0
  for(let t=0;t<=60;t++){
   if(reviewing?.end===t){ages.push(t-reviewing.start);reviewing=null}
   while(building.length&&building[0].end===t)queue.push(building.shift())
   if(!reviewing&&queue.length)reviewing={...queue.shift(),end:t+5}
   while(building.length<s.workers&&building.length+queue.length+Number(!!reviewing)<s.cap)building.push({id:++num,start:t,end:t+8})
   log.push({waiting:queue.length,active:building.length,done:ages.length})
  }
  return {log,ages,peak:Math.max(...log.map(x=>x.waiting))}
 }
 return {simulate:run,initial:{workers:6,cap:16,cursor:60},draw(s){
  const {log,peak,ages}=run(s),t=log[s.cursor]
  const plot=svg(519,255,join(times(7,i=>path('M'+(42+i*73)+' 10v216','var(--line)',1)+txt(42+i*73,247,10*i+'m','var(--muted)',12,'text-anchor="middle"')))+
    join(log.map(({waiting:w,active:a},i)=>box(39+i*7.3,222-12*w,6.8,12*w,'var(--warn)',0)+box(39+i*7.3,222-12*(w+a),6.8,12*a,'var(--info)',0)))+
    path(join(log.map((j,i)=>(i?'L':'M')+(42+i*7.3)+' '+(222-12*j.done))),'var(--good)',3)+path('M'+(42+s.cursor*7.3)+' 10v215','var(--text)',1.6)+
    join(times(5,i=>txt(22,226-48*i,i*4,'var(--muted)',12,'text-anchor="end"'))),'Peak queue '+peak+'. Reviewed '+ages.length+' items.')
  return split(panel(stack(rail(label('Production · first hour'),row(chip('Building','info'),chip('Waiting','warn'),chip('Reviewed','good'))),plot,
    range('cursor','Inspect minute',s.cursor,0,60),rail(code(t.active+' building · '+t.waiting+' waiting'),chip(t.done+' accepted','good')))),
    stack(metrics(metric('Accepted',ages.length,'in one hour'),metric('Peak queue',peak,'waiting',peak>2?'hot':'good')),
     panel(stack(counter('workers','Workers',s.workers,1,8),range('cap','Open work cap',s.cap,1,18,1),caption('Build 8 min each. Review 5 min each, one at a time. The cap includes building, waiting and reviewing.'),caption('Median time from start to acceptance · '+median(ages)+'m'),btn('check','Try this team','','primary')))))
 },act(s,a,v){
  if(a!=='check'){s[a]=+v;return say('Replayed the same hour. Use the cursor to inspect the queue.')}
  const {peak,ages}=run(s);return ages.length<10?warn('The reviewer runs out of work. Raise capacity or the open work cap.'):peak>2?warn('Production outruns review. Lower the open work cap.'):okay('Ten accepted with a short queue. Try adding workers under the same cap and compare throughput.')
 }}
})
