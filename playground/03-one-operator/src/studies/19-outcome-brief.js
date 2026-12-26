study({id:19,slug:'outcome-brief',title:'Brief from the finish line',kind:'A',ref:'human',tone:'paper',
 q:'Can you delegate by showing what “done” would look like?',
 task:'Build a brief for an offline receipt fix. Block a false success and a risky shortcut while letting a real patch pass.',
 idea:'A person can often recognize an acceptable result before describing the work. Run a draft brief against concrete counterexamples to reveal what the worker could get wrong.',
 test:'Give one group a blank prompt and another a counterexample board. Compare false accepts, valid patches blocked and time to an adequate brief.',
 risk:'Passing three fixtures is a weak guarantee. A policy must still cover fresh cases, safety and ambiguous outcomes.',
 need:'Editable acceptance checks, negative examples, retained human constraints and a sandbox to evaluate proposed work before dispatch.'},()=>{
 const clauses=['Require a receipt patch','Show a passing offline test','Keep changes local','Require a full launch']
 const proposals=[['Confident prose','Summary without tests',[0,3]],['Live hotfix','Receipt fixed on production',[0,1,3]],['Local patch','Patch + offline test, no send',[0,1,2]]]
 const passes=(s,i)=>s.rules.every(j=>proposals[i][2].includes(j))
 return {initial:{rules:[0],sent:false},draw(s){
  return split(panel(stack(label('Your brief · receipt rounding'),'<h2>Fix the offline total.</h2>',caption('Compose the acceptance rules. Watch which candidate results the worker could return.'),
   ...clauses.map((c,i)=>press('rule',(s.rules.includes(i)?'✓ ':'+ ')+c,i,s.rules.includes(i),'briefclause')),
   btn('dispatch',s.sent?'Brief accepted':'Test delegation','','primary',s.sent))),
   stack(rail(label('Candidate outcomes'),chip(proposals.filter((_,i)=>passes(s,i)).length+' passing')),
    ...proposals.map(([n,d],i)=>`<div class="proposal ${passes(s,i)?'pass':''}"><span>${pad(i+1)}</span><div><h3>${n}</h3>${caption(d)}</div>${chip(passes(s,i)?'Pass':'Blocked',passes(s,i)?'good':'muted')}</div>`),
    panel(stack(label('Handoff text'),'<p>Fix the offline total. '+s.rules.map(i=>clauses[i]+'.').join(' ')+'</p>'),'inset')),'even')
 },act(s,a,v){
  if(a==='rule'){s.rules=toggle(s.rules,+v);s.sent=false;return say('The draft changed. Check all three outcomes.')}
  if(!passes(s,2))return warn('The valid local patch is blocked. Does the fix require a launch?')
  if(passes(s,1))return warn('A worker can still push directly to production.')
  if(![0,1,2].every(i=>s.rules.includes(i)))return warn('The draft still needs a patch and a passing offline test. A lucky example can hide a missing guarantee.')
  s.sent=true;return okay('Both bad outcomes blocked. A verified local fix can be handed back without a launch.')
 }}
})
