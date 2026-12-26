study({id:2,slug:'attention-field',title:'Attention field',kind:'A',ref:'aware',tone:'ink',
 q:'Can a wall of 64 sessions show the two that cannot continue without you?',
 task:'Find and answer both requests. Leave all twelve finished results unread.',
 idea:'Stable coordinates preserve peripheral knowledge. A temporary filter can reduce competition without moving a single item.',
 test:'Compare against a list sorted by newest. Count missed read requests, unnecessary result openings and return time to a previously visited workspace.',
 risk:'Brightness can imply urgency even when the freshest event is cheap. Tiny cells hide the difference between stale and healthy work.',
 need:'Separate seen revisions and pending request IDs. Provide a list alternative to compact coordinates and never hide a new approval because it was read.'},()=>{
 const teams=['Atlas','Billing','Catalog','Design','Edge','Forms','Growth','Help'],done=[1,6,9,11,18,28,34,37,41,45,56,63],asks=[12,50]
 const key=i=>String.fromCharCode(65+(i>>3))+(i%8+1)
 const status=(s,i)=>s.handled.includes(i)?'Answered':asks.includes(i)?'Request':done.includes(i)?'Result':i%5===0?'Idle':'Running'
 const glyph={Request:'?',Running:'╱',Idle:'·',Result:'◆',Answered:'✓'}
 const type={Request:'warn',Running:'muted',Idle:'muted',Result:'good',Answered:'info'}
 return {initial:{focus:'All',chosen:-1,seen:[12],handled:[]},draw(s){
  const n=s.chosen,unread=done.filter(i=>!s.seen.includes(i)).length
  const detail=n===-1?stack(label('Inspector'),'<h2>Pick a coordinate</h2>',caption('A hollow request has been read. It can still block an agent. Each row is one workspace.')):stack(
    rail(label(key(n)+' / '+teams[n>>3]),chip(status(s,n),type[status(s,n)])),`<h2>${n===12?'Read fixture orders?':n===50?'Publish the draft?':done.includes(n)?'Result ready':teams[n>>3]+' · Job '+(n%8+1)}</h2>`,
    `<p>${n===12?'Only the test fixture is in scope.':n===50?'The customer has not signed off.':done.includes(n)?'A patch is available. Opening it marked this result seen.':'No decision required.'}</p>`,
    status(s,n)==='Request'?actions(btn('answer','Allow once','yes','primary'),btn('answer','Hold','no')):'')
  return split(panel(stack(rail(label('8 workspaces × 8 sessions'),seg('focus',['All','Requests','Unread'],s.focus)),
   `<div class="field64"><span></span>${join(times(8,i=>label(String(i+1))))}${join(times(8,r=>'<b>'+String.fromCharCode(65+r)+'<span> · '+teams[r]+'</span></b>'+join(times(8,c=>{
     const i=r*8+c,t=status(s,i),fresh=!s.seen.includes(i)&&['Request','Result'].includes(t),dim=s.focus==='Requests'?t!=='Request':s.focus==='Unread'?!fresh:false
     return btn('open',glyph[t],i,`cell ${type[t]} ${fresh?'fresh':''} ${dim?'dim':''} ${n===i?'here':''}`,false,`aria-label="${key(i)} ${teams[r]} ${t} ${fresh?'unread':''}" title="${key(i)} · ${t}"`)
   }))))}</div>`,row(...Object.keys(glyph).map(t=>chip(glyph[t]+' '+t,type[t]))),caption('Filled cells are unread. Scanning with a filter keeps positions fixed.'))),
   stack(metrics(metric('Waiting',2-s.handled.length,'requests','warn'),metric('Unread',unread,'results','good')),panel(detail)))
 },act(s,a,v){
  if(a==='focus'){s.focus=v;return say(v==='Unread'?'Unread hides requests you have already seen. Filters change emphasis only.':'Look for the question marks.')}
  if(a==='open'){s.chosen=+v;s.seen=uniq([...s.seen,+v]);return say(status(s,+v)==='Request'?'Seen. Still waiting for your answer.':'Opened '+key(+v)+'.')}
  if((s.chosen===12)!==(v==='yes'))return warn(s.chosen===12?'The fixture is safe. Try granting the one-time read.':'Publishing needs customer consent. Hold this request.')
  s.handled.push(s.chosen)
  return s.handled.length===2?(done.every(i=>!s.seen.includes(i))?okay('Both gates answered and all twelve results saved for later.'):say('Both gates answered. Reset to try without opening a result.')):say('One answered. Find the other request.')
 }}
})
