// Run with a WebGPU Chrome (CHROME) and cwebp on PATH. Optional scene IDs
// let a single changed study be refreshed without recapturing the whole set.
import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {execFileSync} from 'node:child_process'
import {mkdir} from 'node:fs/promises'

const views={
  offshore:'camera=low&sky=sunset',surf:'camera=barrel&phase=.55',
  bath:'jets=1',hero:'camera=low&coarse',
  coast:'mode=explore',rescue:'mode=explore',race:'mode=explore',sail:'mode=explore',night:'mode=explore',
}
const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
let browser
try{
  await server.listen()
  await mkdir('site/public/thumbs',{recursive:true})
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  const queue=process.argv.slice(2)
  const ids=queue.length?queue:[null]
  async function capture(id){
    const hero=id==='hero',scene=hero?'coast':id
    const page=await browser.newPage({viewport:hero?{width:1600,height:900}:{width:960,height:600}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    try{
      await page.goto(server.resolvedUrls.local[0]+'?manual&clean&scene='+(scene??'coast')+'&'+(views[id]??''))
      await page.waitForSelector('[data-ready=yes]')
      if(!id){
        ids.push(...await page.locator('#study option').evaluateAll(list=>list.map(o=>o.value)))
        return
      }
      if(await page.inputValue('#study')!==scene)throw Error('Unknown scene '+id)
      await page.evaluate(ticks=>window.lab.capture(ticks),hero?48:id==='coast'?54:id==='tank'?42:240)
      if(errors.length||await page.isVisible('#state'))throw Error(id+' '+errors.join('\n'))
      const input=await page.screenshot()
      execFileSync('cwebp',['-quiet','-q',hero?'87':'79','-resize',hero?'1600':'544',hero?'900':'340','-o','site/public/thumbs/'+id+'.webp','--','-'],{input})
      console.log(id)
    }finally{await page.close()}
  }
  if(!queue.length){await capture(ids.shift());ids.push('hero')}
  await Promise.all([1,2].map(async()=>{while(ids.length)await capture(ids.shift())}))
}finally{await browser?.close();await server.close()}
