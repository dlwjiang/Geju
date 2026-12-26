study({id:33,slug:'shortcut-rehearsal',title:'Teach after use',kind:'A',ref:'shortcuts',tone:'sand',
 q:'When can the interface stop explaining itself?',
 prompt:'Clear nine requests as quickly and accurately as you can.',
 task:'Work through three small queues. Try the buttons first, then use the keys you remember.',
 idea:'A short cue immediately after a chosen action can connect intention to a shortcut. Fade a cue only after a successful recall, and keep a reference available.',
 test:'Assign first-time users to after-action hints or a visible legend. Record unprompted key use and wrong commands now and a day later. This practice count is not retention.',
 risk:'Learned shortcuts can conflict with a terminal, an input method or assistive technology. Scope them to an explicit mode.',
 need:'A focus-aware command registry shared by menus and shortcuts. Never intercept ordinary typing in terminal or text fields.'},()=>{
 const commands=[['Open','O'],['Pin','P'],['Defer','D']],order=[0,1,2,1,2,0,2,0,1]
 const work=['Audit receipts','Watch deploy','Draft survey','Track sign-off','Review icons','Read refund','Review growth','Open CI log','Follow launch']
 return {initial:{mode:'After use',at:0,keyed:[],last:-1,help:false,miss:0},draw(s){
  const show=s.mode==='Legend'||s.help,done=s.at>=order.length,c=commands[s.last]
  return split(panel(stack(rail(label('Command mode · '+s.at+' / 9'),seg('mode',['After use','Legend'],s.mode)),bar(s.at/9*100,'accent'),
    `<div class="cuepaper">${label(done?'Complete':'Request '+pad(s.at+1))}<h2>${done?'Tray cleared':work[s.at]}</h2><p>${done?'Check the practice log.':'Requested action · '+commands[order[s.at]][0]}</p></div>`,
    group(commands.map(([name,k],i)=>btn('button',name+(show?' <kbd>'+k+'</kbd>':''),i,'',done))),rail(
    c&&!show&&!s.keyed.includes(s.last)?`<span>Next time, press <kbd>${c[1]}</kbd> to ${c[0].toLowerCase()}.</span>`:caption('Command keys apply only in this study.'),btn('help',s.help?'Hide keys':'Show keys','','small',s.mode==='Legend')))),
   stack(metrics(metric('Keys used',s.keyed.length,'successful commands'),metric('Misses',s.miss)),panel(stack(label('Recall by action'),...commands.map(([name],i)=>rail('<b>'+name+'</b>',chip(s.keyed.filter(j=>j===i).length+' via key',s.keyed.includes(i)?'good':''))),caption('A hint retires after the first successful keypress. You can always ask to see it again.')))))
 },key(s,k){const i=commands.findIndex(c=>c[1]===k.toUpperCase());if(i>=0&&s.at<9)return ['key',i]},
 act(s,a,v){
  if(a==='mode'){s.mode=v;s.help=false;return say('Teaching method changed. Reset for a fresh run.')}
  if(a==='help'){s.help=!s.help;return say('The button and key always run the same command.')}
  if(+v!==order[s.at]){s.miss++;return warn('That would '+commands[v][0].toLowerCase()+'. Find '+commands[order[s.at]][0]+' instead.')}
  s.last=+v;s.at++;if(a==='key')s.keyed.push(+v)
  return s.at===9?okay('Nine complete. '+s.keyed.length+' by keyboard. Try recalling the keys later without a legend.'):say('Applied '+commands[v][0]+'. '+(9-s.at)+' remaining.')
 }}
})
