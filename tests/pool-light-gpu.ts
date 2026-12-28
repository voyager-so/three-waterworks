import { StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { Fn, float, instanceIndex, storage, uint, vec3 } from 'three/tsl'
import { createPoolLight } from '../demo/pool-light'

export async function checkPoolLight(renderer:WebGPURenderer,mask?:string){
  const field=new StorageBufferAttribute(257*385,4)
  const n=160,h=n*1.5,m=.075*n
  const floor=n*h,total=floor+(n+h)*m
  const light=createPoolLight(field,mask,n)
  const buffer=new StorageBufferAttribute(total+1,1)
  const dst=storage(buffer,'float')
  const passes=[Fn(()=>{
    const i=instanceIndex
    const x=float(i.mod(uint(n))).add(.5).mul(12/n).sub(6)
    const z=float(i.div(uint(n))).add(.5).mul(12/n).sub(9)
    dst.element(i).assign(light.light(vec3(x,-1.8,z)))
  })().compute(floor)]
  let offset=floor
  for(const side of [true,false])for(const sign of [1,-1]){
    const base=offset
    const length=side?h/2:n/2
    passes.push(Fn(()=>{
      const i=instanceIndex
      const u=float(i.mod(uint(length))).add(.5).mul(24/n).sub(side?9:6)
      const y=float(i.div(uint(length))).add(.5).mul(-1.8/m)
      const p=side?vec3(6*sign,y,u):vec3(u,y,9*sign)
      dst.element(i.add(uint(base))).assign(light.light(p))
    })().compute(length*m))
    offset+=length*m
  }
  passes.push(Fn(()=>{
    dst.element(uint(total)).assign(light.light(vec3(0,.2,0)))
  })().compute(1))
  async function sample(t:number){
    light.update(renderer,t)
    renderer.compute(passes)
    const values=new Float32Array(await renderer.getArrayBufferAsync(buffer))
    if(!values.every(v=>Number.isFinite(v)&&v>=0)||values[total]!==1)throw Error('Invalid pool light')
    return values
  }
  try{
    const a=await sample(0)
    const b=await sample(.15)
    const c=await sample(0)
    for(let j=0;j<385;j++)for(let i=0;i<257;i++){
      const x=(i-128)*12/256,z=(j-192)*12/256,r=Math.hypot(x,z)
      const y=.04*Math.cos(r*11)*Math.exp(-r*r*.11)
      const d=-.44*Math.sin(r*11)*Math.exp(-r*r*.11)/Math.max(.001,r)-.22*y
      field.setXYZW(j*257+i,y,d*x,d*z,0)
    }
    field.needsUpdate=true
    const hit=await sample(0)
    for(let j=0;j<field.count;j++)field.setXYZW(j,0,0,0,1)
    field.needsUpdate=true
    const foam=await sample(0)
    let mean=0,motion=0,peak=0,drift=0,response=0,wall=0,loss=0
    for(let i=0;i<total;i++){
      const factor=(i<floor?1:4)/floor
      mean+=factor*a[i]
      if(i>=floor)wall+=factor*a[i]
      peak=Math.max(peak,a[i])
      motion+=factor*Math.abs(a[i]-b[i])
      drift=Math.max(drift,Math.abs(a[i]-c[i]))
      response+=factor*Math.abs(a[i]-hit[i])
      loss+=factor*foam[i]
    }
    const stats={mean,motion,peak,drift,response,wall,loss}
    const expected=mask?Math.PI*4.1*5.3/216:1
    if(!(Math.abs(mean-expected)<.005&&motion>.025&&peak>1.25&&drift<1e-4&&response>.005&&
      Math.abs(loss-.12*mean)<.001&&(mask?wall<.001:wall>.05&&wall<.09))){
      throw Error('Pool light mismatch '+JSON.stringify(stats))
    }
    return stats
  }finally{
    for(const pass of passes)pass.dispose()
    buffer.dispose()
    light.dispose()
    field.dispose()
  }
}
