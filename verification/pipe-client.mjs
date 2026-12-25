// Only the macOS integration test uses this adapter. It exercises the packaged
// controller and SQLite with two inherited pipes and no listening socket.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
const load=name=>import(pathToFileURL(resolve('core/src',name+'.ts')).href)
const { Controller }=await load('controller')
const { bootstrapped }=await load('link')
const lines=createInterface({input:process.stdin})
const pending=new Map()
let controller
let n=0
const fail=()=>process.exit(2)
lines.on('line',line=>{
  const body=JSON.parse(line)
  if (body.type==='testReply') {
    const task=pending.get(body.requestID)
    if(task) {
      pending.delete(body.requestID)
      if(body.error)task.reject(Error(body.error));else task.resolve(body.result)
    }
  } else if(!controller) {
    const boot=bootstrapped(body)
    if(boot.relay.enabled || !boot.database.includes('native-smoke-'))fail()
    const link={call(op,data={}) {
      const requestID=String(++n)
      return new Promise((resolve,reject)=>{
        pending.set(requestID,{resolve,reject})
        process.stdout.write(JSON.stringify({...data,v:1,op,requestID,role:'core',token:boot.token,epoch:boot.epoch,gen:boot.gen})+'\n')
      })
    }}
    controller=new Controller(boot,link,fail)
    void controller.start().catch(fail)
  } else void controller.receive(body).catch(fail)
})
let stopping=false
async function end() {
  if(stopping)return
  stopping=true
  await controller?.stop()
  process.exit(0)
}
process.on('SIGTERM',end)
lines.on('close',end)
process.on('uncaughtException',fail)
process.on('unhandledRejection',fail)
setInterval(()=>void controller?.pulse().catch(fail),2200).unref()
