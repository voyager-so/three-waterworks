import { DynamicDrawUsage, InstancedBufferAttribute, Vector3, type BufferGeometry } from 'three/webgpu'

type Point=Pick<Vector3,'x'|'y'|'z'>
const {sin,cos,min,max,sqrt}=Math
const row=(z:number)=>Math.floor(5*(z+16))
const limit=(v:number,lo:number,hi:number)=>max(lo,min(hi,v))

/** Conservative horizontal clearance through the reef. Project the actual
 * triangles above the deepest fish into 20 cm strips, including the full
 * sweep of the vertex shader on the kelp. The fish never dive below a ledge. */
export function reefChannel(coral:BufferGeometry,kelp:BufferGeometry){
  const n=160,left=new Float32Array(n).fill(-3.35),right=new Float32Array(n).fill(3.35)
  for(const geometry of [coral,kelp]){
    const p=geometry.getAttribute('position').array
    const sway=geometry.getAttribute('sway')?.array
    for(let i=0;i<p.length;i+=9){
      const lo=min(p[i],p[i+3],p[i+6])
      if(lo>3.35)continue
      const hi=max(p[i],p[i+3],p[i+6])
      if(!sway&&hi< -3.35||max(p[i+1],p[i+4],p[i+7])< -6)continue
      const h=sway?max(sway[i/3],sway[i/3+1],sway[i/3+2]):0
      // Pad a 0.5 m bounding sphere plus one interpolation strip.
      const z0=max(0,row(min(p[i+2],p[i+5],p[i+8])-.11*h)-4)
      const z1=min(n-1,row(max(p[i+2],p[i+5],p[i+8])+.11*h)+4)
      for(let j=z0;j<=z1;j++){
        if(hi<0)left[j]=max(left[j],hi+.219*h)
        else right[j]=min(right[j],lo)
      }
    }
  }
  // Ease into narrow gaps from both directions. These passes can only
  // shrink the swimmable width, and leave room for linear interpolation.
  function narrow(i:number,j:number){
    left[i]=max(left[i],left[j]-.08)
    right[i]=min(right[i],right[j]+.08)
  }
  for(let i=1;i<n;i++)narrow(i,i-1)
  for(let i=n-2;i>=0;i--)narrow(i,i+1)
  return {left,right}
}

const dt=1/30
const point=()=>new Vector3()
function fish(seed:Float32Array,i:number){
  const [a,b,c,group]=seed.subarray(i*4,i*4+4)
  return {a,b,c,group,p:point(),v:point(),steer:point(),heading:point(),neighbours:0,
    dart:0,bank:0,phase:0,r:group===2 ? .42 : .275}
}

type Fish=ReturnType<typeof fish>

// Three schools follow loose, overlapping circuits. Steering seeks the
// local path tangent as well as the lane, avoiding a rigid carousel.
function route(f:Fish,t:number,p:Vector3,v:Vector3){
  const speed=.35-.048*f.group
  const a=t*speed+1.63*f.group+1.49*(f.a-.5)
  const r=1.06+f.b*1.53
  const u=a+.19*sin(t*.58+5.3*f.c)
  const depth=f.group===2?-4.79:-2.65
  const length=r*1.3+1.84
  p.set(r*sin(u)+.17*sin(3*u),depth+.26*sin(2*a)+1.27*(f.c-.5),length*cos(u)-3.9+f.group*4.25)
  v.set(r*cos(u)+.51*cos(3*u),.52*cos(2*a),-length*sin(u)).multiplyScalar(speed)
}

/** Two vec4 instance streams feed a single draw. Pairwise work is once
 * per distinct pair on the CPU, never repeated per vertex or reflection. */
