// Executed in an isolated, non-persistent WKWebView by checks/WebKit.swift.
const failures=[]
const test=(condition,msg)=>{if(!condition)failures.push(msg)}
const hit=async selector=>{click(selector);await rest()}
const change=async mode=>{tab(mode);await rest()}
const esc=async()=>{key('Escape');await rest()}
const set=async (e,value)=>{
  const proto=e instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto,'value').set.call(e,value)
  for(const name of ['input','change'])e.dispatchEvent(new Event(name,{bubbles:true}))
  await rest()
}
const geometry=label=>{
  const viewport=one('.viewport').getBoundingClientRect()
  for(const el of all('.screen,.toolbar,.modes,.drawer,.book-scroll,.timeline-scroll,.chapter,.screen-head,.chart-foot,.brief-scroll,.branch-field,.memory-info,.range-tools,.session-nav,.drawer-scroll,.memory-tabs,.rewind-panel,.lane-grid')){
    if(el.scrollWidth-el.clientWidth>2)failures.push(label+' '+el.className+' overflows by '+(el.scrollWidth-el.clientWidth))
    if(el.getBoundingClientRect().right>innerWidth+1)failures.push(label+' outside viewport '+el.className+' '+el.getBoundingClientRect().right+' vs '+innerWidth)
  }
  for(const el of all('.drawer-head .tool,.screen-head button,.toolbar button,.entry .tool')){
    if(el.getBoundingClientRect().height<1)continue
    const b=el.getBoundingClientRect()
    if(b.left<-1||b.right>innerWidth+1)failures.push(label+' button off screen '+el.className)
  }
  test(viewport.width>250,'no room for main view')
  const close=one('.drawer-head .tool')
  if(close){
    const b=close.getBoundingClientRect()
    test(close.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)),'drawer blocked by header')
  }
}
const allSpaces=async()=>{await hit('.crumbs');await hit('.scope-pick button:first-child')}
try{
  await change('Briefing')
  await allSpaces()
  await hit('[data-width="2"]')
  geometry('briefing')
  await hit('.brief-order[aria-pressed=false]')
  test(one('.brief-order[aria-pressed=true]').textContent==='Most recent','change highlight priority')
  await hit('.brief-order[aria-pressed=false]')
  const count=all('.chapter').length
  test(count>0,'no projects')
  if(one('.more-lines')){
    const original=all('.highlight').length
    await hit('.more-lines');test(all('.highlight').length>original,'more panes')
    await hit('.more-lines')
  }
  await hit('.highlight')
  geometry('inspect')
  test(one('.exchange')&&one('.drawer-head h2'),'open exchange')
  const anchor=one('.history-jump[aria-current=true]')?.dataset.period
  if(one('[aria-label="Earlier exchange"]:enabled')){
    await hit('[aria-label="Earlier exchange"]')
    test(one('.history-jump[aria-current=true]')?.dataset.period!==anchor,'earlier')
    await hit('[aria-label="Later exchange"]')
    test(one('.history-jump[aria-current=true]')?.dataset.period===anchor,'later')
  }
  const link=one('[data-link=memory]')
  test(link,'memory reference missing')
  if(link){
    const target=link.textContent.split('#').at(-1)
    await hit('[data-link=memory]')
    test(one('.entry.active')?.dataset.seq===target,'memory deep link')
    await hit('.entry.active .entry-body')
    test(one('.history-jump[aria-current=true]')?.dataset.period===anchor,'wrong source on memory return')
    await hit('[data-link=time]')
    test(one('.selected-mark'),'timeline selection')
    await change('Memory')
  }
  await hit('.crumb-trail button:first-child')
  geometry('book')
  if(one('[data-block]')){
    await hit('[data-block]')
    test(all('.crumb-trail button').length>=2||one('.entry.active'),'tree zoom')
    await hit('.crumb-trail button:first-child')
  }
  await hit('[data-memory=Wake]')
  test(all('.wake-row').length>0,'wake')
  geometry('wake')
  await hit('.wake-row')
  test(one('.branch-field'),'wake zoom')
  await hit('[data-memory=Recall]')
  const first=one('.entry-copy p').textContent.match(/[\p{L}]{3,}/u)?.[0]
  await set(one('[aria-label="Recall memory"]'),'unlikelyxxxxxxxxxxxxword')
  test(all('.entry').length===0,'empty recall')
  await set(one('[aria-label="Recall memory"]'),first||'')
  test(all('.entry').length>0,'matching recall')
  await hit('.entry .tool')
  test(one('.entry.active'),'recall to tree')
  const source=one('[aria-label="Memory source"]')
  for(const opt of Array.from(source.options).filter(o=>!o.disabled)){
    await set(one('[aria-label="Memory source"]'),opt.value)
    test(one('[aria-label="Memory source"]').value===opt.value,'source')
    geometry('switch source')
    if(innerWidth===1440&&opt.value.startsWith('w')){
      await change('Panes')
      test(all('.saved-tile').length>0,'layout')
      await change('Memory')
    }
  }
  await change('Panes')
  test(all('.saved-tile').length>0,'pane view')
  geometry('saved')
  await hit('.saved-tile .tab-row .tool')
  test(one('.drawer-head'),'tile to history')
  await esc()
  await change('Timeline')
  await allSpaces()
  geometry('timeline')
  const visible=all('.lane').length
  test(visible>0,'missing lane')
  await hit('.lane-caption')
  test(all('.lane').length===0,'collapse')
  await hit('.lane-caption')
  test(all('.lane').length===visible,'expand')
  await hit('.rewind')
  const seek=one('[aria-label="Time cursor"]')
  const last=one('.rewind-panel time').textContent
  await set(seek,String(Math.round((Number(seek.min)+Number(seek.max))*.5)))
  test(one('.rewind-panel time').textContent!==last&&all('.at-moment').length===visible,'cursor did not update')
  geometry('rewind')
  await hit('[aria-label="Previous change"]')
  await hit('.rewind-panel .subtle')
  test(one('.briefing'),'historical brief')
  await change('Timeline')
  await hit('[data-width="3"]')
  await hit('[aria-label="Visible panes"]')
  const quiet=one('.pane-pick button:first-child').getAttribute('aria-pressed')
  if(quiet!=='true'){await hit('.pane-pick button:first-child');await hit('[aria-label="Visible panes"]')}
  if(one('.pane-pick button:last-child').getAttribute('aria-pressed')!=='true')await hit('.pane-pick button:last-child')
  else await esc()
  test(all('.lane').length>=visible,'more panes')
  if(innerWidth>=930)test(all('.lane').length>=all('.strip').length,'missing a saved pane')
  geometry('timeline-all')
  await hit('.lane-name')
  test(one('.drawer-head'),'lane to inspector')
  await esc()
  await hit('[data-width="0"]')
  await hit('[aria-label="Earlier period"]')
  test(!one('.latest').disabled,'earlier range')
  await hit('.latest')
  test(one('.latest').disabled,'latest range')
  await hit('[data-width="2"]')
  await hit('[aria-label="Visible panes"]');await hit('.pane-pick button:last-child')
  if(quiet!=='true'){await hit('[aria-label="Visible panes"]');await hit('.pane-pick button:first-child')}
  if(!one('.rail')){key('b',{metaKey:true});await rest()}
  test(one('.rail'),'toggle sidebar')
  await hit('.project-heading')
  await change('Briefing')
  geometry('workspace')
  test(one('.pane-story'),'scope')
  if(one('.pane-story .chapter-title button')){
    await hit('.pane-story .chapter-title button')
    if(one('.sessions-pick')){
      await hit('.sessions-pick')
      const names=all('.session-item').length
      test(names>0,'no session summaries')
      const filter=one('[aria-label="Find a session"]')
      await set(filter,'unlikelyxxxxxxsession')
      test(!one('.session-item'),'session filter')
      await set(filter,'')
      if(one('.list-actions [aria-pressed=false]')){
        await hit('.list-actions [aria-pressed=false]')
        test(all('.session-item').length>=names,'include timing-only sessions')
      }
      await hit('.session-item:last-child')
      test(one('.exchange'),'jump from a session')
      await hit('.sessions-pick')
      await hit('.list-actions button')
      test(one('.exchange'),'all exchanges')
    }
    await esc()
  }
  await allSpaces()
  key('/');await rest()
  test(one('.finder'),'keyboard search')
  await set(one('.find-input input'),'xxxxxxxxxxxximprobable')
  test(!one('.find-results .chosen'),'query should have no results')
  await set(one('.find-input input'),'')
  await hit('.find-results .chosen')
  test(one('.drawer-head'),'find to pane')
  await esc()
  await hit('.capture-button')
  test(one('.private'),'sources')
  await esc()
  await allSpaces()
}catch(error){failures.push(error.message+' '+error.stack?.slice(0,210))}
return [...new Set([...failures,...problems])].slice(0,10).join(' | ')||'ok'
