import { DatabaseSync, type SQLInputValue, type SQLOutputValue, type StatementSync } from 'node:sqlite'
import { Rejected, requireFact, u64, hash, type Fields } from './domain.ts'
import { schema } from './schema.ts'

const lockWaitMs = 1500
const sqliteBusy = 5

export class Ledger {
  private db:DatabaseSync
  private prepared=new Map<string,StatementSync>()
  readonly epoch:string
  readonly gen:string
  constructor(file:string,epoch:string,gen:string) {
    this.epoch = epoch
    this.gen = gen
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=${lockWaitMs}; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY`)
    try {
      this.transaction(()=>{
        requireFact(Number(this.one('PRAGMA user_version')?.user_version) <= 3,'unsupported_database')
        const hasCompletions = this.one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='task_completions'")
        this.db.exec(schema)
        const prior = this.one('SELECT * FROM lease WHERE singleton=1')
        requireFact(!prior || prior.epoch!==epoch || u64(prior.gen)<u64(gen),'fenced')
        this.run('INSERT OR REPLACE INTO lease VALUES(1,?,?)',epoch,gen)
        this.run("UPDATE outbox SET state='OutcomeUnknown' WHERE state='Dispatching'")
        // Earlier ledgers recorded finish time on the corresponding outbox
        // row only. Backfill once, in the same transaction as the new index.
        if(!hasCompletions) this.run(
          'INSERT INTO task_completions(task,workspace,epoch,sender,source) '+
          'SELECT t.id,t.workspace,t.epoch,t.sender,t.source FROM tasks t LEFT JOIN outbox o ON o.id=t.id '+
          "WHERE t.state NOT IN ('Pending','Claimed') ORDER BY coalesce(o.updated,t.created),t.rowid")
      },{initial:true})
    } catch (e) { this.close();throw e }
  }
  private query(sql:string) {
    const cached = this.prepared.get(sql)
    if(cached) return cached
    const statement = this.db.prepare(sql)
    if (this.prepared.size < 160) this.prepared.set(sql,statement)
    return statement
  }
  one<T=Fields>(sql:string,...params:SQLInputValue[]):T|undefined {
    return this.query(sql).get(...params) as T|undefined
  }
  all<T=Fields>(sql:string,...params:SQLInputValue[]):T[] {
    return this.query(sql).all(...params) as T[]
  }
  tuples(sql:string,...params:SQLInputValue[]):SQLOutputValue[][] {
    const stmt=this.query(sql)
    if(!stmt.setReturnArrays) return stmt.all(...params).map(Object.values)
    // Cached statements are shared with one() and all(), which expect names.
    stmt.setReturnArrays(true)
    try { return stmt.all(...params) as unknown as SQLOutputValue[][] }
    finally { stmt.setReturnArrays(false) }
  }
  run(sql:string,...params:SQLInputValue[]) { return Number(this.query(sql).run(...params).changes) }
  private begin(deadline:number) {
    // Only bound the wait to acquire the writer. SQLite's setting belongs to
    // the connection, so restore it before user code or a later transaction.
    const wait=Number.isFinite(deadline) ? Math.max(0,Math.floor(deadline-Date.now())) : lockWaitMs
    if(wait>=lockWaitMs) return this.db.exec('BEGIN IMMEDIATE')
    this.db.exec('PRAGMA busy_timeout='+wait)
    try {
      this.db.exec('BEGIN IMMEDIATE')
    } catch(error) {
      // No request has run yet. Never classify a commit failure as retryable.
      if((error as {errcode?:number})?.errcode===sqliteBusy) throw new Rejected('busy')
      throw error
    } finally { this.db.exec('PRAGMA busy_timeout='+lockWaitMs) }
  }
  transaction<T>(task:()=>T,{initial=false,deadline=Infinity}:{initial?:boolean;deadline?:number}={}):T {
    this.begin(deadline)
    try {
      if(!initial) {
        const lease = this.one('SELECT * FROM lease WHERE singleton=1')
        requireFact(lease?.epoch===this.epoch && lease.gen===this.gen,'fenced')
      }
      const result = task()
      this.db.exec('COMMIT')
      return result
    } catch(e) { this.db.exec('ROLLBACK');throw e }
  }
  once(key:string,context:unknown,perform:()=>Fields,now:number):Fields {
    const d = hash(context)
    const row = this.one('SELECT digest,response FROM receipts WHERE key=?',key)
    if(row) {
      requireFact(row.digest===d,'nonce_reused')
      return JSON.parse(String(row.response)) as Fields
    }
    const reply = perform()
    this.run('INSERT INTO receipts VALUES(?,?,?,?)',key,d,JSON.stringify(reply),now)
    return reply
  }
  audit(at:number,ws:string,event:string,digest:string) { this.run('INSERT INTO audit VALUES(?,?,?,?)',at,ws,event,digest) }
  close() { this.prepared.clear(); this.db.close() }
}
