// The original cmuxRelay v50 checksums, plus its runtime and tokenizer.
// All model loading stays inside the local bundle. No runtime downloads.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
export const assets = {
  'termprism_v6_tiny_int8.onnx':'c7bf885066e962760ee19c72372141dba6b62744e138d1af2e13cf1f2f0a2c2e',
  'ort.wasm.min.mjs':'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234',
  'ort-wasm-simd-threaded.mjs':'30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3',
  'ort-wasm-simd-threaded.wasm':'4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  'tokenizer.json':'294ca5fcf2e88abd3c63e3c11c4b84afa4cd4fcf5290bb2e31bdfae1b24b261f',
  'termprism_runtime.mjs':'a81acc4fad704ac938545dc174094b925a8aa9e93160f195f24457c0884e027d'
}
export function verify(){
  for(const [name,want] of Object.entries(assets)){
    const bytes=readFileSync(new URL('../vendor/termprism/'+name,import.meta.url))
    if (createHash('sha256').update(bytes).digest('hex')!==want) throw new Error('Unverified TermPrism asset '+name)
  }
}
if (process.argv[1]===fileURLToPath(import.meta.url))verify()
