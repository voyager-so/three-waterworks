import { createBrash } from './brash'
import { Mesh, type Scene, type Raycaster, Vector3 } from 'three/webgpu'
import { iceGeometry, iceMaterial, fractureGeometry, splitGeometry } from './floe-mesh'

export type Point={x:number;z:number}
const point=(x:number,z:number)=>({x,z})
const dot=(a:Point,b:Point)=>a.x*b.x+a.z*b.z
const cross=(a:Point,b:Point)=>a.x*b.z-a.z*b.x
const minus=(a:Point,b:Point)=>point(a.x-b.x,a.z-b.z)
const clamp=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x))
const limit=60,dt=1/60

// Half-plane clipping serves both the initial windrows and later fracture.
function clip(poly:Point[],n:Point,d:number){
  const out:Point[]=[]
  let a=poly.at(-1)!
  for(const b of poly){
    const u=dot(a,n)-d,w=dot(b,n)-d
    if((u<0)!==(w<0)){
      const t=u/(u-w)
      out.push(point(a.x+t*(b.x-a.x),a.z+t*(b.z-a.z)))
    }
    if(w<0)out.push(b)
    a=b
  }
  return out.filter((p,i)=>Math.hypot(p.x-out[(i+1)%out.length].x,p.z-out[(i+1)%out.length].z)>1e-5)
}

// Polygon area, centroid and polar second moment via triangle fans.
function properties(poly:Point[]){
  let x=0,z=0,area=0,moment=0
  let a=poly.at(-1)!
  for(const b of poly){
    const weight=cross(a,b)
    area+=weight*.5
    x+=(a.x+b.x)*weight
    z+=(a.z+b.z)*weight
    moment+=weight*(dot(a,a)+dot(a,b)+dot(b,b))/12
    a=b
  }
  const center=point(x/(6*area),z/(6*area))
  return {area,center,inertia:moment-area*dot(center,center)}
}

type Crack={cut:Point;offset:number;time:number;mesh:Mesh;strength:number}
type Floe=Point & {
  poly:Point[];world:Point[];normals:Point[]
  vx:number;vz:number;angle:number;spin:number
  radius:number;area:number;mass:number;inertia:number;thickness:number
  y:number;pitch:number;roll:number;thud:number
  mesh:Mesh;crack?:Crack;seed:number;origin:Point
}

function transform(f:Floe){
  const c=Math.cos(f.angle),s=Math.sin(f.angle)
  for(let i=0;i<f.poly.length;i++){
    const a=f.poly[i],p=f.world[i]
    p.x=f.x+a.x*c-a.z*s
    p.z=f.z+a.x*s+a.z*c
  }
  let a=f.world.at(-1)!
  for(let i=0;i<f.poly.length;i++){
    const b=f.world[i],n=f.normals[i]
    const inv=1/Math.hypot(b.x-a.x,b.z-a.z)
    n.x=(b.z-a.z)*inv
    n.z=(a.x-b.x)*inv
    a=b
  }
}

function gap(f:Floe,x:number,z:number){
  let d=-Infinity
  for(let i=0;i<f.world.length;i++){
    const a=f.world[i],n=f.normals[i]
    d=Math.max(d,n.x*(x-a.x)+n.z*(z-a.z))
  }
  return d
}

// Follow the shallowest separating axis. Resolve at the middle of the
// clipped contact patch, rather than at the centre of either floe.
function contact(a:Floe,b:Floe){
  let depth=Infinity,nx=0,nz=0,plane=0
  for(let side=0;side<2;side++){
    const p=side?b:a,q=side?a:b
    for(let i=0;i<p.world.length;i++){
      const n=p.normals[i]
      const hi=dot(p.world[i],n)
      let lo=Infinity
      for(const x of q.world)lo=Math.min(lo,dot(x,n))
      if(lo>=hi)return
      if(hi-lo<depth){
        depth=hi-lo
        const sign=side?-1:1
        nx=n.x*sign;nz=n.z*sign;plane=sign*(hi+lo)*.5
      }
    }
  }
  let left=-Infinity,right=Infinity
  for(const f of [a,b]){
    let p=f.world.at(-1)!,lo=Infinity,hi=-Infinity
    for(const q of f.world){
      const u=p.x*nx+p.z*nz-plane,w=q.x*nx+q.z*nz-plane
      if((u<0)!==(w<0)){
        const t=u/(u-w)
        const h=(p.z+(q.z-p.z)*t)*nx-(p.x+(q.x-p.x)*t)*nz
        lo=Math.min(lo,h);hi=Math.max(hi,h)
      }
      p=q
    }
    left=Math.max(left,lo);right=Math.min(right,hi)
  }
  const along=left<=right?(left+right)*.5:((a.z+b.z)*nx-(a.x+b.x)*nz)*.5
  return {nx,nz,x:nx*plane-nz*along,z:nz*plane+nx*along,depth}
}

