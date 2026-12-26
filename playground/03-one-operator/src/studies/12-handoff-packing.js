study({id:12,slug:'handoff-packing',title:'Pack the handoff',kind:'B',ref:'cockpit',tone:'paper',
 q:'How little context can a fresh worker receive and still act safely?',
 task:'Build a 900-token handoff. Keep the latest rule, a reproduction and the acceptance check. Avoid conflicting instructions.',
 idea:'Let operators see which obligations survive compression. An attractive short summary is risky if it drops a constraint or keeps a superseded instruction.',
 test:'Compare the same token cap with a recency-only packer. Ask a new operator to state the allowed region, reproduce the error and choose how to verify the fix.',
 risk:'Length is a weak proxy for relevance. Real models tokenize differently. A generated summary must preserve the original safety constraints.',
 need:'Versioned source records, explicit supersession, user-pinned invariants and a dry-run preview of the recipient’s working set.'},()=>{
 const docs=[['Launch memo · v1',130,'All markets open.'],['Policy · v3',210,'Japan only. Replaces launch memo v1.'],['Chat transcript',610,'Six brainstorms, no decisions.'],['Reproduction',340,'Order 81, JPY, partial refund.'],['Acceptance check',230,'Verify the second refund rounds down.'],['Visual sample',115,'Receipt before refund.']]
 return {initial:{pack:[0,2],preview:false},draw(s){
  const n=sum(s.pack.map(i=>docs[i][1])),passed=[1,3,4].map(i=>s.pack.includes(i))
  let cursor=0
  const graph=svg(930,85,box(0,6,900,46,'var(--base)',6)+join(s.pack.map(i=>{
    const x=cursor;cursor+=docs[i][1];if(x>=900)return ''
    return box(x,6,Math.min(900,cursor)-x-1,46,colors[i],5)+(900-x>60?txt(x+14,35,'#'+(i+1),'white',16):'')
   }))+path('M900 0v58','var(--text)')+txt(900,78,'900 tokens','var(--muted)',13,'text-anchor="end"')+(n>900?box(902,6,26,46,'var(--hot)')+txt(909,35,'+','white',18):''),'Used '+n+' of 900')
  return stack(panel(stack(rail(head('Next worker'),chip(n+' / 900',n>900?'hot':'good')),graph)),
   split(stack(...docs.map(([doc,num,text],i)=>press('toggle',row(code('#'+(i+1)),'<b>'+doc+'</b>')+chip(num+' t')+caption(text),i,s.pack.includes(i),'packline'))),
   panel(stack(rail(label('Recipient view'),btn('empty','Empty bag','','small')),s.pack.length?join(s.pack.map(i=>`<p>${code('#'+(i+1))} ${docs[i][2]}</p>`)):caption('Select records on the left.'),
   s.preview?row(...['Scope','Steps','Check'].map((x,i)=>chip((passed[i]?'✓ ':'× ')+x,passed[i]?'good':'hot')),s.pack.includes(0)?chip('Old rule','hot'):''):'',
   btn('send','Test handoff','','primary')))))
 },act(s,a,v){
  if(a==='toggle'||a==='empty'){s.preview=false;s.pack=a==='empty'?[]:toggle(s.pack,+v);return say('Budget and recipient view updated. Test what the next worker receives.')}
  s.preview=true
  if(sum(s.pack.map(i=>docs[i][1]))>900)return warn('Over budget. Remove low-value context before testing.')
  if(s.pack.includes(0))return warn('The original memo opens every market. Drop it and keep the latest policy.')
  return [1,3,4].every(i=>s.pack.includes(i))?okay('The next worker knows where to act, how to reproduce the error and how to verify the fix.'):warn('A required part of the task is missing. Inspect the recipient view.')
 }}
})
