study({id:39,slug:'attention-portfolio',title:'Spend the human hour',kind:'B',ref:'meta',tone:'sand',
 q:'What if review attention were the scarce resource in your operating plan?',
 task:'Spend at most 60 minutes. Protect the service floor and secure at least 20 points in the downside case.',
 idea:'A portfolio of decisions may make diminishing returns and fragile commitments visible. If a plan only works in the best case, the operator should see that while allocating time.',
 test:'Compare allocation using expected upside alone and a visible downside. Ask what the operator would give up first after a surprise loss of ten minutes.',
 risk:'The points are fictional. Real customer safety and legal obligations cannot be reduced to a score. Keep vetoes outside the optimization.',
 need:'An explicit time budget, a human-defined service floor and uncertain scenarios grounded in historical work. Never infer value purely from activity.'},()=>{
 const work=[['Reliability',[5,4,1],[6,6,4]],['Growth',[1,1,0],[10,8,7]],['Support',[5,3,1],[6,4,2]],['Product',[4,3,2],[7,6,4]]]
 const value=(s,k)=>sum(work.map((w,i)=>sum(w[k].slice(0,s.bets[i]))))
 return {initial:{bets:[1,2,1,0],view:'Upside'},draw(s){
  const total=sum(s.bets)*10,low=value(s,1),high=value(s,2),k=s.view==='Downside'?1:2
  const diagram=svg(620,228,join(work.map(([name,l,h],i)=>{
   const n=s.bets[i],lo=sum(l.slice(0,n)),hi=sum(h.slice(0,n)),y=32+i*49
   return txt(0,y+5,name,'var(--text)',15)+box(110,y-11,hi*16,22,'var(--base)',4)+box(110,y-11,lo*16,22,colors[i],4)+
    path('M'+(110+hi*16)+' '+(y-13)+'v26',colors[i],2)+txt(125+hi*16,y+5,lo+'–'+hi,'var(--text)',14)
  }))+txt(110,222,'Solid • downside     /     Tail • possible upside','var(--muted)',13),'Downside '+low+', upside '+high)
  return split(panel(stack(rail(label('Six blocks · 10 minutes each'),chip(total+' / 60m',total>60?'hot':'good')),
   `<div class="budgetstrip">${join(s.bets.flatMap((n,i)=>times(n,()=>`<i style="background:${colors[i]}">${work[i][0][0]}</i>`)))}${join(times(Math.max(0,6-total/10),()=>'<i></i>'))}</div>`,
   ...work.map(([name],i)=>counter('bet'+i,name,s.bets[i],0,3,' × 10m')),
   caption('Service floor · at least 20 minutes for Reliability and 10 for Support. Each additional block yields less.'),btn('run','Stress the plan','','primary'))),
   stack(metrics(metric('Downside',low+' pts'),metric('Upside',high+' pts')),panel(stack(diagram,seg('view',['Upside','Downside'],s.view),caption('Next ten minutes per desk under this scenario'),row(...work.map((w,i)=>chip(w[0]+' +'+(w[k][s.bets[i]]||0))))))))
 },act(s,a,v){
  if(a.startsWith('bet')){s.bets[+a.at(-1)]=+v;return say('Draft allocations can exceed the hour. The stress test enforces your limit.')}
  if(a==='view'){s.view=v;return say('Marginal values now use the '+v.toLowerCase()+' case.')}
  if(sum(s.bets)>6)return warn('Too many commitments. Remove a block where the downside contribution is small.')
  if(s.bets[0]<2||s.bets[2]<1)return warn('The service floor is unprotected. Check the minimum blocks.')
  return value(s,1)>=20?okay('This allocation survives the downside within an hour. Inspect what you traded away in potential upside.'):warn('The downside falls below 20. Try diversifying beyond growth.')
 }}
})
