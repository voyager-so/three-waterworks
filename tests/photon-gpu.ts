import {StorageBufferAttribute, Vector3, type WebGPURenderer} from 'three/webgpu'
import {Fn, float, instanceIndex, storage, uint, vec3, vec4} from 'three/tsl'
import {createParticleCaustics} from '../src/particles/caustics'

export async function checkPhotons(renderer:WebGPURenderer){
  const nx=48,ny=9,nz=30,s=.11,n=128
  const particles=new StorageBufferAttribute(nx*ny*nz,4)
  const projector=createParticleCaustics(particles,{spacing:s,min:[-3,0,-2],max:[3,4,2]})
  const out=new StorageBufferAttribute(n*n,4)
  const data=storage(out,'vec4')
  const read=Fn(()=>{
    const i=instanceIndex
    const x=float(i.mod(uint(n))).add(.5).div(n).sub(.5).mul(2.64)
    const z=float(i.div(uint(n))).add(.5).div(n).sub(.5).mul(1.76)
    const a=projector.sample(vec3(x,0,z))
    const b=projector.sample(vec3(x,.5,z))
    const c=projector.sample(vec3(x.add(6),0,z))
    data.element(i).assign(vec4(a,b,c,1))
  })().compute(n*n)
  async function field(amplitude:number,light:Vector3,shift=0){
    let j=0
    for(let k=0;k<nz;k++)for(let l=0;l<ny;l++)for(let i=0;i<nx;i++){
      const x=(i+.5-nx/2)*s,z=(k+.5-nz/2)*s
      const h=s*ny+amplitude*Math.cos((x+shift)*2*Math.PI/1.32)*Math.cos(z*2.25)
      particles.setXYZW(j++,x,h*(l+.5)/ny,z,1)
    }
    particles.needsUpdate=true
    projector.update(renderer,0,{direction:light})
    renderer.compute(read)
    const result=new Float32Array(await renderer.getArrayBufferAsync(out))
    let lo=Infinity,hi=-Infinity,sum=0,m2=0,phase=0
    const samples=new Float32Array(n*n)
    for(let i=0;i<n*n;i++){
      const v=result[4*i]
      if(!(v>=.13&&v<=3.5)||result[4*i+1]!==1||result[4*i+2]!==1)throw Error('Invalid floor light or footprint')
      lo=Math.min(lo,v);hi=Math.max(hi,v)
      samples[i]=v
      sum+=v;m2+=v*v
      phase+=v*Math.cos(((i%n+.5)/n-.5)*4*Math.PI)
    }
    const mean=sum/(n*n),sd=Math.sqrt(Math.max(0,m2/(n*n)-mean*mean))
    return {samples,stats:{lo,hi,mean,sd,phase:phase/(n*n)}}
  }
  try{
    const sun=new Vector3(0,1,0)
    const flat=await field(0,sun)
    const reference=.14+.86*.98*Math.exp(-.255*s*ny)
    const wave=await field(.17,sun)
    const reverse=await field(.17,sun,.66)
    const slope=await field(.17,new Vector3(.24,.90,-.3))
    const again=await field(.17,sun)
    const night=await field(.17,new Vector3(.1,-.2,.2))
    let error=0
    for(let i=0;i<n*n;i++)error=Math.max(error,Math.abs(again.samples[i]-wave.samples[i]))
    const result={flat:flat.stats,reference,wave:wave.stats,reverse:reverse.stats,slope:slope.stats,error,night:night.stats}
    if(!(Math.abs(flat.stats.mean-reference)<.04&&flat.stats.sd<.05&&wave.stats.sd>.10&&wave.stats.hi>1.2&&
       wave.stats.phase>.02&&reverse.stats.phase<-.02&&slope.stats.sd>.08&&error<.0001&&night.stats.mean===1)){
      throw Error('Photon validation '+JSON.stringify(result))
    }
    return result
  }finally{
    read.dispose()
    out.dispose()
    projector.dispose()
    particles.dispose()
  }
}
