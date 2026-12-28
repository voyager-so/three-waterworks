import type { WaterStyle } from './waves.js'
import { sampleWaves } from './waves.js'
import type { StorageBufferAttribute } from 'three/webgpu'

type Emitter = { x:number; z:number; nx:number; nz:number; budget:number }
type Emit = (x:number,y:number,z:number,vx:number,vy:number,vz:number)=>void

/** Sample the exposed boundary of the solver's CPU-side SDF. No GPU readback. */
export function contactSites(sdf: ArrayLike<number>,size:number) {
  const dx=64/(size-1), stride=Math.max(1,Math.round(.5/dx))
  const sites:Emitter[]=[]
  for(let j=1;j<size-1;j+=stride)for(let i=1;i<size-1;i+=stride){
    const k=j*size+i, d=sdf[k]
    if(d<0 || d>=dx*stride)continue
    const gx=sdf[k+1]-sdf[k-1],gz=sdf[k+size]-sdf[k-size]
    const norm=Math.hypot(gx,gz)
    if(norm<1e-6)continue
    const nx=gx/norm,nz=gz/norm
    sites.push({x:i*dx-32+nx*(.18-d),z:j*dx-32+nz*(.18-d),nx,nz,budget:0})
  }
  // An arbitrarily long coastline must not monopolize the frame.
  if(sites.length<=512)return sites
  return Array.from({length:512},(_,i)=>sites[Math.floor(i*sites.length/512)])
}

/** Sub-grid droplets on a rising wave face, strongest near positive crests. */
export function createContacts(sdf:StorageBufferAttribute,emit:Emit,{
  style='reef',swellScale=1,height=(x,z,t)=>sampleWaves(x,z,t,style)*swellScale,
}:{style?:WaterStyle;swellScale?:number;height?:(x:number,z:number,t:number)=>number}={}){
  let version=-1, sites:Emitter[]=[]
  let seed=34157
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  return (t:number,dt:number)=>{
    if(!swellScale)return
    if(version!==sdf.version){
      sites=contactSites(sdf.array,Math.sqrt(sdf.count))
      version=sdf.version
    }
    let remaining=240
    for(const site of sites){
      const {x,z,nx,nz}=site
      const h=height(x,z,t)
      if(h<.035)continue
      const rise=(h-height(x,z,t-.09))/.09
      const exposure=Math.max(0,-nx*.61-nz*.79)
      const energy=Math.min(1,Math.max(0,h*1.1+rise*.36-.12))*(.18+.82*exposure)
      site.budget+=dt*energy*energy*240
      while(site.budget>=1){
        site.budget--
        const lateral=(rand()-.5)*.65, kick=rand()*2.6*energy, shear=(rand()-.5)*1.8
        emit(x+nz*lateral,h-.04,z-nx*lateral,nx*kick+nz*shear,1+rand()*energy*5.7,nz*kick-nx*shear)
        if(--remaining===0)return
      }
    }
  }
}
