import * as React from 'react'
import type { BriefingState, DesktopSnapshot, Space } from '../protocol/types.ts'
import { act, post, title } from './bridge'
import { briefingSources, briefingTarget, type BriefReport } from './briefing'
import { Icon } from './icons'

function coverage(count:number) {
  return count ? count+' reply excerpt'+(count===1?'':'s') : 'Status & memory only'
}

function BriefToggle({state, name, settings=false}:{state:BriefingState; name:string; settings?:boolean}) {
  const { workspace, enabled }=state
  const label=enabled?'Turn off & clear':settings?'Enable…':'Enable briefings…'
  return <button
    className={enabled?'plain brief-disable':'plain brief-enable'}
    title={enabled?'Cancel any run and clear local excerpts and the report for '+name:
      'Review how Geju collects final answers for '+name+' before enabling'}
    aria-label={(enabled?'Turn off and clear':'Enable')+' Codex briefings for '+name}
    onClick={()=>post('briefEnable',{workspace,enabled:!enabled})}
  >{label}</button>
}

function BriefCancel({workspace}:{workspace:string}) {
  return <button className="plain brief-cancel" onClick={()=>post('briefCancel',{workspace})}>Cancel</button>
}

export function BriefSettings({s}:{s:DesktopSnapshot}) {
  const target=briefingTarget(s,s.current)
  if (!target) return null
  const {w,state}=target
  const name=title(w)
  return <div className="setting brief-settings" data-workspace={w.id}>
    <div className="setting-copy">
      <div className="setting-head">
        <b>Standup briefings (Codex)</b>
        <span className="setting-tag">Claude · Codex excerpts</span>
        {state.enabled && <span className="setting-tag on">On</span>}
      </div>
      <p>Generates a one-click executive summary of what happened in <b>{name}</b> using your local Codex sign-in (no API key needed).</p>
      {state.enabled && <p className="setting-status" role="status">{state.busy?'Preparing briefing…':'On until quit'} · {coverage(state.count)}</p>}
      {state.error && !state.busy && <p className="brief-error" role="status">{state.error}</p>}
      <details className="setting-more">
        <summary>How it works</summary>
        <ul>
          <li>Collects short excerpts of final answers from Claude and Codex sessions in this workspace (up to 12) alongside pane status and OptMem memory. Never sends raw terminal scrollback.</li>
          <li>Run manually from <b>Chief → Briefing</b> after inspecting the exact payload — no automatic background runs.</li>
          <li>Uses your ChatGPT sign-in through Codex and may count toward usage. Local excerpts and reports clear when turned off or on quit.</li>
        </ul>
      </details>
    </div>
    <div className="setting-actions">
      {state.busy && <BriefCancel workspace={w.id}/>}
      <BriefToggle state={state} name={name} settings/>
    </div>
  </div>
}

const kinds={progress:'Progress',decision:'Decision',risk:'Risk'}
const stamp=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})

function Report({report,w,onMemory}:{report:BriefReport; w:Space; onMemory:(id:string)=>void}) {
  const sources=briefingSources(w,report)
  return <details className="brief-report" open>
    <summary>
      <Icon name="right" size={13}/>
      <b dir="auto">{report.headline}</b>
      <time title="Last generated briefing">{stamp.format(report.at)}</time>
    </summary>
    <ul>
      {report.items.map((item,i)=><li key={i} data-kind={item.kind}>
        <span className="brief-kind">{kinds[item.kind]}</span>
        <div>
          <span dir="auto">{item.text}</span>
          {Array.from(new Set(item.sources)).map(id=>{
            const source=sources.get(id)
            const pane=source?.pane
            if (source?.memory) return <button key={id} className="brief-source brief-memory"
              title={'Open Memory for '+title(w)} onClick={()=>onMemory(w.id)}>
              <span className="truncate">{source.title || 'Memory'}</span>
              <Icon name="right" size={10}/>
            </button>
            const name=source?.title || pane?.alias || pane?.title || 'Source'
            return <button key={id} className="brief-source" disabled={!pane}
              title={pane?'Open '+name:name+' · The original pane is unavailable'}
              onClick={()=>pane && act('select',pane)}>
              <span className="truncate">{name}</span>
              {pane?<Icon name="pop" size={10}/>:' · unavailable'}
            </button>
          })}
        </div>
      </li>)}
    </ul>
  </details>
}

export function CodexBrief({s,onMemory}:{s:DesktopSnapshot; onMemory:(id:string)=>void}) {
  const target=briefingTarget(s,s.chiefDeck?.scope || '')
  if (!target) return null
  const {w,state}=target
  const {enabled,count,busy,error,report}=state
  const name=title(w)
  return <section className="codex-brief" data-workspace={w.id} aria-label={'Codex briefing for '+name}>
    <div className="brief-toolbar row">
      <div className="brief-scope row" title={name+' · '+w.home}>
        <span>Codex</span>
        <Icon name="folder" size={13}/>
        <b className="truncate">{name}</b>
      </div>
      {enabled && <span className="brief-coverage" role="status">
        {busy?'Preparing briefing…':coverage(count)}
      </span>}
      {!enabled ? <BriefToggle state={state} name={name}/> :
        busy ? <BriefCancel workspace={w.id}/> :
        <button className="primary brief-request"
          aria-label={'Brief me on '+name+' with Codex'}
          title={'Review the exact context before one Codex run for '+name}
          onClick={()=>post('briefRequest',{workspace:w.id})}
        >Brief me…</button>}
    </div>
    {error && !busy && <p className="brief-error" role="status">{error}</p>}
    {enabled && report && <Report key={w.id+':'+report.at} report={report} w={w} onMemory={onMemory}/>}
  </section>
}
