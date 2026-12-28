import {chromium} from 'playwright-core'
import {createServer} from 'vite'
const flags=['--enable-unsafe-webgpu']
if(process.env.SOFTWARE==='1')flags.push('--use-angle=swiftshader','--enable-features=Vulkan',
  '--use-vulkan=swiftshader','--disable-vulkan-surface','--disable-gpu-watchdog')
const server=await createServer({cacheDir:'artifacts/.bounce-ui-cache',
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error',
})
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
  page.setDefaultTimeout(120000)
  await page.setViewportSize({width:700,height:482})
  await page.goto(server.resolvedUrls.local[0]+'?scene=tank&coarse&manual')
  await page.waitForSelector('[data-ready=yes]')
  async function advance(ticks){
    return page.evaluate(async ticks=>{
      await window.lab.capture(ticks)
      return {...window.lab.impactor,hint:document.querySelector('#hint').textContent}
    },ticks)
  }
  await page.locator('#settings').click()
  await page.selectOption('#experiment','drop')
  if(new URL(page.url()).searchParams.get('bounce')!=='1')throw Error('Unshareable drop')
  await page.locator('#settings').click()
  const initial=await advance(0)
  if(!initial.hint.includes('610 kg'))throw Error('Ball drop did not initialize')
  await page.locator('#launch').click()
  const a=await advance(4)
  await page.locator('#settings').click()
  await page.locator('#restart').click()
  await page.locator('#settings').click()
  const reset=await advance(0)
  if(reset.x!==initial.x||reset.y!==initial.y)throw Error('Repeat drop did not reset pose')
  await page.locator('#launch').click()
  const b=await advance(4)
  if(Math.abs(a.x-b.x)>.002||Math.abs(a.y-b.y)>.002||Math.abs(a.z-b.z)>.002)
    throw Error('Repeat launch drift')
  await page.locator('#settings').click()
  await page.locator('#restart').click()
  await page.locator('#settings').click()
  const free=await advance(4)
  if(!(a.x<free.x-.05))throw Error('Launch did not move sphere')
  await page.mouse.click(350,200)
  const aim=await advance(4)
  const t=Number(process.env.TICKS??35)
  const impact=await advance(t)
  if(!impact.hint.includes('kN'))throw Error('Missing force reading')
  await page.screenshot({path:'artifacts/ball-drop.png'})
  await page.locator('#settings').click()
  await page.selectOption('#fit','sheet')
  if(new URL(page.url()).searchParams.get('anisotropy')!=='1')throw Error('Unshareable surface fit')
  await advance(1)
  await page.selectOption('#experiment','dam')
  if(new URL(page.url()).searchParams.has('bounce'))throw Error('Drop option survived reset')
  if(await page.locator('#launch').isVisible())throw Error('Launch still visible')
  await advance(1)
  console.log({initial,a,b,free,aim,impact})
  if(errors.length)throw Error(errors.join('\n'))
}finally{
  await browser?.close()
  await server.close()
}
