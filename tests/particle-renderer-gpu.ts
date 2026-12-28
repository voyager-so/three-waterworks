import {
  Color, DataUtils, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, RenderTarget,
  Scene, StorageBufferAttribute, type WebGPURenderer,
} from 'three/webgpu'
import {createParticleRenderer} from '../src/particles/renderer'

/** Orthogonal central ray through two spheres. A sliding opaque plane
 * clips two full chords to one half chord, then hides both particles.
 * Odd dimensions put both resolution grids exactly on the optical axis. */
export async function checkParticleRendererGPU(renderer:WebGPURenderer){
  const scene=new Scene()
  scene.background=new Color(.03,.16,.28)
  const plane=new Mesh(new PlaneGeometry(1.5,1.5),new MeshBasicMaterial({color:0xfa3224}))
  scene.add(plane)
  const camera=new PerspectiveCamera(43,1,.02,100)
  camera.position.z=3
  const particles=new StorageBufferAttribute(new Float32Array([0,0,0,1,0,0,-.6,1]),4)
  const air=new StorageBufferAttribute(new Float32Array([.5,0]),1)
  const spacing=.2
  const water=createParticleRenderer(particles,{spacing,aeration:air})
  const target=new RenderTarget(129,129)
  const old=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
  // Capture references only in the test. Keep intermediate textures private.
  const seen:RenderTarget[]=[]
  const inspect=new Proxy(renderer,{get(r,key){
    if(key==='setRenderTarget')return (rt:RenderTarget|null,f?:number,m?:number)=>{
      if(rt&&rt!==target)seen.push(rt)
      r.setRenderTarget(rt,f,m)
    }
    const value=Reflect.get(r,key,r)
    return typeof value==='function'?value.bind(r):value
  }})
  try{
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    const initial=renderer.info.memory.renderTargets
    const path=4*spacing/(Math.PI*1.21**2)
    const samples=[]
    for(const [height,chords,bubbles] of [[-2,2,.5],[0,.5,.25],[.55,0,0]]){
      plane.position.z=height
      seen.length=0
      water.render(inspect,scene,camera)
      if(renderer.getRenderTarget()!==target)throw Error('Particle target restoration failed')
      const z=await renderer.readRenderTargetPixelsAsync(seen[1],64,64,1,1)
      const rg=await renderer.readRenderTargetPixelsAsync(seen[2],32,32,1,1)
      const color=await renderer.readRenderTargetPixelsAsync(target,64,64,1,1)
      const depth=z[0],length=DataUtils.fromHalfFloat(rg[0]),foam=DataUtils.fromHalfFloat(rg[1])
      samples.push({height,depth,length,foam,color:Array.from(color)})
      if(!(Math.abs(depth-(chords?3-.84*spacing:0))<.0001&&
        Math.abs(length-chords*path)<.001&&Math.abs(foam-bubbles*path)<.001)){
        throw Error('Sphere intersection or optical path mismatch '+JSON.stringify(samples))
      }
    }
    const visible=samples[0].color,occluded=samples[2].color
    if(!(visible[2]>occluded[2]+32&&occluded[0]>220&&occluded[2]<15))
      throw Error('Unexpected particle composite '+JSON.stringify(samples))
    // A 22 mm droplet misses this ray by 8 mm, yet its 78 mm
    // integration support overlaps it. Neither mass nor air should
    // contaminate the submerged dense sphere a metre farther away.
    particles.setXYZW(1,.03,0,1,.404)
    particles.needsUpdate=true
    air.setX(1,1)
    air.needsUpdate=true
    plane.position.z=-2
    seen.length=0
    water.render(inspect,scene,camera)
    const sparse=await renderer.readRenderTargetPixelsAsync(seen[2],32,32,1,1)
    const depthError=Math.abs(DataUtils.fromHalfFloat(sparse[0])-path)
    const bubbleError=Math.abs(DataUtils.fromHalfFloat(sparse[1])-.5*path)
    if(!(depthError<.001&&bubbleError<.001))throw Error('Detached drop leaked onto background')
    // A new odd extent changes the compute grid and both depth textures.
    // The optical probes above keep the same central ray after resizing.
    target.setSize(137,137)
    seen.length=0
    water.render(inspect,scene,camera)
    const resized=await renderer.readRenderTargetPixelsAsync(target,68,68,1,1)
    if(!(resized[2]>occluded[2]+32))throw Error('Particle composite lost depth after resize')
    water.dispose()
    if(renderer.info.memory.renderTargets!==initial)throw Error('Particle target leak')
    return samples
  }finally{
    renderer.setRenderTarget(old,face,level)
    water.dispose()
    particles.dispose()
    air.dispose()
    plane.geometry.dispose()
    plane.material.dispose()
    target.dispose()
  }
}
