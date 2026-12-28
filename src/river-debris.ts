import {StorageBufferAttribute,Vector3,Vector4,type Node,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,Loop,atomicMax,uint,instanceIndex,storage,uniform,vec2,wgslFn} from 'three/tsl'
import {wakeSource,wakePatch} from './river-debris-wake.js'
import {aperture,RIVER_DEFAULTS,type RiverOptions} from './river-solver.js'

export interface RiverProp {x:number;z:number;yaw:number;radius:number;draft:number}
export type DebrisOptions=Partial<Pick<RiverOptions,'width'|'height'|'dx'|'sluice'|'outletClosed'>>&{
  props:readonly RiverProp[]
  /** Optional borrowed RiverField.foam. Deposit whitewater from slip. */
  wakeFoam?:StorageBufferAttribute
}

const index=wgslFn(`fn driftIndex(p:vec2f,g:vec4f)->u32{
  let a=vec2u(clamp(floor(p/g.z+.5*g.xy),vec2f(0.),g.xy-1.));
  return a.x+a.y*u32(g.x);
}`)

// Resolve soft overlaps against one immutable pose snapshot. Small floating
// pieces yield more easily than heavy ones. A grounded prop cannot slide.
const push=wgslFn(`fn driftPush(i:u32,j:u32,a:vec4f,b:vec4f,r:f32,s:f32)->vec2f{
  let delta=a.xz-b.xz;
  let d2=dot(delta,delta);
  if(i==j||d2>=(r+s)*(r+s)||b.y< -9999.){return vec2f(0.);}
  let d=sqrt(d2);
  let n=select(vec2f(select(-1.,1.,i<j),0.),delta/max(d,1e-5),d>1e-5);
  return n*((r+s-d)*s/(r+s));
}`)

const velocity=wgslFn(`fn driftCurrent(c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f,
    old:vec4f,body:vec2f,separation:vec2f,g:vec4f)->vec4f{
  let wet=smoothstep(.69*body.y,1.21*body.y,c.x);
  if(wet<=0.){return vec4f(0.);}
  let u=c.yz/max(c.x,.001);
  let curl=(n.y/max(n.x,.02)-s.y/max(s.x,.02)-e.z/max(e.x,.02)+w.z/max(w.x,.02))/(4.*g.z);
  let drag=1.-exp(-1./(60.*(.063+.22*body.x)));
  let velocity=(mix(old.xy,u,drag)+separation*2.1)*wet;
  let spin=mix(old.z,clamp(curl,-3.,3.),drag)*wet;
  // Less than a cell per tick so a sweep cannot skip a thin wall.
  return vec4f(velocity*min(1.,g.z*48./max(.001,length(velocity))),spin,wet);
}`)

const bound=wgslFn(`fn driftBounds(p:vec2f,old:vec2f,r:f32,g:vec4f,gate:vec3f)->vec2f{
  let edge=.5*g.xy*g.z;
  let limit=edge-r;
  var q=clamp(p,-limit,vec2f(limit.x,select(edge.y+2.*r,limit.y,g.w>0.)));
  if(gate.x>0.){
    let z=(gate.x-.5*g.y)*g.z;
    let crosses=select((q.y>z-r),(q.y<z+r),(old.y>=z));
    if(crosses && (q.x-r<gate.y||q.x+r>gate.z)){
      q.y=z+select(-r,r,old.y>=z);
    }
  }
  return q;
}`)

const obstacle=wgslFn(`fn driftCell(p:vec2f,k:u32,g:vec4f,span:u32)->vec2f{
  let d=vec2f(f32(k%span),f32(k/span))-f32(span/2u);
  return (floor(p/g.z+.5*g.xy)+d+.5-.5*g.xy)*g.z;
}`)

