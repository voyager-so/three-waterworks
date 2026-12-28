import {OrthographicCamera,RenderTarget,Scene,WebGPURenderer} from 'three/webgpu'
import {createParticleField,type TankBox} from '../src/particles/field'
import {stepSeconds as h} from '../src/particles/model'
import {createTankroom} from '../demo/tankroom'

function near(value:number,expected:number,tolerance=.0002){
  if(!(Math.abs(value-expected)<tolerance))throw Error('GPU sphere mismatch '+value+' vs '+expected)
}
export async function checkGPUBody(renderer:WebGPURenderer,matched=false){
  const read=async(field:ReturnType<typeof createParticleField>)=>
    new Float32Array(await renderer.getArrayBufferAsync(field.gpuBody!))
  const domain:TankBox={min:[117.52,7.87,-9.1],max:[122.48,12.13,-6.9]}
  const field=createParticleField({spacing:.2,domain,aeration:true,anisotropy:true,
    fill:[{min:[120.8,11.16,-8.01],max:[120.86,11.19,-7.99],velocity:[3,0,0]}],
    gravity:[0,0,0],gpuBody:{mass:80,damping:0}})
  // One 8 kg particle stops on a translated sphere. The sphere receives
  // 24 N s in the very same substep. The surface fit sees the same pose.
  let impulse=0,speed=0
  try{
    field.step(renderer,h)
    field.updateEllipsoids(renderer)
    const ball=await read(field)
    impulse=ball[8];speed=ball[4]
    near(impulse,24,.001);near(speed,.3);near(ball[0],121.55);near(ball[11],h)
    const surface=new Float32Array(await renderer.getArrayBufferAsync(field.ellipsoids!.centers))
    near(surface[0],120.83)
    field.applyImpactorImpulse(-8,0,0)
    field.step(renderer,h/2)
    field.step(renderer,1.5*h)
    const later=await read(field)
    near(later[0],121.55+.2*2*h);near(later[4],.2);near(later[8],0)
  }finally{field.dispose()}

  // Inspect the actual opaque striker draw. The CPU mesh stays at origin
  // while the GPU vertex and shadow shaders consume the body's world pose.
  const moving=createParticleField({spacing:.4,gravity:[0,0,0],
    fill:[{min:[-3,0,-2],max:[-2,.5,-1]}],gpuBody:{damping:0,velocity:[-5,0,0]}})
  const scene=new Scene(),lab=createTankroom(scene,undefined,moving.gpuBody)
  const target=new RenderTarget(160,100),camera=new OrthographicCamera(-4,4,4.5,-.5,.01,30)
  camera.position.z=5
  const old=renderer.getRenderTarget()
  async function pixels(){
    renderer.setRenderTarget(target)
    lab.update(moving.time)
    renderer.render(scene,camera)
    const pixels=await renderer.readRenderTargetPixelsAsync(target,0,0,160,100)
    let total=0,count=0
    // Red painted upper hemisphere at known y = 3.23.
    for(let x=0;x<160;x++){
      const i=4*(25*160+x)
      if(pixels[i]>60&&pixels[i]>pixels[i+1]*2.5&&pixels[i]>pixels[i+2]*2.5){
        total+=x+.5;count++
      }
    }
    if(count<9)throw Error('No GPU striker coverage '+count)
    return total/count
  }
  let travel=0
  try{
    // Exclude background and rails from color statistics.
    for(const obj of scene.children)if(obj!==lab.striker)obj.visible=false
    const before=await pixels()
    moving.step(renderer,h*24)
    const after=await pixels()
    travel=before-after
    near(before,111,2.5);near(travel,20,2.5)
    scene.children.forEach(obj=>{obj.visible=true})
    renderer.render(scene,camera)
  }finally{
    renderer.setRenderTarget(old)
    target.dispose();lab.dispose();moving.dispose()
  }

  // The optional longer trial matches bounce-gpu.ts including its aimed
  // launch at one second. Probes read pose samples for measurement and the
  // launch direction only. All fluid feedback stays on the GPU.
  const ticks=matched?240:96,stride=matched?8:16
  const baseline:number[]=[],runs=[]
  for(const hz of [60,15,30,120]){
    const f=createParticleField({spacing:.4,aeration:true,
      fill:[{min:[-3,0,-2],max:[3,1.58,2]}],
      gpuBody:{mass:610,velocity:[-1.28,0,.31],damping:.59,restitution:.28,maxAcceleration:34}})
    try{
      const samples:number[]=[]
      let peak=0,bottom=4
      for(let tick=0;tick<ticks;tick+=120/hz){
        if(!matched&&tick===64)f.applyImpactorImpulse(300,1500,-500)
        if(matched&&tick===120){
          const dx=-1.8-samples.at(-3)!,dz=.77-samples.at(-1)!
          const gain=610*3.6*.86/Math.max(.4,Math.hypot(dx,dz))
          f.applyImpactorImpulse(dx*gain,610*3.25*.86,dz*gain)
        }
        f.step(renderer,1/hz)
        if((tick+120/hz)%stride===0){
          const data=await read(f)
          if(!data.every(Number.isFinite))throw Error('Nonfinite body')
          const [x,y,z,r,u,v,w]=data
          if(Math.min(3-Math.abs(x),y,4-y,2-Math.abs(z))<r+.39999||Math.hypot(u,v,w)>5.00001)
            throw Error('GPU body escaped domain')
          samples.push(x,y,z)
          bottom=Math.min(bottom,y)
          peak=Math.max(peak,data[9]/h)
        }
      }
      if(!baseline.length)baseline.push(...samples)
      const deviation=Math.max(...samples.map((v,i)=>Math.abs(v-baseline[i])))
      runs.push({hz,peak,bottom,deviation})
      if(!(deviation<.015&&bottom<2.3&&peak>200))throw Error('Cadence failure '+JSON.stringify(runs))
    }finally{f.dispose()}
  }
  return {impulse,speed,travel,ticks,stride,runs}
}

export async function probe(matched=false){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=await checkGPUBody(renderer,matched)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('GPU sphere buffers retained')
    return result
  }finally{await renderer.dispose()}
}
