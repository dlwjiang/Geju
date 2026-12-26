const routes=[
 {name:'Back after lunch',ids:[3,7,2,34],hint:'Catch up and resume'},
 {name:'Can motion help?',ids:[28,25,29,30,26,27],hint:'Test movement'},
 {name:'Can I teach this?',ids:[31,32,33,36],hint:'From first try to habit'},
 {name:'Run a launch',ids:[37,16,24,40,42],hint:'Direct five functions'}
]
const query={chapter:-1,kind:'all',q:'',saved:false}
let libraryY=0,activeHash=null
const pair=[23,23]
function heroArt(){
 const line='#91b79e',green='#ceec88',b='#213d32',c='#f8d18a'
 const rails=join(times(6,i=>{
   const start=25+26*i,y=[54,54,91,91,130,130][i]
   return path(`M10 ${start}H44C86 ${start} 63 ${y} 103 ${y}H147`,line,1.2)+
    point(22,start,3.4,i===4?c:green)+box(103,y-4,19,8,line,3)
 }))
 return svg(245,180,rails+path('M147 54C169 54 160 90 184 90M147 130C169 130 160 90 184 90M125 91H235',line,1.6)+
  point(197,90,37,'none','stroke="'+line+'" stroke-dasharray="2 5"')+
  point(197,90,24,green)+path('M187 90h19m-7-7 7 7-7 7',b,2.4)+point(133,130,3.7,c))
}
function guide(){
 sheet('A field guide to agent work',`<p>Every study starts with a small job. Try it first. Open <b>Field notes</b> to see the hypothesis, how to compare it, what might fail and which signals a real implementation would need.</p>
 <h3>Three kinds of evidence</h3>
 <p><b>Durable pattern</b> means an interaction has a long history in practice. Its usefulness here still needs testing.</p>
 <p><b>Adaptation</b> transfers a finding or interaction to agent work. The original evidence may concern a different task.</p>
 <p><b>Open bet</b> marks an exploratory design. Treat it as a question about what could work.</p>
 <h3>Where to begin</h3>
 <p>Try <b>The live desk</b> to review a receipt as 17 other sessions advance. Use an individual study to isolate a single interaction. <b>Compare</b> loads the first two bookmarked studies in independent panels. With no bookmarks it opens two staffing simulations.</p>
 <h3>Does motion earn its time?</h3>
 <p>Each timed study shuffles two blocks of conditions. The clock includes playback, and stops on an answer. Compare accuracy before median time. The first few attempts are practice, too few to establish an effect. Studies respect reduced motion.</p>
 <h3>What stays on this device</h3>
 <p>All events, numbers and people are fictional. Nothing connects to Geju. Notes, bookmarks and results last for this tab only. Leaving a study resets its simulation. Export a session as JSON to keep it. Comparison panes have separate exports.</p>
 <h3>Reading list</h3>
 <p>External links below and in field notes open only when you choose them. The studies work offline.</p>
 ${join(Object.values(sources).map(([n,why,url])=>`<p><a href="${url}" target="_blank" rel="noopener noreferrer">${esc(n)} ↗</a><br>${why}</p>`))}`)
}
function matches(d,ignoreChapter=false){
 const text=[d.title,d.task,d.q,d.idea,chapters[d.chapter][0],kinds[d.kind],d.chapter===4?'timed animation':'',pad(d.id)].join(' ').toLowerCase()
 return (!query.saved||session.saved.has(d.id))&&(ignoreChapter||query.chapter<0||d.chapter===query.chapter)&&
  (query.kind==='all'||d.kind===query.kind)&&query.q.toLowerCase().trim().split(/\s+/).every(t=>text.includes(t))
}
function card(d){
 const night=['ink','night'].includes(d.tone)
 return `<article class="catalogcard" style="${swatch(d.chapter)}">
  <button class="studyopen" type="button" data-nav="go-${d.id}" aria-label="Open study ${pad(d.id)}, ${esc(d.title)}">
   <div class="illustration ${d.tone||'paper'}" style="${swatch(d.chapter,night)}">${cover(d)}</div>
   <div class="cardtext">${rail(label(pad(d.id)+'   /   '+kinds[d.kind]),d.chapter===4?icon('clock',14):session.seen.has(d.id)?icon('check',14):icon('up',14))}<h3>${d.title}</h3><p>${d.q}</p></div>
  </button>
  ${navbtn('save-'+d.id,icon('save',15),'round savesmall',`aria-pressed="${session.saved.has(d.id)}" title="Bookmark ${pad(d.id)}" aria-label="Bookmark ${esc(d.title)}"`)}
 </article>`
}
function drawCards(){
 const list=$('#cards')
 if(!list)return
 const hits=studies.filter(d=>matches(d))
 const nav=[['All studies'],...chapters].map(([name],i)=>{
  const n=i-1,count=studies.filter(d=>(n<0||d.chapter===n)&&matches(d,true)).length
  return `<button class="chapterlink" type="button" data-chapter="${n}" aria-pressed="${query.chapter===n}"><i style="background:${n<0?'var(--text)':chapters[n][3]}"></i><span>${name}</span><code>${count}</code></button>`
 })
 $('#chapterlist').innerHTML=join(nav)
 $('#bookmarkfilter').innerHTML=icon('save',15)+' Bookmarks ('+session.saved.size+')'
 $('#bookmarkfilter').setAttribute('aria-pressed',String(query.saved))
 $('#count').textContent=hits.length+' '+(hits.length===1?'study':'studies')
 list.innerHTML=hits.length?join(chapters.map(([name,title],i)=>{
   const data=hits.filter(d=>d.chapter===i);if(!data.length)return ''
   return `<section class="shelf" style="${swatch(i)}"><div class="shelfhead"><span>${name}</span><h2>${title}</h2></div><div class="studygrid">${join(data.map(card))}</div></section>`
 })):panel(stack('<h2>No matches yet</h2>',caption(query.saved?'Bookmark a study with the ribbon to bring it here.':'Try “review”, “motion” or “handoff”.'),navbtn('clear','Show all studies','primary')))
}
function showLibrary(){
 unmount();openRoute=[]
 app.style.cssText='';app.className='catalog'
 document.title='One person, many agents · Geju'
 app.innerHTML=`<header class="top"><div class="wrap line apart">
 <div class="line">${brand()}<span class="slash">/</span><span class="section-id">Interaction lab &nbsp; 03</span></div>
 <div class="line">${navbtn('guide',icon('book')+' Guide','flat')}${navbtn('export',icon('download')+' Export','flat')}${navbtn('compare',icon('grid')+' Compare','dark')}</div></div></header>
 <div class="wrap">
 <div class="lead">
  <div class="leadcopy">${label('42 interactive studies    /    1 live desk')}<h1>One person,<br><em>many agents.</em></h1><p>How do you notice a change, decide what matters and keep a team moving without watching every terminal?</p></div>
  <button type="button" class="feature" data-nav="desk"><div>${label('The live desk')}<h2>Take a shift.</h2><p>18 sessions in parallel.<br>One review of your own.</p><span>Start the simulation ${icon('next',17)}</span></div>${heroArt()}</button>
 </div>
 <nav class="routes" aria-label="Guided routes">${join(routes.map(({name,ids,hint},i)=>`<button type="button" data-nav="route-${i}"><span>${name} ${icon('up',14)}</span><small>${hint} · ${ids.length} studies</small></button>`))}</nav>
 <section class="browser" id="browse">
 <aside>${label('Browse by question')}<div id="chapterlist"></div>
 <button id="bookmarkfilter" type="button"></button>
 <div class="asidehint">All scenarios are fictional. Notes and bookmarks stay in this tab until you export.</div></aside>
 <div><div class="toolshelf">
  <label>${icon('search',17)}<input id="search" type="search" placeholder="Find an interaction…" value="${esc(query.q)}" aria-label="Search studies"></label>
  <select id="kind" aria-label="Filter by evidence"><option value="all">All patterns</option>${join(Object.entries(kinds).map(([k,name])=>`<option value="${k}" ${query.kind===k?'selected':''}>${name}</option>`))}</select>
  <span id="count" aria-live="polite"></span>
 </div><div id="cards"></div></div>
 </section>
 <footer class="line apart">${label('Geju  /  Research playground')}<div class="line">${navbtn('guide','Guide & reading','flat')}${navbtn('top','Back to top ↑','soft')}</div></footer>
 </div>`
 drawCards()
 $('#search').oninput=e=>{query.q=e.target.value;drawCards()}
 $('#kind').onchange=e=>{query.kind=e.target.value;drawCards()}
 $('#chapterlist').onclick=e=>{
   const btn=e.target.closest('button[data-chapter]');if(!btn)return
   query.chapter=+btn.dataset.chapter
   drawCards()
   $('#browse').scrollIntoView({block:'start'})
   const active=$('[data-chapter="'+query.chapter+'"]')
   active?.focus({preventScroll:true})
   if(active&&innerWidth<800)$('#chapterlist').scrollLeft=active.offsetLeft-25
 }
 $('#bookmarkfilter').onclick=()=>{query.saved=!query.saved;drawCards();$('#browse').scrollIntoView({block:'start'})}
 window.scrollTo(0,libraryY)
}
function paneBody(d){
 const html=$('#logic').textContent
 return '<!doctype html><html lang="en" data-panel="'+d.id+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+$('#styles').textContent+'</style></head><body><main id="app"></main><dialog id="sheet"></dialog><script id="logic">'+html+'<'+'/script></body></html>'
}
function loadPair(i){
 const d=one(pair[i]),pane=$('#pane'+i)
 pane.title=d.title+' '+(i?'B':'A')
 pane.srcdoc=paneBody(d)
}
function compare(){
 unmount()
 app.style.cssText='';app.className='compare'
 document.title='Compare independent studies · Geju'
 app.innerHTML=`<div class="pairtop">${navbtn('home',icon('back')+' Library','flat')}<h2>Compare</h2>${navbtn('mirror','Use A on both','soft')}
  ${caption('Independent panels. Changing a panel resets it. Export its notes before leaving.')}</div><div class="pairpanes">
  ${join(times(2,i=>`<div class="pairpane"><label><b>${i?'B':'A'}</b><select data-pair="${i}" aria-label="Panel ${i?'B':'A'}">${join(studies.map(d=>`<option value="${d.id}" ${pair[i]===d.id?'selected':''}>${pad(d.id)} · ${d.title}</option>`))}</select></label>
  <iframe id="pane${i}" sandbox="allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox"></iframe></div>`))}
  </div>`
 $$('[data-pair]').forEach(el=>{el.onchange=()=>{const n=+el.dataset.pair;pair[n]=+el.value;loadPair(n)}})
 loadPair(0);loadPair(1)
}
function navigate(cmd,key){
 if(cmd==='guide'){guide();return}
 if(cmd==='top'){scrollTo(0,0);return}
 if(cmd==='clear'){Object.assign(query,{chapter:-1,kind:'all',q:'',saved:false});libraryY=0;showLibrary();$('#browse').scrollIntoView();return}
 if(cmd==='mirror'){pair[1]=pair[0];$('[data-pair="1"]').value=pair[1];loadPair(1);return}
 if($('#cards')){
  libraryY=scrollY
  if(cmd==='go'){
   const visible=studies.filter(d=>matches(d)).map(d=>d.id)
   openRoute=visible.includes(+key)?visible:[]
  }
  if(cmd==='compare'){pair[0]=[...session.saved][0]||23;pair[1]=[...session.saved][1]||pair[0]}
 }
 if(cmd==='route'){
  openRoute=routes[key].ids;key=openRoute[0];cmd='go'
 }
 const hash=cmd==='home'?'library':cmd==='compare'?'compare':cmd==='desk'?'desk':pad(key)
 if(location.hash!=='#'+hash)location.hash=hash
 display()
}
function display(){
 if(activeHash===location.hash)return
 if(modal.open)modal.close()
 activeHash=location.hash
 const hash=location.hash.slice(1),d=one(hash)
 if(hash==='desk'){mountStudy(deskStudy);scrollTo(0,0)}
 else if(d){mountStudy(d);scrollTo(0,0)}
 else if(hash==='compare'){compare();scrollTo(0,0)}
 else showLibrary()
}
if(document.documentElement.dataset.panel){
 const d=one(document.documentElement.dataset.panel)
 studies.splice(0,studies.length,d)
 mountStudy(d)
}else{
 if('scrollRestoration' in history)history.scrollRestoration='manual'
 addEventListener('hashchange',display)
 display()
}
