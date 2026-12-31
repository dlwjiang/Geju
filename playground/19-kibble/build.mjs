import { readFileSync, writeFileSync } from 'node:fs'
import { petSourceHash } from '../../scripts/pets-wasm.mjs'

// The offline page uses the same Swift cursor artwork and pet engine as Geju.
// Replace only the engine block so the page's controls and backdrop stay editable.
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const bundle = read('../../website/prod/pets.wasm.js')
const assets = JSON.parse(bundle.slice(bundle.indexOf('{')))
if (assets.sourceHash !== petSourceHash()) throw Error('Rebuild with node scripts/pets-wasm.mjs first')
assets.sheets = assets.files.map(file => {
  const url = new URL('../../website/pets/' + file.split('?')[0], import.meta.url)
  return 'data:image/png;base64,' + readFileSync(url).toString('base64')
})
const adapter = read('../../website/pets.js')
const start = adapter.indexOf('function drawingTarget(')
const end = adapter.indexOf('function leaves(', start)
if (start < 0 || end < start) throw Error('Missing canvas adapter')
const embedded = adapter.slice(start,end).trimEnd() + '\nwindow.gejuPetAssets = ' + JSON.stringify(assets)
const page = read('index.html')
const marker = /<script id="engine">[\s\S]*?<\/script>/
if (!marker.test(page)) throw Error('Missing engine block')
const next = page.replace(marker, () => '<script id="engine">\n' + embedded + '\n</script>')
if (next !== page) writeFileSync(new URL('index.html', import.meta.url), next)
console.log('Kibble playground ·', assets.sourceHash.slice(0,12), '·', assets.sheets.length, 'pet sheets')

