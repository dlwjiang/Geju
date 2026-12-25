// Small, static CommonJS bundle. No dev server, dynamic eval or browser-side
// Node compatibility layer. Only these audited React distributions are shipped.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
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
  const css = fs.readFileSync(path.join(src,'workspace.css'),'utf8')
  const runtime=createHash('sha256').update(js).update('\0').update(html).digest('hex')
  return {'workspace.js':js,'index.html':html,'workspace.css':css,'runtime.txt':runtime}
}
// A CSS save can reuse the last checked runtime, even while iterating quickly.
export function restyle(checked, css=fs.readFileSync(path.join(root,'ui','workspace.css'),'utf8')) {
  if (!css.trim()) throw new Error('Empty workspace CSS. Keeping the last working version.')
  return {...checked,'workspace.css':css}
}
export function publish(name, files, live=path.join(root,'.build','live')) {
  const hash = createHash('sha256')
  for (const [filename, bytes] of Object.entries(files)) hash.update(filename).update('\0').update(bytes).update('\0')
  const version = hash.digest('hex').slice(0,20)
  const folder = path.join(live,name,version)
  fs.mkdirSync(path.dirname(folder),{recursive:true})
  if (!fs.existsSync(folder)) {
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
  const marker = path.join(live,name+'.txt')
  fs.writeFileSync(marker+'.'+process.pid,version+'\n')
  fs.renameSync(marker+'.'+process.pid,marker)
  return folder
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(publish('ui',compileUI()))
