study({id:37,slug:'launch-room',title:'One launch, five desks',kind:'B',ref:'team',tone:'night',
 q:'Can one operator give five functions a shared definition of ready?',
 task:'Get to a private beta. Start the safe work together. Resolve the legal dependency before inviting anyone.',
 idea:'A shared artifact can coordinate specialists better than a pile of chats. Make the dependencies and the single human boundary visible at the center.',
 test:'Compare five inboxes to a common launch object. Ask which work can begin now and whose receipt unlocks the next irreversible step.',
 risk:'A single readiness rate can hide vetoes. Functions overlap, and one agent validating another may share its blind spots. Human review is modeled explicitly.',
 need:'Named deliverables and owners, validated receipts, vetoes and one release authority. Keep the original evidence behind every readiness claim.'},()=>{
 const desks=[['Product','Beta scope',[]],['Engineering','Test build',[]],['Support','Help macros',[0]],['Legal','Privacy review',[0,1]],['Growth','Invite draft',[0]]]
 const can=(s,i)=>desks[i][2].every(j=>s.done.includes(j))
 const pending=s=>desks.flatMap((_,i)=>can(s,i)&&!s.done.includes(i)&&!s.live.includes(i)?[i]:[])
 return {initial:{live:[],done:[],signed:false,invite:false,round:0,pick:3},draw(s){
  const coords=desks.map((_,i)=>[296+201*Math.sin(i*Math.PI*.4),202-145*Math.cos(i*Math.PI*.4)])
  const art=svg(592,404,point(296,202,150,'none','stroke="var(--line)" stroke-dasharray="3 6"')+
   join(coords.map(([x,y],i)=>path('M296 202L'+x+' '+y,s.done.includes(i)?'var(--good)':'var(--line)',2)))+
   point(296,202,74,'var(--base)','stroke="var(--line)"')+txt(296,199,s.invite?'Invited':s.done.length+' / 5','var(--text)',27,'text-anchor="middle"')+txt(296,223,'Private beta','var(--muted)',14,'text-anchor="middle"')+
   join(coords.map(([x,y],i)=>{
    const ready=s.done.includes(i),running=s.live.includes(i),check=i===3&&ready&&!s.signed
    const state=check?'Your sign-off':ready?'Received':running?'Working':can(s,i)?'Available':'Blocked',c=check?'var(--warn)':ready?'var(--good)':running?'var(--info)':can(s,i)?'var(--text)':'var(--muted)'
    return hit('pick',i,desks[i][0]+' · '+state,box(x-81,y-30,162,60,i===s.pick?'var(--base)':'var(--panel)',13,'stroke="'+c+'"')+txt(x,y-5,desks[i][0],c,16,'text-anchor="middle"')+txt(x,y+16,state,c,13,'text-anchor="middle"'),i===s.pick)
   })),desks.map(([d],i)=>d+': '+(s.done.includes(i)?'received':s.live.includes(i)?'working':can(s,i)?'available':'blocked')).join('. '))
  const [team,deliverable,deps]=desks[s.pick]
  return split(panel(art),stack(panel(stack(rail(label('Work cycle '+s.round),chip(s.live.length+' running')),actions(btn('start','Start available · '+pending(s).length,'','primary',!pending(s).length||!!s.live.length),btn('finish','Collect work','','',!s.live.length)),
    row(...desks.map(([d],i)=>press('pick',d,i,i===s.pick,'small'))),'<h3>'+team+' · '+deliverable+'</h3>',caption(deps.length?'Needs '+deps.map(j=>desks[j][1]).join(' + '):'Can start independently.'),
    s.pick===3&&s.done.includes(3)?stack(caption('Legal receipt · 30-day deletion confirmed. Invite-only, 25 testers.'),btn('sign',s.signed?'Scope signed':'Sign invite-only scope','','',s.signed)):''
   )),btn('invite',s.invite?'25 invitations queued':'Invite 25 beta testers','','dark',s.invite)))
 },act(s,a,v){
  if(a==='pick'){s.pick=+v;return say('Inspect the evidence and prerequisites for '+desks[s.pick][0]+'.')}
  if(a==='start'){s.live=pending(s);return say('Parallel work started. Collect the receipts at the next boundary.')}
  if(a==='finish'){s.done.push(...s.live);s.live=[];s.round++;return say(s.done.length===5?'Every desk returned. Inspect Legal for the remaining decision.':'Scope and build in hand. More work can start.')}
  if(a==='sign'){s.signed=true;return say('Invitations are limited to 25 known testers.')}
  if(!s.signed||s.done.length<5)return warn('An invite needs five receipts and your signature on Legal’s scope.')
  s.invite=true;return okay('Five functions in two work cycles. Only the reviewed invitation crosses the customer boundary.')
 }}
})
