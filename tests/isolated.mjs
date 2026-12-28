import { spawn } from 'node:child_process'
import { mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { starts } from './study-groups.mjs'

const requested=process.argv.slice(2)
const groups=requested.length?[...new Set(requested)]:Object.keys(starts)
for(const group of groups){
  if(!Object.hasOwn(starts,group))throw Error('Unknown smoke group '+group)
}
const concurrency=Number(process.env.SMOKE_CONCURRENCY??3)
if(!Number.isSafeInteger(concurrency)||concurrency<1)
  throw Error('SMOKE_CONCURRENCY must be a positive integer')

const browser=fileURLToPath(new URL('./browser.mjs',import.meta.url))
const cache=await mkdtemp(join(tmpdir(),'three-waterworks-smoke-'))
const failures=[]
async function run(group){
  const start=performance.now()
  console.log('Starting',group)
  return new Promise(resolve=>{
    const child=spawn(process.execPath,[browser],{
      env:{...process.env,SMOKE_GROUP:group,SMOKE_VITE_CACHE:join(cache,group)},stdio:'inherit',
    })
    child.on('error',error=>console.error(group,error))
    child.on('close',(status,signal)=>{
      if(status===0)console.log('Passed',group,Math.round((performance.now()-start)/1000)+'s')
      else failures.push(group+' ('+(signal??status)+')')
      resolve()
    })
  })
}
try{
  await Promise.all(Array.from({length:Math.min(concurrency,groups.length)},async()=>{
    while(groups.length)await run(groups.shift())
  }))
}finally{
  await rm(cache,{recursive:true,force:true})
}
if(failures.length)throw Error('Failed smoke groups: '+failures.join(', '))
