import {PerspectiveCamera,Scene,type WebGPURenderer} from 'three/webgpu'
import {createBay} from '../demo/bay'
import type {Stage} from './common'

export function bay(stage:Stage){
  const scene=new Scene(),camera=new PerspectiveCamera(46,1,.1,1100)
  camera.position.set(2,.91,10.3)
  camera.lookAt(-4,-.65,1)
  const high=stage.tier==='high'
  const bay=createBay(scene,!high)
  const poster=stage.box.querySelector<HTMLImageElement>('.poster')!
  let first=true,elapsed=0
  return {
    scene,camera,dispose:bay.dispose,ready:bay.ready,
    resize(w:number,h:number){
      // Match the 16:9 poster's cover crop. On phones the bottom
      // stays pinned and the extra sky falls outside the viewport.
      const box=poster.clientHeight
      const height=Math.max(box,w*9/16)
      const width=height*16/9
      const top=(height-box)/2+box-h
      camera.setViewOffset(width,height,(width-w)/2,top,w,h)
    },
    step(renderer:WebGPURenderer,dt:number){
      bay.prepare?.(renderer,camera,true)
      if(first){
        // The refined surface curls earlier than the coarse grid.
        const ticks=high?24:44
        for(let i=0;i<ticks;i++)bay.step(renderer,1/60,false,1,camera)
        first=false
      }else if(stage.ready){
        // Hold the matching crest through compilation, then ease into
        // normal time while the live image fades over the poster.
        elapsed+=dt
        const t=Math.min(1,elapsed/3)
        bay.step(renderer,dt*t*t*(3-2*t),false,1,camera)
      }
      bay.update(renderer,0,true,high?.78:1,1)
    },
  }
}
