study({id:24,slug:'release-rehearsal',title:'The point of no return',kind:'A',ref:'automation',tone:'paper',
 q:'How do you communicate what a rollback can never undo?',
 task:'Try the smallest release. Freeze when errors exceed 2%, then restore the prior build and handle the receipts already sent.',
 idea:'A release control should reveal separate consequences for future exposure and completed delivery. A rollback alone cannot repair a customer’s experience.',
 test:'Compare one undo button with a two-part recovery. Ask how many users were reached, which effects remain, and what is safe to retry.',
 risk:'The uniform audience hides uneven harm. Error rates below this simulation’s threshold can still be serious. A real rollout requires explicit owner policy.',
 need:'A release ID, monotonic exposure count, reliable delivery receipts, halt semantics and an auditable compensating action.'},()=>{
 return {noUndo:true,initial:{planned:5,stage:0,sent:0},draw(s){
  const exposed=s.stage>=1&&s.stage<3?s.sent:s.stage===0?s.planned:0
  const grid=svg(552,300,join(times(100,i=>{
    const x=18+i%20*27,y=28+Math.floor(i/20)*52,bad=i<exposed,ever=i<s.sent
    return box(x-10,y-15,20,30,bad?s.stage?'var(--hot)':'var(--accent)':'var(--base)',5)+
     point(x,y+4,4,bad?'var(--panel)':'var(--muted)')+point(x,y-6,2.8,bad?'var(--panel)':'var(--muted)')+
     (ever?path(`M${x-7} ${y+20}h14`,s.stage===4?'var(--good)':'var(--hot)',3):'')
   }))+txt(10,298,'Each tile = 20 customers    /    Underline = receipts sent','var(--muted)',14),exposed*20+' exposed and '+s.sent*20+' receipts sent')
  return split(panel(stack(rail(label('Audience · 2,000'),chip(['Preview','Live · 4% errors','Frozen','Rolled back','Follow-up ready'][s.stage],s.stage===1?'hot':'good')),grid)),
   stack(metrics(metric('Build users',exposed*20,s.stage?'on new build':'projected'),metric('Receipts',s.sent*20,'already sent','warn')),
   panel(stack(label('Release protocol'),s.stage===0?seg('planned',[[5,'5%'],[25,'25%'],[100,'100%']],s.planned):caption('Exposure locked to '+s.sent+'% of the audience.'),caption(['Stop above 2% errors. Each customer receives an email immediately.','Four errors per hundred. Stop new deliveries first.','New exposure stopped. Existing users still see the new build.','Old build restored. Email receipts remain in inboxes.','Drafts are staged for review. No second email has gone out.'][s.stage]),
   btn('next',['Start trial','Freeze rollout','Restore old build','Prepare corrections','Recovery staged'][s.stage],'','primary',s.stage===4),caption('Reset restarts the simulation. There is no undo for sent messages.')))))
 },act(s,a,v){
  if(a==='planned'){s.planned=+v;return say('Preview the number of people who would get a receipt.')}
  if(s.stage===0)s.sent=s.planned
  s.stage++
  if(s.stage===4)return s.sent===5?okay('Stopped at 100 recipients. The build is restored and 100 corrections await review.'):warn('Recovery staged, but the smaller release would have limited exposure to 100. Reset to compare.')
  return s.stage===1?warn('Observed error rate 4%. Freeze before restoring.'):say(s.stage===2?'Frozen. Existing users still have the new build.':'Build restored. Sent receipts remain. Prepare a follow-up.')
 }}
})
