import * as React from 'react'
import { useShortcuts } from './shortcut-labels'
import type { AgentSetupState, ChiefCli } from '../protocol/types.ts'
import { AgentSprite } from './agent-sprite'
import { post } from './bridge'
import { Icon } from './icons'

const chiefs:ChiefCli[] = ['codex','claude','agy']
const names = {codex:'Codex',claude:'Claude Code',agy:'Antigravity',gemini:'Gemini CLI'}
const auth = {
  missing:'Sign-in unknown', unknown:'Sign-in unknown', signedOut:'Signed out',
  apiKey:'Using an API key', chatgpt:'Signed in with ChatGPT'
}

// Follow discovery until a person chooses. If a refresh loses that CLI,
// require a new choice instead of silently saving a different preference.
function setupChoice(setup:AgentSetupState, picked?:ChiefCli) {
  const found=chiefs.filter(id=>setup.installed.includes(id))
  const signedIn=found.includes('codex') && setup.codexAuth==='chatgpt'
  const recommended=setup.recommended && found.includes(setup.recommended)
    ? setup.recommended : signedIn ? 'codex' : undefined
  const prior=found.includes(setup.preferred) ? setup.preferred : undefined
  const choice=picked ?? (!setup.firstRun && prior ? prior : recommended ?? prior ?? found[0])
  const selected=choice && found.includes(choice) ? choice : undefined
  return {found,signedIn,recommended,selected}
}

function CopyCommand({kind}:{kind:'login'|'install'}) {
  const command=kind==='login' ? 'codex login' : 'npm install -g @openai/codex'
  return <button className="setup-copy" data-command={kind}
    aria-label={'Copy '+command} title={'Copy '+command}
    onClick={()=>post('agentSetupCopy',{text:kind})}>
    <code>{command}</code><Icon name="copy" size={13}/>
  </button>
}

export function AgentSetup({setup}:{setup:AgentSetupState}) {
  const {keys}=useShortcuts()
  const [picked,setPicked]=React.useState<ChiefCli>()
  const {firstRun,checking,installed,preferred,running,codexAuth}=setup
  const {found,signedIn,recommended,selected}=setupChoice(setup,picked)
  const heading=React.useRef<HTMLHeadingElement>(null)
  React.useLayoutEffect(()=>{ heading.current?.focus({preventScroll:true}) },[])

  const status=(id:ChiefCli|'gemini')=>{
    if (checking) return 'Checking…'
    if (!installed.includes(id)) return 'Not detected'
    return id==='codex' ? auth[codexAuth] : 'Detected'
  }
  return <section className="panel agent-setup" aria-labelledby="setup-heading" data-auth={setup.codexAuth} data-checking={checking}>
    <div className="setup-body">
      <header>
        <div className="row">
          <span className="eyebrow">{firstRun?'Welcome to Geju':'Agent setup'}</span>
          <div className="grow"/>
          <button className="subtle setup-settings" onClick={()=>post('agentSetupSettings')}>
            <Icon name="gear" size={14}/>Settings
          </button>
        </div>
        <h1 id="setup-heading" ref={heading} tabIndex={-1}>Choose your Chief</h1>
        <p>Chief can read status and terminal output across workspaces. Choose the agent to start when you open Chief{keys.chief && <> with <kbd>{keys.chief}</kbd></>}.</p>
      </header>

      <div className="setup-scan row">
        <h2 id="setup-providers">Command-line agents</h2>
        <div className="grow"/>
        <button className="plain setup-refresh" disabled={checking} onClick={()=>post('agentSetupRefresh')}>
          <Icon name="retry" size={13}/>{checking?'Checking…':'Refresh'}
        </button>
      </div>
      <div className="setup-agents" role="group" aria-labelledby="setup-providers" aria-busy={checking}>
        {chiefs.map(id=>{
          const detected=found.includes(id)
          const chosen=selected===id
          return <label key={id} className="setup-agent" data-selected={chosen} data-detected={detected}>
            <input type="radio" name="chief" value={id} disabled={checking || !detected}
              checked={chosen} onChange={()=>setPicked(id)} onClick={()=>setPicked(id)}/>
            <AgentSprite agent={id} status="ready" size={21}/>
            <span className="setup-name">
              <b>{names[id]}</b>
              {!checking && detected && (!firstRun && preferred===id
                ? <small>Current</small> : recommended===id && (id!=='codex' || signedIn) && <small>Recommended</small>)}
            </span>
            <span className="setup-state" data-authenticated={!checking && id==='codex' && signedIn}>
              {status(id)}
            </span>
          </label>
        })}
        <div className="setup-agent setup-worker" data-detected={installed.includes('gemini')}>
          <AgentSprite agent="gemini" status="ready" size={21}/>
          <span className="setup-name"><b>{names.gemini}</b><small>Worker only</small></span>
          <span className="setup-state">{status('gemini')}</span>
        </div>
      </div>
      <div className="setup-hint" role="status">
        {checking ? 'Checking this Mac for installed agents…' : picked && !selected
          ? names[picked]+' was not detected. Refresh or choose another agent.'
          : !found.length ? 'No Chief detected. You can skip setup and use the terminal.'
          : running ? 'Your current Chief stays open. Restart Chief to use a new selection.'
          : 'Only Codex sign-in is checked. Other agents may ask you to sign in at launch.'}
      </div>

      <section className="setup-brief" aria-labelledby="setup-brief-heading">
        <div className="row">
          <Icon name="layers" size={15}/>
          <h2 id="setup-brief-heading">Brief me with Codex</h2>
          <span>Optional</span>
        </div>
        <p>Open Manifold{keys.board && <> with <kbd>{keys.board}</kbd></>} and enable briefings for one workspace. Choose <b>Brief me</b> to review what goes to Codex before each run. This works with any Chief.</p>
        {!checking && !signedIn && <>
          <p>{!installed.includes('codex')
            ? 'In a terminal with npm, install Codex and run the login command.'
            : codexAuth==='apiKey'
              ? 'Codex uses API billing. To switch to ChatGPT, run codex logout first. This clears the CLI login for other terminals too.'
              : codexAuth==='signedOut' ? 'Run the login command in a terminal.'
              : 'If you’re already signed in, refresh to check again. Otherwise, run the login command in a terminal.'}
            {' '}Choose <b>Sign in with ChatGPT</b>, then return here and refresh.</p>
          <div className="setup-commands row">
            <span>Copy</span>
            {!installed.includes('codex') && <CopyCommand kind="install"/>}
            <CopyCommand kind="login"/>
          </div>
        </>}
        <p>Briefings count toward Codex usage. The API key in Settings is for reviewed OpenAI requests.</p>
      </section>

      <footer className="setup-actions row">
        <button className={(found.length || checking?'subtle':'primary')+' setup-skip'} onClick={()=>post('agentSetupFinish',{text:''})}>
          {firstRun?(found.length || checking?'Skip for now':'Continue to terminal'):'Keep current settings'}
        </button>
        <div className="grow"/>
        {found.length>0 && <button className="primary setup-finish" disabled={checking || !selected}
          onClick={()=>{ if (selected && !checking) post('agentSetupFinish',{text:selected}) }}>
          {selected?'Use '+names[selected]+' as Chief':'Choose an agent'}<Icon name="arrow" size={15}/>
        </button>}
      </footer>
    </div>
  </section>
}
