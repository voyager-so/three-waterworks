// Run after npm run build. Pass scene IDs to split long tours into batches.
// Prove Live does not depend on any background download. Stall detail
// responses at the server and charge the entire body of every
// other request, even a response still in flight at the first frame.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {extname} from 'node:path'
import {gzipSync} from 'node:zlib'
import {chromium} from 'playwright-core'
import {tsImport} from 'tsx/esm/api'

const {background}=await tsImport('../demo/first-assets.ts',import.meta.url)
function assetName(url){
  return url.split('/').pop().replace(/-[\w-]{8}(?=\.(bin|webp)$)/,'').replace(/\.webp$/,'')
}

const catalog=Array.from(readFileSync('demo/catalog.ts','utf8').matchAll(/study\('([^']+)'/g),m=>m[1])
const scenes=process.argv.length>2?process.argv.slice(2):catalog
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.webp':'image/webp'}
const cache=new Map()
let requests=[],detail,hold
const server=createServer(async(req,res)=>{
  const path=req.url.split('?')[0]
  const file=path==='/'?'index.html':path.slice(1)
  if(!cache.has(file)){
    if(file!=='index.html'&&!/^assets\/[\w.-]+$/.test(file)){res.writeHead(404);res.end();return}
    let bytes
    try{bytes=readFileSync('dist/'+file)}catch{res.writeHead(404);res.end();return}
    const ext=extname(file)
    const headers={'Content-Type':mime[ext]??'application/octet-stream','Cache-Control':'public,max-age=600'}
    if(['.js','.html','.css'].includes(ext)){
      bytes=gzipSync(bytes)
      headers['Content-Encoding']='gzip'
    }
    cache.set(file,{bytes,headers})
  }
  const {bytes,headers}=cache.get(file)
  if(detail.has(assetName(file)))await hold.promise
  requests.push({file,size:bytes.length})
  res.writeHead(200,{...headers,'Content-Length':bytes.length})
  res.end(bytes)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const issues=[]
try{
  for(const scene of scenes){
    assert.ok(catalog.includes(scene),scene)
    const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu','--disable-gpu-shader-disk-cache']})
    try{
      const page=await browser.newPage({viewport:{width:675,height:945},isMobile:true,hasTouch:true})
      const cdp=await page.context().newCDPSession(page)
      await cdp.send('Network.enable')
      detail=new Set(background[scene])
      hold=Promise.withResolvers()
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:4})
      await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:80,downloadThroughput:1250000,uploadThroughput:1250000})
      page.on('pageerror',e=>issues.push(scene+' '+e.message))
      page.on('response',r=>{if(r.status()>=400)issues.push(scene+' '+r.url())})
      requests=[]
      await page.goto('http://127.0.0.1:'+server.address().port+'/?timing&scene='+scene+'&quality=high',{waitUntil:'commit'})
      await page.waitForFunction(()=>/Live \d+/.test(document.querySelector('#timing')?.textContent))
      const before=requests.reduce((sum,r)=>sum+r.size,0)
      hold.resolve()
      await page.waitForFunction(()=>/Full \d+/.test(document.querySelector('#timing')?.textContent))
      await page.waitForLoadState('networkidle')
      const {live,full,entries}=await page.evaluate(()=>{
        const text=document.querySelector('#timing').textContent
        const entries=performance.getEntriesByType('resource').filter(r=>r.name.startsWith(location.origin))
          .map(r=>({url:r.name,start:r.startTime,end:r.responseEnd}))
        for(const r of performance.getEntriesByName('Water transfer','measure')){
          entries.push({url:r.detail,start:r.startTime,end:r.startTime+r.duration})
        }
        return {entries,live:Number(text.match(/Live (\d+)/)[1]),full:Number(text.match(/Full (\d+)/)[1])}
      })
      // Resource Timing includes preloads, workers, styles and the poster.
      // Worker fetches have a separate timeline, mapped to the window clock.
      // Use request starts so holding a response cannot hide an early fetch.
      const early=entries.filter(e=>!detail.has(assetName(e.url)))
      const late=entries.filter(e=>detail.has(assetName(e.url))).sort((a,b)=>a.start-b.start)
      const last=early.reduce((a,b)=>a.end>b.end?a:b)
      if(detail.size&&!late.length)issues.push(scene+' did not request detail')
      for(const request of late){
        if(request.start<last.end)issues.push(scene+' started '+assetName(request.url)+' before '+assetName(last.url)+' completed')
        if(late.filter(e=>e.start<=request.start&&e.end>request.start).length>6)issues.push(scene+' exceeded six detail requests')
      }
      for(const {file} of requests){
        if(file!=='index.html'&&!entries.some(e=>e.url.endsWith('/'+file)))issues.push(scene+' missing timing for '+file)
      }
      const total=requests.reduce((sum,r)=>sum+r.size,0)
      console.log(JSON.stringify({scene,before,total,live,full}))
      if(before>1200000)issues.push(scene+' requested '+before+' bytes before live water')
    }finally{await browser.close()}
  }
}finally{server.close()}
assert.deepEqual(issues,[])
