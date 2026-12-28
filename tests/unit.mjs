import { spawn } from 'node:child_process'

await Promise.all([1,2,3].map(shard=>new Promise(resolve=>{
  const child=spawn(process.execPath,[
    '--import','tsx','--test','--test-concurrency=3','--test-shard='+shard+'/3',
    'tests/*.test.ts',...process.argv.slice(2),
  ],{stdio:'inherit'})
  child.on('error',error=>{
    console.error('Could not start unit shard '+shard+'/3',error)
    process.exitCode=1
  })
  child.on('close',(status,signal)=>{
    if(status!==0){
      console.error('Failed unit shard '+shard+'/3 ('+(signal??status)+')')
      process.exitCode=1
    }
    resolve()
  })
})))
