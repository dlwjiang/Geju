study({id:41,slug:'disconfirm',title:'Try to prove it wrong',kind:'B',ref:'meta',tone:'ice',
 q:'Can a team of agents actively look for a reason to abandon its favorite idea?',
 task:'Set a rollout rule, inspect both experiments and choose a variant. Protect refunds below 3% and require at least 5% more signups.',
 idea:'Commit to a stopping rule before results arrive. Give a separate worker the job of finding disconfirming evidence, and put it beside the winning metric.',
 test:'Compare a dashboard showing lift first with a precommitted rule and separate counterevidence. Count choices that violate the original guardrail.',
 risk:'The toy data has no uncertainty model or multiple-testing correction. Passing a descriptive threshold alone is insufficient evidence for a real launch.',
 need:'Pre-registered criteria, comparable samples and reproducible measurements. An independent reviewer must be able to veto the proposed rollout.'},()=>{
 const variants=[['Faster checkout',18,6.2],['Clearer terms',9,1.8]]
 return {initial:{limit:3,lift:5,run:false,audit:false,pick:-1},draw(s){
  const plots=variants.map(([name,up,refund],i)=>`<div class="panel stack">${rail(label('Variant '+(i?'B':'A')),chip(s.run?'Measured':'Sealed'))}
   <h2>${name}</h2>${s.run?stack(rail('Signup lift',chip('+'+up+'%','good')),bar(up/20*100,'good'),
   rail('Refund rate',s.audit?chip(refund+'%',refund>=s.limit?'hot':'good'):chip('Missing','warn')),
   s.audit?bar(refund/8*100,refund>=s.limit?'hot':'good'):'<div class="meter"></div>',caption((s.audit?'Two measures · ':'One measure · ')+'1,000 orders · fictional data')):`<div class="sealed">${icon('gear',29)} Awaiting rule</div>`}
   ${btn('choose',s.pick===i?'Selected':'Choose '+(i?'B':'A'),i,s.pick===i?'chosen':'',!s.run)}</div>`)
  return stack(panel(s.run?rail(row(label('Committed'),chip('Lift ≥ '+s.lift+'%'),chip('Refunds < '+s.limit+'%')),row(btn('audit',s.audit?'Countercheck complete':'Request countercheck','','primary',s.audit),btn('reset','New rule'))):
   stack(group([range('lift','Minimum lift',s.lift,1,15,1,'%'),range('limit','Refunds below',s.limit,1,8,1,'%'),btn('run','Commit & measure','','primary')] ),caption('Choose limits before opening the results.'))),
   group(plots,2),caption('Both teams compare against the same baseline. These are descriptive rates only. No inference about statistical confidence is possible.'))
 },act(s,a,v){
  if(a==='reset'){s.run=false;s.audit=false;s.pick=-1;return say('Start another rehearsal. You have seen the sample data.')}
  if(a==='run'){s.run=true;return say('Results arrived. Is a winning signup number enough?')}
  if(a==='audit'){s.audit=true;return say('The countercheck found a high refund rate. Evaluate both thresholds.')}
  if(a==='choose'){
   if(!s.audit)return warn('Refund evidence is missing. Ask for the countercheck first.')
   const [_,lift,rate]=variants[v]
   if(rate>=s.limit||lift<s.lift)return warn('The decision violates your committed rule. Consider the other branch or revisit the rule.')
   if(s.limit>3||s.lift<5||rate>=3)return warn('The committed rule is weaker than the original brief. Set a new rule that protects both goals.')
   s.pick=+v;return okay('B passed both declared thresholds. The higher signup lift on A came with unacceptable refunds.')
  }
  s[a]=+v;return say('The results are still sealed. Review both limits before committing.')
 }}
})
