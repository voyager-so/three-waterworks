import type {WebGPURenderer} from 'three/webgpu'
import {createInteractionField, type BoatState} from '../src/interaction.js'

/** Independent wakes should add exactly up to rounding until wave fronts meet.
 * Compare all components, including foam. No GPU reads during interactive use. */
export async function checkFleetGPU(renderer:WebGPURenderer){
  const n=129
  const single=createInteractionField({size:n})
  const fleet=createInteractionField({hullCapacity:3,size:n,style:'reef',swellScale:1})
  const other=createInteractionField({size:n})
  const swapped=createInteractionField({hullCapacity:8,size:n,style:'reef',swellScale:1})
  try{
    for(let i=0;i<10;i++){
      const a:BoatState={x:-11,z:-3+i*.12,vx:0,vz:7.2}
      const b:BoatState={x:12-i*.15,z:4,vx:-9,vz:0}
      single.step(renderer,1/60,{boat:a})
      other.step(renderer,1/60,{boat:b})
      fleet.step(renderer,1/60,{boat:[a,null,b]})
      swapped.step(renderer,1/60,{boat:[b,null,null,null,null,null,null,a]})
    }
    const [a,b,both,reverse]=await Promise.all([single,other,fleet,swapped].map(async field=>
      new Float32Array(await renderer.getArrayBufferAsync(field.field))))
    let error=0,order=0,first=0,second=0
    for(let i=0;i<both.length;i++){
      error=Math.max(error,Math.abs(a[i]+b[i]-both[i]))
      order=Math.max(order,Math.abs(both[i]-reverse[i]))
      if(i%4===3){first+=a[i];second+=b[i]}
    }
    if(!(first>1&&second>1&&error<1e-5&&order<1e-5))throw Error('Fleet field mismatch '+JSON.stringify({first,second,error,order}))
    return {first,second,error,order}
  } finally {
    for(const sim of [single,other,fleet,swapped])sim.dispose()
  }
}
