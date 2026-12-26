study({id:26,slug:'split-lineage',title:'Which child is mine?',kind:'B',ref:'maps',tone:'paper',
 q:'Can a split animation teach that two new panes share one parent?',
 task:'Watch the marked project split. Choose its Tests child, even when other projects fork too.',
 idea:'Motion from a common origin could explain lineage in the first few hundred milliseconds. Persistent parent tags might be better for someone returning late.',
 test:'Compare instant subdivision, simultaneous paths and numbered parent tags. Log selection of the sibling versus a different family in follow-up observations.',
 risk:'Two rapid splits can create crossing paths. Parent tags add information that movement alone cannot preserve, so this tests design packages.',
 need:'Explicit parent references independent of titles and process IDs. Keep descendants addressable after their parent closes.'},()=>trial({
 modes:cueModes,
 generate(r){
  const ids=shuffle(['Pay','Tax','Buy','Bag','Add','New'],r).slice(0,4),k=Math.floor(r()*2)
  const children=shuffle([[0,'App'],[0,'Tests'],[1,'App'],[1,'Tests'],[2,'Docs'],[3,'Web']],r)
  return {ids,k,children,names:children.map(([j,t])=>ids[j]+' '+t),answer:children.findIndex(([j,t])=>j===k&&t==='Tests'),cue:'Track the marked project into its Tests child.',question:'Which Tests pane belongs to it?',explain:'The target is '+ids[k]+' · Tests.'}
 },
 scene(s,p,before){
  const from=i=>[2+(i%2)*49,2+Math.floor(i/2)*49,47,47],to=i=>[1+i%3*33,2+Math.floor(i/3)*49,31,47]
  return trFrame(join(before?p.ids.map((id,i)=>trSource(from(i),`<i>${i+1}</i><b>${id}</b>`,i===p.k)):
   p.children.map(([k,t],i)=>trTarget(s,i,to(i),trFlights(from(k),`<b>${p.ids[k]}</b><span>${t}</span>${trOrigin(k,s.condition==='trail')}`,'trvertical')))))
 },animate:flyTiles
}))