type Splash=(x:number,z:number,strength:number)=>void
function collide(a:Floe,b:Floe,splash:Splash,grind:ReturnType<typeof createBrash>['grind']){
  const c=contact(a,b)
  if(!c)return
  const {nx,nz,x,z,depth}=c
  const ax=x-a.x,az=z-a.z,bx=x-b.x,bz=z-b.z
  const weight=1/a.mass+1/b.mass
  function impulse(u:number,v:number,friction?:number){
    const ca=ax*v-az*u,cb=bx*v-bz*u
    const relative=(b.vx-a.vx)*u+(b.vz-a.vz)*v+cb*b.spin-ca*a.spin
    const effective=weight+ca*ca/a.inertia+cb*cb/b.inertia
    const j=friction===undefined?Math.max(0,-1.19*relative/effective):clamp(-relative/effective,-friction,friction)
    a.vx-=u*j/a.mass;a.vz-=v*j/a.mass;a.spin-=ca*j/a.inertia
    b.vx+=u*j/b.mass;b.vz+=v*j/b.mass;b.spin+=cb*j/b.inertia
    return j
  }
  const push=impulse(nx,nz)
  if(push>0)impulse(-nz,nx,.28*push)
  if(push*weight>.32 && a.thud<=0 && b.thud<=0){
    a.thud=b.thud=.53
    const energy=Math.min(.52,push*weight*.32)
    splash(x,z,energy)
    grind(x,z,nx,nz,energy)
  }
  const correction=.67*Math.max(0,depth-.002)/weight
  a.x-=nx*correction/a.mass;a.z-=nz*correction/a.mass
  b.x+=nx*correction/b.mass;b.z+=nz*correction/b.mass
  transform(a);transform(b)
}

/** Convex drifting plates in a 58 m basin. Horizontal impulses and fracture
 * are fixed-step. The caller supplies the visible swell and owns the water. */
