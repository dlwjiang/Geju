study({id:31,slug:'magnetic-split',title:'Magnetic splits',kind:'D',ref:'cues',tone:'ink',
 q:'Can a tab explain where it can go while you are still holding it?',
 prompt:'Put Tests below Editor. Keep Logs on the right.',
 task:'Put Tests below Editor. Keep Logs on the right. Drag the grip or select Tests and tap a destination.',
 idea:'A persistent handle, moving copy and preview of the destination can reveal a drag gesture without a separate tutorial. Preview and cancellation should share geometry with the final placement.',
 test:'Compare edge marks, words and a bare surface. Measure first move, wrong axis, use of Escape and destination certainty before releasing.',
 risk:'A large overlay obscures content. A visual preview that lies about the final split damages trust. A screen reader and single-pointer path need explicit destinations.',
 need:'One hit-tested geometry model across web and native panes, stable tab handles, an escape path and a commit only after a valid drop.'},()=>{
 const dirs=[['top','Above','↑'],['right','Right','→'],['bottom','Below','↓'],['left','Left','←']]
 const pane=(name,body,tag)=>`<div class="mockpane"><header>${name}${code(tag)}</header><pre>${body}</pre></div>`
 const script='<span class="muted">// receipt.ts · store</span>\n\n<b>function</b> refund(items, discount) {\n  <b>const</b> total = items.reduce(\n    (sum, item) => sum + item.yen,\n    <em>0</em>\n  )\n  <b>return</b> total - discount\n}\n\n<em>refund</em>(cart, 130)'
 const editor=pane('Editor',script,'receipt.ts')
 const tests=pane('Tests','$ check receipts\n<em>✓ 24 passed</em>','0.4 s')
 const logs=pane('Logs','<span class="muted">12:04</span> · synced\n<span class="muted">12:05</span> · built\n<span class="muted">12:06</span> · verified\n<span class="muted">12:10</span> · idle\n\n<span class="good">●</span> ready','local')
 return {initial:{hints:'Words',armed:false,where:''},draw(s){
  return stack(rail(seg('hints',['Bare','Edges','Words'],s.hints),s.where?btn('again','Rearrange'):s.armed?btn('cancel','Cancel · Esc'):chip('Workspace · Receipts')),
  `<div class="splitmock"><div class="editorzone ${s.where?'placed '+s.where:''}">
  ${s.where?editor+tests:`<div class="tabrow"><span>Editor</span>${grip('pick','tab','Tests',s.armed?'chosen':'')}${code('receipt.ts')}</div><pre>${script}</pre>
  <div class="splithints ${s.armed?'armed':''} ${s.hints.toLowerCase()}">${join(dirs.map(([id,name,arrow])=>target(id,btn('place',arrow+(s.hints==='Words'?' '+name:''),id,'splitport',false,`aria-label="Place Tests ${name.toLowerCase()} of Editor"`),'mag '+id)))}
  <div class="splitpreview"><b>Tests</b></div></div>`}
  </div>${logs}</div>`,
   s.armed?caption('Choose an edge to preview the split. Escape cancels the move.'):caption(s.where?'Use Rearrange to try another edge.':'Try the task first. A hint is available in the toolbar.'))
 },key(s,k){if(k==='Escape'&&!s.where)return ['cancel','']},
 act(s,a,v){
  if(a==='hints'){s.hints=v;return say('Try moving Tests with this level of help.')}
  if(a==='pick'){s.armed=!s.armed;return say(s.armed?'Choose an edge of Editor. Escape cancels.':'Selection cleared.')}
  if(a==='cancel'||a==='again'){s.armed=false;s.where='';return say('Layout restored. Choose a new destination.')}
  s.where=a==='drop'?v.split('|')[1]:v;s.armed=false
  return s.where==='bottom'?okay('Tests landed below Editor. Logs never moved. Try again with fewer hints.'):warn('The divider follows the selected edge. Rearrange and aim at the bottom of Editor.')
 }}
})
