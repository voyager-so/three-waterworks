import { PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import { float } from 'three/tsl'
import { createDivePass, createOcean } from '../src/index.js'
import { createDiveReef } from '../demo/reef.js'

/** The first splash tick lifts the shared edge of two surface triangles
 * under the centre of the near plane. Hold that frame while changing the
 * camera's height and comparing base-only vs. actual interaction masks. */
export async function crossing(){
  const renderer=new WebGPURenderer({antialias:false})
  renderer.setSize(480,270)
  document.body.style.margin='0'
  document.body.append(renderer.domElement)
  await renderer.init()
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  const errors:string[]=[]
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  const {checkWetLens}=await import('./wet-lens-gpu')
  const lens=await checkWetLens(renderer)
  const scene=new Scene()
  const camera=new PerspectiveCamera(50,480/270,.05,200)
  const ocean=createOcean(scene,{size:257,underwater:true,swellScale:0})
  const reef=createDiveReef(scene,()=>float(1))
  ocean.simulation.splash(0,0,.7)
  ocean.step(renderer,1/60)
  reef.update(ocean.time)
  const field=ocean.simulation
  const values=new Float32Array(await renderer.getArrayBufferAsync(field.field))
  const h=values[(130*257+128)*4]
  if(!(h>.045&&h<.11))throw Error('Unexpected crest height '+h)
  const before=createDivePass({elevation:ocean.elevation})
  const after=createDivePass({field,elevation:ocean.elevation})
  return {
    h,lens,
    async render(tracked:boolean,delta:number){
      camera.position.set(0,h+delta,.55)
      const view=tracked?after:before
      view.update(renderer,ocean.time)
      view.render(renderer,scene,camera)
      await device.queue.onSubmittedWorkDone()
      if(errors.length)throw Error(errors.join('\n'))
    },
    dispose(){
      before.dispose()
      after.dispose()
      reef.dispose()
      ocean.dispose()
      return renderer.dispose()
    },
  }
}
