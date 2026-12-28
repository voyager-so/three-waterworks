import {PerspectiveCamera,Scene,type WebGPURenderer} from 'three/webgpu'
import {createBay} from '../demo/bay'
import type {Stage} from './common'

export function bay(stage:Stage){
  const scene=new Scene(),camera=new PerspectiveCamera(46,1,.1,1100)
  camera.position.set(2,.91,10.3)
  camera.lookAt(-4,.45,1)
  const bay=createBay(scene,stage.tier!=='high')
  let first=true,elapsed=0
  return {
    scene,camera,dispose:bay.dispose,
    step(renderer:WebGPURenderer,dt:number){
      bay.prepare?.(renderer,camera,true)
      // Match the poster's 16:9 cover crop, even on ultrawide displays.
      const zoom=Math.max(1,camera.aspect*9/16)
      if(camera.zoom!==zoom){camera.zoom=zoom;camera.updateProjectionMatrix()}
      if(first){
        for(let i=0;i<48;i++)bay.step(renderer,1/60,false,1,camera)
        first=false
      }else if(stage.ready){
        // Hold the matching crest through compilation, then ease into
        // normal time while the live image fades over the poster.
        elapsed+=dt
        const t=Math.min(1,elapsed/1.6)
        bay.step(renderer,dt*t*t*(3-2*t),false,1,camera)
      }
      bay.update(renderer,0,true,1,1)
    },
  }
}
