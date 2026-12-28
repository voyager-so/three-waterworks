import {DataTexture, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry,
  RenderTarget, Scene, type WebGPURenderer} from 'three/webgpu'
import {createDivePass} from '../src/submerged'

/** Test with a fixed high-contrast target and a synthetic moving waterline.
 * Droplets must distort the target, then disappear without residual tint. */
export async function checkWetLens(renderer:WebGPURenderer){
  const scene=new Scene(),camera=new PerspectiveCamera(60,16/9,.05,100)
  camera.position.z=2
  const checker=new Uint8Array(64*32*4)
  for(let i=0;i<64*32;i++){
    const value=(i+(i>>6))%2?212:46
    checker.set([value,value,value,255],i*4)
  }
  const grid=new DataTexture(checker,64,32)
  grid.needsUpdate=true
  const plane=new Mesh(new PlaneGeometry(4.2,2.4),new MeshBasicMaterial({map:grid}))
  scene.add(plane)
  const old=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel()
  const dst=new RenderTarget(320,180)
  let level=0
  const elevation=()=>level
  const dry=createDivePass({elevation})
  const wet=createDivePass({elevation,wetLens:true})
  async function capture(pass:typeof dry,t:number,height:number){
    level=height
    pass.update(renderer,t)
    pass.render(renderer,scene,camera)
    return new Uint8Array(await renderer.readRenderTargetPixelsAsync(dst,0,0,320,180))
  }
  function diff(a:Uint8Array,b:Uint8Array){
    let error=0
    for(let i=0;i<a.length;i+=4)error+=Math.abs(a[i]-b[i])
    return error*4/a.length
  }
  try{
    renderer.setRenderTarget(dst)
    const clean=await capture(dry,0,-1)
    const initial=diff(clean,await capture(wet,0,-1))
    const underwater=diff(await capture(dry,1,1),await capture(wet,1,1))
    level=-1
    wet.update(renderer,2,{position:camera.position})
    const film=diff(clean,await capture(wet,2.32,-1))
    const drops=diff(clean,await capture(wet,2.84,-1))
    const clear=diff(clean,await capture(wet,5.5,-1))
    const result={initial,underwater,film,drops,clear}
    if(!(initial===0&&clear===0&&underwater<.02&&film>3&&drops>.15))
      throw Error('Unexpected lens coverage '+JSON.stringify(result))
    return result
  }finally{
    renderer.setRenderTarget(old,face,mip)
    dry.dispose()
    wet.dispose()
    plane.geometry.dispose()
    plane.material.dispose()
    grid.dispose()
    dst.dispose()
  }
}