export function createShoal(geometry:BufferGeometry,channel:ReturnType<typeof reefChannel>){
  const seed=geometry.getAttribute('fishSeed')
  const n=seed.count
  const all=Array.from({length:n},(_,i)=>fish(seed.array as Float32Array,i))
  const stream=()=>new InstancedBufferAttribute(new Float32Array(4*n),4).setUsage(DynamicDrawUsage)
  const poses=stream(),directions=stream()
  geometry.setAttribute('fishPose',poses)
  geometry.setAttribute('fishHeading',directions)
  const diff=point(),target=point(),pace=point(),force=point()
  const {left,right}=channel
  let tick=0,previous=-Infinity
  function constrain(p:Vector3){
    p.y=limit(p.y,-5.45,-1.09)
    p.z=limit(p.z,-13.5,13.5)
    const index=5*(p.z+16),j=Math.floor(index)
    const frac=index-j
    p.x=limit(p.x,left[j]*(1-frac)+left[j+1]*frac+.5,
      right[j]*(1-frac)+right[j+1]*frac-.5)
  }
  function reset(t:number){
    for(const f of all){
      route(f,t,f.p,f.v)
      constrain(f.p)
      f.heading.copy(f.v).normalize()
      f.phase=t*(9.4+f.a*4.1)+f.b*37
      f.dart=f.bank=0
    }
  }
  function step(t:number,eye:Point,manta?:Point,forward?:Point){
    for(const f of all){
      f.steer.set(0,0,0)
      f.neighbours=0
    }
    for(let i=0;i<n;i++)for(let k=i+1;k<n;k++){
      const a=all[i],b=all[k]
      const dx=a.p.x-b.p.x,dy=a.p.y-b.p.y,dz=a.p.z-b.p.z
      const d2=dx*dx+dy*dy+dz*dz
      if(d2>1.69)continue
      diff.set(dx,dy,dz)
      const gap=a.r+b.r
      if(d2<gap*gap){
        const push=17*(1/sqrt(max(.0001,d2))-1/gap)
        a.steer.addScaledVector(diff,push)
        b.steer.addScaledVector(diff,-push)
      }
      if(a.group===b.group){
        force.subVectors(b.v,a.v).multiplyScalar(.38).addScaledVector(diff,-.14)
        a.steer.add(force)
        b.steer.sub(force)
        a.neighbours++;b.neighbours++
      }
    }
    for(const f of all){
      const {p,v,heading}=f
      route(f,t,target,pace)
      force.subVectors(target,p).multiplyScalar(1.95)
        .addScaledVector(pace,2.66).addScaledVector(v,-2.32)
        .addScaledVector(f.steer,1/(1+.105*f.neighbours))
      let startle=0
      // Flee in 3D and split at the wings. The ray gets a much wider
      // lateral reach than its body depth, even while banking into a turn.
      diff.set(p.x-eye.x,p.y-eye.y,p.z-eye.z)
      const d=diff.length()
      if(d<2.05){
        startle=1-d/2.05
        force.addScaledVector(diff,31*startle/max(.04,d))
      }
      if(manta){
        const fx=forward?.x??0,fz=forward?.z??1
        const x=p.x-manta.x,y=p.y-manta.y,z=p.z-manta.z
        const lateral=x*fz-z*fx,along=x*fx+z*fz
        const r2=lateral*lateral/10.89+along*along/6.76+y*y/4.84
        if(r2<1){
          const escape=1-r2
          startle=max(startle,escape)
          diff.set(x*.36,(y>=0?1:-1)*(.94+Math.abs(y)),z*.36).normalize()
          force.addScaledVector(diff,23*escape*escape)
        }
      }
      f.dart=max(startle,.905*f.dart)
      const j=row(p.z+.36*v.z)
      force.x+=9*(max(0,left[j]+1.04-p.x)-max(0,p.x+1.04-right[j]))
      force.y+=11*(max(0,-5.09-p.y)-max(0,p.y+1.56))
      v.addScaledVector(force,dt).clampLength(0,2.12+1.76*f.dart)
      const speed=v.length()
      p.addScaledVector(v,dt)
      constrain(f.p)
      if(speed>.065){
        diff.copy(v)
        diff.y=limit(diff.y,-.72*speed,.72*speed)
        diff.normalize()
        const turn=heading.x*diff.z-heading.z*diff.x
        f.bank+=.24*(limit(turn*1.6,-.62,.62)-f.bank)
        heading.lerp(diff,.19+.14*f.dart)
        // Keep a horizontal component for the shader's orthonormal basis.
        const width=sqrt(heading.x*heading.x+heading.z*heading.z)
        if(width<.1)heading.x+=.2
        heading.y=limit(heading.y,-max(.1,width),max(.1,width))
        heading.normalize()
      }
      f.phase+=dt*(7.2+f.a*3.9+speed*2.55+f.dart*7.2)
    }
  }
  function publish(remainder:number){
    for(let i=0;i<n;i++){
      const f=all[i],h=f.heading
      const p=target.copy(f.p).addScaledVector(f.v,remainder)
      constrain(p)
      const beat=7.2+f.a*3.9+f.v.length()*2.55+f.dart*7.2
      poses.setXYZW(i,p.x,p.y,p.z,f.phase+remainder*beat)
      directions.setXYZW(i,h.x,h.y,h.z,f.bank)
    }
    poses.needsUpdate=directions.needsUpdate=true
  }
  reset(0)
  publish(0)
  return function swim(t:number,eye:Point,manta?:Point,forward?:Point){
    if(!Number.isSafeInteger(Math.floor(t/dt)))throw RangeError('Invalid shoal time')
    const end=Math.floor(t/dt+1e-8)
    if(t===previous)return
    if(t<previous||end-tick>30||previous===-Infinity){
      tick=end-12
      reset(tick*dt)
    }
    while(tick<end)step(++tick*dt,eye,manta,forward)
    publish(t-end*dt)
    previous=t
  }
}
