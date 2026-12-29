import { BufferAttribute, DynamicDrawUsage, InstancedMesh, Object3D, Vector3, type Material, type Scene } from 'three/webgpu'
import { Batch } from './assets-geometry'
import type { Point } from './floes'

type Plate=Point&{
  world:Point[];normals:Point[];radius:number;thickness:number;vx:number;vz:number;spin:number
}
type Chip=Point&{
  vx:number;vz:number;vy:number;lift:number;angle:number;spin:number;roll:number
  r:number;aspect:number;tilt:number;granular:boolean;crowded:number
}
const dt=1/60,capacity=1024

// One faceted, undercut splinter, or a loose handful of smaller grains.
// Supply the same snow coordinates and unshadowed ridge frame as the floes.
function fragments(granular:boolean){
  const batch=new Batch(100)
  function chip(x:number,z:number,r:number,sides:number,angle:number){
    const crown=new Vector3(x-.09*r,.59*r,z+.17*r)
    const keel=new Vector3(x,-.72*r,z)
    const rim=Array.from({length:sides},(_,i)=>{
      const t=angle+i*2*Math.PI/sides
      const u=r*Math.cos(t),v=r*Math.sin(t),k=.8+.2*Math.cos(4*t+z)
      return [
        new Vector3(x+u*k,-.32*r,z+v*k),
        new Vector3(x+u,.16*r+.09*u,z+v),
        new Vector3(x+u*.81,.36*r+.11*u+.08*v,z+.81*v),
      ]
    })
    for(let i=0;i<sides;i++){
      const a=rim[i],b=rim[(i+1)%sides]
      batch.tri(keel,b[0],a[0],0x2f8095)
      batch.quad(a[0],b[0],b[1],a[1],0x4fb9cd)
      batch.quad(a[1],b[1],b[2],a[2],i%2?0xa9e5f5:0x8cd9e7)
      batch.tri(a[2],b[2],crown,i%3?0xebfbff:0xd3edf5)
    }
  }
  if(granular){
    chip(-.48,-.34,.44,4,.3)
    chip(.41,-.19,.52,5,.81)
    chip(.06,.59,.32,4,.05)
    chip(.77,.58,.18,3,.6)
  }else chip(0,0,1,6,.36)
  const geometry=batch.geometry(),p=geometry.attributes.position
  const grain=new Float32Array(p.array),ridge=new Float32Array(p.count*3)
  for(let i=0;i<p.count;i++){
    for(let k=0;k<3;k++)grain[i*3+k]*=.21
    ridge[3*i+2]=1
  }
  geometry.setAttribute('grainFrame',new BufferAttribute(grain,3))
  geometry.setAttribute('ridgeFrame',new BufferAttribute(ridge,3))
  return geometry
}

// One-way collision with moving convex sides. At a squeezed contact small
// fragments raft under the plates instead of pushing the large bodies apart.
function contact(p:Chip,f:Plate){
  const x=p.x-f.x,z=p.z-f.z
  if(x*x+z*z>(f.radius+p.r)**2)return
  let d=-Infinity,nx=0,nz=0
  for(let k=0;k<f.world.length;k++){
    const a=f.world[k],n=f.normals[k]
    const h=(p.x-a.x)*n.x+(p.z-a.z)*n.z
    if(h>p.r)return
    if(h>d){d=h;nx=n.x;nz=n.z}
  }
  const depth=.76*p.r-d
  if(depth<=0)return
  const u=f.vx-f.spin*z,w=f.vz+f.spin*x
  const impulse=Math.min(0,(p.vx-u)*nx+(p.vz-w)*nz)
  p.vx-=nx*impulse+.14*(p.vx-u)
  p.vz-=nz*impulse+.14*(p.vz-w)
  p.spin+=.08*(f.spin-p.spin)
  const shift=Math.min(.038,.79*depth)
  p.x+=shift*nx;p.z+=shift*nz
  p.crowded=Math.min(1,p.crowded+.18*Math.min(1,depth/p.r))
}

