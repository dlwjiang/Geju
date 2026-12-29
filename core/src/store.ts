import type { ActivityEvent, Approval, Board, FleetCounts, Chat, Snapshot, Task, Ticket, TicketStatus } from '../../protocol/types.ts'
import { ActivityLog } from './activity.ts'
import { forBoard,packBoard } from './packing.ts'
import { Ledger } from './database.ts'
import { Mailbox } from './mailbox.ts'
import { ChiefMem, LEAF_LIMIT, QUERY_LIMIT, SUMMARY_LIMIT, WAKE_BUDGET_CHARS } from './memory.ts'
import {
  type Fields, type Workspace, Rejected, clean, extractDirective, facts, hash, id, isID, memoryKey, message, record, requireFact, sliceUnits, statuses, summary, u64
} from './domain.ts'

const ticketQuery = 'SELECT id,workspace,surface,incarnation,agent,coalesce(title_override,title) AS title,'+
 'coalesce(status_override,fact) AS status, CAST(revision AS TEXT) AS revision,'+
 'title_override IS NOT NULL OR status_override IS NOT NULL AS pinned,summary,note AS message,updated FROM tickets'
const activeTasks = "state IN ('Pending','Claimed')"
const memoryMethods = new Set(['memory_wake','memory_zoom','memory_recall','memory_note','memory_capture'])

type Existing = { id:string;binding:string;live:number;title:string;fact:string;note:string;session:string|null;surface:string;incarnation:string }

export class Store {
  readonly db:Ledger
  readonly mem:ChiefMem
  readonly box:Mailbox
  private activity:ActivityLog
  private state?:Snapshot
  private time:()=>number
  private cleanupAt=0
  constructor(file:string,epoch:string,generation:string,clock=Date.now) {
    this.db = new Ledger(file,epoch,generation)
    this.activity = new ActivityLog(this.db)
    this.mem = new ChiefMem(this.db)
    this.mem.purgeLegacyInputNoise(() => clock())
    this.box = new Mailbox(this.db,this.mem)
    this.time = clock
  }
  close() { this.db.close() }
  changes() { return Number(this.db.one('SELECT total_changes() AS n')?.n) }

