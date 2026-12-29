import * as React from 'react'
import type { CompletionColor } from '../protocol/types.ts'
import { post } from './bridge'
import { Icon } from './icons'

// Keep status text legible on dark surfaces even with a very dark custom color.
// The swatch and ring retain the chosen hue.
export function noticeInk(hex:string) {
  const rgb=parseInt(hex.slice(1),16)
  const level=(rgb>>16)*.299 + (rgb>>8 & 255)*.587 + (rgb & 255)*.114
  if (level>=150) return hex
  return `color-mix(in srgb,${hex},white ${Math.ceil(100*(150-level)/(255-level))}%)`
}

function effectiveRgb(hex:string, lifted:boolean):[number,number,number] {
  const rgb=parseInt(hex.slice(1),16)
  let r=rgb>>16 & 255, g=rgb>>8 & 255, b=rgb & 255
  if (lifted) {
    const level=r*.299 + g*.587 + b*.114
    if (level<150) {
      const t=Math.ceil(100*(150-level)/(255-level))/100
      r+=(255-r)*t; g+=(255-g)*t; b+=(255-b)*t
    }
  }
  return [r,g,b]
}

function relativeLuminance([r,g,b]:[number,number,number]) {
  const lin=(c:number)=>{ const s=c/255; return s<=.04045 ? s/12.92 : Math.pow((s+.055)/1.055,2.4) }
  return .2126*lin(r) + .7152*lin(g) + .0722*lin(b)
}

// Auto-select white vs dark foreground ink for filled badges and swatches based
// on perceptual relative luminance (keeps white on saturated warm/cool fills like
// Sunset, Coral, Blue, and Nightfall; switches to dark ink on truly light fills
// like White, Lime, Citrus, Aqua, and Apricot).
export function contrastInk(start:string, end=start, lifted=true) {
  const lum=(relativeLuminance(effectiveRgb(start,lifted)) + relativeLuminance(effectiveRgb(end,lifted)))/2
  return lum>=.52 ? '#171513' : '#ffffff'
}

// This sample lives entirely inside the settings scroller. It never creates
// a terminal, reads a real pane or sends synthetic completion events.
function Arrival() {
  return <div className="arrival" aria-hidden="true">
    <i className="arrival-glow"/>
    <svg width="100%" height="100%">
      {[28,78].map((head,index)=><g key={head} stroke={index?'var(--ink-b)':'var(--ink-a)'}>
        {[[26,.16],[16,.24],[9,.4],[4,.8],[1,1]].map(([length,opacity])=>
          <rect key={length} width="100%" height="100%" rx="5" pathLength="100"
            strokeDasharray={`0 ${head-length} ${length} ${100-head}`}
            opacity={opacity} stroke={length===1?'white':undefined} strokeWidth={length===1?3.5:2}/>)}
      </g>)}
    </svg>
  </div>
}

