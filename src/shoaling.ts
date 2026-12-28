import {StorageBufferAttribute} from 'three/webgpu'
import {spectrum,sharpness,gain,type WaterStyle,type sampleWavesAt} from './waves.js'

export const N=129,DX=64/(N-1)
export const breakerDepth=Math.sqrt(8*spectrum.reduce((sum,w)=>sum+w.amplitude**2,0))/.78
const {max,min,sin,cos,sqrt,abs}=Math
function smooth(a:number,b:number,x:number){
  const u=min(1,max(0,(x-a)/(b-a)))
  return u*u*(3-2*u)
}

// k0 = omega²/g. Newton on the nondimensional dispersion equation
// q tanh(q) = k0 h. Return the amplitude ratio for conserved group flux.
export function shoalDispersion(k0:number,h:number) {
  const r=k0*h
  if(r>=12)return {k:k0,amplitude:1}
  let q=max(r,sqrt(r))
  for(let i=0;i<5;i++){
    const f=Math.tanh(q)
    q-=(q*f-r)/(f+q*(1-f*f))
  }
  const k=q/h
  return {k,amplitude:sqrt(k/k0/(1+2*q/Math.sinh(2*q)))}
}

export interface Shoaling {
  /** Two vec4s per static grid point. Treat as read-only. */
  readonly atlas:StorageBufferAttribute
  dispose():void
  sample(x:number,z:number,t:number,style:WaterStyle,scale?:number,dz?:number,dx?:number):ReturnType<typeof sampleWavesAt>
}

/** Bake first-arrival phase for the three long waves on the 64 m
 * interaction square. Depth in metres below still water. Dry is <= 0. */
export function bakeShoaling(depth:(x:number,z:number)=>number):Shoaling{
  const data=new Float32Array(N*N*8)
  const bed=new Float64Array(N*N),blend=new Float64Array(N*N)
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){
    const x=i*DX-32,z=j*DX-32,p=i+j*N
    const h=depth(x,z)
    if(!Number.isFinite(h))throw RangeError('Expected finite water depths in metres')
    bed[p]=h
    const b=blend[p]=1-smooth(22,31,max(abs(x),abs(z)))
    data[8*p+3]=b/max(.18,h)
    data[8*p+7]=1-b+b*smooth(.08,.6,h)
  }
  // Each dominant component enters from -X and -Z. Monotone fast sweeps
  // carry |grad phase| = k(h) around islands. A smoothed lee transmission
  // term approximates reduced incident energy behind a dry obstruction.
  for(let axis=0;axis<3;axis++){
    const {kx,kz}=spectrum[axis],k0=Math.hypot(kx,kz)
    const phi=new Float64Array(N*N),cost=new Float64Array(N*N)
    const amp=new Float64Array(N*N),lee=new Float64Array(N*N)
    phi.fill(Infinity)
    for(let j=0;j<N;j++)for(let i=0;i<N;i++){
      const p=i+j*N,h=bed[p]
      if(h<=0)continue
      const {k,amplitude}=shoalDispersion(k0,max(h,.18))
      cost[p]=k*DX
      amp[p]=amplitude
      if(!i||!j){
        phi[p]=kx*(i*DX-32)+kz*(j*DX-32)
        lee[p]=1
      }else lee[p]=.07+.93*(kx*lee[p-1]+kz*lee[p-N])/(kx+kz)
    }
    for(let pass=0;pass<8;pass++){
      const sx=pass&1?-1:1,sz=pass&2?-1:1
      let changed=false
      for(let j=sz<0?N-1:1;j>0&&j<N;j+=sz)for(let i=sx<0?N-1:1;i>0&&i<N;i+=sx){
        const p=i+j*N,d=cost[p]
        if(!d)continue
        const a=min(phi[p-1],i===N-1?Infinity:phi[p+1])
        const b=min(phi[p-N],j===N-1?Infinity:phi[p+N])
        const diff=abs(a-b)
        const value=diff<d?(a+b+sqrt(2*d*d-diff*diff))*.5:min(a,b)+d
        if(value<phi[p]-1e-10){phi[p]=value;changed=true}
      }
      if(!changed&&pass%4===3)break
    }
    for(let p=0;p<N*N;p++){
      const h=bed[p],b=blend[p]
      const phase=Number.isFinite(phi[p])?phi[p]-kx*(p%N*DX-32)-kz*(Math.floor(p/N)*DX-32):0
      const attenuation=Number.isFinite(phi[p])?amp[p]*Math.sqrt(lee[p])*smooth(.04,.48,h):0
      // Blend complex amplitudes to avoid apparent jumps at phase wraps.
      data[p*8+axis]=1-b+b*attenuation*cos(phase)
      data[p*8+4+axis]=b*attenuation*sin(phase)
    }
  }
  return shoalingFromArray(data)
}

