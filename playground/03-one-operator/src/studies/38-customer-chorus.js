study({id:38,slug:'customer-chorus',title:'The quiet customer',kind:'B',ref:'alert',tone:'paper',
 q:'Could the smallest cluster deserve your entire morning?',
 task:'Inspect the reports behind the noise. Escalate the data-loss issue and keep its original customer evidence.',
 idea:'Volume, unique reporters and consequence need independent visual channels. Preserve outliers when an automated summarizer compresses a queue.',
 test:'Compare a ranked topic list with the swarm. Record time to discover the severe single report and whether duplicate counts change prioritization.',
 risk:'A single acute claim may be wrong. Verification should preserve source and context. Cluster size cannot substitute for impact.',
 need:'Stable incident IDs, privacy-safe excerpts, deduplication lineage and a path to split incorrectly grouped tickets.'},()=>{
 const groups=[['Button spacing',32,5,'The button is too close to the caption.','Cosmetic'],['Login delay',17,14,'Signing in takes six seconds.','Degraded'],['Translation',8,7,'The tax caption still appears in English.','Clarity'],['Sync after restore',1,1,'I restored a backup. All three active projects are gone.','Possible data loss'],['Invoices',6,2,'Please add an invoice download.','Request']]
 const coords=[[149,132],[421,108],[350,306],[559,246],[95,337]]
 return {initial:{by:'Messages',pick:0,pinned:[],escalated:false},draw(s){
  const idx=s.by==='Messages'?1:2,[name,n,people,quote,impact]=groups[s.pick]
  const map=svg(640,420,join(groups.map(([name,n,u],i)=>{
   const [x,y]=coords[i],total=idx===1?n:u,r=14*Math.sqrt(total)+13
   return hit('pick',i,name+' · '+total+' '+s.by,point(x,y,r+5,i===s.pick?'var(--base)':'transparent','stroke="'+(i===s.pick?'var(--accent)':'var(--line)')+'"')+
    join(times(total,j=>point(x+Math.cos(j*2.39996)*Math.sqrt(j)*14,y+Math.sin(j*2.39996)*Math.sqrt(j)*14,6,colors[i])))+
    txt(x,y+r+24,name,'var(--text)',14,'text-anchor="middle"')+txt(x,y-r-14,pad(i+1)+' · '+total,'var(--muted)',12,'text-anchor="middle"'),i===s.pick)
  })),groups.map(g=>g[0]+' '+g[idx]).join('. '))
  return split(panel(stack(rail(label('Incoming · 64 messages'),seg('by',['Messages','Customers'],s.by)),map)),
   panel(stack(label('Select a topic'),row(...groups.map(([x],i)=>press('pick',pad(i+1)+' '+x,i,s.pick===i,'small'))),
    rail(chip(people+' customers'),chip(impact,s.pick===3?'hot':'')),`<blockquote class="quote">“${quote}”</blockquote>`,caption('Customer C'+(104+s.pick)+' · ticket #'+(724+s.pick)),
    btn('pin',icon('pin')+(s.pinned.includes(s.pick)?' Evidence pinned':' Pin original')),btn('escalate','Open incident','','primary',s.escalated))))
 },act(s,a,v){
  if(a==='by'){s.by=v;return say('Dot count now represents '+v.toLowerCase()+'. Individual tickets remain accessible.')}
  if(a==='pick'){s.pick=+v;return say('Inspect the original report before choosing a response.')}
  if(a==='pin'){s.pinned=toggle(s.pinned,s.pick);return say(s.pinned.length+' original(s) pinned.')}
  if(s.pick!==3)return warn('This deserves a response, but another topic describes possible data loss.')
  if(!s.pinned.includes(3))return warn('Keep the source ticket so the responder can verify the report.')
  s.escalated=true;return okay('Opened an incident with ticket #727. One report survived compression of 64 messages.')
 }}
})
