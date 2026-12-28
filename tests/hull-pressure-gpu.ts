import { Matrix4, WebGPURenderer } from 'three/webgpu'
import { createInteractionField } from '../src/interaction'
import { sloopLines } from '../demo/sloop-hull'

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  const n=129,dx=64/(n-1),dt=1/60
  const field=createInteractionField({pressureHull:sloopLines,foamHistory:true,size:n,style:'reef',swellScale:0})
  const matrix=new Matrix4().makeRotationY(Math.PI/2)
  const boat={x:0,z:0,vx:0,vz:3}
  const read=async()=>new Float32Array(await renderer.getArrayBufferAsync(field.field))
  function stats(data:Float32Array){
    let min=0,max=0,volume=0,foam=0,xx=0,zz=0
    for(let i=0;i<n*n;i++){
      const h=data[4*i]
      volume+=h*dx*dx
      min=Math.min(min,h)
      max=Math.max(max,h)
      xx+=Math.abs(h)*(i%n-n/2+.5)**2
      zz+=Math.abs(h)*(Math.floor(i/n)-n/2+.5)**2
      foam=Math.max(foam,data[4*i+3])
    }
    return {min,max,volume,foam,xx,zz}
  }
  try{
    if(!('isWebGPUBackend' in renderer.backend))throw Error('WebGPU required')
    field.step(renderer,dt,{boat})
    if((await read()).some(v=>v!==0))throw Error('Unexpected motor wake before launch')
    field.setPressureHull(matrix)
    field.step(renderer,dt,{boat})
    const first=stats(await read())
    if(!(first.min<0&&first.max>0&&first.xx>first.zz*2&&Math.abs(first.volume)<1e-6))
      throw Error('Incorrect hull axis or volume '+JSON.stringify(first))
    boat.vx=3;boat.vz=0
    for(let i=1;i<=120;i++){
      boat.x=i*dt*3
      matrix.setPosition(boat.x,.07*Math.sin(i*.09),0)
      field.setPressureHull(matrix)
      field.step(renderer,dt,{boat})
    }
    const wake=stats(await read())
    if(!(wake.min<-.03&&wake.max>.015&&wake.max<.85&&wake.foam>.01&&Math.abs(wake.volume)<1e-4))
      throw Error('Unexpected pressure response '+JSON.stringify(wake))
    // Independent CPU finite differences, same spacing, 121 pressure
    // samples and velocity clamps. Allow for WGSL single precision.
    const reference=[-.001883899,.001119678,-.246051678,.079339390]
    const peaks=[first.min,first.max,wake.min,wake.max]
    if(peaks.some((value,i)=>Math.abs(value-reference[i])>1e-5))
      throw Error('Pressure reference mismatch '+JSON.stringify(peaks))
    return {first,wake}
  }finally{field.dispose();renderer.dispose()}
}
