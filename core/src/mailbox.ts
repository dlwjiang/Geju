import type { Approval, Task, HostPane } from '../../protocol/types.ts'
import { type Fields, type Workspace, clean, hash, id, isID, message, record, requireFact, wouldCycle } from './domain.ts'
import type { Ledger } from './database.ts'

type Stored = Task & {epoch:string;source:string;incarnation:string;parent:string|null;root:string;depth:number;tainted:number;created:number}
type Review = Approval & {epoch:string;policy:string;state:string}
const open = "state IN ('Pending','Claimed')"
const ttl = 15*60_000
const maxDepth = 3, rootBudget = 8
function peer(w:Workspace,key:unknown) {
  const pane = w.panes.find(p=>p.id===key)
  requireFact(w.cooperate && pane && pane.agent!=='shell' && !pane.stale && pane.foreground,'peer_unavailable')
  return pane
}
const policy = (w:Workspace)=>w.cooperationId || ''

export class Mailbox {
  readonly db:Ledger
  constructor(db:Ledger) { this.db=db }

  private epoch(w:Workspace) { return this.db.epoch+'/'+policy(w) }
  private closeTask(task:string,state:Task['state'],now:number,result='') {
    const changed=this.db.run('UPDATE tasks SET state=?, result=? WHERE id=? AND '+open,state,result,task)
    if(changed) this.db.run('UPDATE outbox SET state=?,updated=? WHERE id=?',state,now,task)
    return changed
  }
  nextDeadline():number|undefined {
    const deadline = this.db.one('SELECT min(expires) AS due FROM ('+
      'SELECT expires FROM tasks WHERE '+open+" UNION ALL SELECT expires FROM approvals WHERE state='Pending')")
    return typeof deadline?.due==='number'?deadline.due:undefined
  }
  expire(now:number):boolean {
    let count = this.db.run("UPDATE approvals SET state='Expired' WHERE state='Pending' AND expires<=?",now)
    for (const row of this.db.all<Stored>('SELECT id FROM tasks WHERE '+open+' AND expires<=?',now))
      count+=this.closeTask(row.id,'Expired',now)
    return count>0
  }
  reconcile(spaces:Workspace[],now:number) {
    this.expire(now)
    const byID = new Map(spaces.map(w=>[w.id,w]))
    const valid = (w:Workspace,key:string,inc:string)=>w.panes.some(p=>p.id===key && p.incarnation===inc && p.agent!=='shell')
    for(const t of this.db.all<Stored>('SELECT * FROM tasks WHERE '+open)) {
      const w=byID.get(t.workspace)
      if(!w?.cooperate || this.epoch(w)!==t.epoch || !valid(w,t.target,t.incarnation) ||
        (t.sender!=='owner' && !valid(w,t.sender,t.source))) this.closeTask(t.id,'Interrupted',now)
    }
    for(const a of this.db.all<Review>("SELECT * FROM approvals WHERE state='Pending'")) {
      const w=byID.get(a.workspace)
      if(!w?.cooperate || this.db.epoch!==a.epoch || policy(w)!==a.policy ||
        !w.panes.some(p=>p.id===a.target && p.incarnation===a.incarnation && p.revision===a.revision && p.agent!=='shell'))
        this.db.run("UPDATE approvals SET state='Stale' WHERE id=?",a.id)
    }
  }

  private deliver(w:Workspace,from:HostPane|null,to:HostPane,text:string,parent:unknown,nonce:string,now:number) {
    const sender = from?.id ?? 'owner', incarnation = from?.incarnation ?? ''
    const scope = this.epoch(w)
    const event = hash(scope,w.id,sender,incarnation,nonce)
    const existing = this.db.one<Stored>('SELECT * FROM tasks WHERE nonce=?',event)
    if (existing) {
      requireFact(existing.text===text && existing.target===to.id && existing.incarnation===to.incarnation &&
        (existing.parent??'')===(parent??''),'nonce_reused')
      return {ok:true,task:existing.id,state:existing.state}
    }
    const active = this.db.all<Stored>('SELECT * FROM tasks WHERE '+open+' AND workspace=?',w.id)
    const inbox = active.filter(t=>t.target===to.id)
    requireFact(active.length<96 && inbox.length<24 && inbox.reduce((n,t)=>n+Buffer.byteLength(t.text),0)+Buffer.byteLength(text)<=48*1024,'mailbox_full')
    requireFact(active.filter(t=>t.sender===sender).length<12,'sender_full')
    const rate = Number(this.db.one('SELECT count(*) AS n FROM tasks WHERE epoch=? AND sender=? AND created>?',scope,sender,now-60_000)?.n)
    requireFact(rate<24,'rate_limited')
    requireFact(!wouldCycle(active.map(t=>[t.sender,t.target]),sender,to.id),'would_cycle')
    const task = id()
    let root=String(task), depth=0, expires=now+ttl
    if (from) {
      const claims = active.filter(t=>t.state==='Claimed' && t.target===sender && t.incarnation===incarnation)
      requireFact(!claims.length || !!parent,'parent_required')
      if(parent) {
        const source = claims.find(t=>t.id===parent)
        requireFact(source,'invalid_parent')
        root = source.root
        depth = source.depth+1
        expires = source.expires
        requireFact(depth<=maxDepth,'depth_exhausted')
      }
    }
    if(root===task) this.db.run('INSERT INTO budgets VALUES(?,?,?)',root,rootBudget,expires)
    requireFact(this.db.run('UPDATE budgets SET remaining=remaining-1 WHERE id=? AND remaining>0 AND deadline>?',root,now)===1,'budget_exhausted')
    this.db.run('INSERT INTO tasks(id,workspace,epoch,sender,source,target,incarnation,root,parent,depth,tainted,text,state,created,expires,nonce) '+
      "VALUES(?,?,?,?,?,?,?,?,?,?,1,?,'Pending',?,?,?)",task,w.id,scope,sender,incarnation,to.id,to.incarnation,root,
      isID(parent)?parent:null,depth,text,now,expires,event)
    this.db.run("INSERT INTO outbox VALUES(?,'Pending',?)",task,now)
    this.db.audit(now,w.id,'mailbox.send',hash(task,to.id,to.incarnation))
    return {ok:true,task,state:'Pending'}
  }

