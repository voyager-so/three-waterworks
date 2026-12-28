import {access,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {captureOptions} from './capture-options.ts'

const defaults=[
  'reef&camera=orbit','storm&camera=orbit','sunset',
  'surf&camera=barrel&phase=.30','cascade','river',
  'offshore&camera=low','rescue&camera=follow','dive',
  'bath','port&camera=low','ice','race&camera=follow','tank',
  'passage&camera=follow&sky=sunset','tide','ballast','airlift&sky=sunset',
  'flood&camera=follow','beacon','ford&camera=follow','flume&layout=piles',
  'night&camera=low','sail','coast',
].map(preset=>'scene='+preset)
const {values,positionals}=parseArgs({
  allowPositionals:true,
  options:{
    compare:{type:'string'},tick:{type:'string',default:'120'},
    width:{type:'string',default:'1280'},height:{type:'string',default:'720'},
    help:{type:'boolean'},
  },
})
if(values.help){
  console.log('Usage: npm run sheet -- DIRECTORY [--compare CHECKOUT] [--tick 120] [--width 1280] [--height 720] ["scene=id&..."] ...')
  process.exit(0)
}
const [directory,...presets]=positionals
if(!directory)throw Error('Expected an output directory. Run npm run sheet -- --help for usage.')
const shots=(presets.length?presets:defaults).map(preset=>
  captureOptions([directory,preset,'1',values.tick,'24',values.width,values.height]))
const checkouts=values.compare===undefined?
  [{label:'Current',root:process.cwd()}]:
  [{label:'Before',root:resolve(values.compare)},{label:'After',root:process.cwd()}]
const escapeHtml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;')
const results=shots.map(()=>[])
const servers=[]
const jobs=shots.flatMap((shot,row)=>checkouts.map((checkout,column)=>({shot,row,column})))

async function capture(browser,{shot,row,column}){
  const page=await browser.newPage({viewport:shot.viewport,deviceScaleFactor:1})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{
    if(message.type()==='error'||/validation error|invalid shader|binding conflict|shader compilation/i.test(message.text()))
      errors.push(message.text())
  })
  let timer
  try{
    const server=servers[column]
    const sample=async()=>{
      await page.goto(server.resolvedUrls.local[0]+'?manual&clean&'+shot.preset)
      await page.waitForFunction(()=>document.querySelector('[data-ready=yes]')||
        document.querySelector('#state')?.textContent?.startsWith('Could not start'))
      await page.evaluate(async({scene,tick})=>{
        if(!window.lab)throw Error(document.querySelector('#state').textContent)
        const selected=document.querySelector('#study').value
        if(selected!==scene)throw Error('Unexpected study '+selected)
        window.lab.renderer.backend.device.lost.then(info=>console.error('Device lost',info.message))
        await window.lab.capture(tick)
        const state=document.querySelector('#state')
        if(!state.hidden)throw Error(state.textContent)
      },{scene:shot.scene,tick:shot.ticks[0]})
      return page.screenshot()
    }
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Capture timed out')),40000)
    })
    const png=await Promise.race([sample(),timeout])
    if(errors.length)throw Error(errors.slice(0,3).join('\n'))
    const file=String(row+1).padStart(2,'0')+'-'+shot.scene+'-'+checkouts[column].label.toLowerCase()+'.png'
    await writeFile(join(directory,file),png)
    results[row][column]={file}
    console.log('Captured',file)
  }catch(error){
    const message=error.message
    results[row][column]={error:message}
    process.exitCode=1
    console.error(checkouts[column].label,shot.preset,message)
  }finally{
    clearTimeout(timer)
    await page.close()
  }
}

// Start with a fresh directory and keep Vite caches outside either checkout.
for(const {root} of checkouts)await access(join(root,'index.html'))
await mkdir(dirname(directory),{recursive:true})
await mkdir(directory)
const output=join(directory,'index.html')
await writeFile(output,'<!doctype html><title>Three Waterworks contact sheet</title><p>Capturing…</p>',{flag:'wx'})
const cache=await mkdtemp(join(tmpdir(),'three-waterworks-sheet-'))
let browser
try{
  for(const [column,{root}] of checkouts.entries()){
    const server=await createServer({root,configLoader:'runner',cacheDir:join(cache,String(column)),
      server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'error'})
    servers.push(server)
    await server.listen()
  }
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-unsafe-webgpu']})
  await Promise.all(Array.from({length:3},async()=>{
    while(jobs.length)await capture(browser,jobs.shift())
  }))
  const rows=shots.map(({preset,viewport},row)=>`<article>
<h2>${escapeHtml(preset)}</h2>
<div class="frames">${checkouts.map(({label},column)=>{
    const {file,error}=results[row][column]
    return `<figure>${file?`<a href="${file}"><img src="${file}" alt="${label} capture" width="${viewport.width}" height="${viewport.height}" loading="lazy"></a>`:
      `<pre>${escapeHtml(error)}</pre>`}<figcaption>${label}</figcaption></figure>`
  }).join('')}</div></article>`).join('\n')
  await writeFile(output,`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Three Waterworks contact sheet</title>
<style>
body{background:#161b22;color:#edf2f7;font:16px system-ui;margin:24px}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,${checkouts.length===2?560:320}px),1fr));gap:20px}
article{min-width:0;background:#222a35;padding:12px;border-radius:6px}
h2,pre{font-size:14px;overflow-wrap:anywhere}
.frames{display:grid;grid-template-columns:repeat(${checkouts.length},minmax(0,1fr));gap:8px}
figure{margin:0} img{display:block;width:100%;height:auto} pre{white-space:pre-wrap}
</style>
<h1>Three Waterworks contact sheet</h1>
<p>Tick ${shots[0].ticks[0]} · ${shots[0].viewport.width} × ${shots[0].viewport.height} · Chrome ${escapeHtml(browser.version())}</p>
${checkouts.map(({label,root})=>`<div>${label} · ${escapeHtml(root)}</div>`).join('')}
<main>${rows}</main></html>
`)
  console.log(resolve(output))
}catch(error){
  await writeFile(output,'<!doctype html><title>Contact sheet failed</title><pre>'+escapeHtml(error.message)+'</pre>')
  throw error
}finally{
  try{await browser?.close()}finally{
    await Promise.allSettled(servers.map(server=>server.close()))
    await rm(cache,{recursive:true,force:true})
  }
}
