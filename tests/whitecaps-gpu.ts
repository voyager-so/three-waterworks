import {
  Mesh, MeshBasicNodeMaterial, OrthographicCamera, PlaneGeometry,
  RenderTarget, Scene, type Node, type WebGPURenderer,
} from 'three/webgpu'
import { texture, uniform, uv, wgslFn } from 'three/tsl'
import { frothTexture } from '../src/spectral/froth.js'
import { lace } from '../src/spectral/whitecaps.js'

// Follow a breaking patch for one second, then compare the remaining
// surface foam with the air underneath it and a fully spent control.
export async function checkWhitecaps(renderer:WebGPURenderer){
  const shader=wgslFn(`fn whitecapProbe(st:vec2f,t:f32,froth:texture_2d<f32>,smp:sampler)->vec3f{
    let wind=vec3f(1.,0.,.25);
    let q=st*4.+vec2f(.25*t,0.);
    let close=whitecapCover(q,wind,t,.57,1.,1.,1.,froth,smp,vec2f(1.,0.));
    let far=whitecapCover(st*512.,wind,t,.57,1.,1.,1.,froth,smp,vec2f(1.,0.));
    let off=whitecapCover(q,wind,t,.57,1.,1.,0.,froth,smp,vec2f(1.,0.));
    let aged=whitecapCover(q,wind,t,0.,.4,1.,1.,froth,smp,vec2f(1.,0.));
    let spent=whitecapCover(q,wind,t,0.,0.,1.,1.,froth,smp,vec2f(1.,0.));
    return select(vec3f(close.x,far.x,off.x+off.z),vec3f(aged.x,aged.z,spent.x+spent.z),t>1.);
  }`,[lace])
  const material=new MeshBasicNodeMaterial({toneMapped:false})
  const time=uniform(0)
  const map=frothTexture(),froth=texture(map)
  material.colorNode=shader({st:uv(),t:time,froth,smp:froth}) as Node<'vec3'>
  const scene=new Scene()
  const plane=new PlaneGeometry(2,2)
  scene.add(new Mesh(plane,material))
  const camera=new OrthographicCamera(-1,1,1,-1,.1,5)
  camera.position.z=1
  const old=renderer.getRenderTarget()
  const target=new RenderTarget(256,128)
  const sample=async(t:number)=>{
    time.value=t
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    return renderer.readRenderTargetPixelsAsync(target,0,0,256,128)
  }
  try{
    const a=await sample(0),b=await sample(1),c=await sample(2)
    let sum=0,sum2=0,far=0,error=0,residue=0,air=0
    for(let i=0;i<a.length;i+=4){
      if(a[i+2]!==0||b[i+2]!==0)throw Error('Disabled foam still visible')
      if(c[i+2]!==0)throw Error('Spent foam still visible')
      residue+=c[i]/255
      air+=c[i+1]/255
      sum+=a[i]/255
      sum2+=(a[i]/255)**2
      far+=a[i+1]/255
      error+=Math.abs(a[i]-b[i])/255
    }
    const count=a.length/4
    const mean=sum/count,contrast=Math.sqrt(sum2/count-mean*mean)
    if(!(mean>.35&&mean<.92&&contrast>.065&&far/count<.6*mean&&error/count<.01)){
      throw Error('Unexpected foam coverage '+JSON.stringify({mean,contrast,far:far/count,error:error/count}))
    }
    if(!(residue/count>.01&&residue<sum*.6&&air>residue)){
      throw Error('Unexpected foam decay '+JSON.stringify({mean,residue:residue/count,air:air/count}))
    }
    return {mean,contrast,far:far/count,error:error/count,residue:residue/count,air:air/count}
  }finally{
    renderer.setRenderTarget(old)
    target.dispose()
    plane.dispose()
    material.dispose()
    map.dispose()
  }
}
