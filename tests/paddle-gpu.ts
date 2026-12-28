import {WebGPURenderer} from 'three/webgpu'
import {createInteractionField, type InteractionField} from '../src/interaction'

export async function checkPaddle(renderer:WebGPURenderer){
  const test=(ok:boolean,reason:string)=>{if(!ok)throw Error('Paddle '+reason)}
  const read=async(f:InteractionField)=>new Float32Array(await renderer.getArrayBufferAsync(f.field))
  const dt=1/60,x=.07,z=-.13
  async function measure(n:number){
    const f=createInteractionField({size:n,style:'reef',swellScale:0})
    const dx=64/(n-1)
    try{
      f.stroke(x,z,3,-4)
      f.step(renderer,dt)
      const data=await read(f)
      let height=0,mean=0,across=0,maxError=0,crest=0,trough=0,foam=0
      const radius=Math.max(.85,2.15*dx)
      const basis=(u:number,v:number)=>Math.max(0,1-(u*u+v*v)/(radius*radius))**3
      const speed=1.45*Math.exp(-.56*dt)
      for(let i=0;i<n*n;i++){
        const u=i%n*dx-32-x,v=Math.floor(i/n)*dx-32-z,h=data[4*i]
        const east=.6*speed*basis(u+.5*dx,v)
        const north=-.8*speed*basis(u,v+.5*dx)
        const divergence=east+north-.6*speed*basis(u-.5*dx,v)+.8*speed*basis(u,v-.5*dx)
        maxError=Math.max(maxError,Math.abs(data[4*i+1]-east),Math.abs(data[4*i+2]-north),
          Math.abs(h+.9*dt/dx*divergence))
        height+=h*dx*dx
        mean+=h*(.6*u-.8*v)
        across+=h*(.8*u+.6*v)
        crest=Math.max(crest,h)
        trough=Math.min(trough,h)
        foam=Math.max(foam,data[4*i+3])
      }
      const report={n,height,crest,trough,foam,maxError,angleError:Math.abs(across/mean)}
      test(maxError<2e-5&&Math.abs(height)<1e-6&&crest>.002&&trough<-.002&&foam>.25&&
        mean>0&&report.angleError<.05,'dipole '+JSON.stringify(report))
      return report
    }finally{f.dispose()}
  }

  const dipoles=[await measure(65),await measure(128),await measure(257)]
  const n=129,field=createInteractionField({moving:true,foamHistory:true,size:n,style:'storm',swellScale:0})
  try{
    field.stroke(0,0,1,0)
    field.stroke(400,-300,1,0,5)
    field.splash(396,-300,.5)
    field.follow(renderer,400,-300)
    field.step(renderer,dt)
    const first=await read(field)
    const air=new Float32Array(await renderer.getArrayBufferAsync(field.foamHistory!))
    const a=4*(64*n+64),b=a-4*8
    test(first[a+1]>1.8&&first[a+2]===0&&air[a]>.35&&first[b]>.3,'moving injection and splash')
    let peak=0,residual=0
    for(let i=0;i<24;i++){
      field.stroke(400,-300,1,0,2)
      field.step(renderer,dt)
    }
    const p=await read(field)
    for(let i=0;i<p.length;i+=4){
      peak=Math.max(peak,Math.abs(p[i+1]),Math.abs(p[i+2]))
      residual=Math.max(residual,Math.abs(p[i]))
    }
    test(p.every(Number.isFinite)&&peak<=2&&residual<=.95,'stress')
    return {dipoles,peak,residual}
  }finally{field.dispose()}
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=await checkPaddle(renderer)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Paddle buffers retained')
    return result
  }finally{await renderer.dispose()}
}
