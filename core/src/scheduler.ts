import { Rejected } from './domain.ts'

type Work = { cost:number; run:()=>Promise<void> }
type Lane = { credit:number; items:Work[] }

// Deficit round robin by caller. Even a long task message cannot prevent
// small status requests from another agent making progress.
export class Scheduler {
  private lanes = new Map<string,Lane>()
  private order:string[]=[]
  private active=false
  private size=0
  enqueue<T>(key:string,bytes:number,task:()=>Promise<T>):Promise<T> {
    return new Promise<T>((resolve,reject)=>{
      const lane=this.lanes.get(key)??{credit:0,items:[]}
      if (this.size>=64 || lane.items.length>=8 || bytes>32768) { reject(new Rejected('busy'));return }
      if(!this.lanes.has(key)) {this.order.push(key);this.lanes.set(key,lane)}
      this.size++
      lane.items.push({cost:Math.max(bytes,512),run:async()=>{
        try {resolve(await task())} catch(e){reject(e)}
      }})
      if(!this.active) { this.active=true;setImmediate(()=>void this.run()) }
    })
  }
  private async run() {
    while(this.order.length) {
      const key=this.order.shift()!, lane=this.lanes.get(key)!
      lane.credit+=2048
      let count=0
      while(lane.items.length && lane.credit>=lane.items[0].cost && count<4) {
        const work=lane.items.shift()!
        lane.credit-=work.cost
        count++;this.size--
        await work.run()
      }
      if(lane.items.length)this.order.push(key)
      else this.lanes.delete(key)
      if(count && this.order.length)await new Promise<void>(resolve=>setImmediate(resolve))
    }
    this.active=false
  }
}
