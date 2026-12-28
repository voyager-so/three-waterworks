import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

assert.ok(process.env.CHROME,'Set CHROME to a WebGPU-capable Chrome executable')
const [kind='ocean']=process.argv.slice(2)
assert.ok(kind==='ocean'||kind==='bluewater')
const load=()=>{
  if(process.platform==='win32')return null
  return execFileSync('uptime',{encoding:'utf8'}).trim()
}
const started=load()
const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'})
await server.listen()
let browser
try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',msg=>{
    if(msg.type()==='error'||/validation error|invalid shader|shader compilation/i.test(msg.text()))errors.push(msg.text())
  })
  const base=server.resolvedUrls.local[0]
  await page.route(base+'quality-bench',route=>route.fulfill({
    contentType:'text/html',body:'<!doctype html><title>Water quality</title><link rel="icon" href="data:,">',
  }))
  await page.goto(base+'quality-bench')
  const adapter=await page.evaluate(async kind=>{
    const {makeQualityScene}=await import('/scripts/quality-scene.ts')
    window.bench=await makeQualityScene(kind)
    return window.bench.adapter
  },kind)
  const timings=[]
  for(const reverse of [false,true]){
    const stats=await page.evaluate(reverse=>window.bench.measure(reverse),reverse)
    timings.push(stats)
    console.table(stats.map(({quality,median,p90})=>({quality,median,p90})))
  }
  await page.evaluate(()=>window.bench.dispose())
  assert.deepEqual(errors,[])
  const report={kind,adapter,started,ended:load(),width:1920,height:1080,timings}
  await mkdir('artifacts/onboarding',{recursive:true})
  await writeFile('artifacts/onboarding/quality-'+kind+'.json',JSON.stringify(report,null,2)+'\n')
  console.log(report.adapter,report.started,report.ended)
}finally{
  await browser?.close()
  await server.close()
}
