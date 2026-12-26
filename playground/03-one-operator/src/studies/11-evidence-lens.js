study({id:11,slug:'evidence-lens',title:'The evidence lens',kind:'B',ref:'maps',tone:'ink',
 q:'Can you descend three layers of summaries without losing the original question?',
 task:'Trace “all regions ready” to the missing local sign-off. Pin the gap and carry it back to the top.',
 idea:'A persistent path and a carried exception can connect a compressed summary to one missing leaf. The return journey is as important as drilling down.',
 test:'Compare nested pages with a remembered path and pinned exception. After returning, ask for the exact market, missing evidence and owner.',
 risk:'An elegant tree suggests completeness even when sources were never ingested. An empty node needs an explicit reason.',
 need:'Source-level references, summary provenance, known coverage and distinct missing, expired and inaccessible states.'},()=>{
 const nodes=[
 ['All regions ready','Launch memo · 2 regions',[1,2]],['Europe','Locale checks',[3,4]],['Asia Pacific','Locale checks',[5,6]],['France','2 signed receipts',[7,8]],['Germany','2 signed receipts',[9,10]],['Japan','2 signed receipts',[11,12]],['Taiwan','1 receipt indexed',[13,14]]]
 for(let i=7;i<15;i++)nodes.push([i%2?'Translation':'Local sign-off',i===14?'No source · owner Mei':'Verified · source #'+(783+i),[]])
 return {initial:{path:[0],pin:false},draw(s){
  const id=s.path.at(-1),[name,text,children]=nodes[id],n=s.path.length
  return `<div class="lensroom">${rail(row(...s.path.map((k,i)=>btn('crumb',(i?'› ':'')+nodes[k][0],i,'flat small'))),chip('Depth '+n+' / 4'))}
  <div class="lensfield"><div class="lenscircles">${join(times(4,i=>`<i style="--depth:${i};opacity:${i<n?.95:.24}"></i>`))}</div>
  <div class="lenscenter" data-move="lens${id}">${label(n===4?'Source':n===3?'Market':n===2?'Region':'Headline')}<h2>${name}</h2><p class="${id===14?'hot':''}">${text}</p>
  ${id===14?btn('pin',icon('pin')+(s.pin?' Pinned':' Pin gap'),'','primary',s.pin):''}</div>
  <div class="lenschildren">${children.length?join(children.map(k=>btn('enter',stack('<b>'+nodes[k][0]+'</b>',caption(nodes[k][1])),k,'lenschild',false,`data-move="lens${k}"`))):btn('crumb',icon('back')+' Up one level',n-2)}</div></div>
  ${rail(s.pin?btn('jump',icon('pin')+' Taiwan · Local sign-off missing','', 'soft'):caption('Carry a source back to challenge the headline.'),btn('crumb','Return to headline',0,'',n===1))}
  </div>`
 },act(s,a,v){
  if(a==='enter')s.path.push(+v)
  if(a==='crumb')s.path=s.path.slice(0,+v+1)
  if(a==='pin'){s.pin=true;return say('Pinned Taiwan’s missing sign-off. Bring it back to the headline.')}
  if(a==='jump')s.path=[0,2,6,14]
  return s.pin&&s.path.length===1?okay('The headline now travels with a counterexample. Ask Mei for Taiwan’s sign-off before launch.'):say(nodes[s.path.at(-1)][1]+'.')
 }}
})
