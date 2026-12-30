// Serve only real build artifacts. In particular, never fall back to the
// homepage for a missing asset or an incorrectly rooted Pages URL.
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {execFileSync} from 'node:child_process'
import {gzipSync} from 'node:zlib'
import {extname} from 'node:path'
import {readdirSync,readFileSync,statSync} from 'node:fs'
import assert from 'node:assert/strict'

const root='dist/site/',prefix='/three-waterworks/'
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.webp':'image/webp','.jpg':'image/jpeg'}
const assets=new Map()
for(const file of readdirSync(root,{recursive:true})){
  if(!statSync(root+file).isFile())continue
  const type=mime[extname(file)]??'application/octet-stream'
  const data=readFileSync(root+file)
  const compressed=type.startsWith('text/')
  assets.set(prefix+file,{type,body:compressed?gzipSync(data):data,compressed})
}
const errors=[],links=new Set()
const server=createServer((req,res)=>{
  const path=req.url.split('?')[0]
  const item=assets.get(path+(path.endsWith('/')?'index.html':''))
  if(!item){errors.push(req.url);res.writeHead(404).end();return}
  res.setHeader('Content-Type',item.type)
  if(item.compressed)res.setHeader('Content-Encoding','gzip')
  res.end(item.body)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin='http://127.0.0.1:'+server.address().port
const base=origin+prefix
const output='artifacts/'+(process.env.SHOTS??'site')+'/'
const pages={home:'',play:'play/',learn:'learn/'}
const sizes=[{width:1440,height:900},{width:390,height:844}]
const mode=process.argv[2]
if(process.env.REVERSE)sizes.reverse()
let browser
async function open(name,viewport,feature=''){
  const page=await browser.newPage({viewport,hasTouch:viewport.width===390,reducedMotion:feature==='reduced'?'reduce':'no-preference'})
  page.setDefaultTimeout(12000)
  page.on('request',r=>{if(!r.url().startsWith(base))errors.push(r.url())})
  page.on('pageerror',e=>{console.log(e);errors.push(e.message)})
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|shader compilation|binding conflict/i.test(m.text()))errors.push(m.text())
    if(m.type()==='error')console.log(m.text().slice(0,350))
  })
  await page.addInitScript(feature=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.copied=text}})
    if(feature==='unsupported')Object.defineProperty(navigator,'gpu',{value:undefined})
    if(feature==='adapter')Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>null}})
    if(window.GPUCanvasContext){
      const get=GPUCanvasContext.prototype.getCurrentTexture
      window.draws=0
      GPUCanvasContext.prototype.getCurrentTexture=function(){
        window.draws++
        return get.call(this)
      }
    }
    new MutationObserver((_,observer)=>{
      if(document.querySelector('.stage.ready')){
        observer.disconnect()
        requestAnimationFrame(()=>requestAnimationFrame(()=>window.firstLive=performance.now()))
      }
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['class']})
  },feature)
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  let bytes=0
  cdp.on('Network.loadingFinished',e=>bytes+=e.encodedDataLength)
  await page.goto(base+pages[name])
  if(feature){
    await page.evaluate(()=>document.querySelector('.poster').decode())
    return page
  }
  await page.waitForSelector('.ready,.fallback')
  if(await page.locator('.fallback').count())throw Error('Fallback on '+name)
  await page.waitForFunction(()=>window.firstLive)
  await page.waitForTimeout(650)
  if(mode==='timing')console.log(name,viewport.width,bytes,'bytes',Math.round(await page.evaluate(()=>window.firstLive)),'ms')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.screenshot({path:output+name+'-'+viewport.width+'.png'})
  for(const link of await page.evaluate(()=>Array.from(document.querySelectorAll('a,img,script[src],link[href]'),n=>n.href||n.src)))links.add(link)
  console.log('ok',name,viewport.width)
  return page
}
async function assertIdle(page){
  await page.waitForTimeout(150)
  const count=await page.evaluate(()=>window.draws)
  await page.waitForTimeout(260)
  assert.ok(count>0)
  assert.equal(await page.evaluate(()=>window.draws),count,'paused canvas still drawing')
}
async function exercise(name,page){
  if(name==='home'){
    assert.equal(await page.locator('.grid a').count(),35)
    assert.equal(await page.locator('.grid a').first().evaluate(a=>a.href),base+'scenes/?scene=galleon&camera=deckside&sky=storm')
    assert.equal(await page.locator('.grid a p').count(),35)
    assert.equal(await page.locator('a[href*="mode=explore"]').count(),5)
    await page.click('#install')
    assert.equal(await page.evaluate(()=>window.copied),'npm install three@0.188 three-waterworks')
    await page.evaluate(()=>Promise.all(Array.from(document.images,img=>{img.loading='eager';return img.decode()})))
    await page.mouse.move(0,0)
    await page.waitForSelector('#toast',{state:'hidden'})
    await page.screenshot({fullPage:true,path:output+'gallery.png'})
    await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight))
    await assertIdle(page)
    await page.evaluate(()=>window.scrollTo(0,0))
  }
  if(name==='play'){
    const methods={ocean:'createBluewater',lagoon:'createOcean',coast:'createCoast',river:'createRiverField',pool:'createBasinField'}
    for(const [type,method] of Object.entries(methods)){
      await page.selectOption('#type',type)
      await page.waitForTimeout(500)
      const slider=page.locator('input[type=range]').first()
      const before=await slider.inputValue()
      await slider.press('ArrowRight')
      assert.notEqual(await slider.inputValue(),before)
      await page.waitForTimeout(750)
      await page.mouse.move(0,0)
      await page.screenshot({path:output+'play-'+type+'.png'})
      await page.click('#code')
      const source=await page.evaluate(()=>window.copied)
      assert.ok(source.includes(method)&&source.includes('three-waterworks')&&source.includes('setAnimationLoop'))
      await page.click('#share')
      assert.equal(await page.evaluate(()=>window.copied),page.url())
      assert.ok(page.url().includes('type='+type))
      assert.ok(page.url().includes(await slider.getAttribute('id')+'='+await slider.inputValue()))
      assert.ok(await page.locator('.ready').count())
      console.log('slider, code and share',type)
    }
    const saved=page.url()
    await page.reload()
    await page.waitForSelector('.ready')
    assert.equal(await page.inputValue('#type'),'pool')
    assert.equal(await page.inputValue('#splash'),'1.1')
    assert.equal(page.url(),saved)
    await page.click('#random')
    assert.notEqual(page.url(),saved)
    await page.click('#reset')
    assert.equal(await page.inputValue('#splash'),'1')
    await page.selectOption('#quality','high')
    await page.waitForFunction(()=>document.querySelector('canvas').width===Math.floor(document.querySelector('.stage').clientWidth*1.4))
    assert.equal(await page.locator('canvas').count(),1)
  }
  if(name==='learn'){
    for(const key of ['basic','boat','coast','starter','lighting','react']){
      await page.selectOption('#example',key)
      await page.waitForSelector('.ready iframe[src$="?'+key+'"]')
      const file='examples/'+key+'/main.'+(key==='react'?'tsx':'ts')
      assert.equal(await page.textContent('pre code'),readFileSync(file,'utf8'))
      for(const link of await page.locator('#guide,#file').evaluateAll(nodes=>nodes.map(n=>n.href))){
        assert.ok(link.startsWith('https://github.com/voyager-so/three-waterworks/blob/main/'))
        assert.ok(statSync(link.split('/blob/main/')[1].split('#')[0]).isFile())
        links.add(link)
      }
      await page.waitForTimeout(550)
      assert.equal(await page.locator('iframe').count(),1)
      await page.screenshot({path:output+'learn-'+key+'.png'})
      console.log('source and live',key)
    }
  }
  await page.click('#pause')
  assert.equal(await page.textContent('#status'),'Paused')
  const frame=name==='learn'?page.frames()[1]:page
  await assertIdle(frame)
  await frame.evaluate(()=>document.querySelector('canvas').getContext('webgpu').getConfiguration().device.destroy())
  await page.waitForSelector('.fallback')
}
try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  if(mode==='explore'){
    for(const viewport of sizes){
      const touch=viewport.width===390
      const page=await open('home',viewport)
      const press=locator=>touch?locator.tap():locator.click()
      for(const key of ['coast','rescue','race','sail','night']){
        await press(page.locator('.five a[href*="scene='+key+'&"]'))
        await page.waitForURL(base+'scenes/?scene='+key+'&mode=explore*')
        await page.waitForSelector('[data-ready=yes]')
        assert.equal(await page.inputValue('#study'),key)
        for(const control of ['#instructions','#again','#leave','#quality'])assert.ok(await page.isVisible(control))
        assert.equal(await page.isVisible('#stick'),touch)
        if(touch)assert.equal(await page.textContent('#quality option:first-child'),'Auto · medium')
        await page.mouse.move(0,0)
        await page.waitForTimeout(500)
        await page.screenshot({path:output+'explore-'+key+'-'+viewport.width+'.png'})
        if(key==='coast'){
          await page.selectOption('#quality',touch?'high':'low')
          // c147cbc caps Low at half linear resolution relative to 1080p.
          const ratio=touch?1:Math.min(.76,.5*Math.sqrt(1920*1080/(viewport.width*viewport.height)))
          assert.deepEqual(await page.evaluate(()=>{
            const canvas=document.querySelector('canvas')
            return [canvas.width,canvas.height]
          }),[Math.floor(viewport.width*ratio),Math.floor(viewport.height*ratio)])
        }
        await press(page.locator('#leave'))
        await page.waitForURL(base+'#explore')
        console.log('Explore and exit',key,viewport.width)
      }
      await page.close()
    }
  }else if(mode==='water'){
    for(const viewport of sizes){
      const page=await open('play',viewport)
      await page.selectOption('#quality',viewport.width===390?'low':'medium')
      for(const key of ['river','pool','lagoon']){
        await page.selectOption('#type',key)
        await page.mouse.move(0,0)
        await page.waitForTimeout(2200)
        await page.waitForSelector('.stage.ready')
        await page.screenshot({path:output+'water-'+key+'-'+viewport.width+'.png'})
      }
      await page.close()
    }
  }else if(mode==='posters'){
    // Capture the actual settings and examples used for still-only previews.
    const destination=process.env.POSTER_DIRECTORY??'site/public/thumbs'
    const posterPage=process.env.POSTER_PAGE
    for(const name of ['play','learn']){
      if(posterPage&&name!==posterPage)continue
      const page=await open(name,sizes[0])
      const select=name==='learn'?'#example':'#type'
      await page.addStyleTag({content:'.transport{opacity:0}'})
      await page.selectOption('#quality','high')
      for(const key of await page.locator(select+' option').evaluateAll(opts=>opts.map(o=>o.value))){
        if(process.argv.length>3&&!process.argv.slice(3).includes(key))continue
        await page.selectOption(select,key)
        if(name==='learn'){
          await page.waitForSelector('.ready iframe[src$="?'+key+'"]')
          await page.frames()[1].addStyleTag({content:'aside,header{display:none}'})
        }
        await page.waitForTimeout(1200)
        const input=await page.locator('.stage.ready').screenshot()
        execFileSync('cwebp',['-quiet','-metadata','none','-q','87','-resize','800','0','-o',destination+'/'+name+'-'+key+'.webp','--','-'],{input})
        console.log('Captured',name,key)
      }
      await page.close()
    }
  }else for(const viewport of sizes)for(const name of Object.keys(pages)){
    const page=await open(name,viewport)
    if(!mode&&viewport.width===1440)await exercise(name,page)
    if(!mode&&name==='home'&&viewport.width===390){
      await page.locator('.five a').first().click()
      await page.waitForURL(base+'scenes/?scene=coast&mode=explore*')
      await page.waitForSelector('[data-ready=yes]')
      await page.screenshot({path:output+'viewer.png'})
    }
    await page.close()
  }
  if(!mode){
    for(const name of Object.keys(pages)){
      for(const feature of ['unsupported','adapter','reduced']){
        const page=await open(name,sizes[1],feature)
        await page.waitForSelector(feature==='reduced'?'#pause[aria-label="Play animation"]':'.fallback')
        assert.ok(await page.evaluate(()=>document.querySelector('.poster').naturalWidth>0))
        if(feature==='reduced'){
          assert.equal(await page.locator('iframe,canvas').count(),0)
          await page.click('#pause')
          await page.waitForSelector('.ready')
        }else await page.screenshot({path:output+name+'-'+feature+'.png'})
        await page.close()
      }
    }
    for(const url of [...links,...Array.from(assets.keys(),path=>origin+path)]){
      if(url.startsWith('data:')||url.startsWith('https://github.com/voyager-so/three-waterworks'))continue
      assert.ok(url.startsWith(base),url)
      const res=await fetch(url)
      assert.ok(res.ok,url)
      await res.arrayBuffer()
    }
    console.log('Crawled',links.size,'references and',assets.size,'built files')
  }
  assert.deepEqual(errors,[])
}finally{
  await browser?.close()
  server.close()
}
