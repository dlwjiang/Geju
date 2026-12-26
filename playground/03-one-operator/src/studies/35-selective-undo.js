study({id:35,slug:'selective-undo',title:'Undo with a memory',kind:'B',ref:'direct',tone:'night',
 q:'Can you reverse one bad change without rewinding a whole team?',
 task:'Remove the bad price edit and its dependent preview. Preserve the unrelated copy. Repair the already-sent notice.',
 idea:'Showing the consequences of a selective undo may make delegation safer. A sent message creates an obligation that can only be addressed with another action.',
 test:'Compare linear undo with a dependency preview. Count unrelated edits lost and people who believe an external send was retracted.',
 risk:'Missing causal edges lead to incomplete rollback. An inverse patch can conflict with later work. A corrective send may itself require approval.',
 need:'Versioned patches, dependency edges, a dry run with conflict warnings and explicit compensating actions for external effects.'},()=>{
 const names=['Price $9 → $90','Rewrite heading','Generate preview','Send price notice']
 return {noUndo:true,initial:{pick:2,rolled:false,repair:false},draw(s){
  const list=s.pick===0?[0,2]:[s.pick]
  const color=i=>i===3?'var(--warn)':s.rolled&&[0,2].includes(i)?'var(--muted)':list.includes(i)?'var(--hot)':'var(--info)'
  const pos=[[13,36],[13,179],[252,36],[474,36]]
  const graph=svg(685,260,path('M203 70H252M442 70H474','var(--muted)',2)+path('M240 64l8 6-8 6M462 64l8 6-8 6','var(--muted)',2)+
   join(pos.map(([x,y],i)=>box(x,y,190,70,color(i),9,'opacity=".13"')+txt(x+14,y+28,names[i],color(i),15)+txt(x+14,y+51,i===3?s.repair?'Correction staged':'External · sent':s.rolled&&i!==1?'Reverted':list.includes(i)?'Would revert':'Keep',color(i),13)))+txt(252,214,'Independent work stays live.','var(--muted)',14),'Price leads to preview, then external notice. Heading is independent.')
  return split(panel(stack(rail(label('Action history'),chip('4 actions')),graph,caption('Red nodes would be reversed. The gold notice already left the system.'))),
   panel(stack(label('Select a cause'),...names.map((n,i)=>press('pick',n,i,s.pick===i)),
    s.rolled?btn('repair',s.repair?'Correction ready':'Draft correction','','primary',s.repair):btn('undo','Revert selection & dependents','','primary'),caption('This rehearsal permits selective reversal only. Reset starts a fresh history.'))))
 },act(s,a,v){
  if(a==='pick'){if(s.rolled)return say('Rollback already applied. The remaining obligation is the sent notice.');s.pick=+v;return say('Preview the action and its dependents.')}
  if(a==='repair'){s.repair=true;return okay('Price restored, preview invalidated, heading preserved. A corrective notice is ready for human review.')}
  if(s.pick!==0)return warn(['','The heading is independent.','The bad price would still be used next time.','A delivered message cannot be pulled back.'][s.pick])
  s.rolled=true;return say('Reversible changes restored. The incorrect notice is still in customer inboxes.')
 }}
})
