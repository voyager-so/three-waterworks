import { StorageBufferAttribute,Vector3,Vector4,type Node,type WebGPURenderer } from 'three/webgpu'
import { Fn,If,Return,atomicAdd,float,int,instanceIndex,storage,uint,uniform,vec3,vec4,wgslFn } from 'three/tsl'
import { gridPositions,makeContainer,stepSeconds,advanceBall,ballAt,strikerRadius,type ParticleOptions,type Impactor } from './model.js'
import { column } from './ellipsoids.js'
import { tankKernels } from './kernels.js'

type GridOptions=Pick<ParticleOptions,'domain'|'fill'|'solids'|'impactor'|'acceleration'|'anisotropy'|'spacing'>

/** Dense display tanks. Transfer momentum to a grid with approximately
 * eight particles per cell, solve for pressure there, then return the
 * velocity increment to the same fixed set of particles. The public
 * field and the two-way rigid experiments keep their pair solver. */
export function createGridField({domain,fill,solids,impactor=false,acceleration,anisotropy=true,spacing=.06}:GridOptions){
  const {count,initial,speed,center,half,solids:fixtures}=makeContainer(spacing,domain,fill,impactor,solids,true)
  const positions=new StorageBufferAttribute(initial,4)
  gridPositions.add(positions)
  const ellipsoids=anisotropy?{centers:positions,
    radii:new StorageBufferAttribute(new Float32Array(count*4).fill(1),4),
    rotations:new StorageBufferAttribute(count,4)}:undefined
  if(ellipsoids)for(let k=0;k<count;k++)ellipsoids.rotations.setW(k,1)
  const velocities=new StorageBufferAttribute(speed,4)
  const aeration=new StorageBufferAttribute(count,1)
  // Continue wall-flush faces outside the domain so nearest-face
  // projection can never push a particle into the wall behind a sill.
  for(const solid of fixtures)if(!solid.radius){
    const a:[number,number,number]=[...solid.a],b:[number,number,number]=[...solid.b]
    for(let j=0;j<3;j++){
      if(solid.a[j]<=-half[j]) a[j]-=2*spacing
      if(solid.b[j]>=half[j]) b[j]+=2*spacing
    }
    solid.a=a;solid.b=b
  }
  // Two empty rows complete the pressure stencil at the open top.
  // Beyond the rim parcels fly freely without a padded box of air.
  const headroom=4*spacing
  const extent=[2*half[0],2*half[1]+headroom,2*half[2]]
  const {shared}=tankKernels(half,spacing,fixtures,headroom)
  const gravity=uniform(new Vector3(0,-9.81,0)),clock=uniform(0)
  const ball=uniform(new Vector4(0,0,0,0)),move=uniform(new Vector3())
  // Snap the grid to the walls and pad with a one-cell solid border.
  // The interpolation uses exact pitches, the pressure stencil assumes
  // cubic cells (within 2% on the three display domains).
  const [nx,ny,nz]=extent.map(x=>Math.round(x/(2*spacing)))
  const w=nx+2,h=ny+2,cells=w*h*(nz+2)
  if(cells>2**21)throw RangeError('Tank exceeds grid capacity')
  const delta=extent.map((x,i)=>x/[nx,ny,nz][i])
  const dx=2*spacing
  // Signed fixed point keeps the sum independent of scatter order.
  // At 12 m/s this leaves space for over 20,000 samples in one bin.
  const units=8192
  const rest=delta.reduce((a,x)=>a*x,1)/spacing**3
  const bins=new StorageBufferAttribute(new Int32Array(cells*5),1)
  const flow=new StorageBufferAttribute(cells,4),rhs=new StorageBufferAttribute(cells,2)
  const pressureGrid=new StorageBufferAttribute(cells,1)
  const bubbles=new StorageBufferAttribute(cells,1)
  const shift=new StorageBufferAttribute(cells,4)
  const pos=storage(positions,'vec4'),vel=storage(velocities,'vec4'),air=storage(aeration,'float')
  const total=storage(bins,'int').toAtomic(),grid=storage(flow,'vec4').toReadOnly()
  const i=instanceIndex
  const origin=vec3(...center)
  const locate=wgslFn(`fn transferBase(p:vec3f)->vec3f{
    return clamp((p+vec3f(${half}))/vec3f(${delta})+.5,vec3f(1.),vec3f(${nx},${ny},${nz}));
  }`)
  function stencil(p:Node<'vec3'>,use:(j:Node<'uint'>,weight:Node<'float'>,derivative:()=>Node<'vec3'>)=>void){
    const u=(locate(p) as Node<'vec3'>).toVar(),a=u.floor().toVar(),t=u.sub(a).toVar(),b=t.oneMinus().toVar()
    const j=uint(a.x.add(a.y.add(a.z.mul(h)).mul(w))).toVar()
    for(let k=0;k<8;k++){
      const x=(k&1?t:b).x,y=(k&2?t:b).y,z=(k&4?t:b).z
      const weight=x.mul(y).mul(z).toVar()
      const index=j.add(uint((k&1)+(k&2?w:0)+(k&4?w*h:0))).toVar()
      use(index,weight,()=>vec3(y.mul(z).mul(k&1?1:-1),
        x.mul(z).mul(k&2?1:-1),x.mul(y).mul(k&4?1:-1)))
    }
  }
  // Split close neighbours around their shared centroid. Shift the
  // bins each tick so their boundaries cannot lock to a moving sheet.
  const pitch=spacing*1.15
  const [sx,sy,sz]=extent.map(r=>Math.ceil(r/pitch)+2)
  const buckets=new StorageBufferAttribute(new Uint32Array(sx*sy*sz*2),1)
  const hits=storage(buckets,'uint').toAtomic()
  const phase=uniform(new Vector3())
  function subcell(p:Node<'vec3'>){
    const q=p.add(vec3(...half)).div(pitch).add(phase).toVar(),base=q.floor().toVar()
    const index=uint(base.x.add(base.y.add(base.z.mul(sy)).mul(sx))).mul(uint(2)).toVar()
    return {index,local:q.sub(base).toVar()}
  }
  const reset=Fn(()=>{
    storage(buckets,'uint').element(i).assign(uint(0))
  })().compute(buckets.count).setName('Clear particle bins')
  const flying=wgslFn(`fn outsideTank(p:vec3f)->bool{
    return p.y>${half[1]}||any(abs(p.xz)>vec2f(${half[0]},${half[2]}));
  }`)
  const scatter=Fn(()=>{
    const p=pos.element(i).xyz.toVar()
    If(flying(p.sub(origin)) as Node<'bool'>,()=>{Return()})
    const {index,local}=subcell(p.sub(origin))
    // Two 16-bit sums per word, with headroom for 257 contributors
    // in a bin whose mean occupancy at rest is below two.
    const r=local.mul(255).round().toVar()
    atomicAdd(hits.element(index),uint(r.x).add(uint(65536)))
    atomicAdd(hits.element(index.add(uint(1))),uint(r.y).add(uint(r.z).mul(uint(65536))))
    const v=vel.element(i).xyz.toVar()
    const gas=air.element(i).toVar()
    const force=acceleration?gravity.add(acceleration(p,v,clock)):gravity
    const u=v.add(force.mul(stepSeconds)).toVar()
    vel.element(i).assign(vec4(u,0))
    stencil(p.sub(origin),(j,weight)=>{
      const m=weight.mul(units).toVar()
      const index=j.mul(uint(4)).toVar()
      atomicAdd(total.element(j.add(uint(cells*4))),int(gas.mul(m).round()))
      const q=vec4(u,1).mul(m).round().toVar()
      for(const [k,c] of (['x','y','z','w'] as const).entries())atomicAdd(total.element(index.add(uint(k))),int(q[c]))
    })
  })().compute(count).setName('Transfer momentum')
  const decode=wgslFn(`fn gridVelocity(id:u32,sums:vec4f,sphere:vec4f,motion:vec3f)->vec4f{
    let c=vec3f(f32(id%${w}u),f32((id/${w}u)%${h}u),f32(id/${w*h}u));
    let p=(c-.5)*vec3f(${delta})-vec3f(${half});
    if(any(c<vec3f(1.))||any(c>vec3f(${nx},${ny},${nz}))){return vec4f(0.,0.,0.,-1.);}
    if(sphere.w>0.&&distance(p,sphere.xyz)<sphere.w){return vec4f(motion,-1.);}
    if(distance(bounded(p,0.,vec4f(0.)),p)>.00001){return vec4f(0.,0.,0.,-1.);}
    return vec4f(sums.xyz/max(1.,sums.w),sums.w/${rest*units});
  }`,[shared])
  const normalize=Fn(()=>{
    // Scatter has finished. Each cell now owns all five sums, so
    // ordinary loads and stores suffice to clear them for the next tick.
    const sumsBuffer=storage(bins,'int')
    const consume=(index:Node<'uint'>)=>{
      const slot=sumsBuffer.element(index)
      const value=float(slot).toVar()
      slot.assign(int(0))
      return value
    }
    const get=(k:number)=>consume(i.mul(uint(4)).add(uint(k)))
    const tracer=consume(i.add(uint(cells*4)))
    const sums=vec4(get(0),get(1),get(2),get(3)).toVar()
    storage(bubbles,'float').element(i).assign(tracer.div(sums.w.max(1)))
    storage(flow,'vec4').element(i).assign(decode(i,sums,ball,move))
  })().compute(cells).setName('Resolve cells')
  const offsets=[1,w,w*h]
  // Flux and gradient also run on the solid padding. Keep all reads
  // valid there even though these invocations return zero.
  const neighbours=(stride:number)=>[
    i.lessThan(uint(stride)).select(i,i.sub(uint(stride))),
    i.lessThan(uint(cells-stride)).select(i.add(uint(stride)),i),
  ]
  // Face flux uses the mean of adjacent fluid velocities, the local
  // velocity at a free surface and the prescribed velocity at a solid.
  // Air has zero pressure. Blocked faces leave the diagonal. Correct
  // density deficits only inside the water to avoid drawing in air.
  const flux=wgslFn(`fn gridFlux(q:vec4f,a:vec4f,b:vec4f,c:vec4f,d:vec4f,e:vec4f,f:vec4f)->vec2f{
    if(q.w<.22){return vec2f(0.);}
    let lo=vec3f(a.w,c.w,e.w);
    let hi=vec3f(b.w,d.w,f.w);
    let l=vec3f(a.x,c.y,e.z);
    let r=vec3f(b.x,d.y,f.z);
    let left=select(select(q.xyz,.5*(q.xyz+l),lo>=vec3f(.22)),l,lo<vec3f(0.));
    let right=select(select(q.xyz,.5*(q.xyz+r),hi>=vec3f(.22)),r,hi<vec3f(0.));
    let diag=dot(vec3f(lo>=vec3f(0.))+vec3f(hi>=vec3f(0.)),vec3f(1.));
    let interior=all(abs(lo)>vec3f(.25))&&all(abs(hi)>vec3f(.25));
    let drift=clamp(q.w-clamp(q.w,.954,1.046),select(0.,-.22,interior),.45)*${.065*dx/stepSeconds};
    return vec2f(dot(left-right,vec3f(1.))+drift,1./max(1.,diag));
  }`)
  const divergence=Fn(()=>{
    const near=offsets.flatMap(neighbours).map(j=>grid.element(j))
    storage(rhs,'vec2').element(i).assign(flux(grid.element(i),...near))
  })().compute(cells).setName('Tank divergence')
  // Warm-start red-black successive over-relaxation. The six neighbours
  // all have opposite parity, so each dispatch writes disjoint cells
  // without racing any reads. Pressure is scaled by dt / (density * dx).
  const halfRow=Math.ceil(nx/2)
  const relax=[0,1].map(parity=>Fn(()=>{
    const pressure=storage(pressureGrid,'float')
    const y=i.div(uint(halfRow)).mod(uint(ny)).add(uint(1))
    const z=i.div(uint(halfRow*ny)).add(uint(1))
    const x=i.mod(uint(halfRow)).mul(uint(2)).add(uint(1)).add(y.add(z).add(uint(parity)).mod(uint(2)))
    If(x.lessThanEqual(uint(nx)),()=>{
      const j=x.add(y.add(z.mul(uint(h))).mul(uint(w))).toVar()
      const b=storage(rhs,'vec2').toReadOnly().element(j).toVar()
      // Most cells above the glass are empty. Avoid six pressure
      // reads there while still clearing the previous free surface.
      const prev=pressure.element(j)
      If(b.y.greaterThan(0),()=>{
        const sum=offsets.reduce((acc,k)=>acc.add(pressure.element(j.sub(uint(k)))).add(pressure.element(j.add(uint(k)))),b.x)
        prev.assign(prev.add(sum.mul(b.y).sub(prev).mul(1.67)).clamp(-.12,20))
      }).Else(()=>{prev.assign(0)})
    })
  })().compute(halfRow*ny*nz).setName('Tank pressure'))
  const gradient=wgslFn(`fn gridGradient(q:vec4f,p:f32,lo:vec3f,hi:vec3f,a:vec3f,b:vec3f)->vec4f{
    if(q.w<.22){return vec4f(0.);}
    let sides=vec3f(a>=vec3f(0.))+vec3f(b>=vec3f(0.));
    let dp=(select(lo,vec3f(p),a<vec3f(0.))-select(hi,vec3f(p),b<vec3f(0.)))/max(vec3f(1.),sides);
    return vec4f(dp,1.);
  }`)
  const project=Fn(()=>{
    const pressure=storage(pressureGrid,'float').toReadOnly()
    function gather(side:number,fn:(j:Node<'uint'>)=>Node<'float'>){
      const [x,y,z]=offsets.map(k=>fn(neighbours(k)[side]))
      return vec3(x,y,z)
    }
    const p=(j:Node<'uint'>)=>pressure.element(j),rho=(j:Node<'uint'>)=>grid.element(j).w
    // Upwind transfer from the layer below lets bubbles rise through
    // the water. Retain foam at a free surface until it drains.
    const below=neighbours(w)[0],above=neighbours(w)[1]
    const gas=storage(bubbles,'float').toReadOnly()
    const incoming=rho(below).greaterThan(.16).select(gas.element(below),0)
    const outgoing=rho(above).greaterThan(.16).select(gas.element(i),0)
    const rise=incoming.sub(outgoing).mul(.24*stepSeconds/dx)
    const increment=gradient(grid.element(i),p(i),gather(0,p),gather(1,p),gather(0,rho),gather(1,rho)) as Node<'vec4'>
    storage(shift,'vec4').element(i).assign(vec4(increment.xyz,rise.add(gas.element(i).mul(.025))))
  })().compute(cells).setName('Project velocity')
  const separate=wgslFn(`fn redistribute(u:vec3f,a:u32,b:u32)->vec3f{
    let n=f32(a>>16u);
    if(n<2.||n>257.){return vec3f(0.);}
    let centre=vec3f(f32(a&65535u),f32(b&65535u),f32(b>>16u))/(255.*n);
    let d=u-centre;
    let r=length(d);
    return d/max(.02,r)*max(0.,.364-r)*.51;
  }`)
  // FLIP preserves velocity detail. Blend towards PIC for advection
  // inside the body to avoid particle crossings. Redistribution affects
  // sampling positions only and must not become a velocity impulse.
  const advect=wgslFn(`fn tankMove(
    p:vec3f,v:vec3f,pic:vec4f,change:vec4f,rho:f32,mass:f32,offset:vec3f,
    sphere:vec4f,motion:vec3f,tracer:f32,entrained:f32,compression:f32
  )->mat4x4f{
    let s=${spacing};
    let mean=pic.xyz/max(.001,pic.w);
    let correction=change.xyz/max(.58,mass);
    let variance=max(0.,change.w/max(.001,pic.w)-dot(mean,mean));
    let u=limited(mix(v,mean,.065)+correction,12.);
    let transport=limited(mix(u,mean+correction,.16+.64*smoothstep(.24,.93,rho)),12.);
    let next=p+transport*tankDt;
    let candidate=next+offset*s;
    if(candidate.y>${half[1]}){
      // The last wall cell cannot resolve the outward pressure
      // release. Turn the rising stream around the lip at fixed speed.
      let distanceToWall=vec3f(${half}).xz-abs(p.xz);
      let turn=sign(p.xz)*(1.-smoothstep(vec2f(.5*s),vec2f(5.*s),distanceToWall));
      let outward=u+.38*max(0.,u.y)*vec3f(turn.x,0.,turn.y);
      let launch=outward*length(u)/max(.001,length(outward));
      return mat4x4f(vec4f(candidate,1.),vec4f(launch,tracer),vec4f(0.),vec4f(0.));
    }
    let q=bounded(candidate,s,sphere);
    var speed=limited(u+(q-next-offset*s)/tankDt,12.);
    let bound=vec3f(${half})-.501*s;
    speed=select(speed,min(speed,vec3f(0.)),q>=bound+vec3f(0.,${headroom},0.));
    speed=select(speed,max(speed,vec3f(0.)),q<=-bound);
    if(sphere.w>0.&&distance(q,sphere.xyz)<=sphere.w+.501*s){
      let n=normalize(q-sphere.xyz);
      speed-=n*min(0.,dot(speed-motion,n));
    }
    // Rapid relative motion at a free surface captures air. Bulk
    // translation and rigid acceleration alone contribute no variance.
    let exposed=1.-smoothstep(.54,1.03,rho);
    let slip=v-mean;
    let impulse=u-speed;
    let energy=variance+.6*dot(slip,slip)+dot(impulse,impulse);
    // Capture air where collapsing voids meet turbulent liquid.
    // A freely flying sheet and an isolated bead cannot trap a plume.
    let collapse=smoothstep(.04,.62,compression+length(impulse));
    let froth=exposed*smoothstep(.17,.53,rho)*smoothstep(.09,1.2,energy/(9.81*s))*(.09+.91*collapse);
    let old=saturate(.975*tracer+entrained);
    let gas=1.-(1.-old*exp(-tankDt/.39))*exp(-16.*tankDt*froth);
    return mat4x4f(vec4f(q,1.),vec4f(speed,gas),vec4f(0.),vec4f(0.));
  }`,[shared])
  // Differentiate the same trilinear interpolant during gather. Orient
  // the short axis along the fill gradient, keeping unit volume and
  // avoiding a second neighbourhood walk for the display surface.
  const shape=wgslFn(`fn gridAxes(g:vec3f,rho:f32)->mat4x4f{
    let norm=length(g);
    let fit=smoothstep(.11,.54,norm)*smoothstep(.07,.31,rho);
    let n=select(vec3f(0.,0.,1.),g*select(-1.,1.,g.z>=0.)/max(norm,.001),norm>.001);
    let q=normalize(vec4f(-n.y,n.x,0.,1.+n.z));
    let r=1.+.25*fit;
    return mat4x4f(vec4f(r,r,1./(r*r),1.),q,vec4f(0.),vec4f(0.));
  }`)
  // Rejoin over the aperture or fall down the outside of the glass.
  // Recycle below the floor, spreading the return across the bed with
  // no incident momentum. The particle id fixes the return site on replay.
  const flight=wgslFn(`fn spill(p:vec3f,v:vec3f,g:vec3f,sphere:vec4f,id:u32)->mat4x4f{
    let halfSize=vec3f(${half});
    let s=${spacing};
    var u=v+g*tankDt;
    var q=p+u*tankDt;
    if(q.y<=halfSize.y){
      if(p.y>halfSize.y&&all(abs(q.xz)<halfSize.xz)){
        q=bounded(q,s,sphere);
      }else if(q.y< -halfSize.y-.7){
        var h=id*vec3u(747796405u,2246822519u,3266489917u)+2891336453u;
        h=(h^(h>>vec3u(16u)))*2246822519u;
        let r=vec3f(h^(h>>vec3u(13u)))*(1./4294967296.);
        q=(r*2.-1.)*(halfSize-.5*s);
        q.y=-halfSize.y+s*(.5+3.*r.y);
        q=bounded(q,s,sphere);
        u=vec3f(0.);
      }else{
        let side=select(vec2f(0.),sign(p.xz),abs(p.xz)>=halfSize.xz);
        let wall=select(sign(q.xz),side,p.y<=halfSize.y);
        let contact=abs(q.xz)<halfSize.xz+.5*s;
        let block=contact&select(abs(q.xz)>=halfSize.xz,side!=vec2f(0.),p.y<=halfSize.y);
        let xz=select(q.xz,wall*(halfSize.xz+.5*s),block);
        q=vec3f(xz.x,q.y,xz.y);
      }
    }
    return mat4x4f(vec4f(q,1.),vec4f(u,0.),vec4f(0.),vec4f(0.));
  }`,[shared])
  const gather=Fn(()=>{
    const p=pos.element(i).xyz.sub(origin).toVar()
    If(flying(p) as Node<'bool'>,()=>{
      const step=(flight(p,vel.element(i).xyz,gravity,ball,i) as Node<'mat4'>).toVar()
      const q=column(step,uint(0)) as Node<'vec4'>
      const support=pos.element(i).w.min(1).sub(.0016).max(.404)
      pos.element(i).assign(vec4(q.xyz.add(origin),support))
      vel.element(i).assign(column(step,uint(1)))
      air.element(i).mulAssign(.97)
      Return()
    })
    const pic=vec4(0).toVar(),change=vec4(0).toVar(),self=float(0).toVar(),rho=float(0).toVar(),mass=float(0).toVar()
    const correction=storage(shift,'vec4').toReadOnly()
    const slope=vec3(0).toVar(),entrained=float(0).toVar(),compression=float(0).toVar()
    stencil(p,(j,t,d)=>{
      const q=grid.element(j).toVar(),weight=t.mul(q.w.greaterThan(.001).select(1,0)).toVar()
      pic.addAssign(vec4(q.xyz,1).mul(weight))
      change.addAssign(vec4(correction.element(j).xyz,q.xyz.dot(q.xyz)).mul(weight))
      self.addAssign(t.mul(t))
      rho.addAssign(q.w.max(0).mul(t))
      const grad=d().toVar()
      if(ellipsoids)slope.addAssign(grad.mul(q.w.lessThan(0).select(1,q.w.min(1))))
      compression.addAssign(grad.dot(vel.element(i).xyz.sub(q.xyz)).mul(q.w.greaterThan(.04).select(1,0)))
      entrained.addAssign(correction.element(j).w.mul(t))
      mass.addAssign(q.w.lessThan(.22).select(0,t))
    })
    if(ellipsoids){
      const fit=(shape(slope,rho) as Node<'mat4'>).toVar()
      storage(ellipsoids.radii,'vec4').element(i).assign(column(fit,uint(0)))
      storage(ellipsoids.rotations,'vec4').element(i).assign(column(fit,uint(1)))
    }
    const {index,local}=subcell(p)
    const nearby=storage(buckets,'uint').toReadOnly()
    const offset=separate(local,nearby.element(index),nearby.element(index.add(uint(1))))
    const next=(advect(p,vel.element(i).xyz,pic,change,rho,mass,offset,ball,move,air.element(i),entrained,compression) as Node<'mat4'>).toVar()
    const a=column(next,uint(0)) as Node<'vec4'>,b=column(next,uint(1)) as Node<'vec4'>
    // Remove the parcel's own scatter before classifying isolated
    // droplets. Its contribution varies eightfold across a grid cell.
    const nearbyMass=rho.sub(self.div(rest)).max(0)
    const support=nearbyMass.div(nearbyMass.add(.065)).mul(.64).add(nearbyMass.mul(.36))
    // Mark only fully surrounded particles for front-face culling.
    // The initial lattice has no such classification until the first step.
    const wall=vec3(...half).sub(a.xyz.abs())
    const inner=wall.x.min(wall.y).min(wall.z).greaterThan(1.6*spacing).and(rho.greaterThan(.924))
    pos.element(i).assign(vec4(a.xyz.add(origin),inner.select(2,support.mul(.596).add(.404).min(1))))
    vel.element(i).assign(b)
    air.element(i).assign(b.w)
  })().compute(count).setName('Gather and advect')
  const passes=[reset,scatter,normalize,divergence,...Array(6).fill(relax).flat(),project,gather]
  let pending=0,ticks=0,current=ballAt(0,spacing,half),target:Impactor|undefined
  let disposed=false,owner:WebGPURenderer|undefined
  function check(){if(disposed)throw Error('Particle field disposed')}
  return {positions,velocities,aeration,count,spacing,ellipsoids,gpuBody:undefined,
    // The grid already reconstructed the axes in the final step.
    updateEllipsoids(){check()},
    impact(){return {x:current.x+center[0],y:current.y+center[1],z:current.z+center[2],radius:impactor?current.radius:0}},
    setImpactor(x:number,y:number,z:number){
      check()
      if(![x,y,z].every(Number.isFinite))throw RangeError('Invalid collider target')
      const local=(v:number,j:number)=>{
        const edge=half[j]-strikerRadius-spacing
        return Math.max(-edge,Math.min(edge,v-center[j]))
      }
      target={x:local(x,0),y:local(y,1),z:local(z,2),radius:strikerRadius}
    },
    releaseImpactor(){check();target=undefined},
    get time(){return ticks*stepSeconds},
    setGravity(x:number,y:number,z:number){
      check()
      if(!(Math.hypot(x,y,z)<=100))throw RangeError('Invalid tank gravity')
      gravity.value.set(x,y,z)
    },
    step(renderer:WebGPURenderer,dt:number){
      check()
      if(!Number.isFinite(dt)||dt<0||dt>1)throw RangeError('Invalid tank interval')
      if(!renderer.hasInitialized())throw Error('Initialize the renderer before stepping the particle field')
      if(owner&&owner!==renderer)throw Error('Particle field belongs to another renderer')
      owner=renderer
      pending+=dt
      while(pending+1e-12>=stepSeconds){
        clock.value=ticks*stepSeconds
        phase.value.set(ticks*.819172%1,ticks*.671043%1,ticks*.5497%1)
        if(impactor){
          const next=advanceBall(current,target??ballAt((ticks+1)*stepSeconds,spacing,half))
          move.value.set(next.x-current.x,next.y-current.y,next.z-current.z).multiplyScalar(1/stepSeconds)
          ball.value.set(next.x,next.y,next.z,next.radius)
          current=next
        }
        renderer.compute(passes)
        pending=Math.max(0,pending-stepSeconds)
        ticks++
      }
    },
    dispose(){
      if(disposed)return
      disposed=true
      ellipsoids?.radii.dispose()
      ellipsoids?.rotations.dispose()
      for(const pass of new Set(passes))pass.dispose()
      for(const buf of [positions,velocities,aeration,bins,buckets,flow,rhs,pressureGrid,shift,bubbles])buf.dispose()
    },
  }
}
