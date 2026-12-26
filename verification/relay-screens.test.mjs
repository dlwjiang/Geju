import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import test from 'node:test'
import {GejuClient} from '../core/src/relay-client.ts'
import {ReplyDecoder} from '../core/src/link.ts'
import {sample} from './fake.ts'

test('Swift VT frame splices reconstruct exact bytes through the controller decoder before UTF-8 conversion',
  {skip:process.platform!=='darwin'},async t=>{
  mkdirSync('.build/swift-cache',{recursive:true})
  const dir=mkdtempSync(resolve('.build/relay-screens-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const fixture=join(dir,'capture')
  const shared=['LocalSocket.swift','Model.swift','RelayScreens.swift','StatusLine.swift']
  const build=spawnSync('swiftc',['-swift-version','5','-module-cache-path','.build/swift-cache','-parse-as-library',
    ...shared.map(name=>join('app/Shared',name)),'verification/RelayScreensFixture.swift','-o',fixture],
    {encoding:'utf8',timeout:90_000})
  assert.equal(build.status,0,build.stderr)
  const result=spawnSync(fixture,[],{encoding:'utf8',timeout:10_000})
  assert.equal(result.status,0,result.stderr)
  const wire=result.stdout.trim().split('\n').map(line=>Buffer.from(line,'base64'))
  const packets=wire.map(raw=>{
    const d=new ReplyDecoder()
    assert.equal(d.push(raw.subarray(0,17)),null)
    return d.push(raw.subarray(17))
  })
  let calls=0
  const client=new GejuClient({async call(op,data){
    assert.equal(op,'screen')
    assert.equal(data.conditional,true)
    assert.equal(data.frame,packets[calls-1]?.frame)
    assert.equal(data.cursor,packets[calls-1]?.cursor)
    return packets[calls++]
  }},'project',false)
  const read=async()=>client.readScreen({surface:'a',lines:200})
  client.update({...sample(),conditionalScreens:true})
  const bytes=Buffer.alloc(100000,97)
  assert.equal((await read()).text,bytes.toString())
  for(let i=0;i<100;i++){
    bytes[10000+i*700]=98
    assert.equal((await read()).text,bytes.toString())
  }
  assert.equal(calls,101)
  assert.equal(packets.slice(1,101).reduce((n,p)=>n+p.binary.length,0),100)
  const bytesWithHeaders=wire.slice(1,101).reduce((n,p)=>n+p.length,0)
  t.diagnostic('100 localized changes to 100,000-byte VT grids used '+bytesWithHeaders+' response bytes with headers')
  for(const middle of ['🙂\n','🙃\n','🙃\n','','','\x1b[?1049h\x1b[2J','\x1b[?1049l']){
    assert.equal((await read()).text,'界'.repeat(100)+middle+'Z'.repeat(256))
  }
  assert.equal((await read()).truncated,true)
  assert.equal((await read()).text,'')
  assert.equal(calls,packets.length)
})
