import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

assert.ok(process.env.CHROME,'Set CHROME to a WebGPU-capable Chrome executable')
const server=await createServer({cacheDir:'node_modules/.vite-onboarding',optimizeDeps:{include:['react','react-dom/client','react/jsx-dev-runtime','@react-three/fiber','three']},server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'})
await server.listen()
let browser
try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  const page=await browser.newPage({viewport:{width:1280,height:720}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',msg=>{
    if(msg.type()==='error'||/validation error|invalid shader|shader compilation/i.test(msg.text()))errors.push(msg.text())
  })
  const base=server.resolvedUrls.local[0]
  page.setDefaultTimeout(20_000)
  const frames=(n=8)=>page.evaluate(async n=>{
    for(let i=0;i<n;i++)await new Promise(requestAnimationFrame)
  },n)
  await page.goto(base+'tests/react-lifecycle.html')
  await page.waitForFunction(()=>window.counts?.motion)
  const glb=await page.evaluate(()=>window.floatGLB())
  assert.equal(glb.points.length,4)
  assert.deepEqual(glb.points.map(([x,,z])=>[x,z]),[[-.28,-.28],[-.28,.28],[.28,-.28],[.28,.28]])
  assert.ok(glb.y<.5)
  const first=await page.evaluate(()=>({...window.counts}))
  assert.equal(first.attached-first.disposed,1)
  assert.ok(first.lighting&&first.ordering)
  await page.getByRole('button',{name:'Toggle water'}).click()
  await page.waitForFunction(()=>window.counts.attached===window.counts.disposed)
  await page.getByRole('button',{name:'Toggle water'}).click()
  await page.waitForFunction(n=>window.counts.attached>n&&window.counts.attached-window.counts.disposed===1,first.attached)
  await frames()
  const remount=await page.evaluate(()=>({...window.counts}))
  await page.getByRole('button',{name:'Toggle water'}).click()
  await page.waitForFunction(()=>window.counts.attached===window.counts.disposed)
  await page.getByRole('button',{name:'Toggle StrictMode replay'}).click()
  await page.waitForFunction(n=>window.counts.attached>=n+2&&window.counts.attached-window.counts.disposed===1,remount.attached)
  await page.getByRole('button',{name:'Toggle StrictMode replay'}).click()
  await page.waitForFunction(()=>window.counts.attached===window.counts.disposed)
  await page.getByRole('button',{name:'Toggle spectral'}).click()
  await page.waitForFunction(()=>window.counts.spectral)
  await page.getByRole('button',{name:'Toggle spectral'}).click()
  await page.waitForFunction(()=>window.counts.attached===window.counts.disposed)
  assert.deepEqual(errors,[])
  console.log('React StrictMode setup, cleanup, remount, shared lighting and water-before-float order passed.')
  await mkdir('artifacts/onboarding',{recursive:true})
  await page.goto(base+'examples/react/')
  for(const kind of ['ocean','bluewater','coast','river']){
    await page.getByRole('combobox',{name:'Water'}).selectOption(kind)
    await page.locator('output').filter({hasText:new RegExp('^'+kind+' ready$')}).waitFor()
    await frames(48)
    await page.screenshot({path:'artifacts/onboarding/react-'+kind+'.png'})
  }
  await page.goto(base+'examples/boat/')
  const wake=await page.waitForFunction(()=>{
    const hud=document.querySelector('output')
    const launch=Number(hud?.dataset.launchWake),cargo=Number(hud?.dataset.cargoWake)
    const upright=Number(hud?.dataset.upright)
    return (launch>.005&&cargo>.005&&upright>.9)?{launch,cargo,upright}:null
  })
  console.log('Wake elevation consumed by launch and crate (m):',await wake.jsonValue())
  await frames(72)
  await page.screenshot({path:'artifacts/onboarding/boat.png'})
  for(const name of ['coast','starter']){
    await page.goto(base+'examples/'+name+'/')
    await page.locator('canvas').waitFor()
    await frames(name==='coast'?120:45)
    await page.screenshot({path:'artifacts/onboarding/'+name+'.png'})
  }
  await page.goto(base+'examples/basic/')
  await page.locator('canvas').waitFor()
  await frames()
  await page.screenshot({path:'artifacts/onboarding/basic.png'})
  await page.goto(base+'examples/lighting/')
  await page.locator('canvas').waitFor()
  await frames()
  await page.screenshot({path:'artifacts/onboarding/lighting.png'})
  assert.deepEqual(errors,[])
  console.log('Captured six examples in artifacts/onboarding.')
}finally{
  await browser?.close()
  await server.close()
}
