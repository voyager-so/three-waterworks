import {WebGPURenderer} from 'three/webgpu'
import {createParticleField,type FillBox,type TankBox} from '../src/particles/field'
import {createImpactorBody} from '../src/particles/impactor-body'
import {stepSeconds} from '../src/particles/model'

const domain:TankBox={min:[-2.48,-2.13,-1.1],max:[2.48,2.13,1.1]}
const base={spacing:.2,domain,gravity:[0,0,0],impactor:true,aeration:true,reaction:true} as const
function near(a:number,b:number,e=.001){
  if(!(Math.abs(a-b)<e))throw Error('Reaction mismatch '+a+' vs '+b)
}
export async function checkReaction(renderer:WebGPURenderer){
  const read=async(field:ReturnType<typeof createParticleField>)=>new Float32Array(await renderer.getArrayBufferAsync(field.positions))
  const hit=[]
  // One 8 kg particle aimed radially at the sphere, 10 mm from contact.
  // Direct projection arrests only part of the velocity. The normal
  // constraint must provide the rest, including a moving wall's velocity.
  for(const [speed,wall,density] of [[3,0,1000],[0,-5,1000],[1,-2,1025],[-1,0,1000]]){
    const fill:FillBox[]=[{min:[.8,1.16,-.01],max:[.86,1.19,.01],velocity:[speed,0,0]}]
    const f=createParticleField({...base,fill,fluidDensity:density})
    try{
      const p=f.impact()
      if(f.count!==1)throw Error('Expected a single contact')
      f.setImpactor(p.x+wall*stepSeconds,p.y,p.z)
      f.step(renderer,stepSeconds)
      const sample=await f.readReaction(renderer)
      if(!sample)throw Error('Missing reaction')
      const j=Math.max(speed-wall,0)*density*.2**3
      near(sample.impulse[0],j);near(sample.impulse[1],0);near(sample.impulse[2],0)
      near(sample.force[0],j*120,.13)
      const out=await read(f)
      near(out[0],j>0?p.x+wall*stepSeconds-.72:.82+speed*stepSeconds)
      f.step(renderer,stepSeconds*2)
      if(!f.flushReaction(renderer)||f.flushReaction(renderer))throw Error('Repeated impulse')
      const again=new Float32Array(await renderer.getArrayBufferAsync(f.reaction!))
      near(again[0],0);near(again[3],2*stepSeconds,1e-7)
      hit.push(sample.impulse[0])
    }finally{f.dispose()}
  }
  // Let a freely responding 80 kg sphere absorb the 24 N s impact.
  const field=createParticleField({...base,fill:[{min:[.8,1.16,-.01],max:[.86,1.19,.01],velocity:[3,0,0]}]})
  const body=createImpactorBody(field,{mass:80,damping:0,gravity:[0,0,0]})
  let rebound=0
  try{
    body.step(renderer,stepSeconds)
    await body.pending
    body.step(renderer,stepSeconds)
    await body.pending
    rebound=body.velocity[0]
    near(rebound,.3)
    near(field.impact().x,1.55+.3*stepSeconds)
    if(body.error)throw body.error
  }finally{body.dispose();field.dispose()}

  // Compress a small slab near the sphere, without direct contact.
  // Pair impulses sum to zero and the sphere is the sole outside force.
  // For one sweep XSPH is paired on the initial positions. The expected
  // pressure reaction follows from the measured centre-of-mass motion.
  const fill:FillBox[]=[
    {min:[.78,.52,-.65],max:[.85,1.82,.65]},
    {min:[.15,.52,-.65],max:[.78,1.82,.65],velocity:[1.2,0,0]},
  ]
  const f=createParticleField({...base,iterations:1,fill})
  try{
    const p=f.impact()
    const initial=new Float32Array(f.positions.array)
    f.setImpactor(p.x,p.y,p.z)
    f.step(renderer,stepSeconds)
    const sample=await f.readReaction(renderer)
    const out=await read(f)
    let impulse=0,gap=Infinity
    for(let i=0;i<out.length;i+=4){
      const incoming=initial[i]>.78?0:1.2
      impulse+=8*(incoming-(out[i]-initial[i])/stepSeconds)
      gap=Math.min(gap,Math.hypot(out[i]-p.x,out[i+1]-p.y,out[i+2]-p.z)-.72)
    }
    if(!sample||!(gap>.0001&&impulse>.01))throw Error('Pressure fixture '+JSON.stringify({sample,impulse,gap}))
    near(sample.impulse[0],impulse,.02)
    return {hit,rebound,pressure:sample.impulse[0],impulse,gap}
  }finally{f.dispose()}
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=await checkReaction(renderer)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Reaction buffers retained')
    return result
  }finally{await renderer.dispose()}
}
