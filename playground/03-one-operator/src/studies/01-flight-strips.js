study({id:1,slug:'flight-strips',title:'Flight strips',kind:'D',ref:'strips',tone:'night',
 q:'What if your hand could leave a mark on a live queue?',
 task:'Flag the checkout run on iOS. Advance the feed twice, then reopen the same run.',
 idea:'A movable marker lets you offload an intention while the queue changes. Permanent slots and priority sorting make different trade-offs.',
 test:'Repeat with the other sort mode. Count wrong checkouts opened, time to reacquire and new requests missed below the fold.',
 risk:'A flag can become stale as the work changes. Attaching it to a row index is worse than losing it.',
 need:'A stable session ID, a per-user watch flag and a visible revision on the work. Opening a strip must leave permission gates intact.'},()=>{
 const runs=[
 ['A13','Checkout','Web','USD totals','128 orders reconciled'],['G24','Migration','Schema','Dry run','Waiting for staging access'],
 ['P31','Store listing','Copy','Translate','Two strings changed'],['C08','Checkout','iOS','Receipt sync','A receipt differs by ¥1'],
 ['D16','Invoice','PDF','Page breaks','Three samples rendered'],['S42','Search','API','Index v3','Still building index']]
 const mood=[['Running','Asks','Ready','Running','Ready','Running'],['Ready','Asks','Ready','Running','Asks','Running'],['Asks','Running','Ready','Ready','Asks','Running']]
 const order=['Asks','Ready','Running']
 return {initial:{step:0,mode:'Stable slots',flags:[],pick:1},draw(s){
  const states=mood[s.step],list=runs.map((x,i)=>i)
  if(s.mode==='Urgency')list.sort((a,b)=>order.indexOf(states[a])-order.indexOf(states[b]))
  const [id,name,lane,job,detail]=runs[s.pick]
  return split(stack(rail(seg('mode',['Stable slots','Urgency'],s.mode),btn('tick',icon('next')+' Advance feed · '+s.step+'/2','','primary',s.step===2)),
  `<div class="striprack">${join(list.map(i=>{
    const [id,name,lane]=runs[i],fixed=s.flags.includes(i)
    return `<div class="strip ${s.pick===i?'picked':''}" data-move="${id}">
      <button data-a="open" data-v="${i}"><code>${id}</code><strong>${name}</strong><span>${lane}</span>${chip(states[i],['warn','good','info'][order.indexOf(states[i])])}</button>
      <button data-a="flag" aria-pressed="${fixed}" aria-label="${fixed?'Unflag':'Flag'} ${id} ${lane}" data-v="${i}">${icon('pin',18)}</button></div>`
  }))}</div>`,caption('Select a strip to inspect it. The pin on its right leaves a watch marker.')),
  panel(stack(rail(label('Run card · '+id),chip(states[s.pick])),`<h2>${name} / ${lane}</h2>`,row(code(job),chip('rev '+(4+s.step))),`<p>${states[s.pick]==='Running'?'Work continues on '+job.toLowerCase()+'.':states[s.pick]==='Asks'?'Needs permission to continue.':detail+'.'}</p>`,
   '<div class="rule"></div>',label('My markers · '+s.flags.length),s.flags.length?join(s.flags.map(i=>btn('open',icon('pin')+runs[i][0]+' · '+runs[i][2],i,'soft full'))):caption('No markers yet. A marker follows the run across sorting.'))))
 },act(s,a,v){
  if(a==='flag'){s.flags=toggle(s.flags,+v);return say(s.flags.includes(+v)?'Marked '+runs[v][0]+'. Advance the feed to change the queue.':'Marker removed.')}
  if(a==='mode'){s.mode=v;return say('Same runs, different positions. Look for your marker.')}
  if(a==='tick'){s.step++;s.pick=s.step===1?4:0;return say(s.step===1?'Invoice needs access. Advance once more.':'A second checkout needs help. Return to the iOS run you marked.')}
  s.pick=+v
  if(s.step===2&&s.pick===3&&s.flags.includes(3))return okay('C08 recovered. Its new result needs review. The Web request is a separate run.')
  return s.step===2&&s.pick===0?warn('This checkout is on Web. The other checkout has a different ID.'):say('Opened '+runs[v][0]+'. The pin leaves a marker for later.')
 }}
})
