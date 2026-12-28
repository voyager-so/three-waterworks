import {
  DataUtils,Euler,Mesh,MeshBasicMaterial,PerspectiveCamera,PlaneGeometry,Quaternion,RenderTarget,
  Scene,StorageBufferAttribute,Vector3 as V,WebGPUCoordinateSystem,WebGPURenderer,
} from 'three/webgpu'
import {createParticleRenderer} from '../src/particles/renderer'

// Independent ray reference. Unproject through Three's camera and solve the
// world-space quadratic in principal coordinates, in double precision.
export function referenceChord(camera:PerspectiveCamera,center:V,radii:V,rotation:Quaternion,
  u:number,v:number,radius:number,barrier:number){
  const ray=new V(2*u-1,1-2*v,.5).unproject(camera).sub(camera.position)
  ray.divideScalar(ray.dot(camera.getWorldDirection(new V())))
  const inv=rotation.clone().invert()
  const p=camera.position.clone().sub(center).applyQuaternion(inv).divide(radii)
  const d=ray.clone().applyQuaternion(inv).divide(radii)
  const a=d.lengthSq(),b=d.dot(p),c=p.lengthSq()-radius**2
  const disc=b*b-a*c
  if(disc<=0)return {depth:0,path:0}
  const depth=Math.max(camera.near,(-b-Math.sqrt(disc))/a)
  const back=Math.min(camera.far,barrier,(-b+Math.sqrt(disc))/a)
  const weight=(disc/(a*radius**2))**2.5*2/(Math.PI*1.21**3)
  return back>depth?{depth,path:(back-depth)*ray.length()*weight}:{depth:0,path:0}
}

export async function checkEllipsoidRender(renderer:WebGPURenderer){
  const w=193,h=145,spacing=.37
  const scene=new Scene(),camera=new PerspectiveCamera(46,w/h,.04,40)
  camera.coordinateSystem=WebGPUCoordinateSystem
  camera.position.set(2.2,-1.6,4.4)
  camera.rotation.set(-.31,.52,.36)
  camera.filmOffset=1.9
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const center=new V(.67,.37,-2.56).applyMatrix4(camera.matrixWorld)
  const plane=new Mesh(new PlaneGeometry(15,15),new MeshBasicMaterial())
  plane.quaternion.copy(camera.quaternion)
  scene.add(plane)
  const target=new RenderTarget(w,h)
  const old=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
  const seen:RenderTarget[]=[]
  const inspect=new Proxy(renderer,{get(r,key){
    if(key==='setRenderTarget')return (rt:RenderTarget|null,f?:number,m?:number)=>{
      if(rt&&rt!==target)seen.push(rt)
      r.setRenderTarget(rt,f,m)
    }
    const value=Reflect.get(r,key,r)
    return typeof value==='function'?value.bind(r):value
  }})
  const buf=(p:V)=>new StorageBufferAttribute(new Float32Array([...p.toArray(),1]),4)
  // Positions intentionally disagree with the smoothed centres.
  const particles=buf(new V(40,40,40)),centers=buf(center),radii=buf(new V(1,1,1)),rotations=buf(new V())
  const ellipsoids={centers,radii,rotations}
  const water=createParticleRenderer(particles,{spacing,ellipsoids})
  const legacy=createParticleRenderer(centers,{spacing})
  const draw=async(pass:typeof water)=>{
    seen.length=0
    pass.render(inspect,scene,camera)
    const read=(rt:RenderTarget)=>renderer.readRenderTargetPixelsAsync(rt,0,0,rt.width,rt.height)
    return {front:await read(seen[1]),volume:await read(seen[2])}
  }
  const stats=[]
  try{
    renderer.setRenderTarget(target)
    for(const [name,stretch,q,near,wall] of [
      ['sphere',new V(1,1,1),new Quaternion(),.04,4],
      ['quarter turn',new V(1.4,1,1/1.4),new Quaternion().setFromEuler(new Euler(0,0,Math.PI/2)),.04,4],
      ['oblique',new V(.72,1/.72,1),new Quaternion().setFromEuler(new Euler(.65,.47,-.82)),.04,4],
      ['solid clip',new V(1.35,1/1.35,1),new Quaternion().setFromEuler(new Euler(.12,-.9,.64)),.04,2.55],
      ['near clip',new V(1,.8,1.25),new Quaternion().setFromEuler(new Euler(.3,.8,-.4)),2.57,4],
      ['occluded',new V(1,.8,1.25),new Quaternion(),.04,1.65],
    ] as const){
      camera.near=near;camera.updateProjectionMatrix()
      plane.position.set(0,0,-wall).applyMatrix4(camera.matrixWorld)
      radii.setXYZW(0,stretch.x,stretch.y,stretch.z,1)
      rotations.setXYZW(0,q.x,q.y,q.z,q.w)
      radii.needsUpdate=rotations.needsUpdate=true
      const {front,volume}=await draw(water)
      let depthError=0,pathError=0,pixels=0,paths=0
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const ref=referenceChord(camera,center,stretch,q,(x+.5)/w,(y+.5)/h,.84*spacing,wall)
        depthError=Math.max(depthError,Math.abs(front[y*w+x]-ref.depth))
        if(ref.depth>0)pixels++
      }
      const cols=Math.ceil(w/2),rows=Math.ceil(h/2)
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
        const u=(x+.5)/cols,v=(y+.5)/rows
        const ref=referenceChord(camera,center,stretch,q,u,v,1.21*spacing,wall)
        const entry=front[Math.floor(v*h)*w+Math.floor(u*w)]
        // Verify the integral on actual visible support. The broader kernel
        // may intentionally reject mass when no front particle is present.
        if(entry===0&&wall>2)continue
        pathError=Math.max(pathError,Math.abs(DataUtils.fromHalfFloat(volume[y*cols+x])-ref.path))
        paths++
      }
      if(name==='sphere'){
        const other=await draw(legacy)
        for(let i=0;i<front.length;i++)depthError=Math.max(depthError,Math.abs(front[i]-other.front[i]))
        for(let i=0;i<volume.length;i++)pathError=Math.max(pathError,
          Math.abs(DataUtils.fromHalfFloat(volume[i])-DataUtils.fromHalfFloat(other.volume[i])))
      }
      stats.push({name,depthError,pathError,pixels,paths})
      if(!(depthError<.0005&&pathError<.0008&&paths>35&&(name==='occluded'?pixels===0:pixels>140)))
        throw Error('Ellipsoid mismatch '+JSON.stringify(stats))
    }
    return stats
  }finally{
    renderer.setRenderTarget(old,face,level)
    water.dispose();legacy.dispose()
    for(const resource of [particles,centers,radii,rotations,target,plane.geometry,plane.material])resource.dispose()
  }
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=await checkEllipsoidRender(renderer)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Ellipsoid buffers retained')
    return result
  }finally{await renderer.dispose()}
}
