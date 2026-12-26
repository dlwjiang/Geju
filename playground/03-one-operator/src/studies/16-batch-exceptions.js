study({id:16,slug:'batch-exceptions',title:'The exception tray',kind:'B',ref:'initiative',tone:'ink',
 q:'Can one approval cover a family of changes and still protect the exception?',
 task:'Prepare a copy-only batch. Inject a late edit, then apply only unchanged copy and hold both exceptions.',
 idea:'Review an explicit predicate and show the complement next to it. A second check at execution time can catch edits made while the reviewer was reading.',
 test:'Compare select-all, eight individual clicks and a predicate with a visible hold tray. Record surprise writes and whether the operator can name both exceptions.',
 risk:'A convincing classifier can place an unsafe edit inside the batch. Labels here are exact. Require independently checked eligibility and previewable diffs.',
 need:'Immutable revisions, a semantic change classifier, an atomic per-item check and idempotent replays with explicit skipped items.'},()=>{
 const names=['Home','Docs','Email','Footer','Billing','Blog','Legal','Help']
 const risk=(s,i)=>i===4||i===6&&s.late
 return {initial:{policy:'All edits',snapshot:null,late:false,applied:[]},draw(s){
  const included=i=>s.snapshot?.includes(i),items=names.map((n,i)=>{
   const changed=s.late&&i===6,unsafe=risk(s,i)
   const state=s.applied.includes(i)?'Applied':!s.snapshot?'Unstaged':!included(i)?'Held':changed?'Recheck':'Prepared'
   return `<div class="batchtile" data-state="${state}">${rail(code(pad(i+1)),chip(state,state==='Recheck'||state==='Held'?'warn':'muted'))}<h3>${n}</h3>${caption(i===4?'Plan price · $9 → $19':changed?'Retention · 7 → 30 days':'Spelling · recieve → receive')}${rail(chip(unsafe?'Behavior':'Copy',unsafe?'hot':'good'),code('r'+(changed?8:7)))}</div>`
  })
  return stack(rail(seg('policy',['All edits','Copy only'],s.policy),row(btn('prepare','1 · Prepare','',s.snapshot?'':'primary',!!s.snapshot),btn('late','2 · Late edit','','',!s.snapshot||s.late||!!s.applied.length),btn('apply','3 · Apply checked','','primary',!s.snapshot||!!s.applied.length))),
    group(items,4),panel(rail(row(label('Held back'),...names.flatMap((n,i)=>s.snapshot&&(!included(i)||s.late&&i===6)?[chip(n,'warn')]:[])),caption(s.applied.length?s.applied.length+' applied':s.snapshot?s.snapshot.length+' prepared at revision 7':'Policy changes start a fresh batch'))))
 },act(s,a,v){
  if(a==='policy'){Object.assign(s,{policy:v,snapshot:null,late:false,applied:[]});return say('New batch. Prepare a snapshot of the eligible changes.')}
  if(a==='prepare'){s.snapshot=names.map((_,i)=>i).filter(i=>s.policy==='All edits'||i!==4);return say('Snapshot taken. Inject the late edit before applying.')}
  if(a==='late'){s.late=true;return say('Legal changed after preparation. Check what would still apply.')}
  if(s.snapshot.includes(4))return warn('The prepared batch includes a price change. Start again with Copy only.')
  s.applied=s.snapshot.filter(i=>!(s.late&&i===6))
  return s.late?okay('Six copy fixes applied. Billing was ineligible and Legal changed after review.'):say('Seven applied. Reset and inject a late edit to test the race.')
 }}
})
