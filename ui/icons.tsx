import * as React from 'react'

const paths = {
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  plus:'M5 12h14M12 5v14',
  close:'M6 6l12 12M18 6L6 18',
  arrow:'M4 12h15m-6-6 6 6-6 6',
  send:'M12 19V5m-6 6 6-6 6 6',
  down:'M6 9l6 6 6-6',
  up:'M6 15l6-6 6 6',
  right:'M9 6l6 6-6 6',
  sidebar:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2zM9 4v16',
  terminal:'M4 6l6 6-6 6m9-1h7',
  tab:'M3 7h7l2-3h6q2 0 2 2v2m1 0H3v10q0 2 2 2h14q2 0 2-2z',
  folder:'M3 18V6q0-2 2-2h5l2 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2zM3 10h18',
  open:'M3 18V6q0-2 2-2h5l2 3h7q2 0 2 2m-18 9 3-7h16l-3 8H5q-2 0-2-1z',
  x:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2zM12 4v16',
  y:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2zM3 12h18',
  expand:'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6',
  compress:'M10 4v6H4M20 10h-6V4M14 20v-6h6M4 14h6v6',
  check:'M4 12l5 5L20 6',
  branch:'M6 8V5m0 3v8m0 0a3 3 0 1 0 .01 0M6 16c0-7 12-1 12-8m0 0a3 3 0 1 0-.01 0M6 5a2 2 0 1 0-.01 0',
  board:'M3 5h5v14H3zM10 5h5v9h-5zM17 5h4v12h-4z',
  chief:'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM7 9h10M7 12.5h6',
  agent:'M4 8q0-2 2-2h12q2 0 2 2v10q0 2-2 2H6q-2 0-2-2zM12 6V3M2 11v4m20-4v4M9 12v2m6-2v2',
  search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0zm-2 4.6 5 5',
  gear:'M3 6h10m4 0h4M3 12h3m4 0h11M3 18h10m4 0h4M13 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  phone:'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2zM11 18h2',
  pin:'M13 3l8 8-4 1-4 4-1 4-8-8 4-1 4-4zM8 16l-5 5',
  lock:'M7 10V8a5 5 0 0 1 10 0v2M5 10h14v10H5zM12 14v2',
  bell:'M4 17h16l-2-3V9a6 6 0 1 0-12 0v5zM10 20q2 2 4 0',
  pencil:'M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4',
  copy:'M5 15H3V3h12v2M8 8h13v13H8z',
  retry:'M4 10A8 8 0 1 1 6 17M4 4v6h6',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  alert:'M12 4 2 20h20zM12 10v4m0 2.5v.25',
  stop:'M7 7h10v10H7z',
  pop:'M6 18 18 6M7 6h11v11',
  bolt:'M14 2 4 14h7l-1 8 10-12h-7z',
}
export type SymbolName = keyof typeof paths
export function Icon({ name, size=16 }:{ name:SymbolName; size?:number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" strokeWidth={1.65}
    fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]}/>
  </svg>
}
export function Mark() {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
    <path d="M2 1h7v4H5v10h4v4H2a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1zm16 0h-7v4h4v10h-4v4h7a1 1 0 0 0 1-1V2a1 1 0 0 0-1-1zM7 8h6v4H7z"/>
  </svg>
}
export function Tool({ name,label,hit,on,size=16,disabled }: {
  name:SymbolName; label:string; hit:()=>void; on?:boolean; size?:number; disabled?:boolean
}) {
  return <button className={'tool'+(on?' on':'')} aria-label={label} title={label} onClick={hit} disabled={disabled}>
    <Icon name={name} size={size}/>
  </button>
}
