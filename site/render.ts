import {ACESFilmicToneMapping,WebGPURenderer,type Scene,type PerspectiveCamera} from 'three/webgpu'
import {initWaterRenderer} from 'three-waterworks'
import type {Stage} from './common'
import {resolution} from './play/code'

interface View {
  scene:Scene
  camera:PerspectiveCamera
  step(renderer:WebGPURenderer,dt:number):void
  dispose():void
}

// Keep the last frame on the canvas during changes. Only structural settings
// replace the simulation. The renderer and its device live for the whole page.
export async function render(stage:Stage,create:()=>View){
  const renderer=new WebGPURenderer({antialias:true})
  try{await initWaterRenderer(renderer)}
  catch(error){void renderer.dispose();throw error}
  renderer.toneMapping=ACESFilmicToneMapping
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  device.addEventListener('uncapturederror',event=>stage.fail(event.error))
  void device.lost.then(info=>stage.fail(info.message||'Device lost'))
  stage.box.prepend(renderer.domElement)
  let view:View|undefined,request=0,last=0,rebuild=true,dirty=true,started=false
  let width=0,height=0
  const resize=new ResizeObserver(()=>{dirty=true;schedule()})
  resize.observe(stage.box)
  function schedule(){
    if(!request&&shouldDraw())request=requestAnimationFrame(frame)
  }
  function shouldDraw(){
    return stage.onscreen&&(stage.running||dirty&&started)
  }
  function frame(now:number){
    request=0
    if(!shouldDraw())return
    try{
      started=true
      if(rebuild||!view){
        view?.dispose()
        view=create()
        stage.measure()
        rebuild=false
        last=0
      }
      const {scene,camera}=view
      const {clientWidth:w,clientHeight:h}=stage.box
      if(dirty){
        const ratio=resolution[stage.tier]
        if(renderer.getPixelRatio()!==ratio)renderer.setPixelRatio(ratio)
        if(w!==width||h!==height){
          renderer.setSize(w,h,false)
          width=w
          height=h
        }
        camera.aspect=w/h
        camera.updateProjectionMatrix()
        dirty=false
      }
      view.step(renderer,last?Math.min(.05,(now-last)/1000):1/60)
      last=now
      renderer.render(scene,camera)
      stage.frame(device)
      schedule()
    }catch(error){stage.fail(error)}
  }
  stage.visibility=()=>{
    last=0
    if(stage.failed){
      resize.disconnect()
      view?.dispose()
      void renderer.dispose()
    }else schedule()
  }
  schedule()
  return (replace:boolean)=>{rebuild||=replace;dirty=true;schedule()}
}
