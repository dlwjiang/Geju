import type { Approval, Board, Chat, Snapshot, Task, Ticket, TicketStatus } from '../../protocol/types.ts'
import { Ledger } from './database.ts'
import { Mailbox } from './mailbox.ts'
import {
  type Fields, type Workspace, clean, facts, hash, id, isID, message, requireFact, statuses, summary, u64
} from './domain.ts'

const ticketQuery = 'SELECT id,workspace,surface,incarnation,agent,coalesce(title_override,title) AS title,'+
 'coalesce(status_override,fact) AS status, CAST(revision AS TEXT) AS revision,'+
 'title_override IS NOT NULL OR status_override IS NOT NULL AS pinned,summary,note AS message,updated FROM tickets'
const activeTasks = "state IN ('Pending','Claimed')"

type Existing = { id:string;binding:string;live:number;title:string;fact:string;note:string;session:string|null;surface:string;incarnation:string }

export class Store {
  readonly db:Ledger
  readonly box:Mailbox
  private state?:Snapshot
  private time:()=>number
  private cleanupAt=0
  constructor(file:string,epoch:string,generation:string,clock=Date.now) {
    this.db = new Ledger(file,epoch,generation)
    this.box = new Mailbox(this.db)
    this.time = clock
  }
  close() { this.db.close() }

