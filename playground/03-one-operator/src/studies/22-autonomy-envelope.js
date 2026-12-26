study({id:22,slug:'autonomy-envelope',title:'Draw the boundary',kind:'B',ref:'initiative',tone:'ice',
 q:'Can you see which future actions you just authorized?',
 task:'Let local work and a $12 sandbox check proceed. Reserve customer contact and higher spend for yourself.',
 idea:'A policy becomes easier to predict when real examples visibly cross the boundary as you edit it. Show consequences before the operator enables a rule.',
 test:'After configuring the boundary, hide the diagram and ask which of four new actions will pause. Compare with a single “more autonomy” slider.',
 risk:'A continuous region suggests that every action can be priced. Some effects always need a separate gate. The cap here applies per action.',
 need:'A host-enforced action taxonomy, cost estimates, cumulative limits, requester identity, revocation and explicit unknown handling.'},()=>{
 const tasks=[['Lint',0,0],['Compile',0,6],['Probe',1,12],['Soak',1,34],['Email',2,0],['Ad buy',2,26]]
 const pass=(s,[_,cat,n])=>cat<=s.level&&n<=s.budget
 return {initial:{level:0,budget:6},draw(s){
  const x=n=>118+n*12
  const board=svg(650,338,join(times(9,i=>path('M'+x(5*i)+' 34v264','var(--line)',1)+txt(x(i*5),22,'$'+i*5,'var(--muted)',13,'text-anchor="middle"')))+
   box(99,50,39+s.budget*12,77+87*s.level,'var(--accent)',10,'opacity=".13" stroke="var(--accent)"')+
   join(['Local','Sandbox','External'].map((name,i)=>txt(4,94+i*87,name,'var(--text)',14)))+
   join(tasks.map((t,i)=>{
    const y=75+t[1]*87+(i%2?34:0),c=pass(s,t)?'var(--good)':'var(--hot)'
    return point(x(t[2]),y,10,c)+txt(x(t[2]),y+4,pass(s,t)?'✓':'?','white',13,'text-anchor="middle"')+txt(x(t[2])+16,y+5,t[0],c,14)
   }))+txt(99,330,'✓ Can proceed      ? Ask first','var(--muted)',14),tasks.map(t=>t[0]+(pass(s,t)?' can run':' asks')).join('. '))
  return split(panel(stack(rail(label('Preview · 6 future actions'),chip(tasks.filter(t=>pass(s,t)).length+' automatic')),board)),
   panel(stack(label('Allowed up to'),seg('level',[[0,'Local'],[1,'Sandbox'],[2,'External']],s.level),range('budget','Per action',s.budget,0,40,1,' USD'),
   label('Would ask you'),row(...tasks.filter(t=>!pass(s,t)).map(t=>chip(t[0]+' $'+t[2],'warn'))),caption('Every external action reaches a customer or spends publicly. Keep the narrowest useful boundary.'),
   btn('run','Rehearse policy','','primary'))))
 },act(s,a,v){
  if(a!=='run'){s[a]=+v;return say('Permission changes move the boundary. Watch the free email action.')}
  if(s.level===2)return warn('Even a $0 email reaches a real customer. Narrow the action type.')
  if(s.level<1||s.budget<12)return warn('The $12 sandbox probe still waits for a human.')
  return s.budget===12?okay('Three reversible tasks proceed. All external actions and any cost above $12 wait for you.'):warn('This allows more than the $12 you intended. Set the exact cap.')
 }}
})