export function createFloes(scene:Scene,detail=false){
  let state=87139
  const rand=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  const material=iceMaterial(detail)
  const bead=new Vector3()
  const pack:Floe[]=[]
  let clock=0,pending=0,disposed=false
  function make(poly:Point[],thickness:number,seed:number,source?:{body:Floe;cut:Point;offset:number}){
    const {area,center,inertia}=properties(poly)
    const local=poly.map(p=>minus(p,center))
    const parent=source?.body.origin
    const origin=point(center.x+(parent?.x??0),center.z+(parent?.z??0))
    const geometry=source?splitGeometry(source.body.mesh.geometry,source.body.poly,source.cut,source.offset,center,origin)
      :iceGeometry(local,thickness,seed,origin,detail)
    const mesh=new Mesh(geometry,material)
    mesh.name='Drifting ice'
    const f:Floe={...center,mesh,seed,origin,poly:local,world:local.map(()=>point(0,0)),normals:local.map(()=>point(0,0)),
      mass:area*thickness,area,inertia:inertia*thickness,thickness,
      radius:Math.max(...local.map(p=>Math.hypot(p.x,p.z))),vx:0,vz:0,angle:0,spin:0,
      y:0,pitch:0,roll:0,thud:0}
    transform(f)
    mesh.position.set(f.x,0,f.z)
    scene.add(mesh)
    pack.push(f)
    return f
  }
  // Deliberate gaps between clusters leave leads of open water into the distance.
  const sites=[
    [-1.1,.6,3.3],[3.2,3.6,2.55],[-4.8,4.2,2.1],[6.8,-2.7,3.2],[-3.6,-3.9,2.6],
    [1.4,-6.8,2.1],[.4,6.4,1.75],[6.6,6.65,1.43],[-7.3,-1.5,3.3],
    [9.1,2,1.9],[4.4,-9.7,3.24],[-9.2,-7.8,4.3],[-5.6,-10.1,2.88],
  ]
  while(sites.length<44){
    const x=rand()*42-21,z=rand()*37-22
    if(sites.some(([u,v])=>(u-x)**2+(v-z)**2<10))continue
    sites.push([x,z,1.15+rand()*3.4])
  }
  for(const [x,z,r] of sites){
    let poly=[point(-26,-26),point(26,-26),point(26,26),point(-26,26)]
    const start=rand()*6.283
    for(let i=0;i<8;i++){
      const a=start+i*Math.PI/4+.37*rand(),n=point(Math.cos(a),Math.sin(a))
      poly=clip(poly,n,n.x*x+n.z*z+r*(.61+.52*rand()))
    }
    for(const [u,v] of sites){
      const n=point(u-x,v-z),d=Math.hypot(n.x,n.z)
      if(d>0 && d<4*r+2)poly=clip(poly,n,(u*u+v*v-x*x-z*z)*.5-d*.12)
    }
    const h=.34+.21*r+.25*rand(),seed=rand()
    const f=make(poly,detail?h*(.62+1.51*seed**2):h,seed)
    f.vx=.48*(rand()-.5);f.vz=.36*(rand()-.5);f.spin=.14*(rand()-.5)
  }

  // Small loose brash sweeps through the leads. Only use unoccupied water.
  for(let i=0;i<90 && pack.length<50;i++){
    const x=rand()*12-5,z=rand()*11-5,r=.29+.41*rand()
    if(pack.some(f=>gap(f,x,z)<r+.17))continue
    const poly=Array.from({length:5},(_,j)=>{
      const t=(j+.52*rand())*Math.PI*.4
      return point(x+r*Math.sin(t),z-r*.77*Math.cos(t))
    })
    const f=make(poly,.26+.31*rand(),rand())
    f.vx=.24*rand();f.vz=-.17;f.spin=.2*(rand()-.5)
  }

  const brash=createBrash(scene,material,pack)

  function remove(f:Floe){
    f.mesh.removeFromParent()
    f.mesh.geometry.dispose()
    f.crack?.mesh.geometry.dispose()
  }
  function fracture(f:Floe,splash:Splash){
    const {cut,offset,strength}=f.crack!
    const c=Math.cos(f.angle),s=Math.sin(f.angle)
    const nx=c*cut.x-s*cut.z,nz=s*cut.x+c*cut.z
    const pieces=[1,-1].map(sign=>{
      const normal=point(sign*cut.x,sign*cut.z)
      const poly=clip(f.poly,normal,sign*offset)
      const child=make(poly,f.thickness,rand(),{body:f,cut:normal,offset:sign*offset})
      const x=child.x*c-child.z*s,z=child.x*s+child.z*c
      child.x=f.x+x;child.z=f.z+z
      child.angle=f.angle;child.y=f.y;child.pitch=f.pitch;child.roll=f.roll
      child.vx=f.vx-f.spin*z;child.vz=f.vz+f.spin*x;child.spin=f.spin
      child.thud=.75
      transform(child)
      return child
    })
    const [a,b]=pieces
    const j=(.55+.48*strength)/(1/a.mass+1/b.mass)
    for(const p of pieces){
      const sign=p===a?-1:1
      p.vx+=sign*nx*j/p.mass;p.vz+=sign*nz*j/p.mass
      p.spin+=sign*j*((f.x-p.x)*nz-(f.z-p.z)*nx)/p.inertia
    }
    brash.split(f,nx,nz,offset,strength)
    splash(f.x+nx*offset,f.z+nz*offset,.59*strength)
    remove(f)
    pack.splice(pack.indexOf(f),1)
  }
  function tick(splash:Splash){
    clock+=dt
    for(let i=pack.length-1;i>=0;i--){
      const f=pack[i]
      if(f.crack){
        f.crack.time+=dt
        const count=f.crack.mesh.geometry.attributes.position.count
        f.crack.mesh.geometry.setDrawRange(0,6*Math.floor(count/6*Math.min(1,f.crack.time/.52)))
        if(f.crack.time>=.62)fracture(f,splash)
      }
    }
    for(const f of pack){
      // Eddy field superposed on slow opposing wind and tidal drift.
      const u=.23*Math.sin(.29*f.z+.21*clock)+.15*Math.cos(.32*f.x-.23*clock)
      const w=.21*Math.sin(.26*f.x+.16*clock)-.18*Math.sin(.41*f.z-.27*clock)
      f.vx+=(u-f.vx)*.72*dt;f.vz+=(w-f.vz)*.72*dt
      f.spin+=(.084*Math.sin(.31*f.z+.39*f.x+.35*clock)-f.spin)*.59*dt
      f.angle+=dt*f.spin
      f.x+=dt*f.vx;f.z+=dt*f.vz
      f.thud-=dt
      transform(f)
    }
    for(let iteration=0;iteration<3;iteration++){
      for(let i=0;i<pack.length;i++){
        const a=pack[i]
        for(let j=i+1;j<pack.length;j++){
          const b=pack[j]
          if((a.x-b.x)**2+(a.z-b.z)**2<(a.radius+b.radius)**2)collide(a,b,splash,brash.grind)
        }
      }
      for(const f of pack){
        const edge=28.86-f.radius
        if(Math.abs(f.x)>edge){f.x=clamp(f.x,-edge,edge);f.vx*=-.35;transform(f)}
        if(Math.abs(f.z)>edge){f.z=clamp(f.z,-edge,edge);f.vz*=-.35;transform(f)}
      }
    }
    brash.tick(clock)
  }

  function impact(x:number,z:number,strength:number){
    if(disposed)throw Error('Ice disposed')
    if(![x,z,strength].every(Number.isFinite))throw RangeError('Invalid impact')
    const kick=clamp(strength,0,2)
    if(kick===0)return
    brash.disturb(x,z,kick)
    let target:Floe|undefined,nearest=.48,slots=limit-pack.length
    for(const f of pack){
      if(f.crack)slots--
      const d=gap(f,x,z)
      if(d<nearest){target=f;nearest=d}
      if(d>4)continue
      const u=f.x-x,w=f.z-z
      const r=Math.hypot(u,w)
      const j=kick*1.1/(1+.35*Math.max(0,d)**2+.042*f.mass)
      const denom=Math.max(.12,r)
      f.vx=clamp(f.vx+j*u/denom,-2,2);f.vz=clamp(f.vz+j*w/denom,-2,2)
      f.spin=clamp(f.spin+j*.27*Math.sin(f.seed*12+r),-.9,.9)
    }
    const f=target
    if(!f || f.crack || slots<=0 || f.area<3.5 || kick<.5)return
    const skew=.32+.5*rand()
    const angle=Math.atan2(z-f.z,x-f.x)-f.angle+skew
    const cut=point(-Math.sin(angle),Math.cos(angle))
    const offset=Math.max(-Math.hypot(z-f.z,x-f.x)*Math.sin(skew),-.23*f.radius)
    // Reject tiny or degenerate slivers, especially after a second split.
    for(const sign of [-1,1]){
      const half=clip(f.poly,point(cut.x*sign,cut.z*sign),offset*sign)
      if(half.length<3 || properties(half).area<.6)return
    }
    const mesh=new Mesh(fractureGeometry(f.poly,cut,offset,f.thickness),material)
    mesh.geometry.setDrawRange(0,0)
    mesh.name='Propagating fracture'
    f.mesh.add(mesh)
    f.crack={cut,offset,time:0,mesh,strength:kick}
  }
  return {
    step(seconds:number,sampleHeight:(x:number,z:number)=>number,splash:Splash){
      if(disposed)throw Error('Ice disposed')
      if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Invalid ice step')
      const elapsed=Math.min(seconds,.05)
      pending+=elapsed
      while(pending+1e-10>=dt){pending-=dt;tick(splash)}
      brash.present(clock,sampleHeight)
      const blend=1-Math.exp(-elapsed*8)
      for(const f of pack){
        const r=.56*f.radius,c=Math.cos(f.angle)*r,s=Math.sin(f.angle)*r
        const right=sampleHeight(f.x+c,f.z+s),left=sampleHeight(f.x-c,f.z-s)
        const fore=sampleHeight(f.x-s,f.z+c),aft=sampleHeight(f.x+s,f.z-c)
        f.y+=blend*((right+left+fore+aft)*.25-f.y)
        f.pitch+=blend*(Math.atan2(aft-fore,2*r)-f.pitch)
        f.roll+=blend*(Math.atan2(right-left,2*r)-f.roll)
        f.mesh.position.set(f.x,f.y,f.z)
        f.mesh.rotation.set(f.pitch,-f.angle,f.roll,'YXZ')
        if(detail)for(const p of f.mesh.geometry.userData.outlets as Vector3[]){
          const phase=Math.abs(Math.sin(p.x+3.52*p.z+f.seed))
          bead.copy(p).applyQuaternion(f.mesh.quaternion).add(f.mesh.position)
          brash.drip(bead,clock,phase)
        }
      }
    },
    impact,
    // A water-plane intersection can fall several meters behind the visible
    // snow at a grazing angle. Only intersect the small moving set on taps.
    pickSolid(ray:Raycaster,hit:Vector3){
      let closest=Infinity
      for(const f of pack){
        f.mesh.updateWorldMatrix(true,false)
        const first=ray.intersectObject(f.mesh,false)[0]
        if(first && first.distance<closest){
          closest=first.distance
          hit.copy(first.point)
        }
      }
      return closest<Infinity
    },
    /** Borrowed convex world polygons, valid until the next step. */
    forEachOutline(visitor:(points:readonly Point[])=>void){
      for(const f of pack)visitor(f.world)
    },
    cameraFloor(x:number,z:number){
      let y=.45
      for(const f of pack)y=Math.max(y,f.y+1.27*f.thickness+.45-1.2*Math.max(0,gap(f,x,z)))
      return y
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const f of pack)remove(f)
      pack.length=0
      brash.dispose()
      material.dispose()
    },
  }
}
