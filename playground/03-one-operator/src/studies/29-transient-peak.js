study({id:29,slug:'transient-peak',title:'The spike that vanished',kind:'A',ref:'trends',tone:'ice',
 q:'Can you catch a brief overload after every worker looks healthy again?',
 task:'One worker briefly exceeds 80%. Find it. The moving version plays once, even if you wait.',
 idea:'A retained peak or a static series can make a transient event inspectable. Motion alone asks the person to be watching at the right moment.',
 test:'Compare an animated line of load with a static miniature series and a retained peak tick. Include playback time, guesses and failures to notice an early spike.',
 risk:'These encodings expose different amounts of history. This tests practical interaction costs. Equalize information to isolate the effect of interpolation.',
 need:'Timestamped samples and a stated peak window. In production always preserve historical exceptions and the threshold that applied at the time.'},()=>trial({
 modes:[trMode('samples','Small multiples'),trMode('play','Playback',true),trMode('peak','Peak mark')],
 generate(r){
  const answer=Math.floor(r()*4),t=1+Math.floor(r()*4)
  const lines=times(4,i=>times(6,j=>i===answer&&j===t?93:22+Math.floor(r()*51)))
  return {answer,lines,names:lines.map((line,i)=>'Worker '+(i+1)),cue:'Watch for a load above the dashed 80% line.',question:'Which worker exceeded 80%?',explain:'Worker '+(answer+1)+' hit 93% on sample '+(t+1)+'.'}
 },
 scene(s,p,before){
  const mini=s.condition==='samples',retain=s.condition==='peak',checked=s.phase==='checked'
  return `<div class="trpeaks">${join(p.lines.map((line,i)=>{
    const marks=before?[line[0]]:line,top=Math.max(...marks)
    const graph=svg(150,210,
      path('M10 52h131','var(--hot)',1.7,'stroke-dasharray="5 5"')+txt(10,45,'80%','var(--hot)',12)+
      ((mini&&!before)||checked?join(marks.map((v,j)=>box(11+j*22,180-v*1.6,18,v*1.6,'var(--accent)',3))):
      box(37,20,76,160,'var(--accent)',5,`class="peakbar" style="transform:scaleY(${marks.at(-1)/100})"`)+
      (retain&&!before?path(`M29 ${180-top*1.6}h92`,'var(--text)',4):''))+
      txt(75,205,'Worker '+(i+1),'var(--text)',13,'text-anchor="middle"'),before?'Initial sample '+line[0]:line.join(', '))
    return trSelect(s,i,graph)
  }))}</div>`
 },
 animate(s,ctx){
  if(s.condition!=='play')return
  $$('.peakbar',ctx.root).forEach((el,i)=>{
   el.animate(s.problem.lines[i].map(v=>({transform:'scaleY('+(v/100)+')'})),{duration:1750,easing:'linear'})
  })
 }
}))
