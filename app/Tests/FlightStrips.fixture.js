// Deterministic local fixture for the production React view. No agents or network.
(() => {
  let id=0
  const root='/Users/fixture/Documents/GitHub/'
  function space(name,repo,rows,branch='') {
    const home=root+repo
    const panes=rows.map(([title,status,mins,path='',ports=[]])=>{
      const shell=status==='shell' || status==='serving'
      return {id:'pane'+(++id),incarnation:'1',attention:'0',alias:'',title,terminalTitle:title,
        agent:shell?'shell':'codex',cwd:home+(path?'/'+path:''),status,changedAt:Date.now()-mins*60_000,
        ports,workers:0,unread:false,branch,questions:[],notice:'',stale:false,resumable:''}
    })
    return {name,home,id:repo,panes,pinned:false,active:panes[0].id,
      tree:{key:'tree-'+repo,tabs:panes.map(p=>p.id),tab:0}}
  }
  const workspaces=[
    space('Atlas - AI Research','Atlas',[
      ['AI Models for Teaching Go','ready',2880,'',[51373,51430]],
      ['App Design Review and Awards','ready',2880,'apps/design-lens'],
      ['Review decisions in the single pass algorithm','ready',7200],
      ['Code Explanation and Review','ready',7200],
      ['zsh','shell',0,'apps/research-lens'],
      ['zsh','shell',0,'apps/graph'],
    ],'main'),
    space('Mobile & Cloud Migration','Mobile',[
      ['MCP Implementation Best Practices','ready',1200],
      ['Mobile Input Bug Audit','ready',1200],
      ['iOS Drag and Drop Overlap Bug','ready',1200],
      ['Migrate Domain from Squarespace to Cloudflare','ready',1200],
      ['Mobile Marketing Layout Options','ready',2880],
      ['zsh','shell',0],
      ['zsh','shell',0,'marketing/site'],
    ]),
    space('Geju','geju',[
      // Rows older than one minute use a shared 15-second clock.
      ['⠴ Audit plan and summarize findings | geju','running',1.5],
      ['Research cmux direction and keyboard shortcuts','ready',180],
      ['npm run dev','shell',0],
    ]),
    space('Research - Stock Analyzer','stock-analyzer',[
      ['Add Premium features','ready',2880],
      ['Research dashboards and economics','ready',2880],
      ['Formatting improvements','ready',2880],
      ['Digest Layout Bug Fix','ready',12960],
      ['Adding an interactive chart','ready',12960],
      ['Creating a Project Workflow','ready',12960],
      ['zsh','shell',0],
    ]),
    space('Studio','Studio',[
      ['Mobile Pull To Sync and Mac Sidebar Resize','ready',240],
      ['Sidebar keyboard shortcuts','ready',1200],
      ['Website configuration and deployment','ready',2880],
      ['zsh','shell',0],
      ['npm run dev','serving',1,'',[5173,52143]],
    ]),
  ]
  Object.assign(workspaces[0].panes[3],{agent:'gemini',status:'running',changedAt:Date.now()-90_000})
  Object.assign(workspaces[1].panes[0],{agent:'claude',status:'swarm',workers:2,changedAt:Date.now()-150_000})
  Object.assign(workspaces[3].panes[2],{status:'running',stale:true})
  Object.assign(workspaces[0].panes[1],{unread:true,attentionReason:'input',status:'approve'})
  Object.assign(workspaces[1].panes[1],{unread:true,attentionReason:'manual'})
  Object.assign(workspaces[2].panes[1],{unread:true,attentionReason:'result',status:'done'})
  window.gejuReceive({generation:window.gejuDocument,layout:'1',profile:'geju DEV',mode:'terminal',
    completionColor:{key:'solar',name:'Sunset',start:'#ffcd67',end:'#ff546e'},
    sidebar:448,sidebarVisible:true,theme:'luminance',workspaces,current:'geju',active:workspaces[2].active,
    navigation:{back:true,forward:false},controller:{status:'ready'},reviews:[],relay:{},board:{}})
})()
