study({id:8,slug:'two-clocks',title:'Two clocks',kind:'A',ref:'cockpit',tone:'ice',
 q:'A late “finished” message arrives. Which turn did it finish?',
 task:'Keep turn B running. Set aside the event with no turn ID and replay the feed.',
 idea:'Seeing both when an event happened and when it arrived can make an out-of-order overwrite diagnosable. Identity should drive the fix.',
 test:'Compare arrival order, occurrence order and per-turn reconstruction. Ask which event is unsafe to apply and what evidence would resolve it.',
 risk:'Wall clocks disagree. Sorting by timestamp alone can create a persuasive fiction. Missing identity needs reconciliation.',
 need:'A turn ID, ordered events within each turn, a receive stamp and an explicit holding path for ambiguous events.'},()=>{
 const feed=[['A','Start',1,1],['B','Start',6,6],['B','Progress',7,8],['A','Finished',4,9],['—','Idle',3,10]]
 const reconstruct=s=>{
  const events=feed.filter((_,i)=>!s.held.includes(i))
  if(s.by==='Occurred')events.sort((a,b)=>a[2]-b[2])
  if(s.by==='Turn ID')return events.some(x=>x[0]==='—')?'Unknown':'B running'
  const [id,e]=events.at(-1);return ['Finished','Idle'].includes(e)?'Idle':id+' running'
 }
 return {initial:{by:'Arrived',held:[],selected:3,ran:''},draw(s){
  const t=i=>'09:'+pad(i),ys=i=>16+26*i
  const chart=svg(563,320,txt(18,14,'Occurred','var(--muted)')+txt(546,14,'Arrived','var(--muted)',13,'text-anchor="end"')+
   join(feed.map(([id,e,a,b],i)=>{
    const c=id==='A'?'var(--accent)':id==='B'?'var(--good)':'var(--hot)'
    return `<g opacity="${s.held.includes(i)?.24:1}">${txt(16,ys(a)+5,t(a)+'   '+id+' · '+e,c,14)}${path(`M162 ${ys(a)} C258 ${ys(a)} 299 ${ys(b)} 391 ${ys(b)}`,c,i===s.selected?5:1.8,i===s.selected?'':'stroke-dasharray="4 4"')}${point(162,ys(a),4,c)}${point(391,ys(b),4,c)}${txt(405,ys(b)+5,id+' · '+e+'    '+t(b),c,14)}</g>`
   })),'Turn A finished before turn B started, but its event arrived afterwards.')
  return split(panel(stack(rail(label('Delivery paths'),seg('by',['Arrived','Occurred','Turn ID'],s.by)),chart,caption('Select an arrival to trace its path. A dashed path is unselected.'))),
   panel(stack(rail(label('Replay sandbox'),chip(s.ran||'Not replayed',s.ran==='B running'?'good':'warn')),
    ...feed.map(([id,e,_,b],i)=>press('select',code(t(b))+' '+id+' · '+e+(s.held.includes(i)?' · held':''),i,i===s.selected,'eventpick')),
    actions(btn('hold',s.held.includes(s.selected)?'Restore event':'Set aside'),btn('run','Replay','','primary')),
    caption('Arrival and occurrence views use the last event for the whole session. Turn ID uses B as the active turn.'))))
 },act(s,a,v){
  if(a==='run'){s.ran=reconstruct(s);return s.held.length===1&&s.held[0]===4&&s.by==='Turn ID'?okay('B is live. The late stop belongs to A. The unkeyed idle event awaits reconciliation.'):s.ran==='B running'?say('Right output for these clocks. Can you keep it if machine clocks drift? Use turn identity and hold only the ambiguous event.'):warn('Replay yields '+s.ran+'. Which event has no owner? Which turn is current?')}
  if(a==='select'){s.selected=+v;return say('Selected '+feed[v][1]+'. Trace it back to its owner.')}
  if(a==='hold')s.held=toggle(s.held,s.selected);else s.by=v
  s.ran='';return say('Replay to inspect the derived state. No source events are deleted.')
 }}
})
