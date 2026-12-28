import type { Spectrum } from './spectrum.js'
import type { SurfaceSample } from '../water-sample.js'

export interface ProbeOptions {
  /** Retain the strongest travelling waves across all bands. Default 4096, Infinity keeps every mode. */
  maxModes?: number
}

export interface SpectralSample extends SurfaceSample {
  /** Remaining horizontal inversion error in metres. Inspect at folded crests. */
  residual: number
}

const tau=2*Math.PI
const tableSize=4096
const sine=Float64Array.from({length:tableSize+1},(_,i)=>Math.sin(tau*i/tableSize))

// A travelling mode and its conjugate make one real cosine. Rank by actual
// sampled variance, not the expected energy of the random realization.
function dominant(spectra:readonly Spectrum[],limit:number){
  type Mode={band:Spectrum;i:number;energy:number;order:number}
  const modes:Mode[]=[]
  // Bound temporary storage even for 3 x 512² spectra. Keep the lowest
  // retained energy at the root. Earlier entries win exact ties.
  const byEnergy=(a:Mode,b:Mode)=>b.energy-a.energy||a.order-b.order
  let order=0
  let total=0
  for(const band of spectra){
    const c=band.coefficients
    for(let i=0;i<c.length;i+=4){
      const energy=2*(c[i]*c[i]+c[i+1]*c[i+1])
      if(energy===0)continue
      total+=energy
      if(modes.length<limit){
        let j=modes.length
        const entry={band,i,energy,order:order++}
        while(j>0){
          const parent=(j-1)>>1
          if(byEnergy(modes[parent],entry)>=0)break
          modes[j]=modes[parent]
          j=parent
        }
        modes[j]=entry
      }else if(energy>modes[0].energy){
        const entry=modes[0]
        entry.band=band
        entry.i=i
        entry.energy=energy
        entry.order=order++
        let j=0
        while(2*j+1<limit){
          let child=2*j+1
          if(child+1<limit&&byEnergy(modes[child+1],modes[child])>0)child++
          if(byEnergy(entry,modes[child])>=0)break
          modes[j]=modes[child]
          j=child
        }
        modes[j]=entry
      }
    }
  }
  modes.sort(byEnergy)
  const count=Math.min(limit,modes.length)
  let retained=0
  const data=new Float64Array(count*6)
  for(let j=0;j<count;j++){
    const {band,i,energy}=modes[j]
    const {coefficients:c,dispersion:d}=band
    const k=j*6
    // Recover the exact spatial lattice. Reusing rounded FP32 wave vectors
    // for phase makes queries drift relative to the tiled FFT far offshore.
    const dk=tau/band.length
    data[k]=Math.round(d[i]/dk)*dk
    data[k+1]=Math.round(d[i+1]/dk)*dk
    data[k+2]=d[i+2]
    data[k+3]=d[i+3]
    data[k+4]=Math.atan2(c[i+1],c[i])
    data[k+5]=Math.sqrt(2*energy)
    retained+=energy
  }
  return {data,retainedVariance:total?Math.min(retained/total,1):1}
}

/** CPU surface queries for buoyancy and contacts. Build once from the same
 * spectra used to draw the ocean. No texture sampling or GPU readback.
 * The height is evaluated at world XZ, after undoing horizontal displacement.
 * The result omits camera-dependent LOD and texture interpolation. */
export function createSpectralProbe(spectra:readonly Spectrum[],{maxModes=4096}:ProbeOptions={}){
  if(maxModes!==Infinity&&(!Number.isSafeInteger(maxModes)||maxModes<1))throw new RangeError('Invalid probe mode count')
  const {data,retainedVariance}=dominant(spectra,maxModes)

  /** Use a shorter prefix of the same ranking for inexpensive contacts. */
  function sample(x:number,z:number,time:number,{modeLimit=Infinity}:{modeLimit?:number}={}):SpectralSample{
    if(modeLimit!==Infinity&&(!Number.isSafeInteger(modeLimit)||modeLimit<1))throw RangeError('Invalid sample mode count')
    const end=Math.min(data.length,6*modeLimit)
    if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(time))throw new RangeError('Invalid probe coordinates or time')
    // Work in offsets relative to the query to avoid cancellation far from
    // the origin. Save the best iterate if Newton walks into a folded crest.
    let u=0,v=0,best=Infinity
    let height=0,nx=0,ny=1,nz=0,vx=0,vy=0,vz=0
    for(let step=0;step<7;step++){
      const px=x+u,pz=z+v
      let h=0,rx=u,rz=v,hx=0,hz=0,xx=1,xz=0,zz=1,dx=0,dy=0,dz=0
      for(let i=0;i<end;i+=6){
        const k=data[i],l=data[i+1],omega=data[i+2],chop=data[i+3]
        const phase=(px*k+pz*l-time*omega+data[i+4])*(tableSize/tau)
        const index=Math.floor(phase),frac=phase-index
        const s=index&(tableSize-1),c=(s+tableSize/4)&(tableSize-1)
        const amp=data[i+5]
        const a=amp*(sine[c]+frac*(sine[c+1]-sine[c]))
        const b=amp*(sine[s]+frac*(sine[s+1]-sine[s]))
        const real=chop*a,imag=chop*b
        h+=a
        rx-=k*imag
        rz-=l*imag
        xx-=k*k*real
        xz-=k*l*real
        zz-=l*l*real
        hx-=k*b
        hz-=l*b
        dx+=omega*k*real
        dy+=omega*b
        dz+=omega*l*real
      }
      const det=xx*zz-xz*xz
      const error=rx*rx+rz*rz
      if(error<best){
        best=error
        height=h
        vx=dx
        vy=dy
        vz=dz
        // Cross the full displaced tangents, choosing the upward side.
        const sign=det<0?-1:1
        nx=sign*(xz*hz-zz*hx)
        ny=Math.abs(det)
        nz=sign*(xz*hx-xx*hz)
      }
      if(error<1e-10)break
      if(det>.15&&error<=best){
        u-=(zz*rx-xz*rz)/det
        v-=(xx*rz-xz*rx)/det
      }else{
        u-=rx
        v-=rz
      }
    }
    const length=Math.hypot(nx,ny,nz)
    return {height,velocity:{x:vx,y:vy,z:vz},residual:Math.sqrt(best),
      normal:length?{x:nx/length,y:ny/length,z:nz/length}:{x:0,y:1,z:0}}
  }
  return {sample,modeCount:data.length/6,retainedVariance}
}
