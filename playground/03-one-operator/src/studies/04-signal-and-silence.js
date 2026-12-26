study({id:4,slug:'signal-and-silence',title:'Signal & silence',kind:'A',ref:'automation',tone:'night',
 q:'Which quiet worker needs a connection check, and which noisy one is stuck?',
 task:'Check the missing signal first. Then ask the worker repeating one step for a new plan.',
 idea:'Transport liveness and verified progress answer different questions. A gap in observations should be drawn as a gap.',
 test:'Compare a single green activity light with two traces. Count false stops of productive work and cases where someone restarted a disconnected observer.',
 risk:'Quiet reasoning can be productive. Progress requires domain evidence and a real response from a worker before escalation.',
 need:'An observation timestamp, sequence gaps, heartbeat age, and a separate stream of task-specific milestones.'},()=>{
 const jobs=['Web crawl','Build index','Draft reply','Run iOS tests']
 const data=[[2,4,5,7,7,7,7,7,7,7,7,7],[0,1,2,3,4,5,6,6,7,8,9,10],[0,0,1,1,2,2,3,4,4,5,6,7],[1,2,3,4,5,6,6,7,8,8,10,11]]
 const signal=[7,4,2,5],loop=[2,4,5,7,7,7,7,7,7,7,8,9]
 function trace(s,i){
  const n=i===1&&!s.synced?5:12,progress=i===0&&s.fixed?loop:data[i]
  const x=j=>13+j*25,y=j=>68-progress[j]*4.5
  return svg(303,83,join(times(12,j=>box(x(j)-6,9,12,j<n?signal[i]+(j*7%5):1,j<n?'var(--info)':'var(--muted)',1)))+
   (n<12?box(x(n)-10,3,172,74,'var(--base)')+txt(165,48,'NO SIGNAL','var(--warn)',12):'')+
   path(join(times(n,j=>(j?'L':'M')+x(j)+' '+y(j))),'var(--good)',2.5)+join(times(n,j=>point(x(j),y(j),2.5,'var(--good)'))),
   n<12?'Signal lost after five samples':'Heartbeat present. Progress '+progress.join(', '))
 }
 return {initial:{pick:0,synced:false,fixed:false},draw(s){
  const i=s.pick
  const detail=[s.fixed?'Two new sources since replanning.':'Eight reads of the same URL. The page token never changes.',s.synced?'Backfill recovered 6 new segments.':'No samples for seven minutes. The connection is uncertain.','The writer added four verified citations.','Eleven test groups have completed.'][i]
  return split(stack(rail(label('Last 12 minutes'),row(chip('▮ Heartbeat','info'),chip('━ Artifacts','good'))),
  group(jobs.map((j,k)=>btn('job',stack(rail('<b>'+j+'</b>',code(k===1&&!s.synced?'7m ago':'now')),trace(s,k)),k,'trace '+(i===k?'chosen':''))),2)),
   panel(stack(label('Inspect · '+pad(i+1)),`<h2>${jobs[i]}</h2><p>${detail}</p>`,actions(btn('reconnect','Resync observer'),btn('plan','Ask to replan','','primary')),caption('Resync recovers missing samples. Replanning interrupts a worker.'))))
 },act(s,a,v){
  if(a==='job'){s.pick=+v;return say('Compare work completed with signal received.')}
  if(a==='reconnect'){if(s.pick!==1)return warn('The signal is current here. Look for missing heartbeats.');s.synced=true;return s.fixed?okay('Observer back online and crawler moving.'):say('All seven minutes recovered. One worker has been repeating a step.')}
  if(s.pick!==0)return warn(s.pick===1&&!s.synced?'No reliable signal. Resync the observer before intervening.':'This worker is making progress. Check for repeated evidence.')
  s.fixed=true;return s.synced?okay('Recovered the missing signal and unblocked the crawler. No other worker was interrupted.'):say('The crawl is moving. A gap in the index trace is still unexplained.')
 }}
})
