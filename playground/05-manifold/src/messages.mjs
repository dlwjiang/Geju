// Only excerpts from human-visible messages in conversations attached to the
// selected workspaces. No terminal capture, tool calls, executable links or HTML.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

export const home=os.homedir()
export const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function readDB(file) {
  // A read-only WAL file needs its shared-memory companion. An idle SQLite
  // database can be read without creating either file beside the original.
  const hasWAL=fs.existsSync(file+'-wal')
  const uri=pathToFileURL(file).href+(hasWAL?'?mode=ro':'?mode=ro&immutable=1')
  const db=new DatabaseSync(uri,{readOnly:true,allowExtension:false})
  try { db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1500; BEGIN') }
  catch (e) {db.close();throw e}
  return db
}
export function excerpt(raw,limit=440) {
  if (typeof raw!=='string') return ''
  // Clip before doing any relatively expensive work. Suppress machine context
  // and credential-shaped content instead of reproducing it in history.
  let s=raw.slice(0,12000)
  if (/^\s*(?:# AGENTS\.md|<environment_context|<instructions|<subagent_notification|<turn_aborted|<system|<developer|<permissions|<session_|<user_instructions|<ide_opened_file)/i.test(s)) return ''
  s=s.replace(/```[\s\S]*?(?:```|$)/g,' ')
    .replace(/<[^>]{0,150}>/g,' ').replace(/\[Image #\d+\]/g,' ')
    .replace(/!?\[([^\]\n]{1,180})\]\([^)\n]*\)/g,'$1')
    .replace(/(?:https?|file|s3|ssh):\/\/\S*/gi,'[link]')
    .replace(/\/Users\/[^/\s]+/g,'~')
    .replace(/(?:[\w.-]+@[\w.-]+\.[a-z]{2,})/gi,'[email]')
    .replace(/\b(?:cus|sub|price|inv|acct|cs|ch|prod|pm|pi|tok|sk|pk|whsec|rk|session|org|user|proj|key)_[a-z0-9_-]{7,}/gi,'[id]')
    .replace(/\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b/g,'[address]')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi,'[id]')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/(^|\s)#{1,6}\s/g,' ').replace(/[*`]{1,3}/g,'').replace(/\s+/g,' ').trim()
  if (/-----BEGIN|(?:auth(?:orization)?|bearer|api[_ -]?key|pass(?:word|phrase)|secret|cookie|token|credentials?)\s*(?:[=:]\s*|\s+)[^\s]{7,}|(?:sk[-_]|gh[pousr]_|xox[baprs]-|AIza|AKIA|eyJ)[\w-]{12,}|[a-z0-9+/_=-]{48,}/i.test(s)) return ''
  if (s.length<=limit) return s
  const chunk=s.slice(0,limit-1)
  const cut=chunk.lastIndexOf(' ')
  return (cut>limit*.75?chunk.slice(0,cut):chunk).toWellFormed()+'…'
}

// A conservative reader for length-delimited public display fields and the
// timestamp prefix. Ignore unsupported shapes. Never traverse other fields.
function integer(buf,c) {
  let n=0
  for(let shift=0;shift<=49&&c.i<buf.length;shift+=7) {
    const b=buf[c.i++]; n+=(b&127)*2**shift
    if (b<128) return n
  }
  return NaN
}
function field(buf,tag) {
  if(!buf) return
  const c={i:0}
  while(c.i<buf.length) {
    const key=integer(buf,c)
    if(!Number.isSafeInteger(key)||key<8) return
    switch(key%8){
      case 0: if(!Number.isFinite(integer(buf,c)))return;break
      case 1: c.i+=8;break
      case 2:{
        const len=integer(buf,c)
        if(!Number.isSafeInteger(len))return
        if(Math.floor(key/8)===tag) return buf.subarray(c.i,c.i+len)
        c.i+=len;break
      }
      case 5:c.i+=4;break
      default:return
    }
  }
}
function timestamp(buf) {
  const t=field(buf,1)
  if(t?.[0]!==8)return 0
  const c={i:1}
  const sec=integer(t,c)
  const ns=t[c.i++]===16?integer(t,c):0
  return Number.isFinite(ns)&&sec>1577836800&&sec<4102444800?sec*1000+Math.floor(ns/1e6):0
}
function displayed(blob,role) {
  const bytes=role==='ask'?field(field(blob,19),2):field(field(blob,20),1)
  return bytes?Buffer.from(bytes).toString('utf8').trim():''
}
function chunks(row,role) {
  const offsets=row[role+'_step_byte_offsets']
  if(!offsets)return []
  const indices=JSON.parse(Buffer.from(offsets).toString())
  const bytes=Buffer.from(row[role+'_body']||'')
  return indices.map(([idx,lo],i)=>[idx,bytes.subarray(lo,indices[i+1]?.[1]??bytes.length).toString().trim()])
}
function agyTurns(root,id,rows,until) {
  const filepath=path.join(root,'conversations',id+'.db')
  if(!fs.existsSync(filepath))return []
  const db=readDB(filepath)
  try{
    const text=new Map()
    for(const row of rows){
      for(const kind of ['user','agent']) for(const [i,t] of chunks(row,kind))text.set(i,t)
    }
    const seq=db.prepare('SELECT idx,step_type,substr(metadata,1,20) AS stamp FROM steps WHERE step_type IN (14,15) ORDER BY idx').all()
    const get=db.prepare('SELECT substr(step_payload,1,8192) AS prefix FROM steps WHERE idx=? AND step_format=0 AND step_type=?')
    const prefix=(step,role)=>displayed(get.get(step.idx,step.step_type)?.prefix,role)
    // The search index sometimes trails the conversation. Fill its tail only
    // after verifying the displayed field against a known message for that
    // role in this same conversation. No fallback to raw text or tool output.
    const checked={}
    const lastIndex=rows.reduce((hi,r)=>Math.max(hi,r.chunk_last_step),-1)
    if(seq.at(-1)?.idx>lastIndex) {
      for(const s of seq) {
        const role=s.step_type===14?'ask':'say'
        if(checked[role]!==undefined) continue
        const known=text.get(s.idx)
        if(known?.length>=6&&known.length<1800)checked[role]=prefix(s,role)===known
      }
    }
    const out=[]
    for(const s of seq) {
      const at=timestamp(s.stamp)
      if(!at||at>until)continue
      const role=s.step_type===14?'ask':'say'
      const raw=text.get(s.idx)??(s.idx>lastIndex&&checked[role]?prefix(s,role):'')
      const t=excerpt(raw,role==='ask'?300:620)
      if(role==='ask'||t)out.push({at,role,text:t})
    }
    return out
  }finally{db.close()}
}

function codexLogs(wanted) {
  const root=path.join(home,'.codex','sessions')
  const byID=new Map()
  if(!fs.existsSync(root)||!wanted.size)return byID
  const walk=dir=>{
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      if(e.isDirectory()&&/^\d{2,4}$/.test(e.name)) walk(path.join(dir,e.name))
      if(!e.isFile()||!e.name.startsWith('rollout-')||!e.name.endsWith('.jsonl'))continue
      const id=e.name.slice(-42,-6).toLowerCase()
      if(wanted.has(id))byID.set(id,path.join(dir,e.name))
    }
  }
  walk(root)
  return byID
}
function codexTurns(file,until) {
  const out=[]
  if(!file)return out
  const fd=fs.openSync(file,'r')
  try {
    const buf=Buffer.alloc(256*1024)
    let tail='',discard=false,n
    const line=raw=>{
      if(!raw.includes('"response_item"')||!raw.includes('"message"')||(!raw.includes('"user"')&&!raw.includes('"final_answer"')&&!raw.includes('"commentary"')))return
      let obj
      try{obj=JSON.parse(raw)}catch{return}
      const p=obj.payload
      const at=Date.parse(obj.timestamp)
      if(!at||at>until||obj.type!=='response_item'||p?.type!=='message'||!Array.isArray(p.content))return
      const user=p.role==='user'
      if(!user&&(p.role!=='assistant'||!['final_answer','commentary'].includes(p.phase)))return
      const t=excerpt(p.content.filter(v=>v.type===(user?'input_text':'output_text')).map(v=>v.text).join(' '),user?300:620)
      if(t)out.push({at,role:user?'ask':p.phase==='final_answer'?'say':'update',text:t})
    }
    while((n=fs.readSync(fd,buf,0,buf.length,null))>0){
      // Split on LF bytes first so non-ASCII messages survive chunk boundaries.
      let offset=0
      for(let i=0;i<n;i++)if(buf[i]===10){
        if(!discard)line(Buffer.from(tail+buf.toString('latin1',offset,i),'latin1').toString())
        tail='';discard=false;offset=i+1
      }
      if(!discard)tail+=buf.toString('latin1',offset,n)
      if(tail.length>2*1024*1024){tail='';discard=true}
    }
    if(tail&&!discard)line(Buffer.from(tail,'latin1').toString())
  }finally{fs.closeSync(fd)}
  return out
}

