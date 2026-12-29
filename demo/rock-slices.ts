import {Vector3,type BufferGeometry} from 'three/webgpu'
import {distanceFromMask} from '../src/waterline'

// The shore scans have open bottoms. Project the highest triangle over
// each column, filling down to the bed before taking horizontal cuts.
export function rockSlices(parts:BufferGeometry[],size:number,dx:number,x0:number,z0:number){
  const top=new Float32Array(size*size).fill(-Infinity)
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  for(const {attributes,index} of parts){
    const p=attributes.position
    function vertex(v:Vector3,i:number){
      v.fromBufferAttribute(p,index?index.getX(i):i)
      v.x=(v.x-x0)/dx
      v.z=(v.z-z0)/dx
    }
    for(let i=0;i<(index?.count??p.count);i+=3){
      vertex(a,i);vertex(b,i+1);vertex(c,i+2)
      const x=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x)))
      const z=Math.max(0,Math.ceil(Math.min(a.z,b.z,c.z)))
      const right=Math.min(size-1,Math.max(a.x,b.x,c.x))
      const far=Math.min(size-1,Math.max(a.z,b.z,c.z))
      b.sub(a);c.sub(a)
      const det=b.x*c.z-b.z*c.x
      if(!det)continue
      for(let j=z;j<=far;j++)for(let k=x;k<=right;k++){
        const u=((k-a.x)*c.z-(j-a.z)*c.x)/det
        const v=((j-a.z)*b.x-(k-a.x)*b.z)/det
        const at=j*size+k
        if(u>=0&&v>=0&&u+v<=1)top[at]=Math.max(top[at],a.y+b.y*u+c.y*v)
      }
    }
  }
  const distances=new Float32Array(top.length*4)
  const mask=new Uint8Array(top.length)
  for(let j=0;j<4;j++){
    for(let i=0;i<top.length;i++)mask[i]=Number(top[i]>=j*.75-1.125)
    const d=distanceFromMask(mask,size,dx)
    for(let i=0;i<top.length;i++)distances[i*4+j]=d[i]
  }
  return {distances,top}
}
