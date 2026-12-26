// Deterministic checks for scenario rules and the numerical examples used in RESEARCH.md.
import assert from 'node:assert/strict'
import {load,read} from '../src/model.mjs'
const {studies,deskStudy}=load({performance})
const paths=JSON.parse(read('../checks/paths.json'))
const median=vals=>{
 const a=Array.from(vals).sort((x,y)=>x-y)
 return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2
}
function session(id,animated=true){
 const d=id===43?deskStudy:studies[id-1],engine=d.make(),log=[],s=structuredClone(engine.initial)
 const ctx={motion:()=>animated,stop(){},log:x=>log.push(x),root:{clientWidth:1250}}
 const step=(command,v)=>{
  const [a,value='']=command.split(':')
  const res=engine.act(s,a,String(v??value),ctx)
  assert.doesNotMatch(engine.draw(s,ctx),/undefined|\bNaN\b|width="-[0-9]/,d.title+' · '+a)
  return res
 }
 const play=items=>items.map(item=>step(item)).at(-1)
 return {d,engine,step,play,s,ctx,log}
}
assert.equal(studies.length,42)
const seen=new Set()
for(const d of studies){
 const {engine,s,ctx,play,log}=session(d.id)
 assert.equal(seen.has(d.title),false);seen.add(d.title)
 const start=JSON.stringify(s)
 assert(engine.draw(s,ctx).length>100)
 assert.equal(JSON.stringify(s),start,d.title+' render mutated state')
 if(d.chapter===4)continue
 const result=play(paths[d.id])
 assert.equal(result.tone,'ok',d.title+' · '+result.text)
 if(d.id===2)assert.deepEqual(Array.from(s.seen),[12,50])
 if(d.id===3)assert(!s.read.includes(3),'late arrival was cleared')
 if(d.id===6)assert(!s.paused.includes(11)&&s.paused.length===9)
 if(d.id===16)assert(s.applied.length===6&&![4,6].some(i=>s.applied.includes(i)))
 if(d.id===17)assert(s.rejected&&s.applied&&s.attempts===3)
 if(d.id===42){
  assert.deepEqual([s.accepted,s.minutes,s.debt,s.exposed],[15,7,0,0])
  assert.equal(log[0].decisions.length,12)
  play(['replay'])
  assert.equal(s.log.length,0)
  assert.equal(log[0].decisions.length,12,'replay mutated prior log')
 }
}
console.log('PASS 36 scenario paths, event boundaries, return paths and replay isolation')
for(const d of studies.filter(d=>d.chapter===4)){
 for(const motion of [true,false])for(let seed=1;seed<=48;seed++){
  const {step,s,log}=session(d.id,motion)
  s.seed=seed*49157;step('begin')
  const half=s.schedule.length/2
  assert.equal(half,motion?([28,30].includes(d.id)?4:3):2)
  for(let block=0;block<2;block++)
   assert.equal(new Set(s.schedule.slice(half*block,half*(block+1)).map(x=>x.condition)).size,half)
  for(let i=0;i<2*half;i++){
   const p=s.problem
   if(!motion)assert(!['play','all','wave','move','pulse','comet'].includes(s.condition))
   switch(d.id){
    case 25:assert.equal(p.names[p.answer],p.ids[p.k]);assert.notEqual(p.answer,p.k);break
    case 26:assert.equal(p.names[p.answer],p.ids[p.k]+' Tests');break
    case 27:assert.equal(p.names[p.answer],p.ids[p.k]);break
    case 28:assert.equal(p.names.filter(x=>x==='Result').length,1);assert.equal(p.names[p.answer],'Result');break
    case 29:assert.equal(p.lines.filter(line=>Math.max(...line)>80).length,1);assert.equal(Math.max(...p.lines[p.answer]),93);break
    case 30:assert.equal(p.deltas[p.answer],Math.max(...p.deltas));break
   }
   step('go');step('answer',(p.answer+(i===0?1:0))%p.names.length)
   assert.equal(log.at(-1).correct,i!==0)
   step('advance')
  }
  assert.equal(s.phase,'finished');assert.equal(log.length,half*2)
 }
}
console.log('PASS 576 randomized blocks across six timed studies, answers, scoring and reduced motion')
const shifts=[['Now',false,12,0],['Bundle',false,1,1],['Bundle',true,2,0]]
for(const [mode,guard,count,late] of shifts){
 const a=session(5).engine.simulate({mode,period:45,guard})
 assert.equal(new Set(a.filter(x=>x.at<90).map(x=>x.at)).size,count)
 assert.equal(a.filter(x=>x.late).length,late)
 console.log('Notification rule',mode,guard?'with bypass':'',count+' interruptions',late+' late')
}
const plans=[[-1,17],[1,13],[2,17],[3,15],[4,17]]
for(const [helper,end] of plans)assert.equal(session(10).engine.simulate({helper}).end[5],end)
const model=session(23).engine
for(let workers=1;workers<=8;workers++)for(let cap=1;cap<=18;cap++){
 const {log,ages,peak}=model.simulate({workers,cap})
 assert(log.every(x=>x.active<=workers&&x.active+x.waiting<=cap&&x.waiting>=0))
 assert(ages.length<=10&&ages.every(n=>n>=13));assert.equal(peak,Math.max(...log.map(x=>x.waiting)))
}
const cases=[[1,16,6,0,13],[2,16,10,4,19.5],[6,16,10,14,34],[6,3,10,2,15],[2,3,10,1,15],[8,2,8,1,13]]
for(const [workers,cap,done,peak,mid] of cases){
 const res=model.simulate({workers,cap})
 assert.deepEqual([res.ages.length,res.peak,median(res.ages)],[done,peak,mid])
 console.log(workers+' workers, cap '+cap+' → '+done+' accepted · '+peak+' peak waiting · '+mid+'m median')
}
for(const mode of ['Fixed seats','Feed']){
 const {s,step,play,log}=session(43)
 step('mode',mode)
 step('price',950)
 for(let i=0;i<6;i++)step('step')
 step('open',6)
 const v=s.peek.rev
 assert(!s.jobs[6].unread&&s.jobs[6].state==='approve')
 step('jump')
 assert.equal(step('allow',v).tone,'warn')
 assert.equal(s.exposure,0)
 assert.equal(s.jobs[2].workers,0)
 assert(s.jobs[2].failed)
 step('open',6);step('hold',s.peek.rev)
 step('open',1);step('allow',s.peek.rev)
 step('open',2);step('return',s.peek.rev)
 assert.equal(step('recap').tone,'ok')
 assert.equal(log.at(-1).layout,mode)
 play(['other','jump','open:6'])
 step('allow',s.peek.rev)
 assert.equal(s.exposure,4000)
 assert.notEqual(step('recap').tone,'ok')
}
console.log('PASS both desk layouts, stale permission guard, final worker receipt and irreversible delivery')

// Explore combinations beyond successful paths. Pick only enabled controls the current render offers.
let walkSeed=913,visits=0
const draw=()=>((walkSeed=(Math.imul(walkSeed,1664525)+1013904223)>>>0)/4294967296)
for(const d of [...studies,deskStudy].filter(d=>d.chapter!==4)){
 for(let round=0;round<15;round++){
  const {s,engine,ctx,step}=session(d.id)
  for(let i=0;i<24;i++){
   const html=engine.draw(s,ctx)
   const controls=[...html.matchAll(/<button[^>]+data-a="([^"]+)"[^>]*>/g)]
    .filter(m=>!m[0].includes('disabled'))
    .map(m=>[m[1],m[0].match(/data-v="([^"]*)"/)?.[1]||''])
   if(!controls.length)break
   const [key,value]=controls[Math.floor(draw()*controls.length)]
   const result=step(key,value)
   assert.doesNotMatch(result?.text||'',/undefined|\bNaN\b/,d.title)
   visits++
  }
 }
}
console.log('PASS',visits,'alternate control choices, including actions after success')
