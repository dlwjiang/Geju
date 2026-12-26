const $=(s,root=document)=>root.querySelector(s)
const $$=(s,root=document)=>Array.from(root.querySelectorAll(s))
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const pad=x=>String(x).padStart(2,'0')
const clamp=(x,low,high)=>Math.max(low,Math.min(high,x))
const sum=items=>items.reduce((a,b)=>a+b,0)
const uniq=items=>Array.from(new Set(items))
const times=(n,f)=>Array.from({length:n},(_,i)=>f(i))
const join=items=>items.join('')
const clone=x=>JSON.parse(JSON.stringify(x))
const toggle=(arr,x)=>arr.includes(x)?arr.filter(y=>y!==x):[...arr,x]
function rng(seed) {
  let n=seed>>>0
  return ()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296)
}
function shuffle(arr,random=Math.random) {
  const result=[...arr]
  for(let i=result.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[result[i],result[j]]=[result[j],result[i]]}
  return result
}
const median=values=>{const a=[...values].sort((a,b)=>a-b),n=a.length;return n?(a[(n-1)>>1]+a[n>>1])/2:null}
const glyphs={
 back:'M19 12H5m6-6-6 6 6 6',next:'M5 12h14m-6-6 6 6-6 6',up:'M6 18 18 6H7m11 0v11',
 close:'M6 6l12 12M6 18 18 6',plus:'M5 12h14M12 5v14',minus:'M5 12h14',
 play:'M7 4 20 12 7 20Z',check:'M4 12l5 5L20 6',hash:'M10 4 6 20M18 4l-4 16M4 9h16M3 15h16',
 book:'M12 6Q8 3 3 5v14q5-2 9 1 4-3 9-1V5q-5-2-9 1v14',
 save:'M6 4h12v17l-6-4-6 4z',undo:'M4 10h11a5 5 0 0 1 0 10H8M10 4l-6 6 6 6',
 reset:'M4 10a8 8 0 1 1 2 8M4 4v6h6',search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6',
 gear:'M5 7h7m5 0h3M4 17h3m5 0h8M17 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M12 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 warning:'M12 3 2 20h20L12 3ZM12 9v5m0 3h.01',motion:'M2 6h5M4 12h8M2 18h5M12 5l7 7-7 7',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l4 2',
 dot:'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',list:'M9 6h12M9 12h12M9 18h12M4 6h.5M4 12h.5M4 18h.5',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',pin:'M8 4h8l-1 7 3 4H6l3-4zM12 15v6',
 pause:'M8 5v14M16 5v14', grip:'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1'
}
const icon=(key,size=16)=>`<svg aria-hidden="true" class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${key==='grip'?3:1.75}"><path d="${glyphs[key]}"/></svg>`
const btn=(a,label,v='',cls='',disabled=false,attrs='')=>`<button type="button" class="btn ${cls}" data-a="${esc(a)}" data-v="${esc(v)}" ${disabled?'disabled':''} ${attrs}>${label}</button>`
const press=(a,label,v,on,cls='')=>btn(a,label,v,cls+(on?' chosen':''),false,`aria-pressed="${!!on}"`)
const seg=(a,items,selected)=>`<div class="segments" role="group" aria-label="${esc(a)}">${join(items.map(opt=>{
 const [v,label]=Array.isArray(opt)?opt:[opt,opt]
 return press(a,esc(label),v,String(v)===String(selected))
}))}</div>`
const chip=(txt,c='')=>`<span class="chip ${c}">${txt}</span>`
const row=(...items)=>`<div class="line">${join(items)}</div>`
const stack=(...items)=>`<div class="stack">${join(items)}</div>`
const split=(left,right,cls='')=>`<div class="twocol ${cls}">${left}${right}</div>`
const panel=(body,cls='')=>`<div class="panel ${cls}">${body}</div>`
const head=(title,after='')=>`<div class="line apart"><h3>${title}</h3>${after}</div>`
const caption=txt=>`<p class="caption">${txt}</p>`
const label=txt=>`<div class="micro">${txt}</div>`
const code=txt=>`<code>${esc(txt)}</code>`
const metric=(title,n,sub='',cls='')=>`<div class="metric ${cls}">${label(title)}<b>${n}</b>${sub?caption(sub):''}</div>`
const metrics=(...items)=>`<div class="metrics">${join(items)}</div>`
const bar=(pct,cls='')=>`<div class="meter ${cls}"><i style="width:${clamp(pct,0,100)}%"></i></div>`
const rail=(x,y)=>`<div class="line apart">${x}${y}</div>`
const group=(items,cols=3)=>`<div class="tiles" style="--cols:${cols}">${join(items)}</div>`
const point=(x,y,r,fill,other='')=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${other}/>`
const box=(x,y,w,h,fill,r=4,other='')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${other}/>`
const path=(d,stroke='currentColor',width=2,attr='')=>`<path d="${d}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" fill="none" ${attr}/>`
const txt=(x,y,s,fill='currentColor',size=13,attrs='')=>`<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" ${attrs}>${esc(s)}</text>`
const svg=(w,h,body,desc='',cls='')=>`<svg viewBox="0 0 ${w} ${h}" class="plot ${cls}" ${desc?`aria-label="${esc(desc)}" role="${body.includes('data-hit=')?'group':'img'}"`:'aria-hidden="true"'}>${body}</svg>`
const hit=(a,v,name,body,on)=>`<g role="button" data-hit="${esc(a)}" data-v="${esc(v)}" tabindex="0" aria-label="${esc(name)}" aria-pressed="${!!on}">${body}</g>`
const range=(a,title,num,min,max,step=1,unit='')=>`<label class="ranger"><span>${title}</span><b>${num}${unit}</b>
<input type="range" data-a="${a}" data-unit="${esc(unit)}" min="${min}" max="${max}" step="${step}" value="${num}" aria-label="${title}"></label>`
const counter=(a,name,v,min,max,unit='')=>rail(`<b>${name}</b>`,row(btn(a,icon('minus'),v-1,'small',v<=min,`aria-label="Decrease ${name}"`),code(v+unit),btn(a,icon('plus'),v+1,'small',v>=max,`aria-label="Increase ${name}"`)))
const okay=text=>({text,tone:'ok'})
const warn=text=>({text,tone:'warn'})
const say=text=>({text,tone:'note'})
const target=(key,html,cls='')=>`<div class="drop ${cls}" data-drop="${esc(key)}">${html}</div>`
const grip=(a,key,html,cls='')=>btn(a,icon('grip')+html,key,'grip '+cls,false,`data-drag="${esc(key)}"`)
const actions=(...controls)=>`<div class="line actions">${join(controls)}</div>`
const colors=['var(--accent)','var(--good)','var(--hot)','var(--info)','var(--warn)','var(--muted)']
const navbtn=(cmd,text,cl='',extra='')=>`<button type="button" class="btn ${cl}" data-nav="${cmd}" ${extra}>${text}</button>`
