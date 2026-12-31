#!/usr/bin/env node
// Sync the desktop React UI, Swift pet engine and sprite sheets into the static site.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileUI } from './ui.mjs'
import { buildPetModule } from './pets-wasm.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const prodOut = path.join(root, 'website', 'prod')
const petsSrc = path.join(root, 'app', 'Resources', 'pets')
const petsOut = path.join(root, 'website', 'pets')

function writeIfChanged(filePath, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  if (fs.existsSync(filePath)) {
    const cur = fs.readFileSync(filePath)
    if (cur.equals(buf)) return false
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, buf)
  return true
}

const built = compileUI()
buildPetModule()
fs.mkdirSync(prodOut, { recursive: true })

const jsChanged = writeIfChanged(path.join(prodOut, 'workspace.js'), built['workspace.js'])
const cssChanged = writeIfChanged(path.join(prodOut, 'workspace.css'), built['workspace.css'])

let copiedPets = 0
if (fs.existsSync(petsSrc)) {
  fs.mkdirSync(petsOut, { recursive: true })
  for (const name of fs.readdirSync(petsSrc).sort()) {
    if (name.startsWith('.')) continue
    const src = path.join(petsSrc, name)
    if (!fs.statSync(src).isFile()) continue
    const changed = writeIfChanged(path.join(petsOut, name), fs.readFileSync(src))
    if (changed) copiedPets += 1
  }
}

const hash = crypto
  .createHash('sha256')
  .update(built['workspace.js'])
  .update('\0')
  .update(built['workspace.css'])
  .digest('hex')
  .slice(0, 12)

console.log(
  `website synced with prod ui/ (${hash}) · workspace.js ${Math.round(built['workspace.js'].length / 1024)}KB${jsChanged ? ' (updated)' : ''} · workspace.css ${Math.round(built['workspace.css'].length / 1024)}KB${cssChanged ? ' (updated)' : ''}${copiedPets ? ` · ${copiedPets} pet asset(s) updated` : ''}`
)
