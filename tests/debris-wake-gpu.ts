import type {StorageBufferAttribute,WebGPURenderer} from 'three/webgpu'
import {createRiverField} from '../src/river-field'
import {createRiverDebris} from '../src/river-debris'

/** Pin two intersecting props against a closed sluice. Compare reversed
 * emission order and check that normal float transport can resume. */
export async function checkDebrisWake(renderer:WebGPURenderer){
  const width=48,height=32,dx=.125,sluice={row:16,left:0,right:0}
  const options={width,height,dx,sluice}
  const state=new Float32Array(width*height*4)
  for(let i=0;i<width*height;i++){
    const x=(i%width+.5-width*.5)*dx
    const h=x>1.7?0:.625
    state.set([h,0,x< -1.7?0:3*h,0],4*i)
  }
  const props=[-.19,.19,-2.35,2.35,1.25].map(x=>({x,z:x===1.25?-1:-.25,radius:.25,draft:.12,yaw:0}))
  const read=async(a:StorageBufferAttribute)=>new Float32Array(await renderer.getArrayBufferAsync(a))
  async function run(reverse:boolean){
    const river=createRiverField(state,options)
    const foam=river.foam
    const items=reverse?props.slice().reverse():props
    const flow=createRiverDebris(river.state,{...options,wakeFoam:foam,props:items})
    // One downstream-moving piece already matches the water velocity.
    flow.motion.setY(items.findIndex(item=>item.x===1.25),3)
    const protectedCell=15*width+24
    foam.setX(protectedCell,.97)
    foam.setW(protectedCell,.96)
    try{
      flow.step(renderer,1/60)
      const out=await read(foam)
      let count=0,peak=0
      for(let i=0;i<width*height;i++){
        const j=i*4
        if(out[j+1]!==foam.array[j+1]||out[j+2]!==foam.array[j+2])throw Error('Changed material label')
        for(const k of [j,j+3]){
          if(!(out[k]>=foam.array[k]&&out[k]<=1))throw Error('Invalid deposited channel')
        }
        if(out[j]>0&&i!==protectedCell){
          if(!(out[j+3]>0))throw Error('No churn')
          const x=(i%width+.5-width*.5)*dx
          if(i>=width*sluice.row||Math.abs(x)>.9)throw Error('Wake escaped its source')
          count++
          peak=Math.max(peak,out[j])
        }
      }
      if(!(count>5&&peak>.36))throw Error('Missing wake '+JSON.stringify({count,peak}))
      if((await read(river.state)).some((v,i)=>v!==state[i]))throw Error('Modified water')
      river.step(renderer,1/60)
      const after=await read(foam)
      if(!after.every(Number.isFinite)||!after.some((v,i)=>i%4===0&&v!==out[i]))
        throw Error('Float foam transport failed after atomic deposit')
      return {out,count,peak}
    }finally{flow.dispose();river.dispose()}
  }
  const a=await run(false),b=await run(true)
  if(!a.out.every((x,i)=>x===b.out[i]))throw Error('Order-dependent foam')
  return {count:a.count,peak:a.peak}
}
