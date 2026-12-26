study({id:21,slug:'collision-map',title:'The collision map',kind:'A',ref:'agents',tone:'ink',
 q:'Which two agents are about to overwrite each other?',
 task:'Resolve the shared write without stopping either worker. Merge the primary change before rebasing its neighbor.',
 idea:'A matrix can show conflicts that disappear in separate terminals. Highlight write/write relationships and leave shared reads cheap.',
 test:'Compare the matrix with four separate terminal summaries. Count missed overlaps, unnecessary pauses and merge-order mistakes.',
 risk:'Shared paths are an approximation. Different files can still change the same interface, and two edits in one file can be compatible.',
 need:'Read and write intent, repository roots, isolated worktrees, base revisions and a verified rebase result. This fixture models one clean merge.'},()=>{
 const files=['price.ts','cart.ts','copy.md','tests.ts','theme.css'],agents=['Pricing','Cart','Writer','QA']
 const rights=['WW···','RW···','·RW·R','RR·W·']
 return {initial:{selected:0,isolated:false,merged:false,rebased:false},draw(s){
  const k=s.selected,writers=rights.flatMap((r,i)=>r[k]==='W'?[agents[i]]:[])
  return split(panel(stack(rail(label('File × worker'),row(chip('W write','info'),chip('R read'),chip('× overlap','hot'))),
    `<div class="collision"><span></span>${join(agents.map(x=>'<b>'+x+'</b>'))}${join(files.map((name,i)=>`<button data-a="select" data-v="${i}" class="${k===i?'accent':''}">${code(name)}</button>${join(rights.map((r,j)=>{
     const write=r[i]==='W',danger=write&&i===1&&!s.isolated
     return btn('select',danger?'W ×':i===1&&j===1&&s.isolated?'W′':r[i],i,'mapcell '+(danger?'danger':write?'write':'')+(k===i?' pick':''),false,`aria-label="${name} ${agents[j]} ${r[i]}"`)
    }))}`))}</div>`,caption('Choose a file or any cell in its row. A prime mark means an isolated branch.'))),
    panel(stack(rail(label('File inspector'),chip(s.rebased?'Clean':s.isolated?'Isolated':'Base 1a7')),`<h2>${files[k]}</h2>`,
    caption(writers.length?'Write intent · '+writers.join(' + '):'Read only. No writers.'),k===1?stack(
     btn('isolate',s.isolated?'✓ Cart isolated':'Isolate Cart','','',s.isolated),btn('merge',s.merged?'✓ Pricing merged':'Merge Pricing','','',s.merged),
     btn('rebase',s.rebased?'✓ Cart checked':'Rebase & test Cart','','primary',s.rebased),caption('Both workers started from 1a7. Pricing owns the primary change.')):caption('Look for a row with two write intents.'))))
 },act(s,a,v){
  if(a==='select'){s.selected=+v;return say('Inspect write intent on '+files[s.selected]+'.')}
  if(a==='isolate'){s.isolated=true;return say('Cart now has a private working copy. Merge the primary change.')}
  if(!s.isolated)return warn('Both edits target the same working copy. Isolate the second writer first.')
  if(a==='merge'){s.merged=true;return say('Pricing merged into 8f2. Cart still starts from 1a7.')}
  if(!s.merged)return warn('There is no new base yet. Merge Pricing first.')
  s.rebased=true;return okay('Cart rebased onto 8f2 and the combined tests passed. Shared readers kept running.')
 }}
})
