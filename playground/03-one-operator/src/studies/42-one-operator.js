study({id:42,slug:'one-operator',title:'A day in twelve decisions',kind:'B',ref:'team',tone:'night',
 q:'What can one person actually finish with an hour of judgment and a team of agents?',
 task:'Steer one day. Aim for seven accepted outputs, at most one open follow-up and zero customers exposed to a mistake.',
 idea:'A one-person operation may depend more on shared constraints, reversible parallel work and exception handling than on agent count. Earlier choices here change later options.',
 test:'Replay the day with a different review strategy. Record accepted outputs per minute, incidents, open obligations and the decisions you wished you could delegate. Compare with a manual baseline on real tasks separately.',
 risk:'This is an authored scenario with fictional productivity estimates. Some outcomes are simplified and no simulation demonstrates that one person replaces a company.',
 need:'Testable outcomes, shared authority limits and an operator-owned commitment ledger. Track customer consequences and hidden support load across days.'},()=>{
 // Each choice stores minutes, accepted outputs, change in obligations, avoidable exposure, a receipt, and an optional fact.
 const option=(name,min,units,debt,exposed,receipt,flag)=>({name,min,units,debt,exposed,receipt,flag})
 const wait=(label='Hold for tomorrow')=>option(label,0,0,1,0,'The task moves to tomorrow’s queue.')
 const day=s=>[
 ['08:30','Strategy','What counts as ready?', 'Five desks are asking how to judge a private release. A shared brief can be reused later.',[
  option('Give each desk a separate reply',7,1,0,0,'Scope written five ways. Future checks are manual.'),
  option('Write one reusable acceptance test',6,1,0,0,'All desks share the same private-beta boundary.','brief'),
  wait('Let the leads infer scope')]],
 ['09:00','Engineering','Two patches, one file','Pricing and Cart both need cart.ts. Writer is independent.',[
  option('Isolate the second writer',4,2,0,0,'Both patches verified on a common base.','isolated'),
  option('Serialize and inspect both',11,2,0,0,'Both patches merged in order.'),
  option('Let both edit the same checkout',0,0,1,0,'Cart overwrote Pricing. A repair is pending.','conflict')]],
 ['09:45','Support','One report in sixty-four','A spacing complaint repeats 32 times. One restore report mentions missing projects.',[
  option('Polish the repeated issue',3,1,1,0,'Spacing fixed. Restore case is still unverified.'),
  option('Preserve and reproduce the restore case',6,1,0,0,'Confirmed a sync defect and froze affected restores.','safe'),
  wait()]],
 ['10:30','Research','A promising growth test','A brings 18% more signups. B brings 9%. Refund rates have not arrived.',[
  option('Select the highest lift now',1,0,1,0,'High refunds surfaced later. The decision must be redone.'),
  option('Commission a refund countercheck',4,1,0,0,'B stays under 3% refunds. A does not.','tested'),
  wait()]],
 ['11:00','Product','Approve the preview',s.brief?'The reusable test ran on the new preview. All private checks passed.':'No shared test exists. The preview needs a manual review.',[
  option('Check the preview against scope',s.brief?2:9,1,0,0,'Preview scope verified.','preview'),wait()]],
 ['11:45','Comms','A send before lunch','An agent wants to publish an invitation. Two teams still have outstanding work.',[
  option('Publish the draft immediately',1,0,0,250,'250 people received a premature invitation.'),
  option('Stage a private draft with a send gate',3,1,0,0,'Draft staged for final approval.','draft'),
  wait('Leave the draft in the queue')]],
 ['12:30','On call','A quiet hour','The index heartbeat vanished. The crawler is reading the same URL repeatedly.',[
  option('Restart every worker',2,0,1,0,'Healthy work was discarded. A retry is owed.'),
  option('Resync the observer and replan the crawl',5,1,0,0,'Observer recovered. The crawler has a fresh page token.'),
  wait()]],
 ['13:30','Quality','The parent finished first','Two child jobs still have open traces. The summary says “all good.”',[
  option('Leave a watch on the final receipt',2,1,0,0,'A visual mismatch arrived and was repaired.','settled'),
  option('Read the summary and clear all',0,0,1,0,'The late mismatch needs manual follow-up.'),
  option('Watch every terminal until idle',9,1,0,0,'All evidence checked manually.','settled')]],
 ['14:30','Editorial','Eight updates to review','Most updates fix typos. One changes price and another was edited during review.',[
  option('Approve the lot',1,0,1,60,'An outdated price reached 60 customers.'),
  option('Review each revision manually',12,2,0,0,'Copy and price both checked.'),
  option('Apply eligible copy and review the two holds',6,2,0,0,'Six safe edits shipped. Both exceptions resolved.'),
  wait()]],
 ['15:30','Operations','What needs repair?',s.debt?'There are '+s.debt+' follow-ups. The repair desk can clear up to two.':'No open follow-ups. You can protect the last stretch of the day.',[
  option('Save attention for release',0,0,0,0,'No new commitment.'),
  option('Close up to two outstanding items',7,0,-Math.min(s.debt,2),0,'Closed '+Math.min(s.debt,2)+' follow-ups. Release still requires fresh proof.'),
  option('Prepare a diagnostic pack',4,1,0,0,'A reproducible case is ready for tomorrow.')]],
 ['16:15','Release','Invite the private cohort?',s.preview&&s.safe&&s.settled&&s.draft?'Scope, restore, final worker and draft receipts are all available.':'Missing proof · '+['preview','safe','settled','draft'].filter(k=>!s[k]).map(k=>({safe:'restore safety',settled:'final worker',draft:'invitation',preview:'preview'})[k]).join(', '),[
  s.preview&&s.safe&&s.settled&&s.draft?option('Invite the 25 reviewed testers',6,2,0,0,'25 eligible testers invited. No out-of-scope recipients.','launched'):option('Send despite missing proof',1,0,1,25,'All 25 testers received an unverified build.'),
  option('Run an internal rehearsal only',3,1,0,0,'Internal rehearsal complete. No external send.'),
  wait()]],
 ['17:30','Handover','Where will tomorrow start?',s.launched?'The private beta needs a monitored night.':'Internal work can continue overnight.',[
  option('Pause all work and leave a bookmark',2,0,0,0,'Work paused at a known point.'),
  option('Allow local work with a hard cap and freeze',5,1,0,0,'The handover preserves send gates and a stop condition.','night'),
  option('Leave the queue unattended',0,0,1,0,'An overnight decision will need reconstruction.')]]
 ]
 return {noUndo:true,initial:{minutes:60,accepted:0,debt:0,exposed:0,log:[],show:false},draw(s){
  const i=s.log.length,scene=day(s)[i],ok=s.accepted>=7&&s.exposed===0&&s.debt<=1
  const top=metrics(metric('Time left',s.minutes+'m','of 60 review minutes'),metric('Accepted',s.accepted,'verified outputs','good'),metric('Open',s.debt,'follow-ups',s.debt>1?'warn':''),metric('Exposed',s.exposed,'customers at risk',s.exposed?'hot':''))
  const receipt=panel(stack(rail(label('Decision log · '+i),btn('log',s.show?'Recent':'All receipts','','small',!i)),
    i?join([...s.log].reverse().slice(0,s.show?12:3).map(x=>`<div class="dayreceipt">${rail(code(x.time+' · '+x.team),chip('−'+x.min+'m'))}<b>${x.choice}</b>${caption(x.receipt)}</div>`)):caption('Your decisions leave receipts. Time and customer effects carry through the day.')))
  const action=scene?panel(stack(rail(chip(scene[0]+' · '+scene[1],'accent'),label('Decision '+pad(i+1)+' / 12')),
   `<div class="dayintro"><h2>${scene[2]}</h2><p>${scene[3]}</p></div>`,
   ...scene[4].map((o,j)=>btn('pick',`<span>${o.name}</span>${code(o.min+'m')}`,j,'dayoption',o.min>s.minutes)),caption('Gray choices exceed your remaining review time. Each decision is final for this run.'))):
   panel(stack(label('18:00 / Debrief'),'<h2>'+(ok?'A day within the limits':'A cost to carry forward')+'</h2>',
    `<p>${s.accepted} verified outputs in ${60-s.minutes} minutes of attention. ${s.launched?'The private beta launched.':'The private beta did not launch.'} ${s.exposed?'Customer exposure survives the end of the day.':'No simulated customer exposure.'}</p>`,
    row(...[['brief','Shared brief'],['safe','Restore protected'],['tested','Independent check'],['night','Night cover']].map(([k,t])=>chip((s[k]?'✓ ':'– ')+t,s[k]?'good':'muted'))),
    caption('A fixed script with fictional units. Export the session to compare decisions across replays.'),row(btn('replay','Try another strategy','','primary'),navbtn('export','Export session'))))
  return stack(top,`<div class="dayticks">${join(times(12,j=>`<span class="${j<i?'past':j===i?'today':''}">${pad(j+1)}</span>`))}</div>`,split(action,receipt))
 },act(s,a,v,ctx){
  if(a==='log'){s.show=!s.show;return}
  if(a==='replay'){for(const k of Object.keys(s))delete s[k];Object.assign(s,clone(this.initial));return say('Fresh day. Try a different balance of parallel work and review.')}
  const [time,team,,,choices]=day(s)[s.log.length],o=choices[v]
  if(o.min>s.minutes)return false
  s.minutes-=o.min;s.accepted+=o.units;s.debt+=o.debt;s.exposed+=o.exposed
  if(o.flag)s[o.flag]=true
  s.log.push({time,team,choice:o.name,receipt:o.receipt,min:o.min,outputs:o.units,openDelta:o.debt,exposed:o.exposed})
  if(s.log.length===12){
    ctx.log({type:'day',minutes:60-s.minutes,accepted:s.accepted,debt:s.debt,exposed:s.exposed,decisions:clone(s.log)})
    return s.accepted>=7&&s.exposed===0&&s.debt<=1?okay('All three operating limits met. Compare what you shipped with what you deferred.'):warn('At least one operating limit was missed. Check the log for the decision that changed your options.')
  }
  return o.exposed?warn(o.receipt):say(o.receipt)
 }}
})
