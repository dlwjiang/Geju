import type { HostPane, Snapshot, Space } from '../protocol/types.ts'
import { type Fields,Rejected, u64 } from '../core/src/domain.ts'
import type { Boot, Packet, Transport } from '../core/src/link.ts'

export function pane(id:string,agent:HostPane['agent']='codex'):HostPane {
  return {
    id,agent,cwd:'/work/project',title:'Task '+id,status:'ready',workers:0,ports:[],incarnation:'2',revision:'3',input:'0',
    attention:'0',execution:'idle',created:1000,changedAt:1100,foreground:true,cols:100,rows:25,
    alias:'',branch:'main',questions:[],stale:false,notice:'',conversation:'thread_'+id,turn:'',unread:false,resumable:''
  }
}
export function workspace(id='project',panes=[pane('a'),pane('b','claude'),pane('c','agy'),pane('d','gemini')]):Space<HostPane> {
  return {id,panes,home:'/work/'+id,pinned:false,active:panes[0].id,cooperate:true,cooperationId:'scope-1',disclose:false,
          name:'Test '+id,tree:{key:'tabs',tabs:panes.map(p=>p.id),tab:0}}
}
export function sample():Snapshot {
  return {current:'project',active:'a',layout:'2',epoch:'sample',seq:'0',
          workspaces:[workspace(),workspace('private',[pane('private')])]}
}
export function boot():Boot {
  return {v:1,epoch:'sample',gen:'1',token:'test'.repeat(20),port:4382,relay:{enabled:false},socket:'/no-real-socket',database:':memory:'}
}

export class FakeHost implements Transport {
  state=sample()
  messages:Fields[]=[]
  calls:string[]=[]
  screen='hello'
  gap=false
  busy=false
  mutate() {this.state.seq=String(u64(this.state.seq)+1n)}
  async call(op:string,fields:Fields={}):Promise<Packet> {
    this.calls.push(op)
    if(this.busy)throw new Rejected('offline')
    switch(op) {
      case 'ready':case 'snapshot':return {...structuredClone(this.state)}
      case 'ping':return {seq:this.state.seq}
      case 'replay':return {gap:this.gap,seq:this.state.seq,events:this.state.seq===fields.after?[]:[{seq:this.state.seq}]}
      case 'screen':return {cursor:String(this.screen.length),binary:Buffer.from(this.screen),cols:100,rows:25,permit:'one'}
      case 'read':return {head:String(this.screen.length),gap:this.gap,cols:100,rows:25}
      case 'text':case 'keys':case 'ack':case 'project':case 'reply':
        this.messages.push({op,...fields});return {}
      default:throw new Rejected('unknown_rpc')
    }
  }
}
