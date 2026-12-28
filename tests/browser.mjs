// WebGPU integration. Keep a real device path separate from software validation.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

const group=process.env.SMOKE_GROUP
import { starts } from './study-groups.mjs'
if(group&&!Object.hasOwn(starts,group))throw Error('Expected SMOKE_GROUP in '+Object.keys(starts))
if(group&&process.env.SOAK==='1')throw Error('Run SOAK in a full continuous session')
const software=process.env.SOFTWARE==='1'
const flags=['--enable-unsafe-webgpu']
if(software) flags.push('--use-angle=swiftshader','--enable-features=Vulkan','--use-vulkan=swiftshader','--disable-vulkan-surface')
const server=await createServer({cacheDir:process.env.SMOKE_VITE_CACHE,
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
let browser
try {
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:flags})
  const page=await browser.newPage({viewport:{width:960,height:576}})
  if(software)page.setDefaultTimeout(120000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|shader compilation|invalid shader|binding conflict/i.test(m.text())) errors.push(m.text())
  })
  await mkdir('artifacts',{recursive:true})
  const query=new URLSearchParams({manual:''})
  if(software)query.set('coarse','')
  // The bay group exercises startup without an explicit scene.
  if(group!=='bay')query.set('scene',starts[group]??'reef')
  await page.goto(server.resolvedUrls.local[0]+'?'+query)
  await page.waitForSelector('[data-ready=yes]')
  const adapter=await page.evaluate(async()=>{
    const info=window.lab.renderer.backend.device.adapterInfo
    return [info.vendor,info.architecture,info.description,info.isFallbackAdapter].join(' ')
  })
  console.log('Adapter',adapter)
  if(!group||group==='probes'){
    console.log('GPU probes', await page.evaluate(async()=>{
      const {checkInteractionGPU}=await import('/tests/interaction-gpu.ts')
      return checkInteractionGPU(window.lab.renderer)
    }))
    console.log('Basin probes',await page.evaluate(async()=>{
      const {checkBasinGPU}=await import('/tests/basin-gpu.ts')
      const {checkPoolLight}=await import('/tests/pool-light-gpu.ts')
      const {cisternSunWGSL}=await import('/demo/cistern.ts')
      const renderer=window.lab.renderer
      return [await checkBasinGPU(renderer),await checkPoolLight(renderer),await checkPoolLight(renderer,cisternSunWGSL)]
    }))
    console.log('Caustics probes',await page.evaluate(async()=>{
      const {checkCausticsGPU}=await import('/tests/caustics-gpu.ts')
      return checkCausticsGPU(window.lab.renderer)
    }))
    console.log('Fleet',await page.evaluate(async()=>{
      const {checkFleetGPU}=await import('/tests/fleet-gpu.ts')
      return checkFleetGPU(window.lab.renderer)
    }))
    console.log('Foam history',await page.evaluate(async()=>{
      const {checkFoamHistoryGPU}=await import('/tests/foam-history-gpu.ts')
      return checkFoamHistoryGPU(window.lab.renderer)
    }))
    console.log('River probes',await page.evaluate(async()=>{
      const {checkRiverGPU}=await import('/tests/river-gpu.ts')
      return checkRiverGPU(window.lab.renderer)
    }))
    console.log('River edges',await page.evaluate(async()=>{
      const {checkRiverEdgeGPU}=await import('/tests/river-edge-gpu.ts')
      return checkRiverEdgeGPU(window.lab.renderer)
    }))
    console.log('Rectangular river',await page.evaluate(async()=>{
      const {checkRiverLayoutGPU}=await import('/tests/river-layout-gpu.ts')
      return checkRiverLayoutGPU(window.lab.renderer)
    }))
    console.log('River samples',await page.evaluate(async()=>{
      const {probe}=await import('/tests/query-gpu.ts')
      return probe()
    }))
    console.log('FFT probes',await page.evaluate(async()=>{
      const {checkInverseFFT}=await import('/tests/ifft-gpu.ts')
      return checkInverseFFT(window.lab.renderer)
    }))
    console.log('Spectrum probes',await page.evaluate(async()=>{
      const {checkSpectrumGPU}=await import('/tests/spectrum-gpu.ts')
      return checkSpectrumGPU(window.lab.renderer)
    }))
    console.log('Packed ocean probes',await page.evaluate(async()=>{
      const {checkBandMaps}=await import('/tests/bands-gpu.ts')
      return checkBandMaps(window.lab.renderer)
    }))
    console.log('Wave batch probes',await page.evaluate(async()=>{
      const {checkBandBatch}=await import('/tests/batch-gpu.ts')
      return checkBandBatch(window.lab.renderer)
    }))
    console.log('Surface probes', await page.evaluate(async()=>{
      const {checkSurfaceGPU}=await import('/tests/surface-gpu.ts')
      return checkSurfaceGPU(window.lab.renderer)
    }))
  }
  async function checkFrame(name){
    const png=await page.screenshot({path:'artifacts/'+name+'.png'})
    if(errors.length)throw Error(errors.slice(0,3).join('\n'))
    assert.equal(await page.locator('#state').evaluate(el=>el.hidden),true,'Renderer error in '+name)
    // Reject blank frames, excluding all HTML labels in the corners.
    const variance=await page.evaluate(async base64=>{
      const image=new Image()
      image.src='data:image/png;base64,'+base64
      await image.decode()
      const c=document.createElement('canvas')
      c.width=64;c.height=32
      const ctx=c.getContext('2d')
      ctx.drawImage(image,220,145,520,270,0,0,64,32)
      const bytes=ctx.getImageData(0,0,64,32).data
      let total=0,squares=0
      for(let i=1;i<bytes.length;i+=4){total+=bytes[i];squares+=bytes[i]**2}
      return squares/2048-(total/2048)**2
    },png.toString('base64'))
    console.log(name,{variance})
    assert.ok(variance>25,'Missing scene pixels in '+name)
  }
  if(!group||group==='coast'){
    for(const [index,name] of ['reef','storm','sunset'].entries()){
      if(index)await page.click('#next')
      await page.evaluate(async()=>{
        await window.lab.capture(75)
      })
      assert.equal(new URL(page.url()).searchParams.get('scene'),name)
      await checkFrame(name)
      await page.click('#settings')
      assert.equal(await page.isVisible('#rain'),name==='storm')
      assert.equal(await page.isVisible('#lightning'),name==='storm')
      if(name==='storm'){
        assert.equal(await page.isChecked('#lightning'),false)
        await page.locator('#rain').fill('0')
        await page.click('#settings')
        await page.evaluate(async()=>{
          window.lab.draw()
          await window.lab.renderer.backend.device.queue.onSubmittedWorkDone()
        })
        await checkFrame('storm-dry')
        await page.click('#settings')
        await page.locator('#rain').fill('.84')
      }
      await page.click('#settings')
    }
    await page.click('#settings')
    await page.selectOption('#camera','follow')
    await page.uncheck('#spray')
    await page.click('#settings')
    await page.mouse.click(480,300)
    await page.evaluate(async()=>{
      await window.lab.capture(6)
    })
    assert.equal(await page.evaluate(()=>window.lab.ocean.spray.visible),false)
    await page.screenshot({path:'artifacts/follow.png'})
    const report=await page.evaluate(()=>window.lab.benchmark({frames:2,warmup:1}))
    assert.equal(report.samples.length,2)
    assert.ok(report.p50>0 && report.p95>=report.p50)
    assert.equal(report.camera,'follow')
    assert.equal(report.scene,'sunset')
    await page.click('#drive')
    const initialHeading=await page.evaluate(()=>window.lab.pose.heading)
    await page.keyboard.down('a')
    await page.keyboard.down('w')
    await page.evaluate(()=>window.lab.capture(25))
    await page.keyboard.up('a')
    await page.keyboard.up('w')
    assert.ok(await page.evaluate(()=>window.lab.pose.heading)>initialHeading+.18)
    await page.keyboard.press('b')
    assert.equal(await page.isVisible('#helm'),false)
  }
  if(!group||group==='surf'){
    if(!group)await page.click('#next')
    assert.equal(await page.inputValue('#study'),'surf')
    await page.evaluate(async()=>{
      window.lab.draw()
      await window.lab.renderer.backend.device.queue.onSubmittedWorkDone()
    })
    await checkFrame('surf-crest')
    await page.click('#settings')
    assert.equal(await page.isVisible('#wake'),false)
    await page.check('#spray')
    await page.locator('#phase').fill('0.93')
    await page.selectOption('#camera','aerial')
    await page.evaluate(async()=>{
      window.lab.draw()
      if(window.lab.ocean.time!==0)throw Error('Phase seek advanced the solver')
      await window.lab.renderer.backend.device.queue.onSubmittedWorkDone()
    })
    await page.click('#settings')
    await checkFrame('surf-retreat')
    await page.click('#settings')
    await page.locator('#phase').fill('0.56')
    await page.selectOption('#camera','follow')
    await page.click('#settings')
    await page.evaluate(async()=>{
      await window.lab.capture(53)
    })
    await checkFrame('surf-impact')
    await page.click('#settings')
    await page.selectOption('#camera','barrel')
    await page.locator('#phase').fill('0.59')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(0))
    await checkFrame('surf-barrel')
  }
  if(!group||group==='cascade'){
    if(!group)await page.click('#next')
    assert.equal(await page.inputValue('#study'),'cascade')
    await page.click('#settings')
    assert.equal(await page.isVisible('#phase'),false)
    for(const [mode,flow] of [['orbit','1'],['low','0.25'],['aerial','1.5'],['follow','1']]){
      await page.selectOption('#camera',mode)
      await page.locator('#flow').fill(flow)
      await page.click('#settings')
      await page.evaluate(async()=>{
        await window.lab.capture(12)
      })
      await checkFrame('cascade-'+mode)
      await page.click('#settings')
    }
    await page.click('#settings')
  }
  if(!group||group==='river'){
    if(!group)await page.click('#next')
    assert.equal(await page.inputValue('#study'),'river')
    await page.mouse.click(480,340)
    for(const [mode,flow] of [['orbit','1'],['low','1.5'],['follow','0.25'],['aerial','1']]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.locator('#flow').fill(flow)
      await page.click('#settings')
      await page.evaluate(async()=>{
        await window.lab.capture(24)
      })
      await checkFrame('river-'+mode)
    }
  }
  if(!group||group==='offshore'){
    if(!group)await page.click('#next')
    assert.equal(await page.inputValue('#study'),'offshore')
    await page.evaluate(()=>window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
    await checkFrame('offshore-storm')
    await page.mouse.click(480,330)
    for(const [mode,sky] of [['low','sunset'],['aerial','day'],['follow','storm']]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.selectOption('#sky',sky)
      await page.click('#settings')
      await page.evaluate(async()=>{
        await window.lab.capture(24)
      })
      await checkFrame('offshore-'+mode)
    }
  }
  if(!group||group==='rescue'){
    if(!group)await page.click('#next')
    assert.equal(await page.inputValue('#study'),'rescue')
    await page.evaluate(()=>window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
    await checkFrame('rescue-start')
    for(const [mode,sky,steps] of [['follow','day',80],['low','storm',98],['aerial','sunset',20]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.selectOption('#sky',sky)
      await page.click('#settings')
      await page.evaluate(async n=>{
        await window.lab.capture(n)
      },steps)
      await checkFrame('rescue-'+mode)
    }
  }
  if(!group||group==='dive'){
    if(!group)await page.click('#next')
    assert.equal(await page.inputValue('#study'),'dive')
    await page.evaluate(()=>window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
    await checkFrame('dive-orbit')
    for(const [name,mode,t] of [['manta','manta',.5],['window','low',.55],['overhead','aerial',.75],['wet','breach',2.05],['cross','follow',4.7],['deep','follow',11.25]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(async t=>{
        await window.lab.capture(Math.round((t-window.lab.ocean.time)*60))
      },t)
      await checkFrame('dive-'+name)
    }
  }
  if(!group||group==='bath'){
    if(!group)await page.click('#next')
    assert.equal(await page.inputValue('#study'),'bath')
    await page.evaluate(()=>window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
    await checkFrame('bath-orbit')
    assert.equal(await page.inputValue('#jets'),'0')
    await page.mouse.click(480,288)
    for(const mode of ['aerial','low','follow']){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(async()=>{
        await window.lab.capture(11)
      })
      await checkFrame('bath-'+mode)
    }
    await page.click('#settings')
    await page.locator('#jets').fill('1')
    await page.selectOption('#camera','jets')
    await page.click('#settings')
    await page.evaluate(async()=>{
      await window.lab.capture(30)
    })
    await checkFrame('bath-spouts')
    const fountainURL=new URL(page.url())
    assert.equal(fountainURL.searchParams.get('camera'),'jets')
    assert.equal(fountainURL.searchParams.get('jets'),'1')
    assert.ok(fountainURL.searchParams.has('manual'))
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'port')
    assert.ok(!new URL(page.url()).searchParams.has('jets'))
  }
  if(!group||group==='port'){
    assert.equal(await page.inputValue('#study'),'port')
    await page.evaluate(async()=>window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
    await checkFrame('port-orbit')
    for(const mode of ['low','follow','aerial']){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(async()=>window.lab.capture(12))
      await checkFrame('port-'+mode)
    }
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'ice')
  }
  if(!group||group==='ice'){
    assert.equal(await page.inputValue('#study'),'ice')
    await page.evaluate(()=>window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
    await checkFrame('ice-orbit')
    await page.evaluate(()=>window.lab.splash(-1,.7,1.3))
    for(const [mode,steps] of [['low',26],['aerial',36],['follow',30]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(n=>window.lab.capture(n),steps)
      await checkFrame('ice-'+mode)
    }
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'race')
  }
  if(!group||group==='race'){
    assert.equal(await page.inputValue('#study'),'race')
    await page.evaluate(()=>window.lab.capture(64))
    await checkFrame('race-orbit')
    for(const mode of ['follow','low','aerial']){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(()=>window.lab.capture(30))
      await checkFrame('race-'+mode)
    }
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'tank')
    await page.evaluate(async()=>await window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
  }
  if(!group||group==='tank'){
    assert.equal(await page.inputValue('#study'),'tank')
    const initialBall=await page.evaluate(()=>window.lab.impactor)
    await page.evaluate(()=>window.lab.capture(0))
    await checkFrame('tank-dam')
    for(const [mode,steps] of [['orbit',32],['low',24],['aerial',16],['follow',16]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(n=>window.lab.capture(n),steps)
      await checkFrame('tank-'+mode)
    }
    await page.click('#settings')
    await page.click('#restart')
    await page.click('#settings')
    const ball=await page.evaluate(()=>window.lab.impactor)
    assert.deepEqual(ball,initialBall,'Restart must restore the initial collider and orbit')
    await page.mouse.move(ball.px,ball.py)
    await page.mouse.down()
    await page.mouse.move(ball.px-110,ball.py+70,{steps:4})
    await page.evaluate(()=>window.lab.capture(5))
    const moved=await page.evaluate(()=>window.lab.impactor)
    assert.ok(moved.x<ball.x-.13,'Pointer did not move the impactor')
    await page.mouse.up()
    await page.evaluate(()=>window.lab.capture(5))
    assert.ok((await page.evaluate(()=>window.lab.impactor)).x>moved.x,'Impactor did not release')
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'passage')
    await page.evaluate(async()=>await window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
  }
  if(!group||group==='passage'){
    assert.equal(await page.inputValue('#study'),'passage')
    await page.click('#settings')
    await page.selectOption('#sky','sunset')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(36))
    await checkFrame('passage-orbit')
    await page.click('#drive')
    const initial=await page.evaluate(()=>window.lab.pose)
    await page.keyboard.down('a')
    await page.keyboard.down('w')
    await page.evaluate(()=>window.lab.capture(48))
    await page.keyboard.up('w')
    await page.keyboard.up('a')
    const pose=await page.evaluate(()=>window.lab.pose)
    assert.ok(Math.abs(pose.z-initial.z-8.058)<.01&&Math.abs(pose.heading-initial.heading-.18992)<.001,
      'Unexpected helm trajectory '+JSON.stringify({initial,pose}))
    await checkFrame('passage-follow')
    for(const mode of ['aerial','low']){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(()=>window.lab.capture(12))
      await checkFrame('passage-'+mode)
    }
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'tide')
    await page.evaluate(async()=>await window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
  }
  if(!group||group==='tide'){
    assert.equal(await page.inputValue('#study'),'tide')
    for(const [mode,n] of [['orbit',76],['low',51],['aerial',54],['follow',83]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(ticks=>window.lab.capture(ticks),n)
      await checkFrame('tide-'+mode)
    }
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'ballast')
    await page.evaluate(async()=>await window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
  }
  if(!group||group==='ballast'){
    assert.equal(await page.inputValue('#study'),'ballast')
    await page.click('#settings')
    assert.equal(await page.isVisible('#flow'),true)
    assert.equal(await page.isVisible('#foam'),false)
    await page.fill('#flow','1.5')
    await page.click('#settings')
    for(const [mode,n] of [['orbit',30],['follow',22],['low',24],['aerial',16]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(ticks=>window.lab.capture(ticks),n)
      await checkFrame('ballast-'+mode)
    }
    await page.click('#settings')
    await page.click('#restart')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(1))
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'airlift')
    await page.evaluate(async()=>await window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
  }
  if(!group||group==='airlift'){
    assert.equal(await page.inputValue('#study'),'airlift')
    await page.click('#settings')
    await page.fill('#flow','1.5')
    await page.check('#wake')
    await page.check('#spray')
    await page.click('#settings')
    for(const [mode,sky,n] of [['orbit','sunset',104],['aerial','day',32],['low','storm',28],['follow','day',42]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.selectOption('#sky',sky)
      await page.click('#settings')
      await page.evaluate(ticks=>window.lab.capture(ticks),n)
      await checkFrame('airlift-'+mode)
    }
    await page.click('#settings')
    await page.uncheck('#wake')
    await page.uncheck('#spray')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(3))
    await checkFrame('airlift-off')
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'flood')
    await page.evaluate(async()=>await window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
  }
  if(!group||group==='flood'){
    assert.equal(await page.inputValue('#study'),'flood')
    await page.click('#settings')
    await page.fill('#flow','1.5')
    await page.click('#settings')
    for(const [mode,n] of [['orbit',112],['follow',120],['aerial',58],['low',80]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(ticks=>window.lab.capture(ticks),n)
      await checkFrame('flood-'+mode)
    }
    await page.locator('#settings').blur()
    await page.keyboard.press('g')
    assert.equal(await page.inputValue('#flow'),'0.25')
    await page.evaluate(()=>window.lab.capture(50))
    await page.click('#settings')
    await page.click('#restart')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(2))
    await checkFrame('flood-closed')
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'beacon')
  }
  if(!group||group==='beacon'){
    assert.equal(await page.inputValue('#study'),'beacon')
    await page.click('#settings')
    await page.fill('#flow','1.5')
    await page.click('#restart')
    await page.click('#settings')
    for(const [mode,n] of [['orbit',99],['low',10],['follow',26],['aerial',36]]){
      await page.click('#settings')
      await page.selectOption('#camera',mode)
      await page.click('#settings')
      await page.evaluate(ticks=>window.lab.capture(ticks),n)
      await checkFrame('beacon-'+mode)
    }
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'ford')
  }
  if(!group||group==='ford'){
    assert.equal(await page.inputValue('#study'),'ford')
    assert.equal(await page.textContent('#drive'),'Drive')
    await page.click('#settings')
    await page.fill('#flow','1')
    await page.selectOption('#camera','follow')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(120))
    await checkFrame('ford-follow')
    await page.click('#drive')
    const start=await page.evaluate(()=>window.lab.pose)
    await page.keyboard.down('w')
    await page.keyboard.down('a')
    await page.evaluate(()=>window.lab.capture(22))
    await page.keyboard.up('a')
    await page.keyboard.up('w')
    const steered=await page.evaluate(()=>window.lab.pose)
    assert.ok(steered.x>start.x+1&&steered.z<start.z-.1)
    await checkFrame('ford-steer')
    await page.click('#drive')
    assert.equal(await page.evaluate(()=>window.lab.pose),undefined)
    await page.click('#next')
    assert.equal(await page.textContent('#drive'),'Take helm')
    assert.equal(await page.inputValue('#study'),'flume')
  }
  if(!group||group==='flume'){
    assert.equal(await page.inputValue('#study'),'flume')
    assert.equal(await page.inputValue('#layout'),'sill')
    await page.evaluate(()=>window.lab.capture(33))
    await checkFrame('flume-sill')
    for(const layout of ['piles','sluice']){
      await page.click('#settings')
      await page.selectOption('#layout',layout)
      await page.click('#settings')
      assert.equal(new URL(page.url()).searchParams.get('layout'),layout)
      await page.evaluate(()=>window.lab.capture(39))
      await checkFrame('flume-'+layout)
    }
    await page.click('#next')
    assert.equal(new URL(page.url()).searchParams.has('layout'),false)
    assert.equal(await page.inputValue('#study'),'night')
  }
  if(!group||group==='night'){
    assert.equal(await page.inputValue('#study'),'night')
    await page.evaluate(()=>window.lab.capture(123))
    await checkFrame('night-orbit')
    await page.click('#settings')
    await page.selectOption('#camera','low')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(0))
    await checkFrame('night-low')
    await page.click('#settings')
    await page.fill('#glow','0')
    await page.click('#settings')
    assert.equal(new URL(page.url()).searchParams.get('glow'),'0')
    await page.evaluate(()=>window.lab.capture(0))
    await checkFrame('night-dark')
    await page.click('#next')
    assert.equal(new URL(page.url()).searchParams.has('glow'),false)
    assert.equal(await page.inputValue('#study'),'sail')
  }
  if(!group||group==='sail'){
    assert.equal(await page.inputValue('#study'),'sail')
    await page.click('#settings')
    await page.fill('#flow','1')
    await page.selectOption('#camera','orbit')
    await page.click('#settings')
    await page.evaluate(()=>window.lab.capture(120))
    await checkFrame('sail-orbit')
    assert.match(await page.textContent('#hint'),/displaced/)
    await page.click('#drive')
    const prior=await page.evaluate(()=>window.lab.pose)
    await page.keyboard.down('a')
    await page.evaluate(()=>window.lab.capture(32))
    await page.keyboard.up('a')
    const turned=await page.evaluate(()=>window.lab.pose)
    assert.ok(turned.heading>prior.heading+.04)
    await checkFrame('sail-chase')
    await page.click('#drive')
    assert.equal(await page.evaluate(()=>window.lab.pose),undefined)
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'coast')
    assert.equal(await page.evaluate(()=>document.querySelector('#flow').parentElement.hidden),true)
  }
  if(!group||group==='bay'){
    assert.equal(await page.inputValue('#study'),'coast')
    console.log('Coast probes',await page.evaluate(async()=>{
      const {checkCoastGPU}=await import('/tests/coast-gpu.ts')
      return checkCoastGPU(window.lab.renderer)
    }))
    for(const camera of ['orbit','aerial','low','follow']){
      await page.click('#settings')
      await page.selectOption('#camera',camera)
      await page.click('#settings')
      await page.evaluate(()=>window.lab.capture(60))
      await checkFrame('coast-'+camera)
    }
    await page.click('#next')
    assert.equal(await page.inputValue('#study'),'reef')
    assert.equal(await page.evaluate(()=>document.querySelector('#flow').parentElement.hidden),true)
    await page.evaluate(async()=>await window.lab.renderer.backend.device.queue.onSubmittedWorkDone())
  }
  if(process.env.SOAK==='1'){
    console.log('Soak',await page.evaluate(async()=> (await import('/tests/soak.ts')).runSoak()))
  }
  assert.deepEqual(errors,[])
} finally {
  if(browser)await browser.close()
  await server.close()
}
