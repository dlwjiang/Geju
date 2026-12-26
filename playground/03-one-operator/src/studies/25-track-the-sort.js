study({id:25,slug:'track-the-sort',title:'Follow the reorder',kind:'A',ref:'transition',tone:'night',
 q:'Does seeing a card move help you find it after six rows reorder?',
 task:'Remember the highlighted run, then find it after the queue changes.',
 idea:'Continuous position change may reduce the need to rehearse a short identifier. An origin label may offer the same benefit without making the eye chase motion.',
 test:'Compare a cut, a 540 ms glide and persistent origin tags. Measure total response time and mismatches. Compare against avoiding automatic reorder entirely in a follow-up.',
 risk:'A change in rank can be inappropriate regardless of animation quality. Small samples, repeated labels and starting eccentricity all affect reacquisition.',
 need:'Stable identity, a pre-layout rectangle, a current rectangle and a motion preference. Freeze reordering while a pointer is down.'},()=>trial({
 modes:cueModes,
 generate(r){
  const ids=shuffle(trCodes,r).slice(0,6),k=Math.floor(r()*6)
  const order=shuffle(times(6,i=>i),r)
  if(order[k]===k){const j=(k+3)%6;[order[j],order[k]]=[order[k],order[j]]}
  return {ids,order,names:order.map(i=>ids[i]),answer:order.indexOf(k),k,cue:'Remember the marked checkout run.',question:'Where did your checkout run go?',explain:ids[k]+' started in slot '+(k+1)+'.'}
 },
 scene(s,p,before){
  const pos=i=>[5,i*16.67+.7,90,14.9]
  return trFrame(join(times(6,i=>{
   const k=before?i:p.order[i],content=`<b>${p.ids[k]}</b><span>Checkout</span>`
   return before?trSource(pos(i),'<i>'+(i+1)+'</i>'+content,i===p.k):trTarget(s,i,pos(i),trFlights(pos(k),content+trOrigin(k,s.condition==='trail')))
  })))
 },animate:flyTiles
}))
