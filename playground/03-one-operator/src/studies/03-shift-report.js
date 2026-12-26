study({id:3,slug:'shift-report',title:'Since you left',kind:'D',ref:'return',tone:'sand',
 q:'Which changes deserve a second look after lunch?',
 task:'Read the evidence for the two changed outcomes. Clear just those receipts, then check for a late update.',
 idea:'A bookmark turns a flood of status events into a short list of differences. A precise read boundary should survive concurrent writes.',
 test:'Compare the ledger with the raw log. Ask which result regressed, which is unchanged and whether an update arriving during review survived.',
 risk:'A net-zero change can still contain a serious incident. Preserve recoveries and access to the underlying timeline.',
 need:'A durable cursor, artifact versions and an atomic acknowledgement for each displayed revision. A later write must win.'},()=>{
 const rows=[['12:03','Site','Queued','Build started'],['12:06','iOS','12 / 12','Test run started'],['12:09','API','Stable','Health probe missed'],['12:11','API','Unreachable','Recovered after 2 min'],['12:16','Site','Building','Output uploaded'],['12:19','iOS','Testing','2 receipt tests failed'],['12:27','Site','Uploaded','Preview #18 available'],['12:34','iOS','10 / 12','1 receipt test still fails']]
 const cards=[['iOS','12 / 12','10 / 12','Tests 09 and 10 round yen incorrectly. Build 618.','hot'],['Site','Queued','Preview #18','Preview includes all six revised pages. Build 330.','good'],['API','Stable','Recovered','One missed probe. The service recovered in two minutes.','warn'],['iOS','10 / 12','11 / 12','Retry fixed test 09. Test 10 still rounds yen incorrectly. Build 619.','hot']]
 const active=s=>s.late?[3,1,2]:[0,1,2]
 return {initial:{view:'Changes',open:[],read:[],late:false},draw(s){
  const list=active(s),left=list.filter(i=>i!==2&&!s.read.includes(i)),review=list.filter(i=>s.open.includes(i)&&!s.read.includes(i)&&i!==2)
  return `<div class="report">${rail(label('No. 17   /   Noon edition'),seg('view',['Changes','Log'],s.view))}<div class="reportTitle">Lunch handover<span>12:00 — 12:${s.late?'34':'30'}</span></div>
  ${s.view==='Changes'?join(list.map(i=>{const [name,from,to,detail,cls]=cards[i];return `<div class="reportRow"><button data-a="inspect" data-v="${i}" aria-expanded="${s.open.includes(i)}"><b>${name}</b><span>${from}</span>${icon('next')}<strong class="${cls}">${to}</strong>${chip(i===2?'History':s.read.includes(i)?'Seen':s.open.includes(i)?'Inspected':'Open +')}</button>${s.open.includes(i)?caption(detail):''}</div>`})):join(rows.slice(0,s.late?8:7).map(([t,n,_,out])=>`<div class="logrow">${code(t)}<b>${n}</b><span>${out}</span></div>`))}
  ${rail(row(btn('clear','Clear inspected · '+review.length,'','primary',!review.length),btn('late',icon('clock')+' 12:34 update','','',s.late)),label(left.length+' changed outcomes left'))}
  </div>`
 },act(s,a,v){
  if(a==='view'){s.view=v;return say('The same interval, viewed as '+v.toLowerCase()+'.')}
  if(a==='inspect'){s.open=toggle(s.open,+v);return say('Only expanded, changed outcomes can be cleared.')}
  if(a==='late'){s.late=true;return s.read.includes(0)&&s.read.includes(1)?okay('The new iOS receipt survives. Your acknowledgement applied only to build 618.'):say('The iOS result was revised. Inspect its new receipt before clearing it.')}
  s.read=uniq([...s.read,...active(s).filter(i=>i!==2&&s.open.includes(i))])
  return s.late&&[1,3].every(i=>s.read.includes(i))?okay('Every current receipt was inspected before acknowledgement.'):say('Cleared the exact revisions shown. Advance to 12:34 for a concurrent update.')
 }}
})
