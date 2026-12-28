import {
  Color, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, RenderTarget, Scene,
  StorageBufferAttribute, type WebGPURenderer,
} from 'three/webgpu'
import { createParticleRenderer } from '../src/particles/renderer'

/** Verify a borrowed parcel cluster follows a translation without screen-
 * anchored swimming, responds to tracer loss and respects opaque solids. */
export async function checkMicroGPU(renderer:WebGPURenderer){
  const n=128
  const dst=new RenderTarget(n,n)
  const scene=new Scene()
  scene.background=new Color(.01,.07,.08)
  const plane=new Mesh(new PlaneGeometry(4,4),new MeshBasicMaterial({color:0x775522}))
  scene.add(plane)
  const camera=new PerspectiveCamera(40,1,.03,20)
  const pos=new StorageBufferAttribute(18,4)
  const gas=new StorageBufferAttribute(18,1)
  const water=createParticleRenderer(pos,{aeration:gas,spacing:.125,microbubbles:true})
  const prior=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
  async function image(offset:number,air:number,hide=false){
    camera.position.set(offset,0,3)
    plane.position.set(offset,0,.75)
    plane.visible=hide
    for(let i=0;i<pos.count;i++){
      const x=(i%6-2.5)*.125
      const y=(Math.floor(i/6)-1)*.125
      pos.setXYZW(i,x+offset,y,0,.91)
      gas.setX(i,air)
    }
    pos.needsUpdate=true
    gas.needsUpdate=true
    renderer.setRenderTarget(dst)
    water.render(renderer,scene,camera)
    return renderer.readRenderTargetPixelsAsync(dst,0,0,n,n)
  }
  function delta(a:ArrayLike<number>,b:ArrayLike<number>){
    let sum=0
    for(let i=0;i<a.length;i++)sum+=Math.abs(a[i]-b[i])
    return sum/a.length
  }
  try{
    const a=await image(0,.9)
    const b=await image(4,.9)
    const c=await image(4,0)
    const d=await image(4,.9,true)
    const e=await image(4,0,true)
    const travel=delta(a,b),activity=delta(b,c),occluded=delta(d,e)
    if(!(travel<.06&&activity>.4&&occluded===0)){
      throw Error('Microbubble motion or occlusion mismatch '+JSON.stringify({travel,activity,occluded}))
    }
    return {travel,activity,occluded}
  }finally{
    renderer.setRenderTarget(prior,face,level)
    water.dispose()
    pos.dispose()
    gas.dispose()
    plane.geometry.dispose()
    plane.material.dispose()
    dst.dispose()
  }
}
