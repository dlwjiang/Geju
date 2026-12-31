import type { Approval, Task, HostPane } from '../../protocol/types.ts'
import { type Fields, type Workspace, clean, hash, id, isID, memoryKey, message, record, requireFact, wouldCycle } from './domain.ts'
import type { Ledger } from './database.ts'
import type { ChiefMem } from './memory.ts'

type Stored = Task & {epoch:string;source:string;incarnation:string;parent:string|null;root:string;depth:number;tainted:number;created:number}
type Review = Approval & {epoch:string;policy:string;state:string}
const open = "state IN ('Pending','Claimed')"
const ttl = 15*60_000
const maxDepth = 3, rootBudget = 8, pageSize = 12
function peer(w:Workspace,key:unknown) {
  const pane = w.panes.find(p=>p.id===key)
  requireFact(w.cooperate && pane && pane.agent!=='shell' && !pane.stale && pane.foreground,'peer_unavailable')
  return pane
}
const policy = (w:Workspace)=>w.cooperationId || ''

export class Mailbox {
  readonly db:Ledger
  readonly mem:ChiefMem
  constructor(db:Ledger,mem:ChiefMem) { this.db=db; this.mem=mem }

  private epoch(w:Workspace) { return this.db.epoch+'/'+policy(w) }
  // A pane can be waiting off screen or beyond the board's 40-row page.
  // Send only routing metadata to the desktop, never task text or results.
  pendingByPane(spaces:Workspace[],now:number) {
    const grants=new Map(spaces.filter(w=>w.cooperate && w.cooperationId).map(w=>[w.id,w]))
    if(!grants.size)return []
    const groups=new Map<string,{workspace:string;policy:string;target:string;incarnation:string;
      ids:string[];sender:string;expires:number}>()
    for(const row of this.db.all<Stored>('SELECT id,workspace,epoch,sender,target,incarnation,expires FROM tasks '+
      "WHERE state='Pending' AND expires>? ORDER BY rowid",now)){
      const w=grants.get(row.workspace)
      if(!w || row.epoch!==this.epoch(w) ||
         !w.panes.some(p=>p.id===row.target && p.incarnation===row.incarnation && p.agent!=='shell'))continue
      const group=groups.get(row.target)
      if(group){
        group.ids.push(row.id)
        group.expires=Math.min(group.expires,row.expires)
        if(group.sender!==row.sender)group.sender=''
      }else groups.set(row.target,{workspace:w.id,policy:policy(w),target:row.target,incarnation:row.incarnation,
        ids:[row.id],sender:row.sender,expires:row.expires})
    }
    return [...groups.values()]
  }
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
    const rate = Number(this.db.one('SELECT count(*) AS n FROM tasks WHERE workspace=? AND epoch=? AND sender=? AND created>?',
      w.id,scope,sender,now-60_000)?.n)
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
    if(old) {
      requireFact(old.target===p.id && old.incarnation===p.incarnation && old.text===text,'nonce_reused')
      return {ok:true,approval:old.id}
    }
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
    const sent = this.deliver(w,null,p,a.text,null,a.id,now)
    this.mem.append({
      workspace:memoryKey(w), kind:'task', origin:'human', tainted:false,
      text:`Delegated to ${clean(p.alias||p.agent,48)}: ${clean(a.text,200)}`,
      surfaces:[p.id], agents:[p.agent], dedupeKey:'task.delegated:'+a.id, now
    })
    return sent
  }

  cancel(w:Workspace,task:unknown,now:number,sender?:HostPane) {
    requireFact(isID(task),'not_cancellable')
    const t=this.db.one<Stored>('SELECT * FROM tasks WHERE workspace=? AND id=?',w.id,task)
    requireFact(t && t.epoch===this.epoch(w) && t.expires>now &&
      (!sender || (t.sender===sender.id && t.source===sender.incarnation)),'not_cancellable')
    if(t.state==='Cancelled') return {ok:true,replayed:true}
    requireFact(this.closeTask(t.id,'Cancelled',now),'not_cancellable')
    return {ok:true}
  }

  private inbox(w:Workspace,from:HostPane,args:Fields):Fields {
    const scope = [w.id,this.epoch(w),from.id,from.incarnation]
    // A sender can reconcile a single uncertain completion or cancellation
    // without walking the history. Never disclose another sender's task.
    if(args.task!==undefined) {
      requireFact(isID(args.task) && args.before===undefined,'invalid_request')
      const result=this.db.one('SELECT id,target,state,result,tainted FROM tasks '+
        'WHERE workspace=? AND epoch=? AND sender=? AND source=? AND id=?',...scope,args.task)
      requireFact(result,'not_sender')
      return {items:[],results:[result]}
    }
    const items=this.db.all('SELECT id,sender,state,expires,tainted FROM tasks '+
      'WHERE workspace=? AND epoch=? AND target=? AND incarnation=? AND '+open+' ORDER BY created,rowid LIMIT 24',...scope)
    // The public cursor is the last task ID in this sender's page. Resolve
    // it inside the grant so other workspaces' activity is never a cursor.
    const filter='c.workspace=? AND c.epoch=? AND c.sender=? AND c.source=?'
    const params:(string|number)[]=[...scope]
    let bound=''
    if(args.before!==undefined) {
      requireFact(isID(args.before),'bad_cursor')
      const prior=this.db.one<{seq:number}>('SELECT c.seq FROM task_completions c WHERE '+filter+' AND c.task=?',...scope,args.before)
      requireFact(prior,'bad_cursor')
      bound=' AND c.seq<?'
      params.push(prior.seq)
    }
    // The page contains at most 12 complete 4 KiB results, including any
    // that used to be silently truncated to a 1,024-character preview.
    const results=this.db.all('SELECT t.id,t.target,t.state,t.result,t.tainted FROM task_completions c '+
      'JOIN tasks t ON t.id=c.task WHERE '+filter+bound+' ORDER BY c.seq DESC LIMIT ?',...params,pageSize+1)
    if(results.length<=pageSize) return {items,results}
    results.pop()
    return {items,results,next:results[pageSize-1].id}
  }

  handle(w:Workspace,r:Fields,now:number):Fields {
    const from=peer(w,r.actor), args=record(r.args)
    requireFact(from.incarnation===r.incarnation,'stale')
    switch(r.method) {
      case 'peers': return {peers:w.panes.filter(p=>p.id!==from.id && p.agent!=='shell' && p.foreground && !p.stale)
        .map(p=>({surface:p.id,agent:p.agent,title:clean(p.title,80)}))}
      case 'inbox': return this.inbox(w,from,args)
      // Host-only recheck immediately before a wake. Do not fetch the
      // recipient's result history or expose a new CLI or MCP method.
      case 'pendingInbox': return {ids:this.db.all<{id:string}>(
        "SELECT id FROM tasks WHERE workspace=? AND epoch=? AND target=? AND incarnation=? AND state='Pending' AND expires>? ORDER BY rowid",
        w.id,this.epoch(w),from.id,from.incarnation,now).map(row=>row.id)}
      case 'send':
        requireFact(args.nonce===undefined || isID(args.nonce),'invalid_nonce')
        requireFact(args.parent===undefined || isID(args.parent),'invalid_parent')
        return this.deliver(w,from,peer(w,args.surface),message(args.text),args.parent,args.nonce??id(),now)
      case 'cancel': return this.cancel(w,args.task,now,from)
      case 'claim':
      case 'reply': {
        requireFact(isID(args.task),'not_recipient')
        const t = this.db.one<Stored>('SELECT * FROM tasks WHERE workspace=? AND id=?',w.id,args.task)
        requireFact(t && t.target===from.id && t.incarnation===from.incarnation && t.epoch===this.epoch(w) && t.expires>now,'not_recipient')
        if(r.method==='reply') {
          const replyText = message(args.text)
          if(t.state==='Completed' && t.result===replyText) return {ok:true,replayed:true}
          requireFact(t.state==='Claimed' && this.closeTask(t.id,'Completed',now,replyText)===1,'not_claimed')
          this.mem.append({
            workspace:memoryKey(w), kind:'task', origin:'agent', tainted:true,
            text:`Task completed (${clean(from.title||from.agent,48)}): ${clean(replyText,200)}`,
            surfaces:[from.id], agents:[from.agent], dedupeKey:'task.completed:'+t.id, now
          })
          return {ok:true}
        }
        const payload={task:t.id,text:t.text,tainted:true,expires:t.expires,sender:t.sender}
        // Recovery is an explicit read by the original recipient. It cannot
        // turn Pending into Claimed, renew the deadline or reopen closed work.
        requireFact(args.recover===undefined || typeof args.recover==='boolean','invalid_request')
        if(args.recover) {
          requireFact(t.state==='Claimed','not_claimed')
          return {...payload,recovered:true}
        }
        requireFact(this.db.run("UPDATE tasks SET state='Claimed' WHERE id=? AND state='Pending'",t.id)===1,'already_claimed')
        this.db.run("UPDATE outbox SET state='Claimed',updated=? WHERE id=?",now,t.id)
        return payload
      }
      default: throw new Error('unsupported_method')
    }
  }
}