// Internal entry point for validated, privately owned cached samples.
export function shoalingFromArray(data:Float32Array):Shoaling{
  const atlas=new StorageBufferAttribute(data,4)
  let disposed=false
  return {atlas,dispose(){if(!disposed){atlas.dispose();disposed=true}},sample:(x,z,t,style,scale=1,dz=0,dx=0)=>sample(data,x,z,t,style,scale,dz,dx)}
}

function sample(data:Float32Array,x:number,z:number,t:number,style:WaterStyle,scale:number,dz:number,dx:number){
  if(![x,z,t,scale,dz,dx].every(Number.isFinite)||!Object.hasOwn(gain,style))throw RangeError('Invalid shoal sample')
  const gx=min(N-1,max(0,(x+32)/DX)),gz=min(N-1,max(0,(z+32)/DX))
  const i=min(N-2,Math.floor(gx)),j=min(N-2,Math.floor(gz)),u=gx-i,v=gz-j
  const p=8*(i+j*N)
  function read(channel:number){
    const k=p+channel
    const a=data[k],b=data[k+8],c=data[k+8*N],d=data[k+8*N+8]
    return {m:(a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v,
      x:((b-a)*(1-v)+(d-c)*v)/DX,z:((c-a)*(1-u)+(d-b)*u)/DX}
  }
  let h=0,hx=0,hz=0,vx=0,vy=0,vz=0
  const tail=read(7)
  for(let l=0;l<spectrum.length;l++){
    const {kx,kz,omega,phase,amplitude}=spectrum[l]
    const a=x*kx+z*kz-omega*t+phase,s=sin(a),c=cos(a)
    const re=l<3?read(l):tail,im=l<3?read(l+4):{m:0,x:0,z:0}
    const r=re.m,q=im.m
    const crest=s*r+c*q,slope=c*r-s*q,magnitude=r*r+q*q
    const g=amplitude*(1+4*sharpness*crest)
    h+=amplitude*(crest+sharpness*(2*crest*crest-magnitude))
    hx+=g*(kx*slope+s*re.x+c*im.x)-2*sharpness*amplitude*(r*re.x+q*im.x)
    hz+=g*(kz*slope+s*re.z+c*im.z)-2*sharpness*amplitude*(r*re.z+q*im.z)
    vy-=omega*g*slope
    const kx1=kx+(r*im.x-q*re.x)/max(.001,magnitude)
    const kz1=kz+(r*im.z-q*re.z)/max(.001,magnitude)
    const flow=amplitude*omega*crest/max(.001,Math.hypot(kx1,kz1))
    vx+=flow*kx1
    vz+=flow*kz1
  }
  const depth=read(3),a=breakerDepth*gain[style],r=a*depth.m
  const cap=(1+r**4)**(-.25)
  const k=gain[style]*scale*cap,dk=-a*r**3*cap**4
  hx=(hx+h*dk*depth.x)*k+h*gain[style]*cap*dx
  hz=(hz+h*dk*depth.z)*k+h*gain[style]*cap*dz
  const ny=1/Math.hypot(hx,1,hz)
  return {height:h*k,normal:{x:-hx*ny,y:ny,z:-hz*ny},velocity:{x:vx*k,y:vy*k,z:vz*k}}
}

// Height-only path for spray emitters and frequent elevation queries.
// Skip derivatives, velocity and the temporary records for each channel.
export function shoalHeight(map:Shoaling,x:number,z:number,t:number,style:WaterStyle){
  if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(t)||!Object.hasOwn(gain,style))
    throw RangeError('Invalid shoal sample')
  const data=map.atlas.array
  const gx=min(N-1,max(0,(x+32)/DX)),gz=min(N-1,max(0,(z+32)/DX))
  const i=min(N-2,Math.floor(gx)),j=min(N-2,Math.floor(gz)),u=gx-i,v=gz-j
  const p=8*(i+j*N)
  function value(channel:number){
    const k=p+channel
    return (data[k]*(1-u)+data[k+8]*u)*(1-v)+(data[k+8*N]*(1-u)+data[k+8*N+8]*u)*v
  }
  const tail=value(7)
  let h=0
  for(let l=0;l<spectrum.length;l++){
    const {kx,kz,omega,phase,amplitude}=spectrum[l]
    const a=x*kx+z*kz-omega*t+phase
    const r=l<3?value(l):tail,q=l<3?value(l+4):0
    const crest=sin(a)*r+(l<3?cos(a)*q:0)
    h+=amplitude*(crest+sharpness*(2*crest*crest-(r*r+q*q)))
  }
  const ratio=breakerDepth*gain[style]*value(3)
  return h*(gain[style]*(1+ratio**4)**(-.25))
}
