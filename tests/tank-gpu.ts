import { WebGPURenderer } from 'three/webgpu'
import { createParticleField } from '../src/particles/field'
import { stepSeconds } from '../src/particles/model'

type Field=ReturnType<typeof createParticleField>
async function read(renderer:WebGPURenderer,field:Field){
  return new Float32Array(await renderer.getArrayBufferAsync(field.positions))
}

// Independent O(N²) first density evaluation against the grid search.
// Deliberately crowd a cell with more than 64 neighbours near an interior
// particle. Keep the overflow fixture out of the long-running physical test.
async function coverage(renderer:WebGPURenderer){
  const field=createParticleField({iterations:1,spacing:.4,impactor:false})
  try{
    const {positions,spacing:s,count}=field
    const p=positions.array as Float32Array
    for(let i=0;i<96;i++){
      positions.setXYZ(i,.1+.025*(i%8),2+.025*(Math.floor(i/8)%4),.12+.025*Math.floor(i/32))
    }
    // A separate coincident pair starts outside kernel support of the crowd.
    positions.setXYZ(96,2,2,1)
    positions.setXYZ(97,2,2,1)
    field.step(renderer,stepSeconds)
    const out=await read(renderer,field)
    const a=96*4,b=97*4
    const gap=Math.hypot(out[a]-out[b],out[a+1]-out[b+1],out[a+2]-out[b+2])
    if(!(gap>.01))throw Error('Coincident particles remained stuck')
    for(const k of [0,1,2]){
      const midpoint=(out[a+k]+out[b+k])*.5
      const expected=p[a+k]-(k===1?9.81*stepSeconds**2:0)
      if(Math.abs(midpoint-expected)>1e-5)throw Error('Separation moved centre of mass')
    }
    const cap=(d:number)=>.717*Math.max(0,2-d)**6*(3*d*d+6*d+4)/512
    let worst=0,peak=0
    for(let j=0;j<count*4;j+=4){
      const x=p[j],y=Math.max(s/2,p[j+1]-9.81*stepSeconds**2),z=p[j+2]
      let rho=cap((3-Math.abs(x))/s)+cap((2-Math.abs(y-2))/s)+cap((2-Math.abs(z))/s)
      for(let k=0;k<count*4;k+=4){
        const h=Math.max(s/2,p[k+1]-9.81*stepSeconds**2)
        const r=Math.hypot(x-p[k],y-h,z-p[k+2])/s
        if(r<2)rho+=.40410557706506267*(1-r/2)**4*(1+2*r)
      }
      worst=Math.max(worst,Math.abs(rho-out[j+3]))
      peak=Math.max(peak,out[j+3])
    }
    if(!(worst<.0001&&peak>30))throw Error('Tank neighbours '+JSON.stringify({worst,peak}))
    return {count,worst,peak,gap}
  }finally{field.dispose()}
}

function stats(field:Field,p:Float32Array){
  const ball=field.impact(),radius=field.radius
  let meanX=0,meanY=0,meanRho=0,peak=0,farthest=-3,wall=Infinity,contact=Infinity
  if(p.length!==field.count*4||!p.every(Number.isFinite))throw Error('Invalid tank buffer')
  for(let i=0;i<p.length;i+=4){
    const x=p[i],y=p[i+1],z=p[i+2],rho=p[i+3]
    if(rho<.4)throw Error('Particle lost self density')
    wall=Math.min(wall,3-Math.abs(x)-radius,2-Math.abs(z)-radius,y-radius,4-y-radius)
    contact=Math.min(contact,Math.hypot(x-ball.x,y-ball.y,z-ball.z)-ball.radius-radius)
    meanX+=x;meanY+=y;meanRho+=rho;peak=Math.max(peak,rho)
    if(y>1)farthest=Math.max(farthest,x)
  }
  const n=field.count
  const data={time:field.time,n,x:meanX/n,y:meanY/n,rho:meanRho/n,peak,farthest,wall,contact}
  if(wall<-.00001||contact<-.00001||peak>2||meanRho/n<.68)throw Error('Tank instability '+JSON.stringify(data))
  return data
}

export async function checkTank(full=false,frames=120,air=false){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  const errors:string[]=[]
  if(!('isWebGPUBackend' in renderer.backend))throw Error('WebGPU required')
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  try{
    if(air){
      const {checkAeration}=await import('./aeration-gpu')
      const result=await checkAeration(renderer,full,frames)
      await device.queue.onSubmittedWorkDone()
      if(errors.length)throw Error(errors.join('\n'))
      if(renderer.info.memory.storageAttributes!==0)throw Error('Aeration buffers retained')
      return {samples:result.samples,neighbours:{passiveError:result.worst}}
    }
    const {checkParticleRendererGPU}=await import('./particle-renderer-gpu')
    const optics=await checkParticleRendererGPU(renderer)
    const {checkRefractionGPU}=await import("./particle-refraction-gpu")
    await checkRefractionGPU(renderer)
    const {checkMicroGPU}=await import("./micro-gpu")
    const micro=await checkMicroGPU(renderer)
    const neighbours=await coverage(renderer)
    const field=createParticleField({spacing:full?.11:.33})
    const samples=[stats(field,field.positions.array as Float32Array)]
    try{
      for(let j=1;j<=frames;j++){
        field.step(renderer,stepSeconds)
        if(j===1||j%12===0||j===frames){
          samples.push(stats(field,await read(renderer,field)))
          if(errors.length)throw Error(errors.join('\n'))
        }
      }
      if(frames>=120){
        const last=samples.at(-1)!
        if(last.x<samples[0].x+.4||last.y>samples[0].y-.15)throw Error('No dam break '+JSON.stringify(last))
        if(!samples.some(p=>p.contact<.01))throw Error('Impactor missed bore')
      }
    }finally{field.dispose()}
    await device.queue.onSubmittedWorkDone()
    if(renderer.info.memory.storageAttributes!==0)throw Error('Tank buffers retained')
    return {neighbours,samples,optics,micro}
  }finally{await renderer.dispose()}
}
