import { checkPhotons } from './photon-gpu'
import { WebGPURenderer } from 'three/webgpu'
import { createParticleField, type Triple } from '../src/particles/field'

function translated([x,y,z]:Triple){
  return createParticleField({
    spacing:.25,aeration:true,
    domain:{min:[x,y,z],max:[x+3,y+2,z+1.5]},
    fill:[{min:[x,y,z],max:[x+3,y+1,z+1.5]}],
  })
}

/** Translation, dynamic acceleration, clipped walls and seeded velocity
 * readbacks, plus a full-density check of the marine fixture. */
export async function checkContainer(renderer:WebGPURenderer){
  const origin:Triple=[-1.5,-1,-.75],shift:Triple=[4096,-2048,1024]
  const a=translated(origin),b=translated([4094.5,-2049,1023.25])
  const read=async(field:typeof a)=>new Float32Array(await renderer.getArrayBufferAsync(field.positions))
  const test=(ok:boolean,what:string)=>{if(!ok)throw Error('Container '+what)}
  let error=0,density=0,offset=0
  try{
    for(let j=0;j<36;j++){
      for(const field of [a,b]){
        field.setGravity(3,-9.3,Math.sin(j*.05))
        field.step(renderer,1/120)
      }
    }
    const [p,q]=await Promise.all([read(a),read(b)])
    for(let i=0;i<p.length;i+=4){
      offset+=p[i]/a.count
      density=Math.max(density,Math.abs(p[i+3]-q[i+3]))
      for(let k=0;k<3;k++){
        const value=q[i+k]-shift[k]
        test(Math.abs(value)<=-origin[k]-.125+.0005,'wall at '+i)
        error=Math.max(error,Math.abs(p[i+k]-value))
      }
    }
    test(error<.005&&density<.01&&offset>.02,'translation '+JSON.stringify({error,density,offset}))
  }finally{a.dispose();b.dispose()}

  // An isolated particle must follow the semi-implicit trajectory without
  // any pressure forces, including when gravity changes between ticks.
  const parcel=createParticleField({
    spacing:.25,iterations:2,gravity:[0,0,0],
    domain:{min:[8,2,4],max:[10,4,6]},
    fill:[{min:[9,3,5],max:[9.25,3.25,5.25],velocity:[1,-.5,.25]}],
  })
  let trajectory=0
  try{
    parcel.step(renderer,.05)
    parcel.setGravity(-4,8,0)
    parcel.step(renderer,.05)
    const state=await read(parcel)
    const expected=[9.125+.1-4*21/14400,3.125-.05+8*21/14400,5.125+.025]
    trajectory=Math.max(...expected.map((x,i)=>Math.abs(x-state[i])))
    test(parcel.count===1&&trajectory<.00001,'trajectory '+trajectory)
  }finally{parcel.dispose()}

  // The two centres coincide after prediction. A fallback direction
  // along either one-layer axis is fully clamped and cannot split them.
  const channel=createParticleField({
    spacing:.125,iterations:1,gravity:[0,0,0],
    domain:{min:[-.375,0,0],max:[.375,.125,.125]},
    fill:[
      {min:[-.125,0,0],max:[0,.125,.125],velocity:[7.5,0,0]},
      {min:[0,0,0],max:[.125,.125,.125],velocity:[-7.5,0,0]},
    ],
  })
  let gap=0
  try{
    channel.step(renderer,1/120)
    const state=await read(channel)
    gap=Math.abs(state[4]-state[0])
    test(channel.count===2&&gap>.01&&Math.abs(state[0]+state[4])<1e-6,'pair separation '+gap)
    test([1,2,5,6].every(i=>state[i]===.0625),'pair confinement')
  }finally{channel.dispose()}

  // Slow, nearby drops used to jump from no foam to saturated birth
  // while passing through the old near-zero gravity threshold.
  const mist:number[]=[]
  for(const g of [0,.00099,.00101]){
    const air=createParticleField({
      spacing:.25,iterations:1,aeration:true,gravity:[0,-g,0],
      domain:{min:[-1,-1,-1],max:[1,1,1]},
      fill:[
        {min:[-.25,0,0],max:[0,.25,.25],velocity:[.15,0,0]},
        {min:[0,0,0],max:[.25,.25,.25],velocity:[-.15,0,0]},
      ],
    })
    try{
      air.step(renderer,1/120)
      const foam=new Float32Array(await renderer.getArrayBufferAsync(air.aeration!))
      test(air.count===2&&foam.every(v=>v>=0&&v<.001),'near-zero gravity tracer '+foam)
      mist.push(foam[0])
    }finally{air.dispose()}
  }

  const marine=createParticleField({
    spacing:.1,domain:{min:[-4,.5,-1.1],max:[4,3.5,1.1]},
    fill:[{min:[-4,.5,-1.1],max:[4,1.7,1.1]}],
  })
  try{
    marine.setGravity(2.98,-9.27,1.17)
    marine.step(renderer,1/120)
    const p=await read(marine)
    test(marine.count===21120&&p.every(Number.isFinite),'marine')
    return {error,density,offset,trajectory,gap,mist,marine:marine.count}
  }finally{marine.dispose()}
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    if(!('isWebGPUBackend' in renderer.backend))throw Error('WebGPU required')
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result={...await checkContainer(renderer),photons:await checkPhotons(renderer)}
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Container buffers retained')
    return result
  }finally{await renderer.dispose()}
}
