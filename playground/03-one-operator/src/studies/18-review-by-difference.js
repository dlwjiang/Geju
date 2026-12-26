study({id:18,slug:'review-by-difference',title:'Review by difference',kind:'D',ref:'direct',tone:'paper',
 q:'Could a redline separate a material change from harmless polish?',
 task:'Return the change that breaks the 30-day refund policy. Keep the other three edits.',
 idea:'Anchor the source policy next to the exact change. Local review actions should let the rest of the work move independently.',
 test:'Compare the clean draft, redline and source view. Count missed policy drift, false rejections and unnecessary rewrites.',
 risk:'A tiny numerical difference may have large consequences. Semantic labels need review. A diff can hide an important omission from the source.',
 need:'An immutable baseline, source references, independently addressable hunks and selective return without regenerating approved text.'},()=>{
 const edits=[['Welcome to the store.','Welcome aboard.','Tone may vary.'],['Email the team for help.','Reach our team by email.','Support is by email.'],['Request a refund within 30 days.','Request a refund within 14 days.','A 30-day window is guaranteed.'],['Allow 3–5 business days.','Processing takes 3–5 business days.','Keep 3–5 business days.']]
 return {initial:{mode:'Clean draft',reject:[],sent:false},draw(s){
  return split(panel(stack(rail(label('Draft 18 / Refunds'),seg('mode',['Clean draft','Redline','Source'],s.mode)),
    `<div class="redlines">${join(edits.map(([old,next,source],i)=>`<div><span>${s.mode==='Redline'?'<del>'+old+'</del> ':''}<span>${s.sent&&s.reject.includes(i)?old:next}</span>${s.mode==='Source'?caption(source):''}</span>${btn('reject',s.reject.includes(i)?'↩ Return':'Keep',i,s.reject.includes(i)?'small chosen':'small',s.sent,`aria-pressed="${s.reject.includes(i)}" aria-label="Toggle return of line ${i+1}"`)}</div>`))}</div>`,
    caption('Click a line’s status to switch between keeping it and returning it.'))),
    panel(stack(label('Policy 6.3'),'<h2>30 days</h2><p>Every purchase is eligible for a refund for thirty days. Processing takes three to five business days.</p>',
     rail(chip((4-s.reject.length)+' keep'),chip(s.reject.length+' return','warn')),btn('send',s.sent?'Response sent':'Send review','','primary',s.sent))))
 },act(s,a,v){
  if(a==='mode'){s.mode=v;return say('The view changed. Review selections are preserved.')}
  if(a==='reject'){s.reject=toggle(s.reject,+v);return say(s.reject.length+' edit(s) marked for return.')}
  if(!s.reject.includes(2))return warn('The revised draft cuts the refund window by 16 days.')
  if(s.reject.length>1)return warn('The other changes retain the policy. Can you return just the material change?')
  s.sent=true;return okay('Only the shortened refund window went back. The other three lines move forward.')
 }}
})
