study({id:20,slug:'dispatch-board',title:'Dispatch board',kind:'D',ref:'direct',tone:'night',
 q:'Can direct manipulation make capacity and permissions legible?',
 task:'Assign all three jobs. Keep every lane authorized and under 60 minutes. Drag a ticket or tap it and choose a lane.',
 idea:'Show the predicted load and permission fit before a drop. The same preview should be available to someone using a keyboard or a phone.',
 test:'Compare preview-on-selection with validation after a drop. Count canceled moves, unauthorized assignments and successful completions without dragging.',
 risk:'An empty lane looks available even when its worker lacks access. A skill estimate is a proposal, never an access grant.',
 need:'Explicit worker capabilities, per-lane service estimates, reversible queued assignments and separate authorization at run time.'},()=>{
 const jobs=['iOS patch','Receipt test','Release copy'],workers=['Local Mac','Test runner','Writing desk']
 const cost=[[45,null,null],[25,30,null],[18,null,20]],busy=[8,19,16]
 const load=(s,l)=>busy[l]+sum(s.jobs.map((k,j)=>k===l?cost[j][l]:0))
 const ticket=(s,i)=>grip('choose',i,jobs[i],s.pick===i?'chosen':'')
 return {initial:{jobs:[-1,-1,-1],pick:0},draw(s){
  const remaining=s.jobs.flatMap((k,i)=>k<0?[ticket(s,i)]:[])
  return stack(target(-1,rail(row(label('Queued'),...remaining,remaining.length?'':chip('All placed','good')),btn('move','Return selected',-1,'small',s.jobs[s.pick]===-1)),'pool'),
   group(workers.map((name,l)=>{
    const fit=cost[s.pick][l],used=load(s,l),forecast=used+(s.jobs[s.pick]===l?0:fit||0),over=forecast>60
    return target(l,stack(rail(label('Agent '+pad(l+1)),chip(used+' / 60 m')),`<h2>${name}</h2>`,bar(used/60*100,used>60?'hot':'good'),caption(busy[l]+'m of existing work'),
     `<div class="laneitems">${join(s.jobs.flatMap((k,i)=>k===l?[ticket(s,i)]:[]))||'<span>Drop a ticket here</span>'}</div>`,
     btn('move',fit===null?'No access':s.jobs[s.pick]===l?'Already here':'Assign → '+forecast+'m',l,fit===null||over?'warn':'',s.jobs[s.pick]===l)),'panel assignlane')
   })),rail(caption('Selected · '+jobs[s.pick]+'   /   Existing work counts against capacity.'),btn('start','Check dispatch','','primary')))
 },mount(s,ctx){
  $$('[data-drag]',ctx.root).forEach(el=>el.addEventListener('pointerdown',()=>{
   const j=+el.dataset.drag
   $$('.assignlane',ctx.root).forEach((lane,l)=>{
     const fit=cost[j][l],n=load(s,l)+(s.jobs[j]===l?0:fit||0)
     lane.dataset.fit=fit===null?'No access':n+'m · '+(n>60?'Over limit':'Fits')
     lane.dataset.valid=String(fit!==null&&n<=60)
   })
  }))
 },act(s,a,v){
  if(a==='choose'){s.pick=+v;return say(jobs[s.pick]+' selected. Choose a lane to preview the total or drag directly.')}
  if(a==='start')return s.jobs.includes(-1)?warn('Assign each ticket once before dispatch.'):okay('Every lane fits, all workers have access, and the longest finishes in '+Math.max(...busy.map((_,i)=>load(s,i)))+' minutes.')
  const [j,l]=a==='drop'?v.split('|').map(Number):[s.pick,+v];s.pick=j
  if(l!==-1&&cost[j][l]===null)return warn(workers[l]+' lacks access for '+jobs[j]+'. No move made.')
  if(l!==-1&&s.jobs[j]!==l&&load(s,l)+cost[j][l]>60)return warn('This worker would exceed one hour. Try a different lane.')
  s.jobs[j]=l
  if(s.jobs.includes(-1))s.pick=s.jobs.indexOf(-1)
  return say(l===-1?'Ticket returned to queue.':jobs[j]+' → '+workers[l]+'. '+(s.jobs.includes(-1)?jobs[s.pick]+' selected next.':'Check dispatch to confirm.'))
 }}
})
