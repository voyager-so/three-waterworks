// Run after npm run build. Pass 1280 or 390 and an optional batch number
// (0–3) to split each 40-switch run across short browser sessions.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {preview} from 'vite'

// A cut between two scenes can be large. A flash also reverses within
// the same switch, sometimes over several frames of a fade.
function flash(frames,i){
  const f=frames[i]
  if(f.white>.9||f.black>.9)return true
  if(!i)return false
  const jump=f.mean-frames[i-1].mean
  return Math.abs(jump)>60&&frames.slice(i+1).some(next=>
    next.scene===f.scene&&next.time-f.time<=.75&&Math.sign(jump)*(f.mean-next.mean)>60)
}

const width=Number(process.argv[2]??1280)
const batch=process.argv[3]
const routes=[
  ['coast','flats','coast','flats','coast','flats','coast','flats','coast','flats'],
  ['coast','river','surf','galleon','tank','night','flats','coast','surf','flats'],
  ['coast','flats','coast','river','flats','coast','tank','surf','night','flats'],
  ['coast','night','galleon','surf','tank','river','coast','flats','coast','flats'],
]
const route=batch===undefined?routes.flat():routes[Number(batch)]
assert.ok(route&&[1280,390].includes(width))
const dir='artifacts/switch-frames/'+width+'-'+(batch??'all')
await mkdir(dir,{recursive:true})
const server=await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error'})
let browser
try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  const page=await browser.newPage({viewport:{width,height:width===390?844:720},hasTouch:width===390,isMobile:width===390})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const cdp=await page.context().newCDPSession(page)
  const frames=[]
  let scene='flats'
  cdp.on('Page.screencastFrame',({data,sessionId,metadata})=>{
    void cdp.send('Page.screencastFrameAck',{sessionId})
    frames.push({scene,data,time:metadata.timestamp})
  })
  async function settled(){
    await page.waitForFunction(()=>document.querySelector('canvas[data-ready=yes]')&&
      document.querySelector('#preview').hidden&&document.querySelector('#state').hidden)
    if(stress)await page.screenshot({type:'jpeg',quality:80})
    await page.waitForTimeout(550)
  }
  // Exercise the race between a late texture and a compositor readback.
  // The first ten switches also capture the moment the loading label
  // disappears. Other batches exercise normal delivery.
  let stress=batch===undefined||batch==='0'
  if(stress){
    await page.route('**/assets/bay-cliff-normal-*.webp',async route=>{
      await page.waitForFunction(()=>document.querySelector('canvas[data-ready=yes]')&&document.querySelector('#preview').hidden)
      await route.continue()
    })
    await page.exposeFunction('captureDetail',async()=>{
      if(stress)await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:85})
    })
    await page.addInitScript(()=>{
      new MutationObserver(records=>{
        if(records.some(r=>r.target.id==='state'&&r.target.hidden))void window.captureDetail()
      }).observe(document,{subtree:true,attributes:true,attributeFilter:['hidden']})
    })
  }
  await page.goto(server.resolvedUrls.local[0]+'?quality=high&scene=flats')
  await settled()
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:75,maxWidth:400,maxHeight:400,everyNthFrame:1})
  await page.waitForTimeout(150)
  for(let step=0;step<route.length;step++){
    if(step===10){stress=false;await page.unrouteAll()}
    scene=route[step]
    const start=frames.length
    await page.evaluate(id=>{
      const menu=document.querySelector('#study')
      menu.value=id
      menu.dispatchEvent(new Event('change',{bubbles:true}))
    },scene)
    await settled()
    assert.equal(await page.locator('#study').inputValue(),scene)
    assert.ok(frames.length-start>=3,'Missing screencast frames for '+scene)
  }
  await cdp.send('Page.stopScreencast')
  // Decode after capture so analysis never delays an acknowledgement.
  for(let i=0;i<frames.length;i+=50){
    const chunk=frames.slice(i,i+50)
    const stats=await page.evaluate(async images=>{
      const canvas=document.createElement('canvas')
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      const rows=[]
      for(const data of images){
        const img=new Image()
        img.src='data:image/jpeg;base64,'+data
        await img.decode()
        canvas.width=img.width
        canvas.height=img.height
        ctx.drawImage(img,0,0)
        const pixels=ctx.getImageData(0,0,img.width,img.height).data
        const n=pixels.length/4
        let sum=0,white=0,black=0
        for(let j=0;j<pixels.length;j+=4){
          const y=(pixels[j]+pixels[j+1]+pixels[j+2])/3
          sum+=y
          if(y>=245)white++
          if(y<=10)black++
        }
        rows.push({mean:sum/n,white:white/n,black:black/n})
      }
      return rows
    },chunk.map(f=>f.data))
    chunk.forEach((frame,j)=>Object.assign(frame,stats[j]))
  }
  const flags=[]
  for(const [i,f] of frames.entries()){
    if(flash(frames,i)){
      flags.push([i,f.scene,f.mean])
      await writeFile(dir+'/'+i+'-'+f.scene+'.jpg',Buffer.from(f.data,'base64'))
    }
  }
  await writeFile(dir+'/frames.json',JSON.stringify(frames.map(({data,...stats})=>stats)))
  console.log({width,switches:route.length,frames:frames.length,flags})
  assert.deepEqual(errors,[])
  assert.deepEqual(flags,[])
}finally{
  await browser?.close()
  server.httpServer.close()
}
