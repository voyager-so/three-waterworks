import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {mkdir,writeFile} from 'node:fs/promises'
const flags=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')flags.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
const server=await createServer({cacheDir:'artifacts/.turnover-cache',
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error',
  plugins:[{name:'turnover',configureServer(server){
    server.middlewares.use('/turnover',(_,res)=>{
      res.setHeader('Content-Type','text/html')
      res.end('<!doctype html><link rel="icon" href="data:,">')
    })
  }}]})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:flags})
  const page=await browser.newPage({viewport:{width:320,height:180}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|shader compilation|invalid shader|binding conflict/i.test(m.text())){
      errors.push(m.text());if(errors.length<4)console.error(m.text())
    }
  })
  await page.goto(server.resolvedUrls.local[0]+'turnover')
  const result=await page.evaluate(async options=>(await import('/tests/turnover.ts')).checkTurnover(options),
    {cycles:Number(process.env.CYCLES??3),tankOnly:process.env.TANK_ONLY==='1',cold:process.env.COLD==='1'})
  result.issues.push(...errors)
  await mkdir('artifacts',{recursive:true})
  await writeFile('artifacts/turnover.json',JSON.stringify(result,null,2))
  console.log(result.adapter)
  const row=(name,m)=>({name,geometry:m.geometries,attributes:m.attributes,indices:m.indexAttributes,
    storage:m.storageAttributes,uniforms:m.uniformBuffers,programs:m.programs,textures:m.textures,
    targets:m.renderTargets,bytes:m.total})
  console.table([row('empty',result.baseline),...result.samples.flatMap(s=>[
    row(s.name+' live',s.live),row(s.name+' retired',s.retired),row(s.name+' settled',s.settled)])])
  for(const {name,survivors} of result.samples)if(Object.keys(survivors).length)console.log(name,survivors)
  if(result.issues.length)throw Error(result.issues.join('\n'))
}finally{
  await browser?.close()
  await server.close()
}
