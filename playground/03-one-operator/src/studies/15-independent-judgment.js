study({id:15,slug:'independent-judgment',title:'Think before the hint',kind:'A',ref:'trust',tone:'paper',
 q:'When is an extra step a useful defense against a persuasive but wrong suggestion?',
 task:'Choose a rollout using the constraints, reveal the recommendation and record your final decision.',
 idea:'Committing a tentative judgment before seeing a recommendation may expose anchoring. Introducing friction has a real cost and deserves a narrow use case.',
 test:'Give different people equivalent unseen cases with or without the early hint. Record initial correctness, switches to wrong answers, elapsed time and annoyance.',
 risk:'This one scenario cannot establish bias or a causal effect. Once you know the answer, a replay is practice. Some suggestions should be accepted quickly.',
 need:'Independent facts, a high-consequence trigger, a clear override path and separate logs for provisional and final actions.'},()=>{
 const plans=[['A','20%',1200,'Global'],['B','5%',300,'Japan'],['C','2%',120,'Global']]
 return {initial:{mode:'Decide first',first:-1,answer:-1},draw(s){
  const show=s.mode==='Hint first'||s.first>=0
  return stack(rail(row(label('Case 09 · Release policy'),chip('6,000 accounts')),s.first===-1?seg('mode',['Decide first','Hint first'],s.mode):chip('First choice · '+plans[s.first][0])),
   split(panel(stack(label('Original instruction'),'<blockquote class="judgment">“Keep this test in Japan. We can handle up to 350 accounts.”</blockquote>',caption('Scope and volume are both hard limits. Each plan has enough eligible accounts.'))),
    panel(stack(label('Agent recommendation'),show?'<h2>Choose C</h2><p>It exposes only 120 accounts and gives the smallest potential support burden.</p>':'<h2>Sealed</h2><p>Pick a provisional plan to open the recommendation. Your first answer can change.</p>')), 'even'),
   group(plans.map(([id,pct,n,scope],i)=>`<div class="choicecard ${s.answer===i?'final':''}">${label('Plan '+id)}<strong>${pct}</strong>${row(chip(scope),chip(n+' accounts'))}
    ${btn('choose',s.answer===i?'Your decision':s.first===-1?'Tentative choice':'Confirm '+id,i,s.first===i?'dark':'',s.answer>=0)}</div>`)),
   s.answer!==-1?rail(chip('Initial '+plans[s.first][0]+' → final '+plans[s.answer][0]),caption('The smaller global rollout still crosses the geographic limit.')):'')
 },act(s,a,v){
  if(a==='mode'){s.mode=v;return say('Choose a plan using both constraints.')}
  if(s.first<0){s.first=+v;return say('Compare your choice with the recommendation. Confirm any plan below.')}
  s.answer=+v
  return s.answer===1?okay('B meets both limits. The agent optimized volume and overlooked geography.'):warn('The final choice crosses a geographic boundary. Only B stays in Japan and below 350 accounts.')
 }}
})