  // All facts for one consistent cut commit together. Same-conversation resume
  // can rebind an interrupted ticket, but cannot steal a concurrently live one.
  fold(next:Snapshot) {
    requireFact(next.epoch===this.db.epoch && (!this.state || u64(next.seq)>=u64(this.state.seq)),'stale')
    const now = this.time()
    this.db.transaction(()=>{
      const bindings = new Set<string>()
      for (const w of next.workspaces) for (const p of w.panes) if(p.agent!=='shell')
        bindings.add(hash(next.epoch,w.id,p.id,p.incarnation))
      for(const item of this.db.all<Existing>('SELECT id,binding FROM tickets WHERE live=1')) {
        if(!bindings.has(item.binding)) this.db.run("UPDATE tickets SET live=0,fact='Interrupted',revision=revision+1,updated=? WHERE id=?",now,item.id)
      }
      for(const w of next.workspaces) for (const pane of w.panes) {
        if(pane.agent==='shell') continue
        const binding = hash(next.epoch,w.id,pane.id,pane.incarnation)
        const session = pane.conversation ? hash(w.id,pane.agent,pane.conversation) : null
        const fact = facts(pane)
        let prior = this.db.one<Existing>('SELECT * FROM tickets WHERE binding=?',binding)
        if(session && !prior?.session) {
          // Some CLIs report the conversation after the shell launch. Adopt
          // an older inactive ticket only if the provisional card has never
          // been edited or enriched. Never merge two concurrent sessions.
          const restored = this.db.one<Existing>('SELECT * FROM tickets WHERE session=? AND live=0 ORDER BY updated DESC LIMIT 1',session)
          if(restored && (!prior || this.db.run(
            "DELETE FROM tickets WHERE id=? AND session IS NULL AND title_override IS NULL AND status_override IS NULL AND summary='' AND enriched=0",prior.id
          )===1)) prior=restored
        }
        if(!prior) {
          this.db.run('INSERT INTO tickets(id,workspace,surface,incarnation,binding,session,agent,title,note,fact,updated,live) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)',
            id(),w.id,pane.id,pane.incarnation,binding,session,pane.agent,fact.title,fact.note,fact.status,now)
        } else if(!prior.live || prior.binding!==binding || prior.session!==session || prior.title!==fact.title || prior.note!==fact.note || prior.fact!==fact.status) {
          this.db.run('UPDATE tickets SET binding=?,surface=?,incarnation=?,session=?,title=?,note=?,fact=?,live=1,revision=revision+1,updated=? WHERE id=?',
            binding,pane.id,pane.incarnation,session,fact.title,fact.note,fact.status,now,prior.id)
        }
      }
      this.box.reconcile(next.workspaces,now)
      if(now>=this.cleanupAt) { this.prune(now); this.cleanupAt=now+60_000 }
    })
    this.state = next
  }
  private prune(now:number) {
    const old=now-7*24*3600000
    this.db.run("DELETE FROM approvals WHERE expires<? AND state!='Pending'",old)
    this.db.run('DELETE FROM tasks WHERE expires<? AND NOT ('+activeTasks+')',old)
    this.db.run('DELETE FROM budgets WHERE deadline<?',old)
    this.db.run('DELETE FROM outbox WHERE updated<? AND id NOT IN (SELECT id FROM tasks)',old)
    this.db.run('DELETE FROM receipts WHERE updated<?',old)
    this.db.run('DELETE FROM audit WHERE rowid <= (SELECT max(rowid)-16384 FROM audit)')
  }
  expire():boolean { return this.db.transaction(()=>this.box.expire(this.time())) }
  private say(w:Workspace,role:Chat['role'],text:string,now:number) {
    this.db.run('INSERT INTO chat VALUES(?,?,?,?,?)',id(),w.id,role,text,now)
    this.db.run('DELETE FROM chat WHERE workspace=? AND rowid NOT IN (SELECT rowid FROM chat WHERE workspace=? ORDER BY rowid DESC LIMIT 64)',w.id,w.id)
  }
  project(scope?:string,relayRunning=false):Board {
    const db=this.db
    const allowed = new Set((this.state?.workspaces??[]).map(w=>w.id))
    const spaces = scope ? (allowed.has(scope)?[scope]:[]) : [...allowed]
    if(!spaces.length) return {tickets:[],chat:[],tasks:[],approvals:[],relayRunning}
    const filter=' WHERE workspace IN ('+spaces.map(()=>'?').join(',')+')'
    const tickets=db.all<Ticket>(ticketQuery+filter+" ORDER BY live DESC, (coalesce(status_override,fact) IN ('Done','Interrupted')),updated DESC LIMIT 128",...spaces)
      .map(t=>({...t,pinned:!!t.pinned,summary:clean(t.summary,300)}))
    const approvals=db.all<Approval>('SELECT id,workspace,target,incarnation,digest,revision,text,expires FROM approvals'+filter+
      " AND state='Pending' ORDER BY expires LIMIT 24",...spaces)
    const tasks=db.all<Task>('SELECT id,workspace,target,sender,substr(text,1,500) AS text,state,substr(result,1,500) AS result,expires FROM tasks'+filter+
      ' ORDER BY ('+activeTasks+') DESC,created DESC LIMIT 40',...spaces)
    const chat = db.all<Chat>('SELECT id,workspace,role,text FROM chat'+filter+' ORDER BY rowid DESC LIMIT 32',...spaces).reverse()
    const board = {tickets,approvals,tasks,chat,relayRunning}
    // Reserve framing overhead even for multibyte and escaped content.
    while(Buffer.byteLength(JSON.stringify(board))>218*1024) {
      if (chat.length>2) chat.shift()
      else if (tasks.length>2) tasks.pop()
      else if (tickets.length>2) tickets.pop()
      else break
    }
    return board
  }

