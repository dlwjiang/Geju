study({id:17,slug:'two-devices',title:'One answer, two devices',kind:'A',ref:'cockpit',tone:'night',
 q:'Can you tell what is seen, what is pending and what was actually applied?',
 task:'Queue a phone answer offline. Change the request on the Mac, reconnect and send the new answer twice.',
 idea:'Showing the request version and an acknowledgement receipt can protect against stale device actions. Users need to recognize which device is behind.',
 test:'Compare optimistic dismissal with explicit queued, rejected and applied states. Ask a second person to reconstruct what the worker was allowed to do.',
 risk:'A green local check invites a false belief about the remote state. Duplicate detection must span retries, reconnects and restarts.',
 need:'Request versions, idempotency keys, authoritative application receipts and a stale-write response that supplies the current revision.'},()=>{
 const request=n=>n===7?'Read fixtures':'Send customer mail'
 return {initial:{rev:7,phone:7,offline:true,queued:false,rejected:false,attempts:0,applied:false,seen:false,log:['r7 issued · paused']},draw(s){
  const state=s.applied?(s.rev===7?'Read allowed':'Held'):'Waiting'
  const card=(phone,n)=>`<div class="device ${phone?'phone':'mac'}">${rail(label(phone?'Phone':'Mac'),chip(phone&&s.offline?'Offline':'Online',phone&&s.offline?'warn':'good'))}
    <div class="devicescreen">${label('Request #31 · rev '+n)}<h3>${request(n)}</h3>${chip(phone&&s.queued?'Allow queued':phone&&s.offline?(s.seen?'Seen locally':'Unread'):state)}
    ${phone?stack(btn('queue','Queue allow once','','',!s.offline||s.queued||s.phone!==7),btn('connect','Reconnect','','primary',!s.offline)):
       stack(btn('change','Replace with r8','','',s.rev===8||s.applied),btn('send',s.applied?'Retry same answer':'Hold mail · H8','','primary',s.rev!==8||s.offline))}</div></div>`
  return split(`<div class="devicepair">${card(true,s.phone)}<div class="relaywire">${icon('next',22)}</div>${card(false,s.rev)}</div>`,
   stack(metrics(metric('Sends',s.attempts),metric('Applied',+s.applied,'','good')),panel(stack(label('Authority log'),...s.log.map((t,i)=>row(code(pad(i+1)),t)),caption('H8 is a stable answer ID. A retry repeats that ID.')))))
 },act(s,a){
  if(a==='queue'){s.queued=true;s.seen=true;return say('Phone shows an unsent response for r7. Replace the request on the Mac.')}
  if(a==='change'){s.rev=8;s.seen=false;if(!s.offline)s.phone=8;s.log.push('r8 supersedes r7');return say(s.offline?'The Mac has a different question. Reconnect to deliver the old response.':'Both devices show the new request.')}
  if(a==='connect'){
   s.offline=false;s.phone=s.rev
   if(s.queued){s.queued=false;s.attempts++;if(s.rev===8){s.rejected=true;s.log.push('r7 refused · stale');return say('Old reply rejected. Hold the new request, then retry the same answer.')}
    s.applied=true;s.log.push('r7 applied · read allowed');return warn('The old answer was current. Reset and replace the request before reconnecting.')}
   return warn('No offline answer was queued. Reset to test a delayed response.')
  }
  s.attempts++
  if(s.applied){s.log.push('H8 replay · no second action');return s.rejected?okay(s.attempts+' sends, one action. A stale answer was rejected and retries returned the original receipt.'):say('Retry deduplicated. Reset to test a stale phone response too.')}
  s.applied=true;s.log.push('H8 applied · mail held');return say('Applied once. Retry the same answer to check for duplicates.')
 }}
})
