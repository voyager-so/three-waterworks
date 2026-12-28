import {chromium} from 'playwright-core'
import {createServer} from 'vite'
const flags=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')flags.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
const server=await createServer({cacheDir:'artifacts/.ellipsoid-render-cache',
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error',
  plugins:[{name:'numeric-test',configureServer(server){
    server.middlewares.use('/ellipsoid-render-probe',(_,res)=>{
      res.setHeader('Content-Type','text/html')
      res.end('<!doctype html><link rel="icon" href="data:,"><script type="module" src="/tests/ellipsoid-render-gpu.ts"></script>')
    })
  }}]})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:flags})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|shader compilation|invalid shader|binding conflict/i.test(m.text())){
      errors.push(m.text());if(errors.length<4)console.error(m.text())
    }
  })
  await page.goto(server.resolvedUrls.local[0]+'ellipsoid-render-probe')
  const report=await page.evaluate(async()=>{
    const {probe}=await import('/tests/ellipsoid-render-gpu.ts')
    return probe()
  })
  if(errors.length)throw Error(errors.join('\n'))
  console.log(report)
}finally{
  await browser?.close()
  await server.close()
}
