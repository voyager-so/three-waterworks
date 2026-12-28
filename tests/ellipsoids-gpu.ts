import {Euler,Quaternion,Vector3,WebGPURenderer,type StorageBufferAttribute} from 'three/webgpu'
import {createParticleField} from '../src/particles/field'

function near(a:number,b:number,eps=.0001){
  if(!(Math.abs(a-b)<eps))throw Error(a+' != '+b)
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  if(!('isWebGPUBackend' in renderer.backend))throw Error('WebGPU required')
  const read=async(b:StorageBufferAttribute)=>new Float32Array(await renderer.getArrayBufferAsync(b))
  async function fit(f:ReturnType<typeof createParticleField>){
    const before=await read(f.positions)
    f.updateEllipsoids(renderer)
    const {radii,centers,rotations}=f.ellipsoids!
    const r=await read(radii),c=await read(centers),q=await read(rotations),after=await read(f.positions)
    let count=0,maxShift=0
    for(let i=0;i<c.length;i+=4){
      for(let j=0;j<4;j++)near(before[i+j],after[i+j],1e-10)
      near(c[i+3],before[i+3])
      near(r[i]*r[i+1]*r[i+2],1)
      near(r[i+3],1)
      near(Math.hypot(q[i],q[i+1],q[i+2],q[i+3]),1)
      const lo=Math.min(r[i],r[i+1],r[i+2]),hi=Math.max(r[i],r[i+1],r[i+2])
      if(!(lo>=.70&&hi<=1.43))throw Error('Unbounded radii '+lo+' '+hi)
      if(lo<.95)count++
      const shift=Math.hypot(c[i]-before[i],c[i+1]-before[i+1],c[i+2]-before[i+2])/f.spacing
      maxShift=Math.max(maxShift,shift)
    }
    if(!count||!(maxShift<=.181))throw Error('Bad fit '+count+' '+maxShift)
    return {r,c,q,count,maxShift}
  }
  const sheet=createParticleField({anisotropy:true,spacing:.4,impactor:false})
  const box=createParticleField({anisotropy:true,spacing:.25,domain:{min:[100,5,-8],max:[104,7,-6]},aeration:true,
    fill:[{min:[100,5,-8],max:[102,6.8,-6]}],solids:[{type:'sphere',center:[103,6,-7],radius:.4}]})
  try{
    const turn=new Quaternion().setFromEuler(new Euler(.72,.46,.63))
    const up=new Vector3(0,1,0).applyQuaternion(turn)
    let j=0
    // Artificial tilted sheet high in the empty half, plus a lone droplet.
    for(let x=-1;x<=1;x++)for(let z=-1;z<=1;z++){
      const p=new Vector3(x*.4,0,z*.4).applyQuaternion(turn)
      sheet.positions.setXYZW(j++,1+p.x,2+p.y,p.z,.8)
    }
    sheet.positions.setXYZW(9,2.6,3.4,0,.3)
    sheet.positions.needsUpdate=true
    // A GPU buffer must exist before the first direct readback.
    const initial=new Float32Array(sheet.positions.array)
    sheet.updateEllipsoids(renderer)
    const {r,q}=await fit(sheet)
    const actual=await read(sheet.positions)
    for(let i=0;i<initial.length;i++)near(initial[i],actual[i],1e-8)
    const radii=Array.from(r.slice(16,19)),small=Math.min(...radii)
    const axis=new Vector3().setComponent(radii.indexOf(small),1).applyQuaternion(new Quaternion().fromArray(q,16))
    const alignment=Math.abs(axis.dot(up))
    near(alignment,1)
    if(!(small<.8))throw Error('Expected a flattened sheet')
    for(let i=36;i<39;i++)near(r[i],1)
    near(q[39],1)
    box.step(renderer,.1)
    const {count,maxShift,c}=await fit(box)
    for(let i=0;i<c.length;i+=4){
      const x=c[i]-102,y=c[i+1]-6,z=c[i+2]+7
      if(Math.abs(x)>1.87501||Math.max(Math.abs(y),Math.abs(z))>.87501||Math.hypot(x-1,y,z)<.52499)
        throw Error('Display centre crossed tank/solid')
    }
    return {alignment,radii,count,maxShift}
  }finally{sheet.dispose();box.dispose();renderer.dispose()}
}