export function createBrash(scene:Scene,material:Material,pack:readonly Plate[]){
  const meshes=[false,true].map(group=>{
    const mesh=new InstancedMesh(fragments(group),material,capacity)
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.frustumCulled=false
    mesh.name=group?'Ice granules':'Brash ice'
    scene.add(mesh)
    return mesh
  })
  const chunks:Chip[]=[]
  const heads=new Int32Array(128*128),next=new Int32Array(capacity)
  const body=new Object3D()
  const plates=Array.from({length:16*16},():Plate[]=>[])
  const bin=(x:number)=>8+Math.floor(x/4)
  let seed=932471,oldest=0
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  function emit(x:number,z:number,r:number,vx:number,vz:number,lift=0,kick=0){
    const p={x,z,r,vx,vz,lift,vy:kick,angle:rand()*6.283,spin:(rand()-.5)*(.73+kick*4),
      tilt:rand()*6.283,roll:0,aspect:.43+.53*rand(),granular:rand()<.41,crowded:0}
    if(chunks.length<capacity)chunks.push(p)
    else{chunks[oldest]=p;oldest=(oldest+1)%capacity}
  }
  // Broken bands just off selected margins, with a few outlying plates.
  // Keep this RNG independent of the fracture clock and plate geometry.
  for(const f of pack){
    for(let band=0;band<4;band++){
      const j=Math.floor(rand()*f.world.length)
      const n=f.normals[j],b=f.world[j],a=f.world.at(j-1)!
      const anchor=rand(),spacing=rand()**3*1.15
      for(let i=0;i<8;i++){
        const r=.043+.229*rand()**2,t=Math.max(0,Math.min(1,anchor+(rand()-.5)*.69))
        const gap=spacing+r+.07+rand()**2*.5
        const x=a.x+(b.x-a.x)*t+gap*n.x,z=a.z+(b.z-a.z)*t+gap*n.z
        if(pack.some(g=>(x-g.x)**2+(z-g.z)**2<(g.radius+r)**2&&
          g.world.every((v,k)=>(x-v.x)*g.normals[k].x+(z-v.z)*g.normals[k].z<r)))continue
        if(chunks.some(p=>(p.x-x)**2+(p.z-z)**2<.65*(p.r+r)**2))continue
        emit(x,z,r,f.vx-f.spin*(z-f.z),f.vz+f.spin*(x-f.x))
      }
    }
  }

  // Populate the actual cut interval rather than a burst at the centroid.
  function split(f:Plate,nx:number,nz:number,offset:number,strength:number){
    let left=Infinity,right=-Infinity,a=f.world.at(-1)!
    for(const b of f.world){
      const da=(a.x-f.x)*nx+(a.z-f.z)*nz-offset
      const db=(b.x-f.x)*nx+(b.z-f.z)*nz-offset
      if((da<0)!==(db<0)){
        const t=da/(da-db)
        const s=(a.z-f.z+t*(b.z-a.z))*nx-(a.x-f.x+t*(b.x-a.x))*nz
        left=Math.min(left,s);right=Math.max(right,s)
      }
      a=b
    }
    const count=Math.min(80,Math.ceil((right-left)*12))
    for(let i=0;i<count;i++){
      const s=left+(right-left)*(i+rand())/count
      const x=nx*offset-nz*s,z=nz*offset+nx*s
      const u=(rand()-.5)*strength*.88,w=(rand()-.5)*.63
      emit(f.x+x,f.z+z,.032+.114*rand()**2,
        f.vx-f.spin*z+u*nx-w*nz,f.vz+f.spin*x+u*nz+w*nx,.245*f.thickness,
        .62+1.73*rand()*strength)
    }
  }

  function grind(x:number,z:number,normalX:number,normalZ:number,energy:number){
    for(let i=0;i<7;i++){
      const d=rand()-.5
      emit(x-d*normalZ,z+d*normalX,.04+.088*rand(),-2*d*normalZ,2*d*normalX,.12,.54+energy*2*rand())
    }
  }

  function disturb(x:number,z:number,kick:number){
    for(const p of chunks){
      const dx=p.x-x,dz=p.z-z,r2=dx*dx+dz*dz
      if(r2>=6.25)continue
      const impulse=kick*(1-r2/6.25)**2
      p.vx=Math.max(-2,Math.min(2,p.vx+dx*impulse))
      p.vz=Math.max(-2,Math.min(2,p.vz+dz*impulse))
      p.vy=Math.min(1.8,p.vy+impulse*.73)
    }
  }

  function tick(t:number){
    heads.fill(-1)
    for(const list of plates)list.length=0
    for(const f of pack){
      const r=f.radius+.28
      for(let z=bin(f.z-r);z<=bin(f.z+r);z++)
        for(let x=bin(f.x-r);x<=bin(f.x+r);x++)plates[16*z+x].push(f)
    }
    for(let i=0;i<chunks.length;i++){
      const p=chunks[i]
      p.lift+=dt*(p.vy-4.905*dt)
      p.vy-=9.81*dt
      if(p.lift<=0){p.lift=0;p.vy=0}
      p.angle+=p.spin*dt
      if(p.lift>0)p.roll+=dt*p.spin
      else{
        p.roll*=.91
        p.spin+=(.19*Math.sin(.31*p.z+.39*p.x+.35*t)-p.spin)*.022
        const u=.23*Math.sin(.29*p.z+.21*t)+.15*Math.cos(.32*p.x-.23*t)
        const w=.21*Math.sin(.26*p.x+.16*t)-.18*Math.sin(.41*p.z-.27*t)
        p.vx+=(u-p.vx)*.032;p.vz+=(w-p.vz)*.032
      }
      p.x+=p.vx*dt;p.z+=p.vz*dt
      p.crowded*=.9
      if(p.lift<.05){
        for(const f of plates[16*bin(p.z)+bin(p.x)])contact(p,f)
        // Short-range repulsion only. A half-metre bucket spans a pair.
        const cell=(64+Math.floor(p.x*2))+128*(64+Math.floor(p.z*2))
        for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
          for(let m=heads[cell+128*j+k];m>=0;m=next[m]){
            const q=chunks[m],x=p.x-q.x,z=p.z-q.z,d2=x*x+z*z,r=.78*(p.r+q.r)
            if(d2>=r*r)continue
            const d=Math.sqrt(d2),f=.16*(r-d)/Math.max(.0001,d)
            p.x+=x*f;p.z+=z*f;q.x-=x*f;q.z-=z*f
          }
        }
        next[i]=heads[cell];heads[cell]=i
      }
      p.x=Math.max(-28.8,Math.min(28.8,p.x))
      p.z=Math.max(-28.8,Math.min(28.8,p.z))
    }
  }
  function present(t:number,height:(x:number,z:number)=>number){
    for(const m of meshes)m.count=0
    for(const p of chunks){
      const m=meshes[Number(p.granular)]
      const r=p.r*(1-.51*p.crowded)
      body.position.set(p.x,height(p.x,p.z)+p.lift-.54*r*p.crowded,p.z)
      body.rotation.set(.18*Math.sin(2*t+p.tilt)+p.roll,-p.angle,.25*Math.cos(t+p.tilt),'YXZ')
      body.scale.set(r,r*(.85+.23*Math.sin(p.tilt)),r*p.aspect)
      body.updateMatrix()
      m.setMatrixAt(m.count++,body.matrix)
    }
    for(const m of meshes)m.instanceMatrix.needsUpdate=true
  }
  // Reuse the small clear splinter batch for glints of meltwater.
  // Additional taps and fractures always take priority in the buffer.
  function drip(p:Vector3,t:number,phase:number){
    const mesh=meshes[0]
    if(mesh.count>=capacity)return
    const age=(t+phase*4.7)%(1.13+.52*phase)
    if(age>.44)return
    const fall=Math.max(0,age-.13)
    const r=.009*Math.min(1,age*11)
    body.position.copy(p)
    body.position.y-=4.905*fall*fall
    body.rotation.set(0,phase*12,0)
    body.scale.set(r,r*(1.8+12*fall),r)
    body.updateMatrix()
    mesh.setMatrixAt(mesh.count++,body.matrix)
  }
  present(0,()=>0)
  return {split,grind,disturb,tick,present,drip,dispose(){
    for(const m of meshes){
      m.removeFromParent()
      m.geometry.dispose()
      m.dispose()
    }
  }}
}
