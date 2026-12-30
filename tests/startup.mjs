// Exercise the production chunks. Keep the main script and a ship texture
// pending in turn so a fast connection cannot hide a missing loading stage.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {preview} from 'vite'

const server=await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error'})
let browser
try{
  await mkdir('artifacts/startup',{recursive:true})
  const base=server.resolvedUrls.local[0]
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:3,hasTouch:true,isMobile:true})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  const shot=name=>page.screenshot({path:'artifacts/startup/'+name+'.png',scale:'css'})
  const viewer=Promise.withResolvers(),atlas=Promise.withResolvers()
  await page.route('**/assets/main-*.js',async route=>{await viewer.promise;await route.continue()})
  await page.route('**/assets/galleon-deck-*.webp',async route=>{await atlas.promise;await route.continue()})
  await page.goto(base+'?scene=galleon&quality=high&timing',{waitUntil:'commit'})
  await page.waitForFunction(()=>document.querySelector('#preview')?.naturalWidth>0)
  await page.locator('#preview').evaluate(image=>image.decode())
  assert.match(await page.locator('#preview').getAttribute('src'),/galleon-/)
  await shot('poster')
  viewer.resolve()
  await page.waitForSelector('canvas[data-ready=yes]')
  await page.locator('#preview').waitFor({state:'hidden'})
  assert.match(await page.locator('#timing').innerText(),/high\s+682×1477[\s\S]*Live \d+\nFull …/)
  await shot('simple')
  atlas.resolve()
  await page.waitForFunction(()=>/Full \d+/.test(document.querySelector('#timing').textContent))
  await page.locator('#state').waitFor({state:'hidden'})
  await page.evaluate(()=>Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{}))))
  await shot('detail')

  await page.goto(base+'?scene=passage&quality=low')
  await page.waitForSelector('canvas[data-ready=yes]')
  assert.equal(await page.locator('#timing').count(),0)
  assert.equal(await page.locator('canvas').evaluate(canvas=>canvas.width),296)
  await page.evaluate(()=>{
    const study=document.querySelector('#study')
    for(const id of ['coast','galleon','surf','reef']){
      study.value=id
      study.dispatchEvent(new Event('change',{bubbles:true}))
    }
  })
  await page.waitForFunction(()=>location.search.includes('scene=reef')&&document.querySelector('canvas[data-ready=yes]'))
  await page.locator('#preview').waitFor({state:'hidden'})
  assert.equal(await page.locator('#study').inputValue(),'reef')
  await page.selectOption('#quality','high')
  await page.waitForFunction(()=>location.search.includes('quality=high')&&document.querySelector('canvas[data-ready=yes]'))
  assert.equal(await page.locator('canvas').evaluate(canvas=>canvas.width),682)

  // Switch again while an already constructed runtime is waiting for its
  // model. The aborted fetch must not trigger the fallback or a stale draw.
  const hull=Promise.withResolvers()
  await page.route('**/assets/galleon-*.bin',async route=>{await hull.promise;await route.continue()})
  await page.locator('#study').selectOption('galleon',{force:true})
  await page.waitForFunction(()=>location.search.includes('scene=galleon')&&!document.querySelector('canvas[data-ready]'))
  await page.locator('#study').selectOption('passage',{force:true})
  await page.waitForFunction(()=>location.search.includes('scene=passage')&&document.querySelector('canvas[data-ready=yes]'))
  hull.resolve()
  await page.locator('#preview').waitFor({state:'hidden'})
  assert.equal(await page.locator('body').getAttribute('data-water-backend'),'webgpu')
  assert.equal(await page.locator('#study').inputValue(),'passage')
  await page.close()

  // Exercise both classic workers and synchronous generation. Neither the
  // viewer nor the timing panel needs these optional browser features.
  for(const [width,height,scene] of [[390,844,'surf'],[900,720,'river']]){
    const touch=await browser.newPage({viewport:{width,height},deviceScaleFactor:3,hasTouch:true,isMobile:true})
    touch.on('pageerror',error=>errors.push(error.message))
    touch.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
    await touch.addInitScript(noWorker=>{
      window.OffscreenCanvas=window.requestIdleCallback=window.PerformanceObserver=undefined
      window.Worker=noWorker?undefined:class extends Worker{
        constructor(url,options){
          if(options?.type==='module')throw Error('Module workers unavailable')
          super(url,options)
        }
      }
      const request=GPUAdapter.prototype.requestDevice
      GPUAdapter.prototype.requestDevice=function(options={}){
        const requiredFeatures=Array.from(options.requiredFeatures??[]).filter(f=>!f.startsWith('timestamp-query'))
        return request.call(this,{...options,requiredFeatures})
      }
    },width===900)
    await touch.goto(base+'?scene='+scene+'&timing')
    for(const tier of ['medium','high']){
      if(tier==='high')await touch.selectOption('#quality',tier)
      await touch.waitForFunction(tier=>{
        const text=document.querySelector('#timing')?.textContent
        return text?.startsWith(tier+' ')&&/Full \d+/.test(text)
      },tier)
      await touch.locator('#preview').waitFor({state:'hidden'})
      await touch.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))))
      const text=await touch.locator('#timing').innerText()
      const pixels=await touch.locator('canvas').evaluate(c=>c.width+'×'+c.height)
      assert.ok(text.includes(pixels))
      assert.match(text,/Picture \d+  Live \d+\nFull \d+\nSlowest  .+ \d+/)
      // Surf reuses its procedural textures on the second load.
      assert.match(text,width===390&&tier==='medium'?/Worker [1-9]\d*\n/:/Worker 0\n/)
      const rect=await touch.locator('#timing').boundingBox()
      assert.ok(rect.x+rect.width<=width&&rect.y+rect.height<=height)
      assert.ok(await touch.locator('#timing').evaluate(el=>
        parseFloat(getComputedStyle(el).fontSize)>=14&&el.scrollHeight===el.clientHeight&&el.scrollWidth===el.clientWidth))
      for(const control of ['#quality','#settings','#prev','#pause','#next']){
        const box=await touch.locator(control).boundingBox()
        assert.ok(box.width>=44&&box.height>=44,control)
        assert.ok(box.y+box.height<=rect.y||box.y>=rect.y+rect.height,control)
      }
      await touch.screenshot({path:'artifacts/startup/'+scene+'-'+tier+'.png',scale:'css'})
      await touch.tap('#settings')
      assert.ok(await touch.isHidden('#timing'))
      await touch.tap('#settings')
    }
    await touch.close()
  }
  // Auto must know the iPhone tier before the renderer module lands.
  // A later correction would construct the medium study or fetch both sets.
  const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 Version/26.2 Mobile/15E148 Safari/604.1'})
  const requested=[]
  phone.on('request',r=>requested.push(r.url().split('/').pop()))
  phone.on('pageerror',e=>errors.push(e.message))
  const main=Promise.withResolvers()
  await phone.route('**/assets/main-*.js',async route=>{await main.promise;await route.continue()})
  const early=phone.waitForRequest('**/assets/first-stone-*.bin',{timeout:5000})
  await phone.goto(base+'?scene=storm&timing',{waitUntil:'commit'})
  await early
  main.resolve()
  await phone.waitForFunction(()=>/^high[\s\S]*Full \d+/.test(document.querySelector('#timing')?.textContent))
  assert.equal(await phone.locator('#quality').inputValue(),'auto')
  for(const name of ['first-stone','bay-shore','storm-run']){
    assert.equal(requested.filter(path=>path.startsWith(name+'-')).length,1,name)
  }
  assert.ok(!requested.some(path=>path.startsWith('studies-')))
  await phone.close()
  assert.deepEqual(errors,[])
  console.log('Poster, opening hull, detail, timing, rapid switches and tier change passed.')
}finally{
  await browser?.close()
  server.httpServer.close()
}