export function enrich(sessions,until,stats) {
  const valid=sessions.filter(s=>uuid.test(s.key))
  const agy=valid.filter(s=>s.agent==='agy')
  const root=path.join(home,'.gemini','antigravity-cli')
  const file=path.join(root,'conversation_summaries.db')
  if(agy.length&&fs.existsSync(file)){
    const store=readDB(file)
    try{
      const requested=JSON.stringify(agy.map(s=>s.key))
      const nested=new Set(store.prepare('SELECT conversation_id FROM conversation_summaries WHERE non_top_level<>0 AND conversation_id IN (SELECT value FROM json_each(?))').all(requested).map(r=>r.conversation_id))
      const wanted=new Set(agy.filter(s=>!nested.has(s.key)).map(s=>s.key))
      const byID=new Map()
      const query='SELECT conversation_id,chunk_last_step,user_step_byte_offsets,agent_step_byte_offsets,user_body,agent_body FROM conversations_fts WHERE chunk_index>=0 AND conversation_id IN (SELECT value FROM json_each(?))'
      for(const r of store.prepare(query).iterate(JSON.stringify([...wanted]))) {
        if(!byID.has(r.conversation_id))byID.set(r.conversation_id,[])
        byID.get(r.conversation_id).push(r)
      }
      const info=store.prepare('SELECT title FROM conversation_summaries WHERE conversation_id=? AND non_top_level=0')
      for(const s of agy) {
        if(nested.has(s.key)){s.nested=true;continue}
        s.title=excerpt(info.get(s.key)?.title,100)
        try{s.messages=agyTurns(root,s.key,byID.get(s.key)||[],until)}
        catch{stats.skipped++}
      }
    }finally{store.close()}
  }
  const codex=valid.filter(s=>s.agent==='codex')
  const logs=codexLogs(new Set(codex.map(s=>s.key)))
  for(const s of codex) {
    try{s.messages=codexTurns(logs.get(s.key),until)}
    catch{stats.skipped++}
    s.title=excerpt(s.messages?.find(m=>m.role==='ask')?.text,88)
  }
}
