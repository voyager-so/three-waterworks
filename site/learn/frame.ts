import {WebGPURenderer} from 'three/webgpu'
import type {Stage} from '../common'
import {resolution} from '../play/code'

export type Host=HTMLIFrameElement&{stage:Stage,resume?:()=>void}
const host=window.frameElement as Host
const page=host?.stage

// Scope the clock to this iframe. This covers both setAnimationLoop and
// React Three Fiber, without modifying any example's source or the parent.
const raf=window.requestAnimationFrame.bind(window)
const cancel=window.cancelAnimationFrame.bind(window)
const waiting=new Map<number,FrameRequestCallback>()
let id=0,pending=0
function resume(){
  if(page.running&&!pending&&waiting.size)pending=raf(now=>{
    pending=0
    if(!page.running)return
    for(const [key,cb] of [...waiting])if(waiting.delete(key))cb(now)
  })
}
window.requestAnimationFrame=cb=>{
  waiting.set(++id,cb)
  resume()
  return id
}
window.cancelAnimationFrame=key=>{
  waiting.delete(key)
  if(!waiting.size){cancel(pending);pending=0}
}
function fail(error:unknown){
  if(host?.isConnected)page.fail(error)
}
window.addEventListener('error',event=>fail(event.message))
window.addEventListener('unhandledrejection',event=>fail(event.reason))

// Observe actual draws (including Fiber's), not iframe load or DOM insertion.
// The renderer here belongs exclusively to the selected example.
const draw=WebGPURenderer.prototype.render
let device:GPUDevice|undefined
WebGPURenderer.prototype.render=function(scene,camera){
  if(!device){
    device=(this.backend as unknown as {device:GPUDevice}).device
    void device.lost.then(fail)
    device.addEventListener('uncapturederror',event=>fail(event.error))
  }
  const ratio=resolution[page.tier]
  if(this.getPixelRatio()!==ratio)this.setPixelRatio(ratio)
  draw.call(this,scene,camera)
  if(host.isConnected&&!this.getRenderTarget())page.frame(device)
}

async function start(){
  host.resume=resume
  const id=location.search.slice(1)
  const html=import.meta.glob('../../examples/*/index.html',{query:'?raw',import:'default',eager:true})
  const modules=import.meta.glob('../../examples/*/main.{ts,tsx}')
  const source=html['../../examples/'+id+'/index.html'] as string
  const doc=new DOMParser().parseFromString(source,'text/html')
  doc.querySelectorAll('script').forEach(node=>node.remove())
  document.head.append(...doc.querySelectorAll('style'))
  document.body.replaceChildren(...doc.body.children)
  document.body.style.overflow='hidden'
  await modules['../../examples/'+id+'/main.'+(id==='react'?'tsx':'ts')]()
}
if(page)void start().catch(fail)
