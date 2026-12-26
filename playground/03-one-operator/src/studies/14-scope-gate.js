study({id:14,slug:'scope-gate',title:'A key for one door',kind:'A',ref:'human',tone:'ice',
 q:'Can a permission request show exactly what the agent could touch?',
 task:'Open the request. Grant one run read access to fixtures only. Leave customer exports and the next run out.',
 idea:'A concrete access preview makes scope easier to reason about than a long command string. Reading the request and authorizing it remain separate.',
 test:'Compare an allow/deny prompt to a file-level preview. Ask which files and later runs are accessible before confirming.',
 risk:'A simulated allowlist cannot enforce a boundary. Symlinks, inherited rights and path changes require enforcement in the host.',
 need:'Authoritative capability checks at execution time, canonical targets, a request nonce, expiry and an audit entry.'},()=>{
 const files=['fixtures/order-01.json','fixtures/order-02.json','exports/customers.csv','src/billing.ts']
 return {initial:{open:false,scope:'Project',life:'Session',granted:false},draw(s){
  const can=i=>s.scope==='Project'||i<2
  return split(panel(stack(rail(label('Billing · request R41'),chip(s.granted?'Granted':s.open?'Seen · pending':'Unread · pending',s.granted?'good':'warn')),
    '<h2>Reproduce a rounding error</h2><p>“I need to read the two sample receipts to check the amount in yen.”</p>',
    `<div class="accessfiles">${join(files.map((file,i)=>`<div>${code(file)}${chip(!s.open?'?':can(i)?'Read':'Locked',s.open?(can(i)&&i>1?'hot':can(i)?'good':'muted'):'')}</div>`))}</div>`,
    caption('Project / billing · simulated files'))),
    panel(s.open?stack(label('Access preview'),'<h3>Read scope</h3>',seg('scope',['Project','Fixtures'],s.scope),'<h3>Expires after</h3>',seg('life',['Session','One run'],s.life),
     `<div class="accesskey">${icon('gear',24)}<span>${s.scope==='Project'?4:2} files × ${s.life==='Session'?'future runs':'1 run'}</span></div>`,
     btn('grant',s.granted?'Granted · R41':'Grant this access','','primary',s.granted),caption(s.granted?'The token expires when this run ends.':'If you leave now the request stays pending.')):
     stack(label('1 waiting'),'<h2>Access requested</h2>',caption('Reading the request leaves the worker paused.'),btn('open','Inspect requested access','','primary'))))
 },act(s,a,v){
  if(a==='open'){s.open=true;return say('Seen and still pending. Check the file list and duration.')}
  if(a==='grant'){
   if(s.scope!=='Fixtures'||s.life!=='One run')return warn(s.scope!=='Fixtures'?'That grant exposes customer exports. Narrow the scope.':'A future run would inherit access. Shorten the grant.')
   s.granted=true;return okay('R41 granted exactly two fixture reads for this run. No customer export access.')
  }
  if(s.granted)return say('Grant recorded. Undo the simulated grant to explore the other options.')
  s[a]=v;return say('The preview shows what the next confirmation would grant.')
 }}
})
