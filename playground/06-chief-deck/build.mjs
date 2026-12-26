// Builds one private, server-free high-fidelity Chief Command Deck prototype
// by combining Geju's real 05-manifold views & local snapshot with the Pinned
// Global Chief CLI split layout.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import ts from 'typescript'
import { capture } from '../05-manifold/src/history.mjs'
import { replay, nativeStores } from '../05-manifold/src/memory.mjs'

const cwd = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(cwd, '../..')
const mdir = path.resolve(cwd, '../05-manifold')
const here = (...parts) => path.join(cwd, ...parts)
const read = f => fs.readFileSync(f, 'utf8')

process.umask(0o077)
function write(file, str) {
  const tmp = file + '.' + randomUUID() + '.part'
  fs.writeFileSync(tmp, str, { flag: 'wx', mode: 0o600 })
  fs.renameSync(tmp, file)
}

function moduleId(absPath) {
  return path.relative(root, absPath).replace(/\.(tsx?|mjs|js)$/, '').replaceAll(path.sep, '/')
}

function runtime() {
  const modules = new Map()
  for (const [id, file] of Object.entries({
    react: 'react/cjs/react.production.js',
    scheduler: 'scheduler/cjs/scheduler.production.js',
    'react-dom': 'react-dom/cjs/react-dom.production.js',
    'react-dom/client': 'react-dom/cjs/react-dom-client.production.js'
  })) {
    modules.set(id, { abs: null, src: read(path.join(root, 'node_modules', file)) })
  }

  const tsFiles = [
    path.join(root, 'ui/icons.tsx'),
    path.join(root, 'ui/strips.ts'),
    ...['model.ts', 'briefing.tsx', 'scale.tsx', 'memory.tsx', 'inspector.tsx', 'chrome.tsx']
      .map(f => path.join(mdir, 'src', f)),
    ...fs.readdirSync(here('src')).filter(n => /\.tsx?$/.test(n)).map(f => here('src', f))
  ]

  for (const abs of tsFiles) {
    const src = read(abs)
    const { outputText, diagnostics } = ts.transpileModule(src, {
      fileName: abs,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true
      }
    })
    if (diagnostics?.length) throw Error(`${abs} failed to compile`)
    modules.set(moduleId(abs), { abs, src: outputText })
  }

  const defs = []
  for (const [id, { abs, src }] of modules.entries()) {
    const rewritten = abs
      ? src.replace(/\brequire\((["'])([^"']+)\1\)/g, (full, q, req) => {
          if (!req.startsWith('.')) {
            if (!modules.has(req)) throw Error(`Missing package ${req} for ${id}`)
            return full
          }
          const resolved = moduleId(path.resolve(path.dirname(abs), req))
          if (!modules.has(resolved)) throw Error(`Missing module ${req} -> ${resolved} for ${id}`)
          return `require(${JSON.stringify(resolved)})`
        })
      : src
    defs.push(`table[${JSON.stringify(id)}]=function(require,module,exports){\n${rewritten}\n}`)
  }

  const entry = moduleId(here('src/main.tsx'))
  return `(()=>{'use strict';const table=Object.create(null),cache=Object.create(null);
${defs.join('\n')}
function load(key){if(cache[key])return cache[key].exports;const m=cache[key]={exports:{}};table[key](load,m,m.exports);return m.exports}
load(${JSON.stringify(entry)})})()`.replace(/<\/script/gi, '<\\/script')
}

const cacheFile = path.join(mdir, '.local', 'sample.json')
const notesFile = path.join(mdir, '.local', 'briefs.json')
const refresh = process.argv.includes('--refresh')
const data = !refresh && fs.existsSync(cacheFile) ? JSON.parse(read(cacheFile)) : capture()
replay(data, fs.existsSync(notesFile) ? JSON.parse(read(notesFile)) : {})
try { data.stored = nativeStores() } catch { data.stored = [] }

const css = [
  read(path.join(root, 'ui/workspace.css')),
  read(path.join(mdir, 'src/manifold.css')),
  read(here('src/deck.css'))
].join('\n')

const js = runtime()
const digest = createHash('sha256').update(js).digest('base64')
const payload = JSON.stringify(data)
  .replaceAll('<', '\\u003c')
  .replaceAll('>', '\\u003e')
  .replaceAll('&', '\\u0026')

const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Geju · Chief Command Deck</title>
<style>${css}</style>
</head><body>
<main id="root"></main>
<script type="application/json" id="history-data">${payload}</script>
<script>${js}</script></body></html>`

write(here('index.html'), html)
console.log(`Chief Command Deck built -> playground/06-chief-deck/index.html (${data.spaces.length} workspaces · ${data.stats.attached} panes · ${data.stats.turns} periods · ${data.stats.excerpts} excerpts)`)
