study({id:36,slug:'teach-an-exception',title:'Teach one exception',kind:'B',ref:'human',tone:'paper',
 q:'Can a system learn from a correction without turning it into a dangerous rule?',
 task:'Teach automatic filing for verified internal builds. Keep unverified and customer reports in review.',
 idea:'A generated rule should expose counterexamples before saving. A correction can teach the smallest exception that explains why two superficially similar items differ.',
 test:'Compare a natural-language rule editor with labeled examples and a plain-language rule. Predict handling of an unseen case before revealing its outcome.',
 risk:'One demonstration is ambiguous. Real classifiers fail, and extrapolating from missing attributes is unsafe. The toy learner only chooses among four explicit predicates.',
 need:'Inspectable rules, a dry-run corpus, conflict detection, an unknown-state fallback to review and quick revocation.'},()=>{
 const cases=[['CI · Verified',1,1],['Customer · Verified',0,1],['CI · Unverified',1,0],['Customer · Unverified',0,0]]
 const rules=['Any report','Internal only','Verified only','Internal and verified']
 const accept=(rule,i)=>(!(rule&1)||cases[i][1])&&(!(rule&2)||cases[i][2])
 const learn=labels=>[0,1,2,3].find(r=>labels.every((val,i)=>val===-1||Number(accept(r,i))===val))
 return {initial:{labels:[1,-1,-1,-1],saved:false},draw(s){
   const best=learn(s.labels)
   return split(stack(rail(label('Teach by example'),chip(s.labels.filter(i=>i!==-1).length+' labeled')),
    ...cases.map(([name],i)=>`<div class="teachcase">${rail('<b>'+name+'</b>',seg('case'+i,[[-1,'Unset'],[1,'File'],[0,'Review']],s.labels[i]))}
    ${caption('Prediction · '+(best===undefined?'Conflict':accept(best,i)?'File automatically':'Review'))}</div>`)),
    panel(stack(label('Simplest rule that fits'),`<h2>${rules[best]||'No consistent rule'}</h2>`,
    caption('The learner tries the broadest matching rule first. Blank examples leave room for guesses.'),
    `<div class="ruleexamples">${join(cases.map(([name],i)=>`<span class="${best===undefined?'':accept(best,i)?'allow':'hold'}">${name}<b>${best===undefined?'?':accept(best,i)?'File':'Review'}</b></span>`))}</div>`,
    btn('save',s.saved?'Rule saved':'Try unseen records','','primary',s.saved),s.saved?caption('Held out · internal pending → Review. Verified internal nightly → File.'):''))
    ,'even')
 },act(s,a,v){
  if(a.startsWith('case')){s.labels[+a.slice(-1)]=+v;s.saved=false;return say('Predictions updated. Look for a record that should stay in review.')}
  const best=learn(s.labels)
  if(best!==3)return warn(best===undefined?'The examples conflict with every available rule. Clear an inconsistent example.':best===1?'An internal build without verification would be filed.':best===2?'Verified customer reports would bypass you.':'One positive example also fits a rule that files everything.')
  s.saved=true;return okay('The rule needs both checks. The two unseen records were routed correctly in this fixture.')
 }}
})
