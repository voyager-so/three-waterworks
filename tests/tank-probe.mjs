import {chromium} from 'playwright-core'
import {createServer} from 'vite'
const flags=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')flags.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
const server=await createServer({cacheDir:'artifacts/.tank-cache',
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error',
  plugins:[{name:'numeric-test',configureServer(server){
    server.middlewares.use('/tank-probe',(_,res)=>{
      res.setHeader('Content-Type','text/html')
      res.end('<!doctype html><link rel="icon" href="data:,"><script type="module" src="/tests/tank-gpu.ts"></script>')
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
  await page.goto(server.resolvedUrls.local[0]+'tank-probe')
  const full=process.env.FULL==='1',frames=Number(process.env.FRAMES??(full?1:120))
  const report=await page.evaluate(async({full,frames,air})=>{
    const {checkTank}=await import('/tests/tank-gpu.ts')
    return checkTank(full,frames,air)
  },{full,frames,air:process.env.AERATION==='1'})
  if(errors.length)throw Error(errors.join('\n'))
  console.log(report.neighbours)
  if(report.optics)console.table(report.optics)
  if(report.micro)console.log(report.micro)
  console.table(report.samples)
}finally{
  await browser?.close()
  await server.close()
}