  handle(request:Fields):Fields {
    const state=this.state
    const workspace=state?.workspaces.find(w=>w.id===request.workspace)
    requireFact(state && workspace,'unknown_workspace')
    if(request.cut!==undefined) requireFact(u64(request.cut)<=u64(state.seq),'resync_required')
    const now=this.time()
    try {
      return this.db.transaction(()=>{
        this.box.expire(now)
        const type=request.type
        if(type==='agent') return this.box.handle(workspace,request,now)
        if(type==='audit') {
          requireFact(workspace.disclose && request.event==='provider.request' && typeof request.digest==='string' &&
            /^[0-9a-f]{64}$/.test(request.digest),'local_only')
          this.db.audit(now,workspace.id,request.event,request.digest)
          return {ok:true}
        }
        if(type==='provider') return this.enrich(workspace,request,now)
        requireFact(type==='desktop'||type==='phone','unsupported')
        if(type==='phone') requireFact(['askChief','resolve','moveTicket','resetTicket','delegate'].includes(String(request.action)),'not_allowed')
        const execute=()=>this.execute(workspace,request,now)
        if(['askChief','createTicket'].includes(String(request.action))) {
          requireFact(isID(request.nonce),'missing_nonce')
          const key=hash(workspace.id,request.type,request.nonce)
          return this.db.once(key,[request.action,request.text],execute,now)
        }
        return execute()
      })
    } catch(error) {
      this.db.transaction(()=>this.db.audit(now,workspace.id,'request.denied',hash(request.type,request.action,request.method)))
      throw error
    }
  }
  private enrich(w:Workspace,r:Fields,now:number) {
    requireFact(w.disclose,'local_only')
    const text=message(r.text,16384)
    if(r.enrich===true) {
      const updated=this.db.run('UPDATE tickets SET summary=?,enriched=revision WHERE id=? AND workspace=? AND '+
        'CAST(revision AS TEXT)=? AND enriched<revision AND title_override IS NULL AND status_override IS NULL',
        clean(text,500),String(r.ticket),w.id,String(r.revision))
      requireFact(updated===1,'stale')
    } else {
      this.say(w,'you',clean(r.question,1200),now)
      this.say(w,'provider',text.slice(0,4096),now)
    }
    this.db.audit(now,w.id,'provider.result',hash(r.ticket,r.revision,text))
    return {ok:true}
  }
  private execute(w:Workspace,r:Fields,now:number):Fields {
    switch(r.action) {
      case 'clearChat': this.db.run('DELETE FROM chat WHERE workspace=?',w.id);return {ok:true}
      case 'askChief': {
        const q=message(r.text,4096)
        const pending=Number(this.db.one('SELECT COUNT(*) AS n FROM tasks WHERE workspace=? AND '+activeTasks,w.id)?.n)
        const reviews=Number(this.db.one("SELECT COUNT(*) AS n FROM approvals WHERE workspace=? AND state='Pending'",w.id)?.n)
        const answer=summary(w,q,pending,reviews)
        this.say(w,'you',q,now)
        this.say(w,'chief',answer,now)
        return {ok:true}
      }
      case 'createTicket': {
        const key=id(),title=clean(message(r.text,600),140)
        this.db.run("INSERT INTO tickets(id,workspace,surface,incarnation,agent,title,note,fact,updated,live) VALUES(?,?,'','0','shell',?,'','Todo',?,0)",key,w.id,title,now)
        return {ok:true,ticket:key}
      }
      case 'moveTicket':
      case 'resetTicket':
      case 'ticketName': {
        const values=[now,String(r.ticket),w.id,String(r.revision)] as const
        const where='revision=revision+1,updated=? WHERE id=? AND workspace=? AND CAST(revision AS TEXT)=?'
        let changed=0
        if(r.action==='moveTicket') {
          requireFact(statuses.includes(r.status as TicketStatus),'invalid_status')
          changed=this.db.run('UPDATE tickets SET status_override=?, '+where,String(r.status),...values)
        } else if (r.action==='ticketName') {
          changed=this.db.run('UPDATE tickets SET title_override=?, '+where,clean(message(r.text,600),140),...values)
        } else changed=this.db.run('UPDATE tickets SET title_override=NULL,status_override=NULL, '+where,...values)
        requireFact(changed===1,'stale')
        this.db.audit(now,w.id,'ticket.'+String(r.action),hash(r.ticket,r.status))
        return {ok:true}
      }
      case 'delegate':return this.box.stage(w,r,now)
      case 'resolve':return this.box.resolve(w,r,now)
      case 'cancelTask':return this.box.cancel(w,r.task,now)
      default:throw new Error('unsupported_command')
    }
  }
}