  stage(w:Workspace,request:Fields,now:number) {
    const p = peer(w,request.target)
    requireFact(p.incarnation===request.incarnation && isID(request.nonce),'stale')
    const text = message(request.text,1200)
    const nonce = hash(this.epoch(w),w.id,request.nonce)
    const old = this.db.one<Review>('SELECT * FROM approvals WHERE nonce=?',nonce)
    if(old) { requireFact(old.target===p.id && old.text===text,'nonce_reused');return {ok:true,approval:old.id} }
    requireFact(Number(this.db.one("SELECT COUNT(*) AS n FROM approvals WHERE state='Pending' AND workspace=?",w.id)?.n)<12,'review_queue_full')
    const key = id(), expires=now+120000
    const digest = hash('delegate',this.db.epoch,w.id,policy(w),key,p.id,p.incarnation,p.revision,text,expires)
    this.db.run("INSERT INTO approvals VALUES(?,?,?,?,?,?,?,?,?,?,'Pending',?)",
      key,w.id,p.id,p.incarnation,this.db.epoch,policy(w),digest,p.revision,text,expires,nonce)
    this.db.audit(now,w.id,'delivery.staged',digest)
    return {ok:true,approval:key,info:'Review this delivery before sending.'}
  }

  resolve(w:Workspace,request:Fields,now:number) {
    const a = this.db.one<Review>('SELECT * FROM approvals WHERE workspace=? AND id=?',w.id,String(request.approval))
    requireFact(a && a.epoch===this.db.epoch && a.policy===policy(w) && a.state==='Pending' && a.expires>now &&
      a.digest===request.digest && a.revision===request.revision,'stale_approval')
    requireFact(request.choice==='allow'||request.choice==='deny','unsupported_choice')
    const allowed = request.choice==='allow'
    const p=peer(w,a.target)
    requireFact(p.incarnation===a.incarnation && p.revision===a.revision,'stale_approval')
    requireFact(this.db.run("UPDATE approvals SET state=? WHERE id=? AND digest=? AND state='Pending' AND expires>?",
      allowed?'Consumed':'Declined',a.id,a.digest,now)===1,'stale_approval')
    this.db.audit(now,w.id,allowed?'delivery.consumed':'delivery.declined',a.digest)
    if(!allowed) return {ok:true}
    return this.deliver(w,null,p,a.text,null,a.id,now)
  }

  cancel(w:Workspace,task:unknown,now:number,sender?:string) {
    const t=this.db.one<Stored>('SELECT * FROM tasks WHERE workspace=? AND id=?',w.id,String(task))
    requireFact(t && (!sender || t.sender===sender) && this.closeTask(t.id,'Cancelled',now),'not_cancellable')
    return {ok:true}
  }
  handle(w:Workspace,r:Fields,now:number):Fields {
    const from=peer(w,r.actor), args=record(r.args)
    requireFact(from.incarnation===r.incarnation,'stale')
    switch(r.method) {
      case 'peers': return {peers:w.panes.filter(p=>p.id!==from.id && p.agent!=='shell' && p.foreground && !p.stale)
        .map(p=>({surface:p.id,agent:p.agent,title:clean(p.title,80)}))}
      case 'inbox': {
        const items=this.db.all("SELECT id,sender,state,expires,tainted FROM tasks WHERE epoch=? AND target=? AND incarnation=? AND "+
          open+' ORDER BY created LIMIT 24',this.epoch(w),from.id,from.incarnation)
        const results=this.db.all("SELECT id,target,state,substr(result,1,1024) AS result,tainted FROM tasks WHERE epoch=? AND sender=? AND source=? AND "+
          "state NOT IN ('Pending','Claimed') ORDER BY created DESC LIMIT 12",this.epoch(w),from.id,from.incarnation)
        return {items,results}
      }
      case 'send': return this.deliver(w,from,peer(w,args.surface),message(args.text),args.parent,
        isID(args.nonce)?args.nonce:id(),now)
      case 'cancel': return this.cancel(w,args.task,now,from.id)
      case 'claim':
      case 'reply': {
        const t = this.db.one<Stored>('SELECT * FROM tasks WHERE workspace=? AND id=?',w.id,String(args.task))
        requireFact(t && t.target===from.id && t.incarnation===from.incarnation && t.epoch===this.epoch(w) && t.expires>now,'not_recipient')
        if(r.method==='reply') {
          requireFact(t.state==='Claimed' && this.closeTask(t.id,'Completed',now,message(args.text))===1,'not_claimed')
          return {ok:true}
        }
        requireFact(this.db.run("UPDATE tasks SET state='Claimed' WHERE id=? AND state='Pending'",t.id)===1,'already_claimed')
        this.db.run("UPDATE outbox SET state='Claimed',updated=? WHERE id=?",now,t.id)
        return {task:t.id,text:t.text,tainted:true,expires:t.expires,sender:t.sender}
      }
      default: throw new Error('unsupported_method')
    }
  }
}
