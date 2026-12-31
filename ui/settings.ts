import type { DesktopSnapshot, SummarySettingsState } from '../protocol/types.ts'

export const providerNames:Record<string,string> = {
  codex:'Codex', agy:'Antigravity', claude:'Claude Code', gemini:'Gemini CLI'
}

const failures = {
  login:'Sign in required', limit:'Usage limit reached', timeout:'Timed out',
  unsupported:'CLI unsupported', protocol:'Unexpected response',
  unavailable:'Worker unavailable', failed:'Last run failed'
}

export function summaryStatus(sum:SummarySettingsState) {
  const choice = sum.target ?? (sum.provider==='auto' ? sum.available[0] : sum.provider)
  const name = providerNames[choice]
  if(sum.provider==='off' || sum.disabled)
    return {target:'', label:sum.disabled?'Disabled by environment':'Text only', tone:''}
  if(!name || !sum.available.includes(choice))
    return {target:choice || '', label:(name ? name+' unavailable' : 'No CLI found')+' · Text only', tone:'warn'}
  if(sum.activeProvider!==choice) return {target:choice, label:name+' · No result yet', tone:''}
  if(sum.failure) return {target:choice, label:name+' · '+failures[sum.failure]+' · Text fallback', tone:'warn'}
  return {target:choice, label:'Last run · '+name+(sum.activeModel?' · '+sum.activeModel:''), tone:'on'}
}

export function notificationMode(n:NonNullable<DesktopSnapshot['desktopNotifications']>) {
  return !n.enabled ? 'off' : n.sound ? 'sound' : 'silent'
}

export function configIssue(cfg:DesktopSnapshot['userConfig']) {
  if(cfg?.state==='invalid') return 'Geju can’t read config.json. Fix the file and reload it to edit these settings.'
  if(cfg?.state==='changed') return 'Config changed outside Geju. Reload it before editing.'
  return ''
}
