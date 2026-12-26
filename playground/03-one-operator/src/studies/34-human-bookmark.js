study({id:34,slug:'human-bookmark',title:'Leave a thought behind',kind:'A',ref:'return',tone:'ice',
 q:'What should the system remember for you when another agent interrupts?',
 task:'Choose the next check for order 81, leave a bookmark and handle an interruption. Then resume the right investigation.',
 idea:'A resume point should preserve the operator’s intended next action, the exact object and its revision. A recent-item list preserves only the object.',
 test:'Try a second case with an equally long interruption and no marker. Compare time to first correct action, re-reading and rework. Avoid replaying the same memorized answer.',
 risk:'An old intention can become wrong. A bookmark needs a change indicator and a way to discard it. The note is temporary and must avoid sensitive data.',
 need:'Local per-operator notes, target anchors and revision comparisons. Restoring intent must never execute a command automatically.'},()=>{
 const options=['Compare tax','Check rounding','Email customer']
 return {initial:{stage:0,focus:1,pin:null,note:'',changed:false},draw(s){
  const bookmark=s.pin?panel(stack(rail(label('Return card · order 81'),chip(s.changed?'Revision changed':'r24','warn')),`<h2>${options[s.pin.focus]}</h2>`,s.pin.note?'<p>'+esc(s.pin.note)+'</p>':'',caption('Pinned at r24 · local only'),s.stage===2?btn('resume','Restore this thought','','primary'):''))
   :panel(stack(label('Recent tabs'),...['Mail draft · 11:09','Order 18 · 11:08','Order 81 · 11:03'].map(t=>caption(t))))
  if(s.stage===1)return panel(stack(label('Interruption · outbound'),'<h2>Ready to email 4,000 customers</h2><p>The draft still contains a placeholder price. Authorize delivery?</p>',row(btn('hold','Hold and return','','primary'),btn('send','Send anyway'))),'focusbreak')
  if(s.stage===2)return split(panel(stack(label('Three tabs changed while away'),'<h2>Where were you?</h2>',...['Open order 18','Open order 81','Open mail'].map((t,i)=>btn('tab',t,i)))),bookmark)
  return split(panel(stack(rail(label('Order 81 · JPY'),chip(s.changed?'r25':'r24')),
   '<h2>One yen short</h2>',`<p>${s.changed?'During the interruption a worker confirmed the tax calculation. Rounding is still unverified.':'Tax matches. Before replying to the customer, verify how fractional yen are rounded.'}</p>`,
   label('Next action'),seg('focus',options.map((t,i)=>[i,t]),s.focus),
   !s.changed?`<label>Optional reminder<textarea rows="2" maxlength="140" data-field="note" placeholder="What were you about to test?">${esc(s.note)}</textarea></label>`:'',
   s.changed?btn('check','Run selected check','','primary'):row(btn('mark',icon('pin')+' Save thought'),btn('interrupt','Take interruption','','primary')))),bookmark)
 },act(s,a,v){
  if(a==='focus'){s.focus=+v;return say('Next action selected.')}
  if(a==='mark'){s.pin={focus:s.focus,note:s.note};return say('Return card saved. Take the interruption.')}
  if(a==='interrupt'){s.stage=1;s.focus=0;return say('Another agent is waiting on a send.')}
  if(a==='send')return warn('The placeholder would reach customers. Hold the draft.')
  if(a==='hold'){s.stage=2;s.changed=true;return say('Mail held. Pick up where you left off.')}
  if(a==='tab'&&v!=='1')return warn('That was a different task. Try a remembered object or your return card.')
  if(a==='resume'||a==='tab'){s.stage=3;if(a==='resume')s.focus=s.pin.focus;return say('Order 81 changed. Check the new revision before continuing.')}
  return s.focus===1?okay('Correct check. The receipt still rounds down twice. The reminder stayed separate from the worker’s new evidence.'):warn('The reply depends on rounding. Tax has already been verified.')
 }}
})
