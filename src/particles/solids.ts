import type { ParticleSolid, TankBox, Triple } from './model.js'

export function validTriple(v:Triple){
  return Array.isArray(v)&&v.length===3&&Number.isFinite(v[0])&&Number.isFinite(v[1])&&Number.isFinite(v[2])
}

/** In centred coordinates, a,b delimit the rectangle or the capsule axis.
 * Zero radius marks a box, while a sphere has coincident endpoints. */
export interface LocalSolid {a:Triple;b:Triple;radius:number}

const axes=(fn:(i:number)=>number):Triple=>[fn(0),fn(1),fn(2)]

export function localSolids(input:readonly ParticleSolid[],tank:TankBox,center:Triple,s:number){
  if(!Array.isArray(input)||input.length>8)throw RangeError('Expected at most eight tank solids')
  const bounds:TankBox[]=[],solids:LocalSolid[]=[]
  const eps=s*1e-9,gap=1.05*s-eps
  for(const item of input){
    let from:Triple,to:Triple,r=0
    if(item?.type==='box'){
      from=item.min;to=item.max
      if(!validTriple(from)||!validTriple(to)||from.some((x,i)=>to[i]-x<s-eps))
        throw RangeError('Solid box needs at least one spacing per axis')
    }else if(item?.type==='sphere'||item?.type==='capsule'){
      r=item.radius
      from=item.type==='sphere'?item.center:item.a
      to=item.type==='sphere'?item.center:item.b
      if(!validTriple(from)||!validTriple(to)||!Number.isFinite(r)||r<.5*s-eps)
        throw RangeError('Invalid rounded solid or radius below half a spacing')
    }else throw RangeError('Unknown tank solid')
    const min=axes(i=>Math.min(from[i],to[i])-r)
    const max=axes(i=>Math.max(from[i],to[i])+r)
    for(let i=0;i<3;i++){
      const lo=min[i]-tank.min[i],hi=tank.max[i]-max[i]
      if(lo < -eps||hi < -eps)throw RangeError('Solid outside tank')
      if((lo<gap&&(r||lo>eps))||(hi<gap&&(r||hi>eps)))
        throw RangeError('Insufficient solid clearance to tank wall')
    }
    if(bounds.some(other=>!min.some((x,i)=>x-other.max[i]>=gap||other.min[i]-max[i]>=gap)))
      throw RangeError('Insufficient clearance between tank solids')
    bounds.push({min,max})
    solids.push({a:axes(i=>from[i]-center[i]),b:axes(i=>to[i]-center[i]),radius:r})
  }
  return solids
}

/** Clearance to the body for rejecting a proposed lattice site. */
export function solidDistance({a,b,radius}:LocalSolid,x:number,y:number,z:number){
  if(!radius){
    const u=Math.max(a[0]-x,x-b[0]),v=Math.max(a[1]-y,y-b[1]),w=Math.max(a[2]-z,z-b[2])
    const m=Math.max(u,v,w)
    return m<=0?m:Math.hypot(Math.max(0,u),Math.max(0,v),Math.max(0,w))
  }
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2]
  x-=a[0];y-=a[1];z-=a[2]
  const t=Math.max(0,Math.min(1,(x*dx+y*dy+z*dz)/Math.max(1e-18,dx*dx+dy*dy+dz*dz)))
  return Math.hypot(x-t*dx,y-t*dy,z-t*dz)-radius
}
