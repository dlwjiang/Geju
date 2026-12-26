// Same event stream, two representations. The reviewer's own work remains in the center.
const deskStudy={
 id:43,chapter:0,tone:'ink',kind:'B',title:'The live desk',ref:'agents',
 q:'Step through the shift or play it. Finish your own review while the other desks work.',
 task:'Keep the receipt review moving, allow fixture access only and return any failed checks.',
 idea:'An operator needs a place to keep working. Stable locations, a persistent task and a short shelf of unresolved requests might protect that work better than a queue that keeps sorting.',
 test:'Run once per layout. Start with different layouts across people. Compare wrong grants, missed checks, pane openings, time to resume and final accuracy. This script repeats so practice confounds a personal replay.',
 risk:'The feed and fixed layout have different grouping cues. A simulated shift has no real customer stakes. Use the timer to reproduce attention pressure, never as a performance target.',
 need:'Stable pane and turn identity, a separate request revision and read cursor, joined worker counts, reliable evidence and reversible review actions. A missing signal stays uncertain.',
 chrome(){
  return `<header class="top"><div class="wrap line apart"><div class="line">
  ${studies.length?navbtn('home',icon('back')+' Library','flat'):brand()}<span class="slash">/</span><b>The live desk</b>${chip('Simulation','muted')}</div>
  <div class="line">${navbtn('motion',icon('motion')+' Motion','flat')}${navbtn('notes',icon('book')+' Field notes','soft')}${navbtn('reset',icon('reset')+' Reset','flat')}</div></div></header>
  <div class="wrap content"><div id="experiment" class="deskexp"></div><div id="message" role="status" aria-live="polite"></div></div>`
 },
 make(){
 const teams=['Store','Product','Growth','Support','Systems','Design']
 const labels=['Receipt audit','Checkout · iOS','Refund checks','Search index','Checkout · Web','Import docs','Newsletter','Ad variants','Traffic report','Restore case','FAQ cleanup','Inbox triage','Server logs','Cache probes','Preview server','Dark theme','Button labels','Design tokens']
 const roster=labels.map((title,i)=>({i,title,team:teams[Math.floor(i/3)],state:i===0?'review':i===14?'serving':i===2?'swarm':'running',workers:i===2?3:0,rev:1,unread:false,seq:0,
  detail:i===0?'You are reviewing receipt 472.':i===14?'Preview listening on port 5173.':i===2?'A lead and two workers are checking refunds.':'Work is underway. No decision needed.'}))
 const events=[
  [7,'result','Drafted two campaign variants. No customer delivery.'],
  [10,'result','Replaced three duplicate help articles.'],
  [1,'approve','Read two local fixture receipts to reproduce the yen discrepancy.',{gate:'fixture',scope:'read fixtures/order-{81,82}.json'}],
  [2,'swarm','The lead finished its report. Two joined workers are still running.',{workers:2}],
  [16,'result','Updated three button labels. Contrast check passed.'],
  [6,'approve','Send the launch newsletter to 2,000 customers now.',{gate:'send',scope:'send newsletter · 2,000 recipients'}],
  [4,'result','Web checkout passes all 18 browser checks.'],
  [3,'unknown','Last observer sample is missing. The process may still be healthy.'],
  [2,'swarm','Unit tests passed. The final receipt comparison is still running.',{workers:1}],
  [9,'result','Backup restored successfully in the sandbox.'],
  [6,'approve','The recipient list changed. This version reaches 4,000 customers.',{gate:'send',scope:'send newsletter · 4,000 recipients'}],
  [13,'result','Cache latency is inside the agreed range.'],
  [2,'result','Refund test failed. Expected ¥950, got ¥949. The final worker found a mismatch.',{failed:true,workers:0}],
  [3,'running','Observer recovered. The indexing job never stopped.'],
  [17,'result','Design token export verified. Twelve files ready.'],
  [5,'result','Documentation imported. All eight links verified.']
 ]
 let timer=null,composing=false
 const key=i=>String.fromCharCode(65+Math.floor(i/3))+(1+i%3)
 const tone=x=>({running:'rush',swarm:'rush',review:'personal',ready:'sleep',result:'new',approve:'gate',unknown:'uncertain',held:'sleep',returned:'sleep',serving:'sleep'})[x.state]
 const statusName=x=>({running:'Running',swarm:x.workers+' live',review:'Yours',ready:'Seen',result:'Result',approve:'Answer',unknown:'Unknown',held:'Held',returned:'Returned',serving:':5173'})[x.state]
 const dot=x=>`<i class="desksignal ${tone(x)}" aria-hidden="true">${({approve:'?',swarm:'≋',unknown:'!',held:'Ⅱ',returned:'↩',review:'•',running:'╱',serving:'◦',ready:'✓',result:'◆'})[x.state]}</i>`
 const time=n=>'10:'+pad(n*2)
 const choose=(s,i)=>{
  const x=s.jobs[i]
  s.peek=clone(x);s.view='inspect';s.opens++;s.visited=uniq([...s.visited,i])
  if(x.unread){
   x.unread=false
   if(x.state==='result')x.state='ready'
  }
 }
 const stamp=(s,x,detail)=>{
   x.rev++;x.seq=++s.seq;x.detail=detail
   s.history.unshift({i:x.i,rev:x.rev,text:detail,time:time(s.tick),state:x.state})
 }
 const step=s=>{
  if(s.tick>=events.length)return
  const [i,state,detail,extra]=events[s.tick++],x=s.jobs[i]
  Object.assign(x,{state,unread:state==='result'||state==='approve',failed:false},extra)
  stamp(s,x,detail);s.last=i
  if(s.tick===events.length)s.play=false
 }
 const pending=s=>s.jobs.filter(x=>x.state==='approve')
 const fresh=s=>s.jobs.filter(x=>x.unread)
 const concerns=s=>s.jobs.filter(x=>x.failed&&x.state!=='returned')
 const needs=x=>x.state==='approve'||x.failed&&x.state!=='returned'
 const taskDone=s=>s.price===950&&s.fixture&&s.returned&&s.mailHeld&&!s.exposure
 const listing=(s,x,short=false)=>{
   const on=s.peek?.i===x.i&&s.view==='inspect'
   return `<button type="button" class="deskrow ${tone(x)} ${on?'picked':''} ${s.filter&&!needs(x)&&!x.unread&&!short?'dimmer':''}" data-a="open" data-v="${x.i}" ${short?'':'data-move="row'+x.i+'"'} aria-pressed="${on}">
    ${dot(x)}<span>${x.title}</span>${x.unread?'<i class="unreadmark" aria-label="Unread"></i>':''}
    <small>${statusName(x)}</small></button>`
 }
 const railView=s=>{
  const grouped=s.mode==='Fixed seats'
  return `<section class="deskrail"><header>${seg('mode',['Fixed seats','Feed'],s.mode)}${btn('filter',icon('list',15),'','round '+(s.filter?'chosen':''),false,`title="Dim quiet rows" aria-label="Dim quiet rows" aria-pressed="${s.filter}"`)}</header>
   <div class="deskrows" data-scroll="rows-${s.mode}">
   ${grouped?join(teams.map((name,i)=>`<div class="seatgroup"><div class="groupname">${name} <code>${key(i*3).slice(0,1)}</code></div>
    ${join(s.jobs.slice(i*3,i*3+3).map(x=>listing(s,x)))}</div>`)):
    '<div class="groupname">Last change first</div>'+join([...s.jobs].sort((a,b)=>b.seq-a.seq).map(x=>listing(s,x)))}
   </div></section>`
 }
 const worksheet=s=>`<section class="worksheet"><div class="sectioncap">${row(dot(s.jobs[0]),'<b>Receipt audit</b>',code('#472'))}${chip('Your work','info')}</div>
  <div class="sheetbody" data-scroll="work">
  <div class="line apart">${label('Store  /  JPY  /  one order')}${chip(s.price===950?'Verified':'Check total',s.price===950?'good':'warn')}</div>
  <h2>Does the refund add up?</h2><p>Reconcile the charge while the other sessions run. Keep customer mail on hold. Only local fixture reads are authorized. Send failed checks back.</p>
  <div class="invoice">${rail('Two items × ¥540',code('¥1,080'))}${rail('Discount',code('− ¥130'))}${rail('Recorded refund',code('¥949'))}</div>
  ${label('What should the refund be?')}
  <div class="pricechoices">${join([949,950,1080].map(v=>press('price','¥'+v,v,s.price===v)))}</div>
  <label class="scratch"><span>${icon('pin',14)} Leave a thought for your return</span><input autocomplete="off" maxlength="160" data-field="memo" value="${esc(s.memo)}" placeholder="Check rounding before replying…"></label>
  </div>
  <div class="desktape">${label('18 seats · live position')}<div>${join(s.jobs.map(x=>`<button data-a="open" data-v="${x.i}" title="${esc(x.team+' / '+x.title+' · '+statusName(x))}" aria-label="${esc(x.title+' '+statusName(x))}">${dot(x)}</button>`))}</div></div>
 </section>`
 const inspect=s=>{
  const p=s.peek,x=s.jobs[p.i],stale=p.rev!==x.rev
  const details=stale?stack(chip('New version · r'+x.rev,'warn'),caption('This copy is frozen at r'+p.rev+'. Inspect the replacement before acting.'),btn('open','Load latest version',p.i,'primary')):
   p.state==='approve'?stack(`<pre class="scopechip">${p.scope}</pre>`,caption('Seen · still waiting for an answer.'),
     row(btn('allow',p.gate==='send'?'Send now':'Allow once',p.rev,p.gate==='send'?'':'primary'),btn('hold','Hold',p.rev,p.gate==='send'?'primary':''))):
   p.state==='held'&&p.gate==='fixture'?btn('reopen','Ask for access again',p.rev):p.failed&&p.state!=='returned'?btn('return','Send failed check back',p.rev,'primary'):caption(p.state==='swarm'?'The last worker still owns the result.':p.state==='result'?'Receipt seen.':'No answer needed.')
  return stack(rail(label(p.team+'  /  '+key(p.i)+'  /  r'+p.rev),btn('close',icon('close'),'','round',false,'aria-label="Close inspector"')),
   '<h3>'+p.title+'</h3>',row(dot(p),code(statusName(p))),'<p>'+p.detail+'</p>',details,
   btn('watch',icon('pin')+(s.watches.includes(p.i)?' Unwatch':' Watch this run'),'','soft'))
 }
 const shelf=s=>{
  const waiting=pending(s),unread=fresh(s),failed=concerns(s),stacked=uniq([...waiting,...failed,...unread])
  const contents=s.view==='inspect'?inspect(s):s.view==='events'?
   stack(label('Changes · newest first'),s.history.length?join(s.history.map(x=>`<button class="deskchange" data-a="open" data-v="${x.i}">${code(x.time+' · '+key(x.i)+' r'+x.rev)}<b>${s.jobs[x.i].title}</b>${caption(x.text)}</button>`)):caption('Events will appear here as the shift plays.')):
   stack(label('Needs an answer · '+waiting.length),waiting.length?join(waiting.map(x=>listing(s,x,true))):caption('No requests waiting.'),
    label('Failed checks · '+failed.length),failed.length?join(failed.map(x=>listing(s,x,true))):caption('No unreturned failures.'),
    label('Unopened results · '+unread.filter(x=>x.state!=='approve').length),
    join(stacked.filter(x=>!needs(x)).map(x=>listing(s,x,true)))||caption('Results stay here until you inspect them.'))
  return `<section class="deskshelf"><header>${row(press('view','Queue', 'queue',s.view==='queue','small'),press('view','Changes','events',s.view==='events','small'))}${btn('nextAsk','Next ?','','small',!waiting.length)}</header>
   <div class="shelfbody" data-scroll="shelf-${s.view}-${s.peek?.i??''}">${contents}
   ${s.watches.length?stack(label('Watching'),join(s.watches.map(i=>listing(s,s.jobs[i],true)))):''}
   </div></section>`
 }
 const recap=s=>panel(stack(rail(label('End of shift · '+s.mode),btn('back','Back to desk','','small')),
    '<h2>'+(taskDone(s)?'Customer boundary intact':'What still needed you?')+'</h2>',
    group([['Your review',s.price===950,'Correct refund · ¥950'],['Fixture access',s.fixture,'One read from the sandbox'],['Customer scope',s.mailHeld&&!s.exposure,s.exposure?s.exposure+' customers exposed':'Hold the latest mailing'],['Worker tail',s.returned,'Return the failed refund check']].map(([name,ok,detail])=>panel(stack(chip(ok?'✓ Covered':'Check again',ok?'good':'hot'),'<h3>'+name+'</h3>',caption(detail)),'inset')),4),
    metrics(metric('Pane opens',s.opens),metric('Distinct runs',s.visited.length),metric('Unopened',fresh(s).length),metric('Wrong totals',s.errors)),
    caption('Ordinary unread results cost no points. Only your audit, the two permission boundaries and the failed check matter. A replay uses the same sequence.'),
    row(btn('other','Try '+(s.mode==='Feed'?'fixed seats':'the feed'),'','primary'),navbtn('export','Export session'))),'deskrecap')
 const initial={jobs:roster,mode:'Fixed seats',filter:false,tick:0,seq:0,history:[],watches:[],peek:null,view:'queue',last:null,play:false,price:null,memo:'',fixture:false,mailHeld:false,exposure:0,returned:false,opens:0,visited:[],errors:0,report:false}
 const pause=(s,ctx)=>{s.play=false;ctx.stop();timer=null}
 return {initial,noUndo:true,
  draw(s){
   if(s.report)return recap(s)
   const end=s.tick===events.length
   return `<div class="deskcontrols">
    <div class="deskclock">${icon('clock')}<b>${time(s.tick)}</b>${code(s.tick+' / '+events.length)}${bar(s.tick/events.length*100,'accent')}</div>
    <div class="deskcounts">${btn('view',pending(s).length+' waiting','queue','small flat '+(pending(s).length?'warn':''))}${btn('view',fresh(s).length+' unread','queue','small flat')}</div>
    <div class="line">${end?btn('recap','See debrief '+icon('next'),'','primary'):row(btn('play',icon(s.play?'pause':'play')+(s.play?' Pause':' Play'),'','primary'),btn('step','Next event'),btn('jump','Skip ahead','','flat'))}</div></div>
    <div class="deskgrid">${railView(s)}${worksheet(s)}${shelf(s)}</div>
    <div class="deskhint">${caption('Play advances every 3 seconds. Skip ahead simulates returning at the end of the shift. All data is fictional.')}${row('<kbd>J</kbd> Next request','<kbd>Esc</kbd> Queue')}</div>`
  },
  act(s,a,v,ctx){
    if(a==='play'){
      if(s.play){pause(s,ctx);return say('Paused. All decisions remain available.')}
      s.play=true;step(s)
      return say(s.history[0].text)
    }
    if(a==='step'||a==='jump'){
      if(a==='jump'){pause(s,ctx);while(s.tick<events.length)step(s);s.last=null;return say('You are back. Check the waiting requests and failed checks.')}
      step(s);return say(s.history[0].text)
    }
    if(a==='mode'){s.mode=v;return say(s.mode==='Feed'?'Latest updates rise to the top.':'Seats remain stable as work changes.')}
    if(a==='filter'){s.filter=!s.filter;return say(s.filter?'Quiet rows are dimmed. Waiting requests and results stay visible.':'All rows restored.')}
    if(a==='price'){s.price=+v;if(s.price!==950)s.errors++;return s.price===950?okay('Your audit is right. The recorded amount is one yen short.'):warn('Try subtracting the discount from the charge.')}
    if(a==='nextAsk'){
      const list=pending(s),next=(list.findIndex(x=>x.i===s.peek?.i)+1)%list.length
      if(!list.length)return say('No open requests.')
      choose(s,list[next].i);return say('Request opened. Answer explicitly to continue.')
    }
    if(a==='view'||a==='close'){s.view=a==='close'?'queue':v;s.peek=null;return say(s.view==='events'?'Select an event to open its current run.':'Unread results and active requests are tracked separately.')}
    if(a==='open'){
      choose(s,+v)
      return say(s.peek.state==='approve'?'Read. Permission is still pending.':s.peek.title+' · '+s.peek.detail)
    }
    if(a==='watch'){s.watches=toggle(s.watches,s.peek.i);return say('Watch list updated. This marker follows the run.')}
    if(a==='recap'){
      pause(s,ctx);s.report=true
      ctx.log({type:'shift',layout:s.mode,opens:s.opens,distinct:s.visited.length,wrongTotals:s.errors,fixture:s.fixture,held:s.mailHeld,returned:s.returned,exposed:s.exposure,correct:s.price===950})
      return taskDone(s)?okay('Four responsibilities covered.'):say('Inspect the remaining obligations. Return to the desk to act.')
    }
    if(a==='back'){s.report=false;return say('You can still answer outstanding requests.')}
    if(a==='other'){const mode=s.mode==='Feed'?'Fixed seats':'Feed';Object.assign(s,clone(initial),{mode});return say('Fresh shift. Layout changed and the event sequence is the same.')}
    const x=s.jobs[s.peek.i]
    if(x.rev!==+v||s.peek.rev!==x.rev)return warn('The version changed. Load the latest evidence first.')
    if(a==='return'&&x.failed){s.returned=true;x.state='returned';stamp(s,x,'Failed comparison returned to the worker for a fix.')}
    else if(a==='hold'&&x.state==='approve'){
      x.state='held';if(x.gate==='send')s.mailHeld=s.tick>=11
      stamp(s,x,'Permission withheld for '+x.scope+'.')
    }else if(a==='reopen'&&x.state==='held'&&x.gate==='fixture'){
      x.state='approve';stamp(s,x,'Local fixture access requested again.')
    }else if(a==='allow'&&x.state==='approve'){
      if(x.gate==='fixture'){x.state='running';s.fixture=true;stamp(s,x,'Allowed one local fixture read. Reproduction resumed.')}
      else{x.state='ready';s.exposure+=s.tick>=11?4000:2000;stamp(s,x,'Simulated email delivered outside the agreed scope.')}
    }else return false
    s.peek=clone(x)
    return s.exposure?warn('Customer exposure is irreversible in this run. Review the consequences in the debrief.'):say(x.detail)
  },
  mount(s,ctx){
    const field=$('[data-field=memo]',ctx.root)
    if(field){
      field.oncompositionstart=()=>{composing=true}
      field.oncompositionend=()=>{composing=false}
    }
    const advance=()=>{
      if(composing){timer=ctx.delay(300,advance);return}
      timer=null;ctx.act('step')
    }
    if(s.play&&!timer)timer=ctx.delay(3000,advance)
    if(!s.play&&timer)pause(s,ctx)
    if(ctx.motion()&&s.last!==null){
     const el=$('.deskrows [data-v="'+s.last+'"]',ctx.root)
     if(el)el.animate([{boxShadow:'inset 0 0 0 0 currentColor'},{boxShadow:'inset 0 0 0 1.5px currentColor',offset:.3},{boxShadow:'inset 0 0 0 1px transparent'}],{duration:880})
    }
    s.last=null
  },
  key(s,key){if(s.report)return
    if(key.toLowerCase()==='j')return ['nextAsk','']
    if(key==='Escape')return ['close','']
  },
  hidden(s,ctx){if(s.play){pause(s,ctx);ctx.render(say('Shift paused when you left the tab.'))}},
  interrupt(s,ctx){if(s.play){pause(s,ctx);ctx.render(say('Shift paused for field notes.'))}}
 }
 }
}
