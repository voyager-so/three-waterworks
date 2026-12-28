// Render the same time samples across revisions. Set TAKE for a second set,
// e.g. TAKE=after, and compare matching filenames side by side.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

const flags=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')flags.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
const take=process.env.TAKE??'surf'
if(!/^[a-z0-9_-]+$/i.test(take))throw Error('Invalid take label')
const output='artifacts/'+take
await mkdir(output,{recursive:true})
const server=await createServer({cacheDir:'artifacts/.sequence-cache',server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:flags})
  const page=await browser.newPage({viewport:{width:512,height:288}})
  page.setDefaultTimeout(150000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|shader compilation|invalid shader|binding conflict/i.test(m.text()))errors.push(m.text())
  })
  await page.goto(server.resolvedUrls.local[0]+'?manual&clean&scene=surf&reflections=off')
  await page.waitForSelector('[data-ready=yes]')
  const frames=[
    ['barrel-entry',.5,'barrel'],['barrel',.56,'barrel'],['barrel-run',.64,'barrel'],
    ['barrel-exit',.7,'barrel'],['crest',.56,'orbit'],['plunge',.63,'follow'],['impact',.67,'follow'],['eject',.71,'follow'],
    ['bore',.77,'follow'],['spread',.83,'orbit'],['shore',.91,'aerial'],['rewind',.67,'follow'],
  ]
  const labels=process.env.SURF_FRAMES?.split(',').map(x=>x.trim()).filter(Boolean)
  for(const name of labels??[])assert.ok(frames.some(([label])=>label===name),'Invalid frame: '+name)
  for(const [label,phase,mode] of frames){
    if(labels?.length&&!labels.includes(label))continue
    const result=await page.evaluate(async({phase,mode})=>{
      const clock=document.querySelector('#phase')
      document.querySelector('#camera').value=mode
      document.querySelector('#spray').checked=true
      clock.valueAsNumber=phase
      clock.dispatchEvent(new Event('input'))
      const lab=window.lab
      await lab.renderer.backend.device.queue.onSubmittedWorkDone()
      return {time:lab.ocean.time,phase:clock.valueAsNumber}
    },{phase,mode})
    assert.equal(result.time,0)
    assert.ok(Math.abs(result.phase-phase)<.005)
    await page.waitForTimeout(80)
    if(errors.length)throw Error(errors.slice(0,3).join('\n'))
    await page.screenshot({path:output+'/'+label+'.png'})
    console.log(label,result)
  }
}finally{
  await browser?.close()
  await server.close()
}
