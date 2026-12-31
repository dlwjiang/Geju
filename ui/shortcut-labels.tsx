import * as React from 'react'

export const ShortcutLabels = React.createContext<Record<string,string>>({})

export function useShortcuts() {
  const keys = React.useContext(ShortcutLabels)
  function hint(label:string, action:string) {
    return keys[action] ? label+'  '+keys[action] : label
  }
  return {keys, hint}
}
