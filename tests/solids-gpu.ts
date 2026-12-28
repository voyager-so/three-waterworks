import { WebGPURenderer } from 'three/webgpu'
import {createParticleField,type ParticleSolid,type TankBox} from '../src/particles/field'
import {selfWeight} from '../src/particles/model'

const domain:TankBox={min:[8,0,0],max:[12,2.5,6]}
const solids:ParticleSolid[]=[
  {type:'box',min:[10,0,0],max:[10.5,2,1.5]},
  {type:'sphere',center:[10.5,1.125,2.875],radius:.5},
  {type:'capsule',a:[10.5,.875,4.875],b:[10.5,1.5,4.875],radius:.5},
]

export async function checkSolids(renderer:WebGPURenderer){
  const read=async(field:ReturnType<typeof createParticleField>)=>new Float32Array(await renderer.getArrayBufferAsync(field.positions))
  // Three particles in independent lanes hit matching vertical tangents.
  // Only the solid density term survives other than the particle itself.
  const lanes=createParticleField({
    domain,solids,spacing:.25,iterations:2,gravity:[0,0,0],
    fill:[.75,2.75,4.75].map(z=>({min:[8.75,1,z],max:[9,1.25,z+.25],velocity:[9,0,0]})),
  })
  let densityError=0,positionError=0,releaseError=0
  try{
    lanes.step(renderer,14/120)
    const p=await read(lanes)
    const density=selfWeight+.717*1.5**6*(3*.25+3+4)/512
    for(let k=0;k<3;k++){
      positionError=Math.max(positionError,Math.abs(p[4*k]-9.875),Math.abs(p[4*k+1]-1.125),
        Math.abs(p[4*k+2]-(.875+2*k)))
      densityError=Math.max(densityError,Math.abs(p[4*k+3]-density))
    }
    // Reverse acceleration immediately after impact. Leaving the wall on
    // the very next step requires the inward velocity to have been removed.
    lanes.setGravity(-36,0,0)
    lanes.step(renderer,1/120)
    const out=await read(lanes)
    for(let j=0;j<3;j++)releaseError=Math.max(releaseError,Math.abs(out[4*j]-(9.875-36/14400)))
    if(lanes.count!==3||!(positionError<1e-5&&densityError<1e-5&&releaseError<1e-5))
      throw Error('Solid lane error '+JSON.stringify({positionError,densityError,releaseError}))
  }finally{lanes.dispose()}

  const bulk=createParticleField({
    domain,solids,spacing:.25,iterations:3,aeration:true,
    fill:[{min:[8,0,0],max:[9.75,1.75,6],velocity:[5,0,0]}],
  })
  let minimum=Infinity,peakDensity=0
  const near=[0,0,0]
  try{
    for(let frame=0;frame<10;frame++){
      bulk.step(renderer,4/120)
      const p=await read(bulk)
      if(p.length!==bulk.count*4||!p.every(Number.isFinite))throw Error('Invalid bulk state')
      for(let i=0;i<p.length;i+=4){
        const x=p[i],y=p[i+1],z=p[i+2]
        const gaps=[
          Math.hypot(Math.max(0,10-x,x-10.5),Math.max(0,y-2),Math.max(0,z-1.5)),
          Math.hypot(x-10.5,y-1.125,z-2.875)-.5,
          Math.hypot(x-10.5,Math.max(0,y-1.5,.875-y),z-4.875)-.5,
        ]
        minimum=Math.min(minimum,x-8,12-x,y,2.5-y,z,6-z,...gaps)
        peakDensity=Math.max(peakDensity,p[i+3])
        for(let j=0;j<3;j++)if(gaps[j]<.15)near[j]++
      }
    }
    const air=new Float32Array(await renderer.getArrayBufferAsync(bulk.aeration!))
    if(!(minimum>=.12498&&near.every(k=>k>0)&&air.every(k=>k>=0&&k<=1)))
      throw Error('Solid bulk contact '+JSON.stringify({minimum,near}))
    return {positionError,densityError,releaseError,minimum,near,peakDensity,count:bulk.count}
  }finally{bulk.dispose()}
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=await checkSolids(renderer)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Solid buffers retained')
    return result
  }finally{await renderer.dispose()}
}
