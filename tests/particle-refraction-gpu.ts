import {
  Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, RenderTarget,
  Scene, StorageBufferAttribute, StorageTexture, Vector3, type Texture, type WebGPURenderer,
} from 'three/webgpu'
import {createParticleRenderer} from '../src/particles/renderer'

/** A sloping sheet above a parallel-to-camera wall. Derive the transmitted
 * ray from the actual relaxed surface, then place a narrow underwater
 * green stripe at its analytical intersection with the wall. An opaque red
 * stripe replacing it in the foreground must not bleed into the same ray. */
export async function checkRefractionGPU(renderer:WebGPURenderer){
  const side=193,mid=96,spacing=.09
  const scene=new Scene(),camera=new PerspectiveCamera(43,1,.02,50)
  camera.position.z=3
  const slab:number[]=[]
  for(let i=-11;i<=11;i++)for(let j=-7;j<=7;j++)for(let k=0;k<=15;k++)
    slab.push(i*spacing,j*spacing,-(.75*i+k)*spacing,1)
  const particles=new StorageBufferAttribute(new Float32Array(slab),4)
  const plane=new Mesh(new PlaneGeometry(6,6),new MeshBasicMaterial({color:0x111111}))
  plane.position.z=-1
  const stripe=new Mesh(new PlaneGeometry(.068,.82),new MeshBasicMaterial({color:0x00ff00}))
  scene.add(plane)
  const dst=new RenderTarget(side,side)
  const old=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
  const backend=renderer.backend as unknown as {
    createTexture(texture:Texture,options:unknown):void
    copyTextureToBuffer(texture:Texture,x:number,y:number,w:number,h:number,layer:number):Promise<Float32Array>
  }
  const createTexture=backend.createTexture
  const depth:StorageTexture[]=[]
  const water=createParticleRenderer(particles,{spacing,tracedRefraction:true})
  const legacy=createParticleRenderer(particles,{spacing})
  const read=async()=>Array.from(await renderer.readRenderTargetPixelsAsync(dst,mid,mid,1,1))
  try{
    renderer.setRenderTarget(dst)
    // Observe the two private depth images when the first X and Y filters
    // allocate their outputs. The final Y filter writes the second image.
    backend.createTexture=function(texture,options){
      if(texture instanceof StorageTexture)depth.push(texture)
      createTexture.call(this,texture,options)
    }
    try{water.render(renderer,scene,camera)}finally{backend.createTexture=createTexture}
    if(depth.length!==2)throw Error('Expected two relaxed depth textures')
    const [left,z,right]=await backend.copyTextureToBuffer(depth[1],mid-1,mid,3,1,0)
    const slope=(right-left)*.25*side*camera.projectionMatrix.elements[0]/z
    // Plane of incidence coincides with XZ by symmetry.
    const normal=new Vector3(slope,0,1).normalize()
    const theta=Math.atan2(normal.x,normal.z)
    const transmitted=theta-Math.asin(Math.sin(theta)/1.333)
    const shift=-(4-z)*Math.tan(transmitted)
    if(!(shift<-.13&&shift>-.31))throw Error('Unexpected sheet tilt '+shift)
    stripe.position.set(shift,0,-.999)
    scene.add(stripe)
    water.render(renderer,scene,camera)
    const traced=await read()
    legacy.render(renderer,scene,camera)
    const offset=await read()
    // Keep the stripe at the same screen coordinate but lift it into
    // the water. The ray now passes behind the stripe's screen silhouette.
    // A depth miss must not re-project its colour onto the wall.
    stripe.position.set(shift*.8,0,-.2)
    water.render(renderer,scene,camera)
    const hidden=await read()
    stripe.position.set(shift*.5,0,1)
    stripe.material.color.set(0xff0000)
    water.render(renderer,scene,camera)
    const blocked=await read()
    const result={shift,traced,offset,hidden,blocked}
    if(!(traced[1]>Math.max(offset[1],hidden[1])+36&&blocked[0]<traced[0]+12))
      throw Error('Submerged stripe mismatch '+JSON.stringify(result))
    return result
  }finally{
    renderer.setRenderTarget(old,face,level)
    legacy.dispose()
    water.dispose()
    particles.dispose()
    for(const mesh of [plane,stripe]){mesh.geometry.dispose();mesh.material.dispose()}
    dst.dispose()
  }
}
