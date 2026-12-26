#!/usr/bin/env node
// Pipe-only Codex stand-in for NativeSmoke. Never touches an account, model or network.
const {createInterface} = require('node:readline')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const home = process.env.HOME
assert(path.basename(home).startsWith('native-smoke-'))
assert.deepEqual(process.argv.slice(2), ['app-server','--listen','stdio://'])
assert(!Object.keys(process.env).some(k=>k.startsWith('GEJU_') || k.includes('API_KEY')))
const send = o=>process.stdout.write(JSON.stringify(o)+'\n')
for (const signal of ['SIGHUP','SIGTERM']) process.on(signal,()=>process.exit(0))
createInterface({input:process.stdin}).on('line', line=>{
  const {method,id,params} = JSON.parse(line)
  const reply = result=>send({id,result})
  switch(method) {
    case 'initialize':
      assert(params.capabilities.experimentalApi)
      reply({})
      break
    case 'initialized': break
    case 'account/read':
      reply({account:{type:'chatgpt'}})
      break
    case 'thread/start':
      assert(params.ephemeral && params.isolatedDynamicTools)
      assert.deepEqual(params.dynamicTools,[])
      assert.deepEqual(params.environments,[])
      reply({isolatedDynamicTools:true,modelProvider:'openai',instructionSources:[],
        thread:{id:'thread-a',ephemeral:true,environments:[],path:null,turns:[]}})
      break
    case 'turn/start': {
      const prompt=params.input[0].text
      assert(prompt.includes('Launch check passed') && prompt.includes('Protect offline mode'))
      assert(!prompt.includes('secret-marker') && !prompt.includes('private-other-project'))
      const data=prompt.split('\n').map(row=>JSON.parse(row))
      const source=data.find(row=>row.text.includes('Launch check passed'))
      const memory=data.find(row=>row.text.includes('Protect offline mode'))
      const report={headline:'Launch checks passed. Offline support remains a constraint.',
        items:[{kind:'progress',text:'The release notes agent finished its launch check.',sources:[source.id]},
               {kind:'decision',text:'Keep the offline workflow available.',sources:[memory.id]}]}
      reply({turn:{id:'turn-a',status:'inProgress'}})
      if(fs.existsSync(path.join(home,'hold-briefing'))) {
        fs.writeFileSync(path.join(home,'briefing-waiting'),String(process.pid))
        break
      }
      send({method:'item/completed',params:{threadId:'thread-a',turnId:'turn-a',
        item:{type:'agentMessage',phase:'final_answer',text:JSON.stringify(report)}}})
      send({method:'turn/completed',params:{threadId:'thread-a',turn:{id:'turn-a',status:'completed'}}})
      break
    }
    default: throw Error('Unexpected RPC')
  }
})
