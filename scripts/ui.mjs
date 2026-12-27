// Small, static CommonJS bundle. No dev server, dynamic eval or browser-side
// Node compatibility layer. Only these audited React distributions are shipped.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { Script } from 'node:vm'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const packages = {
  react: 'react/cjs/react.production.js',
  scheduler: 'scheduler/cjs/scheduler.production.js',
  'react-dom': 'react-dom/cjs/react-dom.production.js',
  'react-dom/client': 'react-dom/cjs/react-dom-client.production.js'
}
export function compileUI() {
  const modules = {}
  for (const [key, file] of Object.entries(packages)) {
    modules[key] = fs.readFileSync(path.join(root,'node_modules',file),'utf8')
  }
  const src = path.join(root,'ui')
  for (const file of fs.readdirSync(src).filter(x => /\.tsx?$/.test(x) && !x.endsWith('.d.ts')).sort()) {
    const text = fs.readFileSync(path.join(src,file),'utf8')
    const code = ts.transpileModule(text,{
      fileName:file,reportDiagnostics:true,
      compilerOptions:{jsx:ts.JsxEmit.React, target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
        esModuleInterop:true,sourceMap:false,removeComments:false}
    })
    if (code.diagnostics?.length) throw new Error(ts.formatDiagnostics(code.diagnostics,{
      getCanonicalFileName:s=>s,getCurrentDirectory:()=>root,getNewLine:()=>'\n'
    }))
    modules['./'+file.replace(/\.tsx?$/,'')] = code.outputText
  }
  let js = "(()=>{'use strict';const modules=Object.create(null), cache=Object.create(null);\n"
  for (const [key,source] of Object.entries(modules)) {
    for (const [,name] of source.matchAll(/\brequire\(["']([^"']+)["']\)/g)) {
      if (!Object.hasOwn(modules,name)) throw new Error('Unknown UI import '+name+' in '+key)
    }
    js += 'modules['+JSON.stringify(key)+']=function(require,module,exports){\n'+source+'\n};\n'
  }
  js += "function get(name){if(cache[name])return cache[name].exports;const m=cache[name]={exports:{}};modules[name](get,m,m.exports);return m.exports}get('./desktop')})();\n"
  const html = fs.readFileSync(path.join(src,'index.html'),'utf8')
  if(!modules['./desktop']?.trim() || !html.includes('workspace.js') || !html.includes('workspace.css') ||
     !/id=["']root["']/.test(html)) throw new Error('Incomplete desktop entry point. Keeping the previous UI.')
  new Script(js,{filename:'workspace.js'}) // Parse the actual bundle without running it.
  const runtime=createHash('sha256').update(js).update('\0').update(html).digest('hex')
  return restyle({'workspace.js':js,'index.html':html,'runtime.txt':runtime})
}
// A CSS save can reuse the last checked runtime, even while iterating quickly.
export function restyle(checked, css=fs.readFileSync(path.join(root,'ui','workspace.css'),'utf8')) {
  if (!css.trim()) throw new Error('Empty workspace CSS. Keeping the last working version.')
  // Editors can truncate and rewrite a file across two filesystem events.
  // Ignore braces in strings, escapes and comments when checking for a partial save.
  let braces=0,quote='',comment=false
  for(let i=0;i<css.length;i++) {
    const c=css[i]
    if(comment) {
      if(c==='*' && css[i+1]==='/'){ comment=false;i++ }
    } else if(c==='\\')i++
    else if(quote){ if(c===quote)quote='' }
    else if(c==='/' && css[i+1]==='*'){ comment=true;i++ }
    else if(c==='"' || c==="'")quote=c
    else if(c==='{')braces++
    else if(c==='}' && --braces<0)break
  }
  if(comment || quote || braces) throw new Error('Incomplete workspace CSS. Keeping the last working version.')
  return {...checked,'workspace.css':css}
}
function stage(name,files,live) {
  const hash = createHash('sha256')
  for (const [filename, bytes] of Object.entries(files)) hash.update(filename).update('\0').update(bytes).update('\0')
  const version = hash.digest('hex').slice(0,20)
  const folder = path.join(live,name,version)
  fs.mkdirSync(path.dirname(folder),{recursive:true})
  if(fs.existsSync(folder)) {
    for(const [file,bytes] of Object.entries(files)) {
      const target=path.join(folder,file)
      if(!fs.readFileSync(target).equals(Buffer.from(bytes)))throw new Error('Modified published asset '+target)
    }
  } else {
    const temporary = fs.mkdtempSync(path.join(path.dirname(folder),'.stage-'))
    for (const [file,bytes] of Object.entries(files)) {
      const dest = path.join(temporary,file)
      fs.mkdirSync(path.dirname(dest),{recursive:true})
      if (file.startsWith('relay/vendor/') && Buffer.byteLength(bytes)>32768) {
        // Reuse immutable model files across controller edits.
        const blobs=path.join(root,'.build','blobs')
        fs.mkdirSync(blobs,{recursive:true})
        const blob=path.join(blobs,createHash('sha256').update(bytes).digest('hex'))
        if(!fs.existsSync(blob)) {
          const temp=blob+'.'+process.pid
          fs.writeFileSync(temp,bytes,{mode:0o444})
          fs.renameSync(temp,blob)
        } else if (!fs.readFileSync(blob).equals(bytes)) {
          throw new Error('Corrupted model cache '+blob)
        }
        fs.linkSync(blob,dest)
      } else fs.writeFileSync(dest,bytes)
    }
    try { fs.renameSync(temporary,folder) }
    catch(error) {
      if(!['EEXIST','ENOTEMPTY'].includes(error.code) || !fs.existsSync(folder)) throw error
      fs.rmSync(temporary,{recursive:true,force:true}) // Only the fresh, private staging directory.
    }
  }
  return folder
}

export function atomicMarker(file,content) {
  if(fs.existsSync(file) && fs.readFileSync(file,'utf8')===content)return
  const temp=file+'.'+process.pid
  fs.writeFileSync(temp,content)
  fs.renameSync(temp,file)
}

// Private build outputs retain per-folder markers for build.sh. Only the DEV
// manifest below is consumed by a live app.
export function publish(name,files,output) {
  const folder=stage(name,files,output)
  atomicMarker(path.join(output,name+'.txt'),path.basename(folder)+'\n')
  return folder
}

export function publishLive(live,builds,check) {
  const marker=path.join(live,'versions.json')
  const versions={}
  for(const name of ['ui','core']) {
    if(builds[name])versions[name]=path.basename(stage(name,builds[name],live))
    else {
      const previous=JSON.parse(fs.readFileSync(marker,'utf8'))[name]
      if(!/^[0-9a-f]{20}$/.test(previous) || !fs.existsSync(path.join(live,name,previous))) {
        throw new Error('Missing previous '+name+' bundle. Restart the watcher to rebuild both.')
      }
      versions[name]=previous
    }
  }
  check()
  atomicMarker(marker,JSON.stringify(versions)+'\n')
  return versions
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Keep npm run ui on the same checked, host-scoped path as the watcher.
  const job=spawnSync(process.execPath,['scripts/watch.mjs','--once'],{cwd:root,stdio:'inherit'})
  process.exitCode=job.status??1
}
