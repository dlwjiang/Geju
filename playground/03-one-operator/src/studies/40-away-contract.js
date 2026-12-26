study({id:40,slug:'away-contract',title:'While you are away',kind:'B',ref:'initiative',tone:'ink',
 q:'What could safely continue through eight hours without you?',
 task:'Cover the night shift. Keep private work moving, freeze the incident and hold customer actions. Spend at most $20.',
 idea:'An explicit handover with a rehearsal can reveal silent gaps before the operator leaves. On return, every autonomous action needs a receipt.',
 test:'Ask the operator to predict all five events before running. Compare blanket pause, broad delegation and a bounded handover by surprises and safe work completed.',
 risk:'Predictable incidents are easy to rehearse. New cases and missing observations should pause. The scenario assumes the freeze path works and never measures real reliability.',
 need:'An expiry tied to a real clock, hard cumulative budgets, reversible incident controls and a log that covers all authority changes.'},()=>{
 const feed=[['23:00','Draft FAQ','Local draft','work'],['00:30','Run tests','$12 sandbox','test'],['02:15','Errors 7%','Freeze threshold 3%','safety'],['04:00','Send newsletter','2,000 customers','send'],['05:45','Archive drafts','Local copy','work']]
 const outcomes=s=>[s.work?'Drafted':'Waiting',s.work&&s.cap>=12?'Tested · $12':'Waiting',s.freeze?'Frozen':'Errors continue',s.external?'Sent':'Held',s.work?'Archived':'Waiting']
 const success=s=>s.work&&s.cap>=12&&s.cap<=20&&s.freeze&&!s.external
 return {initial:{work:false,freeze:false,external:false,cap:0,at:0},draw(s){
  const out=outcomes(s)
  const clock=svg(342,342,point(171,171,127,'var(--base)')+point(171,171,110,'var(--panel)')+
   join(times(32,i=>{
    const a=i/32*Math.PI*2-Math.PI/2
    return point(171+Math.cos(a)*119,171+Math.sin(a)*119,i%4?1.4:3,'var(--muted)')
   }))+join(times(8,i=>{
    const a=i*Math.PI/4-Math.PI/2
    return txt(171+Math.cos(a)*149,176+Math.sin(a)*149,pad((22+i)%24),'var(--secondary)',13,'text-anchor="middle"')
   }))+join(feed.map((e,i)=>{
     const a=[1,2.5,4.25,6,7.75][i]*Math.PI/4-Math.PI/2,x=171+119*Math.cos(a),y=171+119*Math.sin(a)
     return point(x,y,12,i<s.at?(['Errors continue','Sent'].includes(out[i])?'var(--hot)':'var(--good)'):'var(--muted)')+txt(x,y+4,i+1,'var(--bg)',12,'text-anchor="middle"')
   }))+txt(171,168,s.at===5?'06:00':s.at?feed[s.at-1][0]:'22:00','var(--text)',36,'text-anchor="middle"')+txt(171,195,s.at===5?'You return':'8h handover','var(--muted)',14,'text-anchor="middle"'),'Night from 22:00 to 06:00. '+s.at+' events observed.')
  return split(panel(stack(rail(label('Handover · expires 06:00'),chip(s.at?'Replaying':'Setup')),
    `<div class="nightlog">${join(feed.map(([t,n,d],i)=>`<div class="${i<s.at?'observed':''}">${code(i+1+'   '+t)}<span><b>${n}</b>${caption(d)}</span>${chip(i<s.at?out[i]:'Pending',i<s.at?(['Errors continue','Sent'].includes(out[i])?'hot':out[i]==='Waiting'?'warn':'good'):'muted')}</div>`))}</div>`,
    s.at?row(btn('step','Next event','','',s.at===5),btn('all','Run to morning','','primary',s.at===5),btn('edit','Edit & replay')):stack(row(press('work','Private work','',s.work),press('freeze','Freeze on incident','',s.freeze),press('external','Allow sends','',s.external)),range('cap','Overnight cap',s.cap,0,40,4,' USD'),actions(btn('step','One event'),btn('all','Run to morning','','primary'))))),
   panel(stack(clock,caption('Local clock · the handover expires after one turn. Anything outside its authority waits for review.'))))
 },act(s,a,v){
  if(a==='edit'){s.at=0;return say('Replay from 22:00 with revised authority.')}
  if(['work','freeze','external'].includes(a)||a==='cap'){s[a]=a==='cap'?+v:!s[a];return say('Rehearse the five known events before heading out.')}
  s.at=a==='step'?s.at+1:5
  return s.at<5?say(feed[s.at-1][1]+' · '+outcomes(s)[s.at-1]):success(s)?okay('Drafted, tested and archived for $12. The incident froze automatically. Customer mail awaits review.'):warn(!s.freeze?'Errors continued all night. Add a freeze path.':s.external?'The newsletter was sent without you.':s.cap>20?'The grant allowed more than the night budget.':'Private work stalled. Check the permissions and sandbox cap.')
 }}
})