  // All facts for one consistent cut commit together. Same-conversation resume
  // can rebind an interrupted ticket, but cannot steal a concurrently live one.
  fold(next:Snapshot,events:ActivityEvent[]=[]) {
    requireFact(next.epoch===this.db.epoch && (!this.state || u64(next.seq)>=u64(this.state.seq)),'stale')
    const now = this.time()
    const before=this.changes(), last=this.state
    this.db.transaction(()=>{
      this.activity.ingest(next,events,now)
      const bindings = new Set<string>()
      for (const w of next.workspaces) for (const p of w.panes) if(p.agent!=='shell')
        bindings.add(hash(next.epoch,w.id,p.id,p.incarnation))
      for(const item of this.db.all<Existing & { workspace:string; agent:string }>('SELECT id,binding,workspace,surface,agent,title FROM tickets WHERE live=1')) {
        if(!bindings.has(item.binding)) {
          this.db.run("UPDATE tickets SET live=0,fact='Interrupted',revision=revision+1,updated=? WHERE id=?",now,item.id)
          if(next.activityHead===undefined)this.recordActivity(item.workspace,item.surface,item.agent,'Interrupted',item.title,'Session ended',now)
        }
      }
      for(const w of next.workspaces) {
        if (w.memoryKey && w.memoryKey !== w.id) this.mem.migrateKey(w.id, w.memoryKey)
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
        let ticketID = prior?.id ?? ''
        if(!prior) {
          ticketID = id()
          this.db.run('INSERT INTO tickets(id,workspace,surface,incarnation,binding,session,agent,title,note,fact,updated,live) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)',
            ticketID,w.id,pane.id,pane.incarnation,binding,session,pane.agent,fact.title,fact.note,fact.status,now)
          if(next.activityHead===undefined)this.recordActivity(w.id,pane.id,pane.agent,fact.status,fact.title,fact.note,now)
        } else if(!prior.live || prior.binding!==binding || prior.session!==session || prior.title!==fact.title || prior.note!==fact.note || prior.fact!==fact.status) {
          this.db.run('UPDATE tickets SET binding=?,surface=?,incarnation=?,session=?,title=?,note=?,fact=?,live=1,revision=revision+1,updated=? WHERE id=?',
            binding,pane.id,pane.incarnation,session,fact.title,fact.note,fact.status,now,prior.id)
          if(!prior.live || prior.fact!==fact.status || prior.note!==fact.note || prior.title!==fact.title) {
            if(next.activityHead===undefined)this.recordActivity(w.id,pane.id,pane.agent,fact.status,fact.title,fact.note,now)
          }
        }
      }
      this.box.reconcile(next.workspaces,now)
      if(now>=this.cleanupAt) { this.prune(now); this.cleanupAt=now+60_000 }
    })
    this.state = next
    return before!==this.changes() || !last || last.current!==next.current ||
      last.memoryWorkspace!==next.memoryWorkspace || last.chiefScope!==next.chiefScope || last.compactBoard!==next.compactBoard ||
      last.workspaces.length!==next.workspaces.length || last.workspaces.some((w,i)=>{
        const nextSpace=next.workspaces[i]
        return w.id!==nextSpace.id || w.memoryKey!==nextSpace.memoryKey || w.cooperate!==nextSpace.cooperate || w.cooperationId!==nextSpace.cooperationId
      })
  }
  private recordActivity(workspace:string,surface:string,agent:string,status:string,title:string,note:string,now:number) {
    const cleanTitle = clean(title,140)
    const cleanNote = clean(note,180)
    const last = this.db.one<{ status:string; note:string; title:string; at:number }>(
      'SELECT status,note,title,at FROM pane_activity WHERE workspace=? AND surface=? ORDER BY id DESC LIMIT 1',
      workspace, surface
    )
    if (last && last.status === status && last.note === cleanNote && last.title === cleanTitle && now - last.at < 15_000) return
    this.db.run(
      'INSERT INTO pane_activity(workspace,surface,agent,status,title,note,at) VALUES(?,?,?,?,?,?,?)',
      workspace, surface, agent, status, cleanTitle, cleanNote, now
    )
  }
  private prune(now:number) {
    const old=now-7*24*3600000
    this.activity.prune(now)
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
  project(scope?:string,relayRunning=false,audience:'desktop'|'relay'='desktop',encoded?:(text:string)=>void):Board {
    const db=this.db
    const allowed = new Set((this.state?.workspaces??[]).map(w=>w.id))
    const spaces = scope ? (allowed.has(scope)?[scope]:[]) : audience==='relay' ? [] : [...allowed]
    if(!spaces.length) return {tickets:[],chat:[],tasks:[],approvals:[],memory:this.mem.project(''),relayRunning}
    const filter=' WHERE workspace IN ('+spaces.map(()=>'?').join(',')+')'
    const tickets=db.all<Ticket>(ticketQuery+filter+" ORDER BY live DESC, (coalesce(status_override,fact) IN ('Done','Interrupted')),updated DESC LIMIT 128",...spaces)
      .map(t=>({...t,pinned:!!t.pinned,summary:clean(t.summary,300)}))
    const chief=audience==='desktop'?this.state?.chiefScope:undefined
    const allSpaces=[...allowed]
    const inbox=chief===undefined?spaces:chief?[chief]:allSpaces
    const inboxFilter=' WHERE workspace IN ('+inbox.map(()=>'?').join(',')+')'
    const approvals=db.all<Approval>('SELECT id,workspace,target,incarnation,digest,revision,text,expires FROM approvals'+inboxFilter+
      " AND state='Pending' ORDER BY expires LIMIT 24",...inbox)
    const tasks=db.all<Task>('SELECT id,workspace,target,sender,substr(text,1,500) AS text,state,substr(result,1,500) AS result,expires FROM tasks'+inboxFilter+
      ' ORDER BY ('+activeTasks+') DESC,created DESC LIMIT 40',...inbox)
    const chat = db.all<Chat>('SELECT id,workspace,role,text FROM chat'+filter+' ORDER BY rowid DESC LIMIT 32',...spaces).reverse()
    const memOverride = audience === 'desktop' && this.state?.memoryWorkspace && allowed.has(this.state.memoryWorkspace)
      ? this.state.memoryWorkspace : undefined
    const memSpace = memOverride ?? scope ?? (this.state?.current && allowed.has(this.state.current) ? this.state.current : spaces[0])
    const memWs = this.state?.workspaces.find(w=>w.id===memSpace)
    const memStorageKey = memWs ? memoryKey(memWs) : memSpace
    const compact=audience==='desktop' && this.state?.compactBoard===true
    const projectedMem = this.mem.project(compact?'':memStorageKey,audience)
    const memory = forBoard(compact ? projectedMem : { ...projectedMem, workspace: memSpace })
    const board:Board = {tickets,approvals,tasks,chat,memory,relayRunning}
    const ws=this.state?.workspaces.find(w=>w.id===scope)
    if(audience==='desktop' && ws?.cooperate && ws.cooperationId) {
      const totals=db.one("SELECT count(*) FILTER (WHERE state='Pending') pending, count(*) FILTER (WHERE state='Claimed') claimed "+
        'FROM tasks WHERE workspace=? AND epoch=? AND '+activeTasks,ws.id,this.db.epoch+'/'+ws.cooperationId)
      board.inbox={workspace:ws.id,policy:ws.cooperationId,pending:Number(totals?.pending),claimed:Number(totals?.claimed)}
    }
    if(audience==='desktop' && !compact) {
      Object.assign(board,this.activity.recent(chief===''?allSpaces:chief?[chief]:spaces,this.time()))
      if(chief!==undefined) {
        board.chiefScope=chief
        const counts=new Map<string,FleetCounts>(allSpaces.map(workspace=>[workspace,{workspace,openTickets:0,activeTasks:0,pendingApprovals:0}]))
        const filter=' WHERE workspace IN ('+allSpaces.map(()=>'?').join(',')+') AND '
        for (const [table,key,where] of [
          ['tickets','openTickets',"coalesce(status_override,fact) NOT IN ('Done','Interrupted')"],
          ['tasks','activeTasks',activeTasks],['approvals','pendingApprovals',"state='Pending'"]
        ] as const) {
          const rows=db.all<{workspace:string;n:number}>('SELECT workspace,count(*) n FROM '+table+filter+where+' GROUP BY workspace',...allSpaces)
          for(const row of rows)counts.get(row.workspace)![key]=row.n
        }
        board.fleet=[...counts.values()]
      }
    }
    const text=packBoard(board)
    encoded?.(text)
    return board
  }

  handle(request:Fields,deadline=Infinity):Fields {
    const state=this.state
    requireFact(state,'resync_required')
    if(request.cut!==undefined) requireFact(u64(request.cut)<=u64(state.seq),'resync_required')
    const now=this.time()
    const checkDeadline=()=>requireFact(Date.now()<deadline,'expired')
    if(request.type==='desktop' && request.action==='activityPage') {
      checkDeadline()
      requireFact(state.chiefScope!==undefined && state.chiefScope===request.workspace,'stale')
      const spaces=state.chiefScope?[state.chiefScope]:state.workspaces.map(w=>w.id)
      return this.activity.page(spaces,request.beforeAt,request.beforeID)
    }
    if(request.type==='chief') {
      const targetSpace = typeof request.workspace === 'string' && request.workspace
        ? state.workspaces.find(w=>w.id===request.workspace)
        : undefined
      try {
        return this.db.transaction(()=>{
          checkDeadline()
          this.box.expire(now)
          return this.chiefHandle(state,targetSpace,request,now)
        })
      } catch(error) {
        this.db.transaction(()=>this.db.audit(now,targetSpace?.id ?? state.current,'chief.denied',hash(request.method)))
        throw error
      }
    }
    const workspace=state.workspaces.find(w=>w.id===request.workspace)
    requireFact(workspace,'unknown_workspace')
    try {
      return this.db.transaction(()=>{
        checkDeadline()
        this.box.expire(now)
        const type=request.type
        if((type==='agent'||type==='cli') && request.policy!==undefined)
          requireFact(workspace.cooperate && workspace.cooperationId===request.policy,'revoked')
        if(type==='agent') {
          if(memoryMethods.has(String(request.method))) return this.paneMemory(workspace,request,now,true)
          return this.box.handle(workspace,request,now)
        }
        if(type==='cli') return this.paneMemory(workspace,request,now,false)
        if(type==='audit') {
          requireFact(workspace.disclose && request.event==='provider.request' && typeof request.digest==='string' &&
            /^[0-9a-f]{64}$/.test(request.digest),'local_only')
          this.db.audit(now,workspace.id,request.event,request.digest)
          return {ok:true}
        }
        if(type==='provider') return this.enrich(workspace,request,now)
        requireFact(type==='desktop'||type==='phone','unsupported')
        if(type==='phone') requireFact(['askChief','resolve','moveTicket','resetTicket','delegate','memoryNote'].includes(String(request.action)),'not_allowed')
        const execute=()=>this.execute(workspace,request,now)
        if(['askChief','createTicket','memoryNote'].includes(String(request.action)) ||
           (request.action==='memoryEdit' && request.nonce!==undefined)) {
          requireFact(isID(request.nonce),'missing_nonce')
          const key=hash(workspace.id,request.type,request.nonce)
          const context=request.action==='memoryEdit'
            ? [request.action,request.text,request.seq,request.level,request.lo,request.revision]
            : [request.action,request.text]
          return this.db.once(key,context,execute,now)
        }
        return execute()
      })
    } catch(error) {
      this.db.transaction(()=>this.db.audit(now,workspace.id,'request.denied',hash(request.type,request.action,request.method)))
      throw error
    }
  }
  private chiefHandle(state:Snapshot,w:Workspace|undefined,r:Fields,now:number):Fields {
    const args = record(r.args)
    const resolveWorkspace = ():Workspace => {
      const requested = typeof args.workspace === 'string' && args.workspace.trim() ? args.workspace.trim() : undefined
      if (requested) {
        const found = state.workspaces.find(x => x.id === requested || x.name.toLowerCase() === requested.toLowerCase())
        requireFact(found, 'unknown_workspace')
        return found
      }
      if (w) return w
      const cur = state.workspaces.find(x => x.id === state.current)
      requireFact(cur, 'unknown_workspace')
      return cur
    }
    switch(r.method) {
      case 'fleet_memory': {
        const summaries = state.workspaces.map(space => {
          const view = this.mem.project(memoryKey(space), 'relay')
          return {
            workspace: space.id,
            name: space.name,
            liveCount: view.liveCount,
            wakeChars: view.wakeChars,
            revision: view.revision
          }
        })
        return { workspaces: summaries }
      }
      case 'memory_wake': {
        const target = resolveWorkspace()
        const budget = args.budget !== undefined && args.budget !== '' ? Number(args.budget) : WAKE_BUDGET_CHARS
        requireFact(Number.isInteger(budget) && budget >= 200 && budget <= 6400, 'bad_range')
        const { items, chars } = this.mem.wake(memoryKey(target), budget)
        return { workspace:target.id, name:target.name, chars, items }
      }
      case 'memory_zoom': {
        const target = resolveWorkspace()
        return { workspace:target.id, name:target.name, ...this.mem.zoom(memoryKey(target), args.level, args.lo) }
      }
      case 'memory_recall': {
        const target = resolveWorkspace()
        const q = message(args.query, QUERY_LIMIT * 2)
        return { workspace:target.id, name:target.name, ...this.mem.recall(memoryKey(target), q, 16) }
      }
      case 'memory_note': {
        requireFact(r.guardrail !== 'observe', 'guardrail_observe_only')
        const target = resolveWorkspace()
        const key = memoryKey(target)
        this.mem.checkAgentRate(key, 'chief', now)
        const leaf = this.mem.note(key, 'cli', args.text, now, {
          surfaces:typeof r.actor === 'string' && r.actor ? [r.actor] : [],
          tickets:typeof args.ticket === 'string' && args.ticket ? [args.ticket] : []
        })
        this.db.audit(now, target.id, 'chief.memory_note', hash(leaf.seq, leaf.revision))
        return { ok:true, workspace:target.id, seq:leaf.seq, revision:leaf.revision, tainted:true }
      }
      default: requireFact(false,'unsupported_method')
    }
  }
  private paneMemory(w:Workspace,r:Fields,now:number,asAgent:boolean):Fields {
    const pane = w.panes.find(p=>p.id===r.actor && p.incarnation===r.incarnation)
    if (asAgent) {
      requireFact(pane && pane.agent!=='shell' && !pane.stale && pane.foreground,'peer_unavailable')
    } else {
      requireFact(pane,'unknown_surface')
    }
    const args = record(r.args)
    const key = memoryKey(w)
    switch(r.method) {
      case 'memory_wake': {
        const budget = args.budget !== undefined && args.budget !== '' ? Number(args.budget) : WAKE_BUDGET_CHARS
        requireFact(Number.isInteger(budget) && budget >= 200 && budget <= 6400, 'bad_range')
        const { items, chars } = this.mem.wake(key, budget)
        return { workspace:w.id, chars, items }
      }
      case 'memory_zoom': return { ...this.mem.zoom(key, args.level, args.lo) }
      case 'memory_recall': {
        const q = message(args.query, QUERY_LIMIT * 2)
        return { ...this.mem.recall(key, q, 16) }
      }
      case 'memory_note': {
        this.mem.checkAgentRate(key, pane.id, now)
        const leaf = this.mem.note(key, asAgent ? 'agent' : 'cli', args.text, now, {
          surfaces:[pane.id],
          agents:asAgent ? [pane.agent] : [],
          tickets:typeof args.ticket === 'string' && args.ticket ? [args.ticket] : []
        })
        return { ok:true, seq:leaf.seq, revision:leaf.revision, tainted:true }
      }
      case 'memory_capture': {
        requireFact(asAgent, 'unsupported_method')
        this.mem.checkAgentRate(key, pane.id, now)
        const raw = clean(args.text, LEAF_LIMIT)
        if (!raw) return { ok:true, stored:false }
        const label = clean(pane.alias || pane.sessionTitle || pane.agent, 32)
        const prefixed = label && !raw.toLowerCase().startsWith(label.toLowerCase() + ':')
          ? clean(`${label}: ${raw}`, LEAF_LIMIT)
          : raw
        const dedupe = typeof args.dedupe === 'string' && args.dedupe.trim()
          ? 'stop:' + clean(args.dedupe, 128)
          : undefined
        const seq = this.mem.append({
          workspace:key,
          kind:'note',
          origin:'agent',
          tainted:true,
          text:prefixed,
          surfaces:[pane.id],
          agents:[pane.agent],
          dedupeKey:dedupe,
          now
        })
        if (seq === null) return { ok:true, stored:false }
        return { ok:true, stored:true, seq, tainted:true }
      }
      default: requireFact(false,'unsupported_method')
    }
  }
  private enrich(w:Workspace,r:Fields,now:number) {
    requireFact(w.disclose,'local_only')
    const text=message(r.text,16384)
    const key=memoryKey(w)
    if(r.kind==='memory') {
      this.mem.enrichNode(key,r.level,r.lo,r.revision,text,now)
      return {ok:true}
    }
    if(r.enrich===true) {
      const updated=this.db.run('UPDATE tickets SET summary=?,enriched=revision WHERE id=? AND workspace=? AND '+
        'CAST(revision AS TEXT)=? AND enriched<revision AND title_override IS NULL AND status_override IS NULL',
        clean(text,500),String(r.ticket),w.id,String(r.revision))
      requireFact(updated===1,'stale')
    } else {
      const q=clean(r.question,1200)
      this.say(w,'you',q,now)
      this.say(w,'provider',sliceUnits(text,4096),now)
      this.mem.append({
        workspace:key, kind:'decision', origin:'provider', tainted:true,
        text:'Chief (OpenAI): '+clean(text.split('\n')[0]||text,220),
        dedupeKey:'provider:'+hash(q,sliceUnits(text,240)), now
      })
    }
    this.db.audit(now,w.id,'provider.result',hash(r.ticket,r.revision,text))
    return {ok:true}
  }
  private execute(w:Workspace,r:Fields,now:number):Fields {
    const memSpace = memoryKey(w)
    switch(r.action) {
      case 'clearChat': this.db.run('DELETE FROM chat WHERE workspace=?',w.id);return {ok:true}
      case 'askChief': {
        const q=message(r.text,4096)
        const directive=extractDirective(q)
        let recordedSeq:number|null=null
        if(directive) {
          recordedSeq=this.mem.append({
            workspace:memSpace, kind:'decision', origin:'human', tainted:false,
            text:`Founder context: ${directive}`,
            dedupeKey:'coo.directive:'+hash(directive.toLowerCase()), now
          })
        }
        const pending=Number(this.db.one('SELECT COUNT(*) AS n FROM tasks WHERE workspace=? AND '+activeTasks,w.id)?.n)
        const reviews=Number(this.db.one("SELECT COUNT(*) AS n FROM approvals WHERE workspace=? AND state='Pending'",w.id)?.n)
        const liveCount=Number(this.db.one('SELECT COUNT(*) AS n FROM memory_leaves WHERE workspace=? AND redacted=0',memSpace)?.n)
        const wake=this.mem.wake(memSpace,WAKE_BUDGET_CHARS).items
        const matches=this.mem.recall(memSpace,q,4).items
        const answer=summary(w,q,pending,reviews,{liveCount,wake,matches,recordedSeq,directive})
        this.say(w,'you',q,now)
        this.say(w,'chief',answer,now)
        return {ok:true}
      }
      case 'createTicket': {
        const key=id(),title=clean(message(r.text,600),140)
        this.db.run("INSERT INTO tickets(id,workspace,surface,incarnation,agent,title,note,fact,updated,live) VALUES(?,?,'','0','shell',?,'','Todo',?,0)",key,w.id,title,now)
        this.mem.append({
          workspace:memSpace, kind:'ticket', origin:'human', tainted:false,
          text:`Created ticket: ${title}`, tickets:[key], dedupeKey:'ticket.created:'+key, now
        })
        return {ok:true,ticket:key}
      }
      case 'moveTicket':
      case 'resetTicket':
      case 'ticketName': {
        const currentTicket=this.db.one<Ticket & { trustedTitle:number }>(
          'SELECT id,workspace,surface,incarnation,agent,coalesce(title_override,title) AS title,'+
          'coalesce(status_override,fact) AS status, CAST(revision AS TEXT) AS revision,'+
          'title_override IS NOT NULL OR status_override IS NOT NULL AS pinned,'+
          "(agent='shell' OR title_override IS NOT NULL) AS trustedTitle,"+
          'summary,note AS message,updated FROM tickets WHERE id=? AND workspace=?',
          String(r.ticket),w.id
        )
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
        if(r.action==='moveTicket' && currentTicket && (r.status==='Done' || r.status==='Needs You')) {
          this.mem.append({
            workspace:memSpace, kind:'ticket', origin:'human', tainted:!currentTicket.trustedTitle,
            text:`Ticket ${String(r.status)}: ${clean(currentTicket.title,180)}`,
            tickets:[currentTicket.id],
            surfaces:currentTicket.surface?[currentTicket.surface]:[],
            agents:currentTicket.agent!=='shell'?[currentTicket.agent]:[],
            dedupeKey:`ticket.move:${currentTicket.id}:${String(r.status)}:${String(r.revision)}`, now
          })
        }
        this.db.audit(now,w.id,'ticket.'+String(r.action),hash(r.ticket,r.status))
        return {ok:true}
      }
      case 'memoryNote': {
        const leaf=this.mem.note(memSpace,'human',r.text,now)
        return {ok:true,seq:leaf.seq,revision:leaf.revision}
      }
      case 'memoryEdit': {
        requireFact(r.type==='desktop','not_allowed')
        if(r.level!==undefined && r.level!=='') {
          this.mem.editNode(memSpace,r.level,r.lo,r.revision,r.text,now)
        } else {
          this.mem.editLeaf(memSpace,r.seq,r.revision,r.text,now)
        }
        return {ok:true}
      }
      case 'memoryRedact': {
        requireFact(r.type==='desktop','not_allowed')
        this.mem.redactLeaf(memSpace,r.seq,r.revision,now)
        return {ok:true}
      }
      case 'memoryForget': {
        requireFact(r.type==='desktop','not_allowed')
        this.mem.forgetNode(memSpace,r.level,r.lo,r.revision,now)
        return {ok:true}
      }
      case 'memoryAblate': {
        requireFact(r.type==='desktop','not_allowed')
        this.mem.ablateNode(memSpace,r.level,r.lo,r.revision,now)
        return {ok:true}
      }
      case 'memoryClean': {
        requireFact(r.type==='desktop','not_allowed')
        return {ok:true,...this.mem.clean(memSpace,r.mode,r.keep,r.revision,now)}
      }
      case 'memoryInspect': {
        requireFact(r.type==='desktop','not_allowed')
        this.mem.inspect(memSpace,r.level,r.lo,r.query,r.toggle,r.collapse)
        return {ok:true}
      }
      case 'memoryRefine': {
        requireFact(r.type==='desktop','not_allowed')
        const raw = clean(typeof r.text === 'string' ? r.text : '', LEAF_LIMIT)
        const surface = typeof r.target === 'string' ? r.target : ''
        const dedupe = typeof r.digest === 'string' ? r.digest : ''
        if (!raw || !surface || !dedupe) return {ok:true, refined:false}
        const pane = w.panes.find(p => p.id === surface)
        const label = pane ? clean(pane.alias || pane.sessionTitle || pane.agent, 32) : ''
        const prefixed = label && !raw.toLowerCase().startsWith(label.toLowerCase() + ':')
          ? clean(`${label}: ${raw}`, LEAF_LIMIT)
          : raw
        const refined = this.mem.refineCapturedLeaf(memSpace, r.seq, dedupe, surface, prefixed, now)
        return {ok:true, refined}
      }
      case 'memoryNextRollup': {
        requireFact(r.type==='desktop','not_allowed')
        const skip = new Set<string>()
        if (Array.isArray(r.skip)) {
          for (const item of r.skip) {
            if (typeof item === 'string' && item.length <= 64) skip.add(item)
            if (skip.size >= 32) break
          }
        }
        return {ok:true, rollup:this.mem.nextPendingRollup(memSpace, skip.size ? skip : undefined)}
      }
      case 'memoryAutoEnrich': {
        requireFact(r.type==='desktop','not_allowed')
        const cleaned = clean(typeof r.text === 'string' ? r.text : '', SUMMARY_LIMIT * 2).normalize('NFC')
        const text = Array.from(cleaned).slice(0, SUMMARY_LIMIT).join('').trim()
        if (!text) return {ok:true, enriched:false, next:this.mem.nextPendingRollup(memSpace)}
        try {
          const node = this.mem.enrichNode(memSpace, r.level, r.lo, r.revision, text, now)
          return {ok:true, enriched:true, node, next:this.mem.nextPendingRollup(memSpace)}
        } catch (error) {
          if (error instanceof Rejected && error.message === 'stale') {
            return {ok:true, enriched:false, stale:true, next:this.mem.nextPendingRollup(memSpace)}
          }
          throw error
        }
      }
      case 'delegate':return this.box.stage(w,r,now)
      case 'resolve':return this.box.resolve(w,r,now)
      case 'cancelTask':return this.box.cancel(w,r.task,now)
      default:throw new Error('unsupported_command')
    }
  }
}
