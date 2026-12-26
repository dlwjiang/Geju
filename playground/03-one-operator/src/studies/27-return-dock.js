study({id:27,slug:'return-dock',title:'Where did the pane go?',kind:'B',ref:'transition',tone:'ink',
 q:'Can a terminal shrink into a useful return address?',
 task:'Remember the marked terminal and reopen it from the dock.',
 idea:'A collapse into its future handle may teach a persistent spatial mapping. A small origin label might be more useful once the scene has settled.',
 test:'Compare a cut to the dock, a 540 ms contraction and origin numbers. Include time spent watching. Test next-day recall separately with a stable dock.',
 risk:'The operator may be looking elsewhere at collapse. Every destination still needs a name and a discoverable way back.',
 need:'Stable pane-to-dock correspondence, a cancellable overlay without live terminal pixels, and geometry from the final layout.'},()=>trial({
 modes:cueModes,
 generate(r){
  const ids=shuffle(trCodes,r).slice(0,5),order=shuffle([0,1,2,3,4],r),k=Math.floor(r()*5)
  return {ids,k,order,names:order.map(j=>ids[j]),answer:order.indexOf(k),cue:'Remember the highlighted terminal.',question:'Which dock handle reopens it?',explain:ids[k]+' collapsed from pane '+(k+1)+'.'}
 },
 scene(s,p,before){
  const from=i=>i===0?[1,1,38,78]:[40+(i-1)%2*30,1+Math.floor((i-1)/2)*40,29,38],to=i=>[1+20*i,78,18,21]
  const symbol=id=>`<b>${id}</b>`
  return trFrame(before?join(p.ids.map((id,i)=>trSource(from(i),`<i>${i+1}</i>${symbol(id)}<span class="trterm">$ _</span>`,i===p.k))):`<div class="dockwatermark">5 panes tucked away</div>`+join(p.order.map((k,i)=>trTarget(s,i,to(i),trFlights(from(k),symbol(p.ids[k])+trOrigin(k,s.condition==='trail'),'trvertical')))))
 },animate:flyTiles
}))