// A circle swept against each raised bed cell in its neighbourhood.
// Use the old contact direction if a small prop enters a cell in a tick.
const slide=wgslFn(`fn driftSlide(q:vec2f,old:vec2f,r:f32,floorY:f32,cell:vec2f,h:f32,dx:f32)->vec2f{
  if(h<=floorY+.06*(dx+length(cell-old))){return q;}
  let lo=cell-.5*dx;
  let hi=cell+.5*dx;
  let delta=q-clamp(q,lo,hi);
  let d=length(delta);
  if(d>=r){return q;}
  if(d>.00001){return q+delta*((r-d)/d);}
  let nearest=clamp(old,lo,hi);
  let normal=old-nearest;
  return nearest+normal*(r/max(.00001,length(normal)));
}`)

const resolve=wgslFn(`fn driftPose(p:vec4f,q:vec2f,v:vec4f,body:vec2f,c:vec4f,g:vec4f)->vec4f{
  let exitY=select(max(c.w,c.w+c.x-body.y),-10000.,p.y< -9999.||q.y>=.5*g.y*g.z+body.x);
  let angle=p.w+v.z/60.;
  return vec4f(q.x,exitY,q.y,angle);
}`)

const response=wgslFn(`fn driftResponse(p:vec4f,q:vec4f,v:vec4f)->vec4f{
  if(q.y< -9999.){return vec4f(0.);}
  let actual=(q.xz-p.xz)*60.;
  // Bound any correction from a closing gate. A moving leaf must not
  // launch the prop back into the street at an unphysical speed.
  let bounded=actual*min(1.,length(v.xy)/max(.00001,length(actual)));
  return vec4f(bounded,v.zw);
}`)

/** One-way surface transport for small groups of circular props.
 * Borrow the river state and supply the same grid and optional gate.
 * Pose is (x,bottomY,z,yaw), motion is (vx,vz,spin,wetFraction).
 * Angles are radians about +Y. An open outlet retires at y=-10000. */
