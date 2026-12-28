import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'

const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  for(const scene of ['coast','rescue','race','sail','night']){
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{
      if(m.type()==='error'||/validation error|shader compilation|invalid shader|binding conflict/i.test(m.text()))errors.push(m.text())
    })
    const query='?manual&embed=1&mode=explore&scene='+scene
    await page.goto(server.resolvedUrls.local[0]+query)
    await page.waitForSelector('[data-ready=yes]')
    await page.screenshot({path:'artifacts/explore/'+scene+'-phone.png'})
    const state=async ticks=>{
      const sample=await page.evaluate(async ticks=>{
        const lab=window.lab
        await lab.capture(ticks)
        const result=await lab.exploration()
        if(lab.ocean){
          const {createInteractionQueries}=await import('/src/index.ts')
          const query=createInteractionQueries(lab.ocean.simulation)
          try{
            const [wake]=await query.sample(lab.renderer,[result.eye])
            result.water+=wake.height
          }finally{query.dispose()}
        }
        return result
      },ticks)
      const {eye,ground,water}=sample
      assert.ok(eye.y>ground&&eye.y>water,scene+' clearance '+JSON.stringify(sample))
      assert.ok(await page.isHidden('#state'))
      assert.deepEqual(errors,[])
      return sample.pose
    }
    const start=await state(0)
    if(scene==='coast'){
      await page.keyboard.down('ArrowUp')
      for(let i=0;i<12;i++)await state(45)
      await page.keyboard.up('ArrowUp')
      await page.click('#again')
      assert.deepEqual(await state(0),start)
    }
    const moved=p=>assert.ok(Math.hypot(p.x-start.x,p.z-start.z)>.5,scene+' movement')
    await page.keyboard.down('w')
    await page.keyboard.down('ArrowLeft')
    const keys=await state(60)
    if(scene==='coast'){
      const left=(keys.x-start.x)*Math.cos(start.heading)-(keys.z-start.z)*Math.sin(start.heading)
      assert.ok(left>.5,'strafe left')
    }else assert.ok(keys.heading>start.heading+.03,scene+' left')
    await page.keyboard.up('ArrowLeft')
    moved(await state(120))
    await page.keyboard.up('w')
    assert.ok(await page.locator('#instructions.faded').count())
    await page.keyboard.press('h')
    assert.ok(await page.isHidden('#ui'))
    await page.keyboard.press('h')
    await page.keyboard.press('r')
    assert.deepEqual(await state(0),start)

    // Two native contacts, including a drag that leaves the stick.
    const cdp=await page.context().newCDPSession(page)
    const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
    const box=await page.locator('#stick').boundingBox()
    const thumb={x:box.x+box.width/2,y:box.y+box.height/2,id:1}
    const look={x:300,y:400,id:2}
    await touch('touchStart',thumb,look)
    await touch('touchMove',{...thumb,x:thumb.x+42,y:thumb.y-72},{...look,x:198,y:470})
    const turned=await state(90)
    moved(turned)
    assert.ok(scene==='coast'?turned.heading>start.heading:turned.heading<start.heading-.03,scene+' right stick and look')
    await page.screenshot({path:'artifacts/explore/'+scene+'-touch.png'})
    await touch('touchEnd')
    await state(60)
    if(scene==='race'||scene==='sail'){
      await page.keyboard.press('r')
      await page.keyboard.down('w')
      const p=await state(scene==='race'?600:1320)
      await page.keyboard.up('w')
      assert.ok(Math.hypot(p.x,p.z)>(scene==='race'?80:60),scene+' range')
      const center=await page.evaluate(()=>window.lab.ocean.simulation.origin.value)
      assert.ok(Math.max(Math.abs(p.x-center.x),Math.abs(p.z-center.y))<=3,scene+' window')
    }
    if(scene==='coast')await page.click('#leave')
    else await page.keyboard.press('Escape')
    await page.waitForURL(url=>!url.searchParams.has('mode'))
    await page.waitForSelector('[data-ready=yes]')
    assert.equal(await page.inputValue('#study'),scene)
    assert.ok(await page.isVisible('#settings'))
    for(const id of ['.brand','#prev','#next','#stick'])assert.ok(await page.isHidden(id))
    assert.deepEqual(errors,[])
    console.log(scene,'keys, touch, clearance, reset and embedded viewer passed')
    await page.close()
  }
}finally{
  await browser?.close()
  await server.close()
}
