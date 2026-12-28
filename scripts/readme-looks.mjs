// From the repository root, run node scripts/readme-looks.mjs with CHROME set.
// Optional first argument overrides the destination for comparison captures.
import {chromium} from 'playwright-core'
import {createServer} from 'vite'

const html=`<!doctype html>
<link rel="icon" href="data:,">
<style>
  body { margin:0; display:flex }
  i { position:absolute; width:3px; height:100%; background:#ffffffd9 }
  i::after {
    content:""; position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);
    width:16px; height:56px; border:4px solid white; border-radius:20px; background:#134e63b0;
  }
</style>
<body>
<script type="module">
  import {WebGPURenderer, PerspectiveCamera, Scene, ACESFilmicToneMapping} from 'three/webgpu'
  import {createOcean, oceanPreset, initWaterRenderer} from 'three-waterworks'

  const renderer=await initWaterRenderer(new WebGPURenderer({antialias:true}))
  renderer.toneMapping=ACESFilmicToneMapping
  renderer.setSize(768,840)
  const camera=new PerspectiveCamera(48,384/420,.1,1500)
  camera.position.set(0,2.1,9)
  camera.lookAt(-8,0,0)
  for(const [i,look] of ['tropical','atlantic','storm','sunset','lake'].entries()){
    const scene=new Scene()
    const ocean=createOcean(scene,oceanPreset(look,'ultra'))
    for(let j=0;j<80;j++)ocean.step(renderer,.05)
    renderer.render(scene,camera)
    const panel=document.createElement('canvas')
    panel.width=384
    panel.height=420
    panel.getContext('2d').drawImage(renderer.domElement,0,0,384,420)
    document.body.append(panel)
    if(i)document.body.insertAdjacentHTML('beforeend','<i style="left:'+384*i+'px"></i>')
    ocean.dispose()
  }
  document.body.dataset.ready='yes'
</script>`

const server=await createServer({
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},
  plugins:[{name:'readme-looks',transformIndexHtml:{order:'pre',handler:()=>html}}],
  logLevel:'error',
})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  const page=await browser.newPage({viewport:{width:1920,height:420}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error))
  page.on('console',message=>{if(message.type()==='error')errors.push(Error(message.text()))})
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForSelector('[data-ready=yes]',{timeout:30000}).catch(error=>{throw errors[0]??error})
  if(errors.length)throw errors[0]
  await page.screenshot({path:process.argv[2]??'media/looks.jpg',type:'jpeg',quality:93})
}finally{
  await browser?.close()
  await server.close()
}
