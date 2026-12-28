import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {mkdir,writeFile,rename,readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {profileOptions,checkDevice,measureAll} from './profile-report.ts'

const options=profileOptions(process.argv.slice(2))
const {directory,width,height,frames,warmup,start,software}=options
const args=['--enable-unsafe-webgpu']
if(software)args.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
// Archives can run without .git. Fingerprint the sources and lockfile
// directly, including local edits, before starting the dev server.
const source=createHash('sha256')
const files=['index.html','package-lock.json','scripts/profile.mjs','scripts/profile-report.ts','scripts/capture-options.ts']
for(const root of ['demo','src']){
  for(const name of await readdir(root,{recursive:true}))
    if(/\.(ts|css)$/.test(name))files.push(root+'/'+name.replaceAll('\\','/'))
}
for(const name of files.sort())source.update(name+'\0').update(await readFile(name)).update('\0')
await mkdir(directory)
const path=join(directory,'report.json')
const report={schema:1,mode:software?'validation-only':'hardware',options,args,
  started:new Date().toISOString(),platform:process.platform,arch:process.arch,node:process.version,
  sourceSHA256:source.digest('hex'),
  status:'running',entries:[]}
async function save(){
  await writeFile(path+'.tmp',JSON.stringify(report,null,2)+'\n')
  await rename(path+'.tmp',path)
}
await save()
let server,browser
const limit=300000
async function measure(entry){
  // Separate contexts avoid carrying motion, camera and generated histories
  // from the wall run into the timestamped samples.
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|invalid shader|binding conflict|shader compilation/i.test(m.text()))
      errors.push(m.text())
  })
  async function sample(){
    await page.goto(server.resolvedUrls.local[0]+'?manual&clean&'+entry.preset,{timeout:limit})
    await page.waitForFunction(()=>document.querySelector('[data-ready=yes]')!==null||
      document.querySelector('#state')?.textContent?.startsWith('Could not start'),null,{timeout:limit})
    const device=entry.device=await page.evaluate(()=>{
      if(!window.lab)throw Error(document.querySelector('#state').textContent)
      const d=window.lab.renderer.backend.device
      d.lost.then(info=>console.error('Device lost',info.message))
      const {vendor,architecture,description,device,isFallbackAdapter}=d.adapterInfo
      return {vendor,architecture,description,device,isFallbackAdapter,
        timestampQuery:d.features.has('timestamp-query'),userAgent:navigator.userAgent}
    })
    checkDevice(device,software)
    const data=await page.evaluate(async({metric,start,frames,warmup})=>{
      const lab=window.lab
      const gpu=lab.renderer.backend.device
      // A hidden tab can suspend RAF until the tab becomes visible again.
      let hidden=document.hidden
      document.addEventListener('visibilitychange',()=>{hidden ||= document.hidden})
      if(start)await lab.capture(start)
      await gpu.queue.onSubmittedWorkDone()
      const result=metric==='gpu'?await lab.profile({frames,warmup}):
        await lab.benchmark({frames,warmup,cadence:metric==='cadence'})
      await gpu.queue.onSubmittedWorkDone()
      const state=document.querySelector('#state')
      if(!state.hidden)throw Error(state.textContent)
      if(hidden||document.hidden)throw Error('Hidden benchmark tab')
      return result
    },{metric:entry.metric,start,frames,warmup})
    if(errors.length)throw Error(errors.slice(0,3).join('\n'))
    return data
  }
  let timer
  try{
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Measurement timed out')),limit)})
    return await Promise.race([sample(),timeout])
  }finally{
    clearTimeout(timer)
    await page.close()
  }
}
try{
  server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args,headless:!options.headed})
  report.browser=browser.version()
  console.log(report.mode,width+'x'+height,path)
  const entries=await measureAll(options,measure,async rows=>{
    report.entries=rows
    await save()
    const {metric,preset,error,summary:s}=rows.at(-1)
    if(error)return console.error(metric,preset,error)
    const budget=s.cadence?s.cadence.fps.toFixed(2)+' fps, long intervals '+s.cadence.longIntervals+'/'+s.n:
      s.budget?'over budget '+s.budget.over+'/'+s.n:'budget withheld'
    console.log(metric,preset,'p50/p95 ms',s.p50.toFixed(2),s.p95.toFixed(2),budget)
    if(!software)for(const pass of s.passes.slice(0,3))
      console.log('  ',pass.name,'p95 ms',pass.p95.toFixed(2),'observed',pass.n+'/'+s.n)
  })
  report.status=entries.some(e=>e.error)?entries.some(e=>e.summary)?'partial':'failed':'complete'
  if(report.status!=='complete')process.exitCode=1
}catch(error){
  report.status='failed'
  report.error=String(error)
  throw error
}finally{
  try{await save()}finally{
    try{await browser?.close()}finally{await server?.close()}
  }
}
