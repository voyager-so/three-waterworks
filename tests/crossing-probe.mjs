import {chromium} from 'playwright-core'
import {createServer} from 'vite'
const flags=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')flags.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
const server=await createServer({cacheDir:'artifacts/.crossing-cache',
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error',
  plugins:[{name:'numeric-test',configureServer(server){
    server.middlewares.use('/crossing-probe',(_,res)=>{
      res.setHeader('Content-Type','text/html')
      res.end('<!doctype html><link rel="icon" href="data:,"><script type="module" src="/tests/crossing-gpu.ts"></script>')
    })
  }}]})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:flags})
  const page=await browser.newPage({viewport:{width:480,height:270}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|shader compilation|invalid shader|binding conflict/i.test(m.text())){
      errors.push(m.text());if(errors.length<4)console.error(m.text())
    }
  })
  await page.goto(server.resolvedUrls.local[0]+'crossing-probe')
  const h=await page.evaluate(async()=>{
    const {crossing}=await import('/tests/crossing-gpu.ts')
    window.study=await crossing()
    return window.study.h
  })
  console.log('sample height',h)
  const compare=async (name,delta)=>{
    const pair=[]
    for(const tracked of [false,true]){
      await page.evaluate(([tracked,delta])=>window.study.render(tracked,delta),[tracked,delta])
      const path='artifacts/'+name+(tracked?'-field':'-base')+'.png'
      pair.push((await page.screenshot({path})).toString('base64'))
    }
    const result=await page.evaluate(async pair=>{
      const ctx=document.createElement('canvas')
      ctx.width=480;ctx.height=270
      const g=ctx.getContext('2d',{willReadFrequently:true})
      const read=async png=>{
        const image=await createImageBitmap(await (await fetch('data:image/png;base64,'+png)).blob())
        g.drawImage(image,0,0)
        image.close()
        return g.getImageData(0,0,480,270).data
      }
      const a=await read(pair[0]),b=await read(pair[1])
      function difference(y0,y1){
        let sum=0
        for(let i=y0*480*4;i<y1*480*4;i+=4)
          for(let c=0;c<3;c++)sum+=Math.abs(a[i+c]-b[i+c])
        return sum/((y1-y0)*480*3)
      }
      return {top:difference(0,65),bottom:difference(205,270)}
    },pair)
    console.log(name,result)
    return result
  }
  const result=await compare('crossing',0)
  const dry=await compare('above',.05)
  await page.evaluate(()=>window.study.dispose())
  if(errors.length)throw Error(errors.join('\n'))
  if(result.top>.1||result.bottom<1||Math.max(dry.top,dry.bottom)>.1)
    throw Error('Expected a lower-frame change only while crossing')
}finally{
  await browser?.close()
  await server.close()
}
