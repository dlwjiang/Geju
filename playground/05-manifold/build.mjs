// Builds one private, server-free document. Run --render to iterate on the
// UI with the last capture. The default command always refreshes local data.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import ts from 'typescript'
import { capture } from './src/history.mjs'
import { replay, nativeStores } from './src/memory.mjs'

const cwd=path.dirname(fileURLToPath(import.meta.url))
const root=path.resolve(cwd,'../..')
const here=(...parts)=>path.join(cwd,...parts)
const read=f=>fs.readFileSync(f,'utf8')
const local=here('.local')
process.umask(0o077)
fs.mkdirSync(local,{recursive:true,mode:0o700})
if(fs.lstatSync(local).isSymbolicLink())throw Error('Expected a private local directory')
function write(file,str){
  const tmp=file+'.'+randomUUID()+'.part'
  fs.writeFileSync(tmp,str,{flag:'wx',mode:0o600})
  fs.renameSync(tmp,file)
}
function runtime(){
  const modules=[]
  // The same four installed production distributions as scripts/ui.mjs.
  for(const [id,file] of Object.entries({
    react:'react/cjs/react.production.js',scheduler:'scheduler/cjs/scheduler.production.js',
    'react-dom':'react-dom/cjs/react-dom.production.js','react-dom/client':'react-dom/cjs/react-dom-client.production.js'
  }))modules.push([id,read(path.join(root,'node_modules',file))])
  for(const file of ['../../../ui/icons.tsx','../../../ui/strips.ts',...fs.readdirSync(here('src')).filter(n=>/\.tsx?$/.test(n))]){
    const src=read(here('src',file))
    const {outputText,diagnostics}=ts.transpileModule(src,{fileName:file,reportDiagnostics:true,
      compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,esModuleInterop:true}})
    if(diagnostics?.length)throw Error(file+' failed to compile')
    modules.push([file.startsWith('../')?file.slice(0,file.lastIndexOf('.')):'./'+file.slice(0,file.lastIndexOf('.')),outputText])
  }
  const defs=modules.map(([id,src])=>{
    for(const [,name] of src.matchAll(/\brequire\(["']([^"']+)["']\)/g)){
      if(!modules.some(([k])=>k===name))throw Error('Missing '+name+' for '+id)
    }
    return `table[${JSON.stringify(id)}]=function(require,module,exports){\n${src}\n}`
  })
  return `(()=>{'use strict';const table=Object.create(null),cache=Object.create(null);
${defs.join('\n')}
function load(key){if(cache[key])return cache[key].exports;const m=cache[key]={exports:{}};table[key](load,m,m.exports);return m.exports}
load('./main')})()`.replace(/<\/script/gi,'<\\/script')
}
const cache=here('.local','sample.json')
const cached=process.argv.includes('--render')
const data=cached?JSON.parse(read(cache)):capture()
if(!cached)write(cache,JSON.stringify(data))
const notes=here('.local','briefs.json')
replay(data,fs.existsSync(notes)?JSON.parse(read(notes)):{})
data.stored=nativeStores()
const css=read(path.join(root,'ui','workspace.css'))+'\n'+read(here('src','manifold.css'))
const js=runtime()
const digest=createHash('sha256').update(js).digest('base64')
const payload=JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')
const html=`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Geju · Manifold</title>
<style>${css}</style>
</head><body>
<main id="root"></main>
<script type="application/json" id="history-data">${payload}</script>
<script>${js}</script></body></html>`
write(here('index.html'),html)
console.log(`${data.spaces.length} workspaces · ${data.stats.attached} saved panes · ${data.stats.closed} former panes · ${data.stats.conversations} conversations · ${data.stats.turns} periods · ${data.stats.excerpts} excerpts · ${data.stored.length} native trees · ${data.stats.skipped} unavailable`)
console.log('Private file written to playground/05-manifold/index.html')
