import {Vector3} from 'three/webgpu'
import type {Batch,Tint} from './assets-geometry'

// Bevel all twelve edges without changing the mounting footprint. Each
// end corner meets two chamfers. All faces retain the part's finish.
export function bevel(b:Batch,p:Vector3,w:number,h:number,d:number,color:Tint){
  const r=Math.min(.026,.22*w,.22*h,.22*d)
  const corners=(y:number,inset:number)=>{
    const a=w/2-inset,c=d/2-inset,t=r-inset
    return [[a,c-t],[a-t,c],[t-a,c],[-a,c-t],[-a,t-c],[t-a,-c],[a-t,-c],[a,t-c]]
      .map(([x,z])=>new Vector3(p.x+x,p.y+y,p.z+z))
  }
  const low=corners(r-h/2,0),high=corners(h/2-r,0)
  const base=corners(-h/2,r),lid=corners(h/2,r)
  b.quad(base[0],base[2],base[4],base[6],color)
  b.quad(lid[6],lid[4],lid[2],lid[0],color)
  for(let i=0;i<8;i++){
    const j=(i+1)%8
    b.quad(low[i],high[i],high[j],low[j],color)
    if(i%2){
      b.quad(high[i],lid[i],lid[j],high[j],color)
      b.quad(low[i],low[j],base[j],base[i],color)
    }else{
      b.tri(high[i],lid[i],high[j],color)
      b.tri(low[i],low[j],base[i],color)
    }
  }
}

// Cut the waterproof shell around a bent limb. Creases gather around
// each joint, tapering into the tensioned fabric on either side.
export function garment(batch:Batch,a:Vector3,b:Vector3,start:number,end:number,fold:number,color:Tint){
  const along=b.clone().sub(a).normalize()
  const right=new Vector3(0,0,1).cross(along).normalize()
  const out=along.clone().cross(right)
  const at=(i:number,j:number)=>{
    const t=j/34,u=i*Math.PI/12
    const stress=.4+.6*Math.exp(-25*(t-fold)**2)
    const crease=39*t+3.8*Math.cos(u+7*t)+1.2*Math.sin(3*u-11*t)
    const radius=start+(end-start)*t+.006*Math.sin(t*Math.PI)
      +stress*(.0042*Math.sin(crease)+.0025*Math.cos(1.74*crease)+.002*Math.sin(7*u+4*t))
    return a.clone().lerp(b,t).addScaledVector(right,radius*Math.cos(u)).addScaledVector(out,radius*Math.sin(u))
  }
  for(let j=0;j<34;j++)for(let i=0;i<24;i++)
    batch.quad(at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1),color)
}
