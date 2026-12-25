// Render the actual packaged PWA without network access or a preview server.
// All state is synthetic. The host's real projection supplies the schema.
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs'
import { sample } from './fake.ts'
import { projectRelay } from '../core/src/relay-client.ts'
import { Store } from '../core/src/store.ts'

const snapshot=sample()
const w=snapshot.workspaces[0]
for(const pane of w.panes) pane.created = pane.changedAt = Date.now() - 14_000
w.name='geju'
w.home='/work/geju'
Object.assign(w.panes[0],{title:'Check release notes',status:'approve',questions:['Read package.json'],unread:true,attention:'2'})
Object.assign(w.panes[1],{title:'Review layouts',status:'running',execution:'running'})
w.panes[2].title='Audit data retention'
w.panes[3].title='Check the build'
const state={...projectRelay(w),gejuControl:true,gejuPush:false,bridgeVersion:'v50',badgeCount:1}
const store=new Store(':memory:',snapshot.epoch,'1')
store.fold(snapshot)
store.handle({type:'desktop',action:'askChief',workspace:w.id,text:'What needs me?',nonce:'x'})
const board=store.project(w.id,true)
store.close()
const reviews=[{title:'Read',target:'a',arguments:'{"file_path":"package.json"}',digest:'0',review:'r1',revision:'2',incarnation:'2'}]
const resources=process.argv[2] || 'dist/geju DEV.app/Contents/Resources'
const load=(file)=>readFileSync(resources+'/relay/public/'+file,'utf8')
const html=load('index.html').replace(/<link\b[^>]+>/g,'').replace(/<img\b[^>]+>/g,'')
  .replace('<head>',"<head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'\"><script>window.onerror=m=>{window.failure=String(m)};window.onunhandledrejection=e=>window.failure=String(e.reason)</script>")
  .replace('</head>',()=>'<style>'+load('styles.css')+'</style></head>')
const script=load('app.js').replace('void bootstrap();',()=>[
  // The hidden smoke window has no display clock. Give the real DOM
  // commit callback a deterministic frame in this fixture only.
  'window.requestAnimationFrame=fn=>setTimeout(()=>fn(performance.now()),8);',
  'window.cancelAnimationFrame=id=>clearTimeout(id);',
  'connectStream=()=>{};',
  'window.demoReady=()=>isControlReady();',
  'window.demoNextScreen=()=>renderScreen({workspaceRef:"project",surfaceRef:"a",rev:2,text:"waiting"});',
  'apiFetch=async (url)=>url==="/api/geju"?'+JSON.stringify({board,reviews,control:true})+':{ok:true};',
  'renderSnapshot('+JSON.stringify(state)+');',
  'window.demoScreen=()=>{openSurface("project","a");renderScreen({workspaceRef:"project",surfaceRef:"a",rev:1,text:"› Review package.json\\n\\n• Ready for review",permit:"one"});};',
  'window.demoLock=()=>showAuthPrompt("Session expired");',
  'window.loaded=true;'
].join('\n'))
mkdirSync('.build/check',{recursive:true})
writeFileSync('.build/check/phone.html',html.replace(/<script type="module" src="\/app\.js[^"]*"><\/script>/,
  ()=>'<script type="module">'+script.replace(/<\/script/gi,'<\\/script')+'</script>'))