function normalizeHex(value:string) {
  const hex=value.trim().replace(/^#/,'').toLowerCase()
  if (/^[a-f0-9]{3}$/.test(hex)) return '#'+[...hex].map(x=>x+x).join('')
  if (/^[a-f0-9]{6}$/.test(hex)) return '#'+hex
}

const examples = {
  result:{ label:'Result ready', line:'✓ 12 tests passed', prompt:'❯ ▋', hint:'Your color marks an unread result. Opening the pane clears the glow.' },
  input:{ label:'Needs input', line:'Update test snapshots?', prompt:'[y/N] ▋', hint:'Coral stays still while a question awaits your attention.' },
  activity:{ label:'Activity', line:'Running 12 tests…', prompt:'4 workers', hint:'A quiet dot marks terminal activity. It never adds to the unread count.' },
}
type Example = keyof typeof examples
type Props = {selected:CompletionColor; palette:CompletionColor[]}
export function CompletionSettings({selected,palette}:Props) {
  const [hover,setHover]=React.useState<CompletionColor>()
  const [text,setText]=React.useState<string>()
  const [replay,setReplay]=React.useState(0)
  const [example,setExample]=React.useState<Example>('result')
  const signal = hover || text!==undefined ? 'result' : example
  const sample = examples[signal]
  const custom=text===undefined ? undefined : normalizeHex(text)
  const preview=hover ?? (custom ? {key:custom,name:'Custom',start:custom,end:custom} : selected)
  const apply=(value:string)=>{
    setExample('result')
    if(value!==selected.key) post('completionColor',{text:value})
  }
  const commit=()=>{
    if (custom) apply(custom)
    setText(undefined)
  }
  const style={'--signal-a':preview.start,'--signal-b':preview.end,'--status-ink':noticeInk(preview.start)} as React.CSSProperties
  return <section className="completion" style={style} aria-label="Completion signal">
    <div className="row">
      <div className="grow">
        <b>Completion signal</b>
        <p>Pick a color for unread results. Questions use a separate, steady coral outline.</p>
      </div>
      <button className="plain replay" onClick={()=>{setExample('result');setReplay(n=>n+1)}} aria-label="Replay completion signal">
        <Icon name="retry" size={13}/>Replay
      </button>
    </div>
    <div className="completion-controls">
      <div className="completion-preview" data-example={signal} aria-label={sample.label+' preview'}>
        <div className="row">
          <Icon name="agent" size={14}/>Run tests<span className="grow"/>
          <span className="example-status"><i className={signal==='activity'?'activity-dot':'dot'}/>{sample.label}</span>
        </div>
        <div className="example-terminal">
          <span>❯ npm test</span>
          <span>{sample.line}</span>
          <span>{sample.prompt}</span>
          {signal==='result' && <Arrival key={preview.key+'-'+replay}/>}
        </div>
      </div>
      <div className="completion-picker">
        <div className="row">
          <b>{preview.name}</b>
          <span className="grow"/>
          {hover && hover.key!==selected.key ? <span>Preview</span> : preview.key==='white' && <span>Default</span>}
        </div>
        <div className="completion-swatches" role="group" aria-label="Completion colors"
          onPointerLeave={()=>setHover(undefined)}>
          {palette.map(color=><button key={color.key} type="button"
            style={{background:`linear-gradient(125deg,${color.start} 12%,${color.end} 86%)`,color:contrastInk(color.start,color.end,false)}}
            title={color.name} aria-label={color.name} aria-pressed={selected.key===color.key}
            onPointerEnter={()=>setHover(color)}
            onClick={()=>{setHover(undefined);apply(color.key);setReplay(n=>n+1)}}>
            {selected.key===color.key && <Icon name="check" size={14}/>}
          </button>)}
          <div className={'completion-custom'+(selected.key.startsWith('#')?' picked':'')}
            onPointerEnter={()=>setHover(undefined)}>
            <label title="Choose custom color">
              <input type="color" aria-label="Custom completion color" value={selected.start}
                onChange={e=>apply(e.target.value)}/>
              <Icon name="dropper" size={14}/>
            </label>
            <input type="text" aria-label="Custom hex color" maxLength={7} spellCheck={false}
              autoComplete="off" value={text??(selected.key.startsWith('#')?selected.start:'')}
              placeholder="Custom" aria-invalid={!!text&&!custom}
              onChange={e=>setText(e.target.value)} onFocus={e=>e.target.select()}
              onBlur={commit} onKeyDown={e=>{
                if(e.key==='Enter') e.currentTarget.blur()
                if(e.key==='Escape') { e.stopPropagation(); setText(undefined) }
              }}/>
          </div>
        </div>
        <p>Hover to preview. Click to apply.</p>
      </div>
    </div>
    <div className="example-options" role="group" aria-label="Preview pane states">
      {(Object.keys(examples) as Example[]).map(kind=><button type="button" key={kind}
        data-example={kind} aria-pressed={signal===kind} onClick={()=>{setExample(kind);setReplay(n=>n+1)}}>
        <i className={kind==='activity'?'activity-dot':'dot'}/>{examples[kind].label}
      </button>)}
    </div>
    <p>{sample.hint}</p>
  </section>
}
