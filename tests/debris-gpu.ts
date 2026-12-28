import {StorageBufferAttribute,type WebGPURenderer} from 'three/webgpu'
import {createRiverDebris} from '../src/river-debris'

export async function checkDebrisGPU(renderer:WebGPURenderer){
  const width=24,height=32,dx=.25
  const props=[-2,-1,0,1,2].map(x=>({x,z:-1,yaw:0,draft:.1,radius:.12}))
  props[4].radius=.018
  const water=new StorageBufferAttribute(width*height,4)
  for(let i=0;i<water.count;i++){
    const x=(i%width+.5-width*.5)*dx,z=(Math.floor(i/width)+.5-height*.5)*dx
    const wall=Math.abs(x+1)<.45&&z>=-.5&&z<-.25
    const h=x< -1.65||wall?0:.7
    water.setXYZW(i,h,0,3*h,wall?3:0)
  }
  const field=createRiverDebris(water,{width,height,dx,sluice:{row:16,left:-.45,right:.45},props})
  const read=async(buffer:StorageBufferAttribute)=>new Float32Array(await renderer.getArrayBufferAsync(buffer))
  const advance=(frames:number)=>{for(let i=0;i<frames;i++)field.step(renderer,1/60)}
  try{
    advance(40)
    const p=await read(field.poses),motion=await read(field.motion)
    if(!p.every(Number.isFinite)||!motion.every(Number.isFinite))throw Error('Invalid debris state')
    if(p[2]!==-1||p[1]!==0||motion[3]!==0)throw Error('Dry prop moved')
    if(Math.abs(p[6]+.62)>.001||p[5]>.61)throw Error('Prop penetrated wall '+p[6])
    if(p[10]<.45||Math.abs(p[9]-.6)>.001||motion[11]!==1)throw Error('Open passage blocked')
    if(Math.abs(p[14]+.12)>.001||Math.abs(p[18]+.018)>.001)throw Error('Prop crossed closed sluice')
    field.setSluice(-3,3)
    advance(36)
    const q=await read(field.poses)
    if(q[14]<1||q[18]<1)throw Error('Stranded at opened gate')
    advance(70)
    const end=await read(field.poses)
    if(end[9]!==-10000||end[13]!==-10000||end[17]!==-10000)throw Error('Outlet failed')
    if((await read(water)).some((v,i)=>v!==water.array[i]))throw Error('Debris changed river')
    return {wall:p[6],passed:p[10],closed:p[14],released:q[14]}
  }finally{field.dispose();water.dispose()}
}
