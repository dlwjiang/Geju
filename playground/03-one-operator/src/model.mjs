// Read the local authored sources only. Bundles stay usable over file://.
import {readFileSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'
import {strict as assert} from 'node:assert'
export const locationOf=name=>fileURLToPath(new URL(name,import.meta.url))
export const read=name=>readFileSync(locationOf(name),'utf8').trim()+'\n'
export const files=readdirSync(locationOf('studies/')).filter(f=>f.endsWith('.js')).sort().map(f=>'studies/'+f)
export const source=files.map(read)
export const chaptersCSS=['notice','understand','decide','direct','motion','learn','operate']
export const kit=read('library.js')+read('kit.js')
export const trialCode=readdirSync(locationOf('.')).includes('trials.js')?read('trials.js'):''
export function load(extra={}){
 const bundle=kit+trialCode+source.join('\n')+read('desk.js')+'\n;({studies,sources,kinds,chapters,deskStudy})'
 const model=runInNewContext(bundle,extra,{filename:'studies.js'})
 model.studies.forEach((d,i)=>{
  assert.equal(d.id,i+1)
  assert.equal(files[i],'studies/'+String(d.id).padStart(2,'0')+'-'+d.slug+'.js')
  for(const field of ['q','title','kind','idea','test','risk','need','ref','task'])assert(d[field],field+' missing, '+d.id)
  assert(model.sources[d.ref]&&model.kinds[d.kind],d.id)
 })
 return model
}
if(process.argv[1]===locationOf('model.mjs')){
 for(const d of load({performance}).studies){
  const e=d.make(),state=structuredClone(e.initial),html=e.draw(state,{motion:()=>true})
  assert(html.length>80&&!/undefined|\bNaN\b/.test(html),d.slug+' fails to render')
  console.log(d.id,d.title)
 }
}
