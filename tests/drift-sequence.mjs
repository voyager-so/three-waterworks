import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdir } from 'node:fs/promises'
const flags=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')flags.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
const out='artifacts/'+(process.env.TAKE??'drift')
await mkdir(out,{recursive:true})
const server=await createServer({cacheDir:'artifacts/.drift-cache',server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:flags})
  const page=await browser.newPage({viewport:{width:512,height:288}})
  page.setDefaultTimeout(180000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|shader compilation|invalid shader|binding conflict/i.test(m.text()))errors.push(m.text())
  })
  await page.goto(server.resolvedUrls.local[0]+'?manual&clean&scene=offshore')
  await page.waitForSelector('[data-ready=yes]')
  if(process.env.CHECK_LACE)console.log(await page.evaluate(async()=>{
    const {checkWhitecaps}=await import('/tests/whitecaps-gpu.ts')
    return checkWhitecaps(window.lab.renderer)
  }))
  if(!process.env.SKIP_COMPARE)console.log(await page.evaluate(async()=>{
    const {checkDrift}=await import('/tests/drift-gpu.ts')
    return checkDrift(window.lab.renderer)
  }))
  for(const [label,n] of [['start',0],['next',7],['crest',14]]){
    await page.evaluate(async n=>{
      window.lab.ticks(n)
      await window.lab.renderer.backend.device.queue.onSubmittedWorkDone()
    },n)
    await page.waitForTimeout(80)
    if(errors.length)throw Error(errors.slice(0,3).join('\n'))
    await page.screenshot({path:out+'/'+label+'.png'})
    console.log(label)
  }
}finally{
  await browser?.close()
  await server.close()
}
