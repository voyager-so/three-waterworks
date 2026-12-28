// Measure a matched directory of lossless browser captures. Use an ordinary
// Canvas2D decoder, independent of the WebGPU adapter that rendered them.
import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {temporalStats} from '../demo/temporal.ts'
import {temporalPlan} from './temporal-plan.ts'
const [directory,frames]=process.argv.slice(2)
if(!directory)throw Error('Expected a frame directory and optional count')
let capture
try{
  capture=JSON.parse(await readFile(join(directory,'capture.json'),'utf8'))
}catch(error){
  if(error.code!=='ENOENT')throw error
  console.error('No capture manifest. Assuming the legacy 640 × 360, 24 fps sequence.')
}
const {width,height,ticks,regions}=temporalPlan(capture,frames===undefined?undefined:Number(frames))
const probes=Object.entries(regions).map(([key,region])=>[key,temporalStats(width,height,region)])
const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-gpu']})
try{
  const page=await browser.newPage()
  for(let i=0;i<ticks.length;i++){
    const png=await readFile(join(directory,String(i).padStart(4,'0')+'.png'))
    const pixels=await page.evaluate(async ({base64,width,height})=>{
      const img=new Image()
      img.src='data:image/png;base64,'+base64
      await img.decode()
      if(img.naturalWidth!==width||img.naturalHeight!==height)throw Error('Frame dimensions differ from capture')
      const ctx=new OffscreenCanvas(width,height).getContext('2d')
      ctx.drawImage(img,0,0)
      const bytes=ctx.getImageData(0,0,width,height).data
      let s=''
      for(let k=0;k<bytes.length;k+=8192)s+=String.fromCharCode(...bytes.subarray(k,k+8192))
      return btoa(s)
    },{width,height,base64:png.toString('base64')})
    const data=new Uint8ClampedArray(Buffer.from(pixels,'base64'))
    for(const [,p] of probes)p.push(data,ticks[i])
  }
  console.log(JSON.stringify(Object.fromEntries(probes.map(([key,p])=>[key,p.read()])),null,2))
}finally{await browser.close()}
