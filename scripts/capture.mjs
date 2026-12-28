import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {captureOptions,captureOutputs} from './capture-options.ts'

const options=captureOptions(process.argv.slice(2))
const {directory,preset,viewport,ticks}=options
const args=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')args.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
// Refuse an existing directory so interrupted runs cannot be mixed.
await mkdir(directory)
const outputs=captureOutputs(options)
if(options.pair)for(const output of outputs)await mkdir(output.directory)
const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args})
  const page=await browser.newPage({viewport,deviceScaleFactor:1})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{
    if(m.type()==='error'||/validation error|invalid shader|binding conflict|shader compilation/i.test(m.text()))errors.push(m.text())
  })
  await page.goto(server.resolvedUrls.local[0]+'?manual&clean&'+preset)
  await page.waitForSelector('[data-ready=yes]',{timeout:180000})
  const device=await page.evaluate(()=>{
    const d=window.lab.renderer.backend.device
    d.lost.then(info=>console.error('Device lost',info.message))
    const {vendor,architecture,description,isFallbackAdapter}=d.adapterInfo
    return {vendor,architecture,description,isFallbackAdapter,scene:document.querySelector('#study').value}
  })
  if(device.scene!==options.scene)throw Error('Unexpected study '+device.scene)
  let last=0
  for(const [i,tick] of ticks.entries()){
    await page.evaluate(n=>window.lab.capture(n),tick-last)
    const file=String(i).padStart(4,'0')+'.png'
    for(const [index,output] of outputs.entries()){
      if(index===1)await page.evaluate(()=>window.lab.captureSpheres())
      const png=await page.screenshot()
      const failure=await page.locator("#state").evaluate(el=>el.hidden?null:el.textContent)
      if(failure)throw Error(failure)
      if(errors.length)throw Error(errors.slice(0,3).join('\n'))
      await writeFile(join(output.directory,file),png,{flag:'wx'})
    }
    console.log(file,'tick',tick)
    last=tick
  }
  for(const output of outputs){
    const manifest={...output,device,browser:browser.version()}
    await writeFile(join(output.directory,'capture.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'})
  }
}finally{
  await browser?.close()
  await server.close()
}
