import type { ActivityEvent, ActivityMark, Snapshot } from '../../protocol/types.ts'
import type { Ledger } from './database.ts'
import { clean, hash, requireFact, u64 } from './domain.ts'

const retention=14*24*3600000
const selection='SELECT id,workspace,surface,agent,status,title,note,at,incarnation,turn,host_epoch AS epoch,reason AS attentionReason,outcome,activity_unread AS activityUnread FROM pane_activity'

// Preserve pre-journal rows and the old ticket-derived fallback for a running
// host during a controller-only upgrade. Only the host writes new events.
export class ActivityLog {
  private db:Ledger
  constructor(db:Ledger) {
    this.db=db
    db.transaction(()=>{
      const columns=db.all('PRAGMA table_info(pane_activity)')
      if(!columns.some(c=>c.name==='incarnation')) db.run('ALTER TABLE pane_activity ADD COLUMN incarnation TEXT')
      if(!columns.some(c=>c.name==='turn')) db.run('ALTER TABLE pane_activity ADD COLUMN turn TEXT')
      if(!columns.some(c=>c.name==='host_epoch')) db.run('ALTER TABLE pane_activity ADD COLUMN host_epoch TEXT')
      if(!columns.some(c=>c.name==='reason')) db.run('ALTER TABLE pane_activity ADD COLUMN reason TEXT')
      if(!columns.some(c=>c.name==='outcome')) db.run('ALTER TABLE pane_activity ADD COLUMN outcome TEXT')
      if(!columns.some(c=>c.name==='activity_unread')) db.run('ALTER TABLE pane_activity ADD COLUMN activity_unread INTEGER')
      db.run('CREATE TABLE IF NOT EXISTS activity_cursor(epoch TEXT PRIMARY KEY,head TEXT,gap INTEGER,updated INTEGER)')
      db.run('CREATE INDEX IF NOT EXISTS pane_history ON pane_activity(workspace,surface,id DESC)')
    })
  }
  ingest(snapshot:Snapshot,events:ActivityEvent[],now:number) {
    if(!snapshot.activityHead || snapshot.activityHead==='0')return
    const {db}=this
    const prior=db.one('SELECT head,gap FROM activity_cursor WHERE epoch=?',db.epoch)
    const head=u64(snapshot.activityHead)
    let cursor=u64(prior?.head??'0')
    if(head<=cursor)return
    let gap=Number(prior?.gap??0)
    for(const event of events) {
      const seq=u64(event.seq)
      if(seq<=cursor)continue
      if(seq!==cursor+1n)gap=now
      cursor=seq
      db.run('INSERT INTO pane_activity(workspace,surface,agent,status,title,note,at,incarnation,turn,host_epoch,reason,outcome,activity_unread) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        event.workspace,event.surface,event.agent,event.status,clean(event.title,140),clean(event.note,180),event.at,
        event.incarnation??'',event.turn?hash(db.epoch,event.surface,event.turn).slice(0,20):'',db.epoch,
        event.attentionReason??null,event.outcome??null,event.activityUnread===undefined?null:Number(event.activityUnread))
    }
    if(head!==cursor)gap=now
    // Commit the offset with the rows. A restarted controller can safely
    // read the same native ring without replaying any work or duplicating it.
    db.run('INSERT OR REPLACE INTO activity_cursor VALUES(?,?,?,?)',db.epoch,snapshot.activityHead,gap,now)
  }
  prune(now:number) {
    const {db}=this
    db.run('DELETE FROM activity_cursor WHERE updated<? AND epoch!=?',now-retention,db.epoch)
    db.run('DELETE FROM pane_activity WHERE at<?',now-retention)
    // Independent budgets. An active session must never evict its neighbors.
    for(const {workspace} of db.all('SELECT workspace FROM pane_activity GROUP BY workspace HAVING count(*)>2048'))
      db.run('DELETE FROM pane_activity WHERE workspace=? AND id<=(SELECT id FROM pane_activity WHERE workspace=? ORDER BY id DESC LIMIT 1 OFFSET 2048)',
        String(workspace),String(workspace))
  }
  page(spaces:string[],beforeAt:unknown,beforeID:unknown,limit=48) {
    const at=Number(beforeAt||Number.MAX_SAFE_INTEGER), id=Number(beforeID||Number.MAX_SAFE_INTEGER)
    requireFact(Number.isSafeInteger(at) && at>0 && Number.isSafeInteger(id) && id>0,'bad_range')
    const rows=this.db.all<ActivityMark>(selection+' WHERE workspace IN ('+spaces.map(()=>'?').join(',')+
      ') AND (at,id)<(?,?) ORDER BY at DESC,id DESC LIMIT ?',...spaces,at,id,limit+1)
    const more=rows.length>limit
    if(more)rows.pop()
    for(const row of rows) {
      if(!row.incarnation)delete row.incarnation
      if(!row.epoch)delete row.epoch
      if(row.attentionReason==null)delete row.attentionReason
      if(row.outcome==null)delete row.outcome
      if(row.activityUnread==null)delete row.activityUnread
      else row.activityUnread=!!row.activityUnread
      if(!row.turn)delete row.turn
    }
    return {activity:rows,more}
  }
  recent(spaces:string[],now:number) {
    const {activity,more}=this.page(spaces,'','',240)
    return {activity,activityTruncated:more || !!this.db.one('SELECT 1 FROM activity_cursor WHERE gap>0 AND gap>? LIMIT 1',now-retention)}
  }
}