export function createRiverDebris(state:StorageBufferAttribute,{props,...options}:DebrisOptions){
  const {width,height,dx,sluice,outletClosed}={...RIVER_DEFAULTS,...options}
  const {wakeFoam}=options
  if(wakeFoam!==undefined&&(!wakeFoam||wakeFoam===state||wakeFoam.array.buffer===state.array.buffer||
      wakeFoam.count!==state.count||wakeFoam.itemSize!==4||!(wakeFoam.array instanceof Float32Array)))
    throw RangeError('Expected separate river foam matching the state')
  const count=props.length
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||
      width*height!==state.count||state.itemSize!==4||!(state.array instanceof Float32Array)||
      !(Math.fround(dx)>0)||!Number.isFinite(Math.fround(dx*Math.max(width,height)))||!count||count>512)
    throw RangeError('Invalid debris layout or count')
  if(sluice!==undefined)aperture(width,height,dx,sluice)
  const initial=new Float32Array(4*count),speed=new Float32Array(4*count),hulls=new Float32Array(2*count)
  let largest=0
  for(let i=0;i<count;i++){
    const {x,z,yaw,radius:r,draft}=props[i]
    if(![x,z,yaw,r,draft].every(v=>Number.isFinite(Math.fround(v)))||r<1e-5||draft<1e-5||r>8*dx||
        Math.abs(x)+r>width*dx*.5||Math.abs(z)+r>height*dx*.5)
      throw RangeError('Invalid debris prop '+i)
    const pos=4*(Math.floor(z/dx+height*.5)*width+Math.floor(x/dx+width*.5))
    const h=state.array[pos],bed=state.array[pos+3]
    const wet=Math.min(1,Math.max(0,(h/draft-.69)/.52))
    initial.set([x,bed+Math.max(0,h-draft),z,yaw],4*i)
    speed[4*i+3]=wet*wet*(3-2*wet)
    hulls.set([r,draft],2*i)
    largest=Math.max(largest,r)
  }
  const poses=new StorageBufferAttribute(initial,4),motion=new StorageBufferAttribute(speed,4)
  const hull=new StorageBufferAttribute(hulls,2)
  const bodies=storage(hull,'vec2').toReadOnly(),water=storage(state,'vec4').toReadOnly()
  const positions=storage(poses,'vec4'),rates=storage(motion,'vec4')
  const grid=uniform(new Vector4(width,height,dx,Number(outletClosed)))
  const gate=uniform(new Vector3(sluice?.row??0,sluice?.left??0,sluice?.right??0))
  const i=instanceIndex
  const sample=(p:Node<'vec2'>)=>water.element(index(p,grid) as Node<'uint'>)
  const accelerate=Fn(()=>{
    const p=positions.element(i).toVar(),body=bodies.element(i).toVar()
    const separation=vec2(0).toVar()
    Loop({type:'uint',start:0,end:count},({i:j})=>{
      separation.addAssign(push(i,j,p,positions.element(j),body.x,bodies.element(j).x) as Node<'vec2'>)
    })
    const u=vec2(grid.z,0),v=vec2(0,grid.z)
    rates.element(i).assign(velocity(sample(p.xz),sample(p.xz.sub(u)),sample(p.xz.add(u)),
      sample(p.xz.sub(v)),sample(p.xz.add(v)),rates.element(i),body,separation,grid))
  })().compute(count).setName('River prop drag and shear')
  const span=2*Math.ceil(largest/dx+1)+1
  // A storage buffer has no fixed GPU element type. Rebind the four
  // float lanes as atomic words only in this pass, after river transport.
  const foam=wakeFoam?storage(wakeFoam,'uint').toAtomic():null
  const advance=Fn(()=>{
    const p=positions.element(i).toVar(),body=bodies.element(i).toVar(),v=rates.element(i).toVar()
    const q=(bound(p.xz.add(v.xy.div(60)),p.xz,body.x,grid,gate) as Node<'vec2'>).toVar()
    const level=sample(p.xz).toVar()
    const base=level.w.add(level.x.sub(body.y).max(0)).toVar()
    Loop({type:'uint',start:0,end:span*span},({i:k})=>{
      const cell=(obstacle(p.xz,k,grid,span) as Node<'vec2'>).toVar()
      q.assign(slide(q,p.xz,body.x,base,cell,sample(cell).w,grid.z) as Node<'vec2'>)
    })
    q.assign(bound(q,p.xz,body.x,grid,gate) as Node<'vec2'>)
    const waterHere=sample(q).toVar()
    const next=(resolve(p,q,v,body,waterHere,grid) as Node<'vec4'>).toVar()
    const actual=(response(p,next,v) as Node<'vec4'>).toVar()
    positions.element(i).assign(next)
    rates.element(i).assign(actual)
    if(foam){
      const slip=(wakeSource(next,actual,body.x,waterHere,grid) as Node<'vec4'>).toVar()
      If(slip.w.greaterThan(.01),()=>{
        Loop({type:'uint',start:0,end:span*span},({i:k})=>{
          const cell=(obstacle(q,k,grid,span) as Node<'vec2'>).toVar()
          const id=(index(cell,grid) as Node<'uint'>).toVar()
          const value=(wakePatch(q,slip,cell,water.element(id).x,grid,gate) as Node<'uvec2'>).toVar()
          If(value.x.greaterThan(uint(0)),()=>{
            const offset=id.mul(uint(4))
            atomicMax(foam.element(offset),value.x)
            atomicMax(foam.element(offset.add(uint(3))),value.y)
          })
        })
      })
    }
  })().compute(count).setName('River prop wall contact')
  const passes=[accelerate,advance]
  let owner:WebGPURenderer|undefined,disposed=false,pending=0,ticks=0
  return {
    poses,motion,
    get time(){return ticks/60},
    setSluice(left:number,right:number){
      if(disposed)throw Error('Debris disposed')
      if(!sluice)throw Error('No sluice configured')
      aperture(width,height,dx,{row:gate.value.x,left,right})
      gate.value.set(gate.value.x,left,right)
    },
    step(renderer:WebGPURenderer,dt:number){
      if(disposed)throw Error('Debris disposed')
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid debris interval')
      if(!renderer.hasInitialized())throw Error('Initialize renderer before moving debris')
      if(owner&&owner!==renderer)throw Error('Debris belongs to another renderer')
      owner=renderer
      pending+=Math.min(.05,dt)
      while(pending+1e-10>=1/60){
        renderer.compute(passes)
        pending-=1/60
        ticks++
      }
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const resource of [...passes,poses,motion,hull])resource.dispose()
    },
  }
}
