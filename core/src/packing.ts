import type { Board, MemoryView } from '../../protocol/types.ts'
import { requireFact } from './domain.ts'

export const boardLimit=218*1024
const size=(item:unknown)=>Buffer.byteLength(JSON.stringify(item))

// Keep the cached memory projection immutable. Arrays and optional fields
// below are the only containers changed by the packet budget.
export function forBoard(v:MemoryView):MemoryView {
  return {...v,recent:v.recent.slice(),wake:v.wake.slice(),roots:v.roots.slice(),nodes:v.nodes?.slice(),
    matches:v.matches && {...v.matches,items:v.matches.items.slice()},
    focus:v.focus && {...v.focus,leaves:v.focus.leaves.slice()},disclosed:{...v.disclosed}}
}

// Arrays on the wire contain JSON values. Dropping one value removes its
// exact encoded size and, unless it was the last value, one comma.
export function packBoard(board:Board,limit=boardLimit):string {
  const encoded=JSON.stringify(board)
  let bytes=Buffer.byteLength(encoded)
  if(bytes<=limit)return encoded
  const {memory:m,tickets,tasks,chat,activity}=board
  function trim(rows:unknown[]|undefined,keep:number) {
    if(!rows || rows.length<=keep || bytes<=limit)return
    if(rows===activity && !board.activityTruncated) {
      bytes+=board.activityTruncated===false ? -1 : Buffer.byteLength(',"activityTruncated":true')
      board.activityTruncated=true
    }
    const section=rows===m.matches?.items ? m.matches : rows===m.focus?.leaves ? m.focus : null
    if(section && !section.truncated) {
      bytes+=section.truncated===false ? -1 : Buffer.byteLength(',"truncated":true')
      section.truncated=true
    }
    while(bytes>limit && rows.length>keep) {
      const removed=rows===chat || rows===m.wake ? rows.shift() : rows.pop()
      bytes-=size(removed)+(rows.length?1:0)
    }
  }
  function disclosures(keep:number) {
    const keys=Object.keys(m.disclosed)
    for(let i=0; bytes>limit && i<keys.length-keep; i++) {
      const key=keys[i]
      bytes-=size(key)+1+size(m.disclosed[key])+(i+1<keys.length?1:0)
      delete m.disclosed[key]
    }
  }
  trim(activity,60)
  trim(m.nodes,48)
  trim(m.recent,4)
  trim(chat,8)
  trim(tasks,8)
  trim(tickets,24)
  trim(activity,0)
  trim(m.nodes,0)
  trim(m.matches?.items,8)
  trim(chat,2)
  trim(tasks,2)
  trim(tickets,4)
  trim(m.recent,0)
  trim(m.matches?.items,1)
  disclosures(4)
  trim(m.focus?.leaves,1)
  disclosures(0)
  trim(tickets,0)
  trim(m.wake,2)
  // Under current input bounds these last fallbacks should never be
  // necessary. Preserve approval prompts intact even in the fallback.
  trim(chat,0)
  trim(tasks,0)
  trim(m.wake,0)
  trim(m.roots,0)
  const final=JSON.stringify(board)
  requireFact(Buffer.byteLength(final)<=limit,'oversized_board')
  return final
}
