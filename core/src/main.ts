import { bootstrapped, frameLimit, HostLink } from './link.ts'
import { Controller } from './controller.ts'
import { record,requireFact } from './domain.ts'

process.umask(0o077)
let controller:Controller|undefined
let quitting=false
let timer:NodeJS.Timeout|undefined

async function quit(code:number) {
  if(quitting)return
  quitting=true
  clearInterval(timer)
  setTimeout(()=>process.exit(code),700).unref()
  try {await controller?.stop()} finally {process.exit(code)}
}
const fail=()=>{void quit(1)}
process.once('SIGTERM',()=>void quit(0))
process.once('SIGINT',()=>void quit(0))
process.once('uncaughtException',fail)
process.once('unhandledRejection',fail)

async function read() {
  let held=Buffer.alloc(0)
  for await(const value of process.stdin) {
    const data=Buffer.concat([held,value])
    let offset=0
    while(offset<data.length) {
      const stop=data.indexOf(10,offset)
      if(stop===-1)break
      requireFact(stop-offset<=frameLimit,'oversized_frame')
      const message=record(JSON.parse(data.toString('utf8',offset,stop)))
      offset=stop+1
      if (!controller) {
        const boot=bootstrapped(message)
        process.env.GEJU_RELAY_SCOPE=boot.port===4382?'dev':'stable'
        controller=new Controller(boot,new HostLink(boot),fail)
        await controller.start()
        timer=setInterval(()=>void controller?.pulse().catch(fail),2200)
        timer.unref()
      } else {
        void controller.receive(message).catch(fail)
      }
    }
    held=Buffer.from(data.subarray(offset))
    requireFact(held.length<=frameLimit,'oversized_frame')
  }
  // EOF is the native host's death signal, including an abnormal app exit.
  await quit(0)
}
void read().catch(fail)
