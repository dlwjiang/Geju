import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const native=['app/Sources','app/Shared','app/CLI','app/Resources','app/Upstream','app/ProcessInfo.h',
  'scripts/Icon.swift','scripts/build.sh','scripts/native.sh','scripts/ghostty.sha256','scripts/revision.mjs']

// Use file contents and names, including hidden zsh resources. An editor can
// replace a file or a branch switch can restore an older modification time.
export function fingerprint(root,inputs) {
  const hash=createHash('sha256')
  function add(relative) {
    const file=path.join(root,relative)
    const stat=fs.lstatSync(file)
    if (stat.isDirectory()) {
      for(const name of fs.readdirSync(file).sort()) {
        if(name!=='.DS_Store') add(path.join(relative,name))
      }
    } else if (stat.isFile()) {
      hash.update(JSON.stringify([relative,stat.size])).update(fs.readFileSync(file))
    } else throw new Error('Unsupported build input '+relative)
  }
  for(const item of inputs)add(item)
  return hash.digest('hex')
}
export const nativeRevision=root=>fingerprint(root,native)

export function installedHost(root,_keepHost=false) {
  const app=path.join(root,'dist','geju DEV.app','Contents')
  const plist=path.join(app,'Info.plist')
  function value(key) {
    try { return execFileSync('plutil',['-extract',key,'raw',plist],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim() }
    catch { return '' }
  }
  const revision=value('GejuNativeRevision')
  if(!/^[a-f0-9]{64}$/.test(revision) || value('CFBundleIdentifier')!=='io.geju.dev' ||
     value('GejuDevelopmentPath')!==root || value('GejuNode')!==process.execPath ||
     !fs.existsSync(path.join(app,'MacOS/geju'))) {
    throw new Error('A matching, revision-aware DEV build is required. When safe, quit DEV and run npm run dev.')
  }
  const signature=fs.readFileSync(plist)
  const state=()=>{
    if (!fs.readFileSync(plist).equals(signature))
      return {hostChanged:true,nativeDirty:true,protocolDirty:true}
    const nativeDirty=nativeRevision(root)!==revision
    const protocolDirty=nativeDirty &&
      fingerprint(root,['protocol/types.ts'])!==fingerprint(path.join(app,'Resources'),['protocol/types.ts'])
    return {hostChanged:false,nativeDirty,protocolDirty}
  }
  const check=(mode='full')=>{
    const current=state()
    if (current.hostChanged)
      throw new Error('The installed DEV host changed. Stop this watcher and rerun npm run dev.')
    if (mode!=='style' && current.nativeDirty && current.protocolDirty)
      throw new Error('Native and protocol sources changed. JS/Core publishing paused (CSS still hot-reloads). Quit DEV when safe and rerun npm run dev.')
    return current
  }
  return {check,state,revision,live:path.join(root,'.build/live',revision)}
}

if(process.argv[1]===fileURLToPath(import.meta.url))console.log(nativeRevision(process.cwd()))
