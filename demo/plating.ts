import {HalfFloatType,LinearFilter,StorageBufferAttribute,StorageTexture,Vector4,
  type Node,type Object3D,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,float,instanceIndex,mix,positionGeometry,reference,storage,texture,textureStore,uint,uniform,
  uniformArray,uvec2,vec2,vec4,wgslFn} from 'three/tsl'
import type {HullContactShape} from '../src'
import {grain} from './vessel-paint'

// One sample on each side of each rib, in hull coordinates. The maximum
// reached on the plating survives changes of pitch and roll. Water runs
// down the smooth paint much faster than the damp edge disappears.
const retain=wgslFn(`fn plateDrain(old:vec4f,dt:f32,h:f32,at:vec3f,rib:vec4f,up:f32)->vec4f{
  let y=clamp((h-at.y)/max(.4,up),rib.z-.6,rib.w);
  let closing=clamp((y-old.x)/max(.001,dt),-4.,4.);
  let wet=max(y,old.y-.175*dt);
  let sheet=max(y,old.z-dt*(.52+.46*max(0.,old.z-y)));
  let velocity=mix(old.w,closing,1.-exp(-12.*dt));
  return select(vec4f(y,y,y,0.),vec4f(y,wet,sheet,velocity),dt>0.);
}`)

const coating=wgslFn(`fn plateCoat(c:vec3f,q:vec3f,mark:vec4f,t:f32,id:f32,scale:f32)->vec3f{
  let coord=vec2f(q.z+.061*q.x,q.y)/scale;
  let blur=smoothstep(.004,.026,length(fwidth(coord)));
  if(id<0.||q.y>mark.y+.08*scale){return c;}
  let mottle=chalk(coord*vec2f(6.,2.));
  let s=coord.x+.032*mottle+.013*sin(coord.y*7.+mottle*4.);
  let thread=chalk(vec2f(s*39.,coord.y*4.9));
  let streams=smoothstep(.48,.88,thread+.6*(mottle-.5));
  let falling=chalk(vec2f(s*103.,coord.y*16.+t*10.));
  let bead=mix(smoothstep(.51,.91,falling),.35,blur);
  let edge=.14*(streams-.5)+.054*(bead-.5)+.18*(mottle-.5);
  let damp=1.-smoothstep(-.083,.021,(q.y-mark.y)/scale-edge);
  let sheet=1.-smoothstep(-.067,.043,(q.y-mark.z)/scale-edge*2.1);
  let film=sheet*(.16+.84*streams)*damp*smoothstep(-.18,.35,coord.y+.18*mottle+.16);
  let sky=vec3f(.25,.29,.31);
  return c*(1.-.23*damp-.24*film)+sky*film*(.054+.19*bead);
}`,[grain])

// Sample the incoming wave at each posed shoulder before adding any
// pressure. In particular, the boat cannot surf on its own wake source.
export function bowLoad(boat:Object3D,height:(x:number,z:number)=>number,x:number,z:number,y:number,width:number){
  boat.updateWorldMatrix(true,false)
  const m=boat.matrixWorld.elements
  function load(u:number){
    const h=height(m[12]+m[0]*u+m[4]*y+m[8]*z,m[14]+m[2]*u+m[6]*y+m[10]*z)
    const depth=h-(m[13]+m[1]*u+m[5]*y+m[9]*z)
    const f=Math.max(0,Math.min(1,.5+depth/width))
    return f*f*(3-2*f)
  }
  return [load(x),load(-x)] as const
}

const count=20
// A 20 Hz ring spans the longest mist flight (1.62 s), with a final
// live row for the time between grid crossings. Max step is 50 ms.
const rate=20,rows=35
type Level=(p:Node<'vec2'>,time:Node<'float'>)=>Node<'float'>

// Align the same visible ribs across a small fleet. A dry forefoot
// retains its clearance even when the keel is high above the surface.
export function plating(boats:Object3D[],lines:number[][],shape:HullContactShape,level:Level,trail=false){
  if(shape.kind!=='hull')throw Error('Expected hull sections')
  const n=boats.length*2
  const matrices=uniformArray<'mat4'>(boats.map(b=>b.matrixWorld),'mat4')
  const start=lines[0][0],length=lines.at(-1)![0]-start
  const ribs=Array.from({length:count},(_,i)=>{
    const z=start+i*length/(count-1)
    const k=Math.max(1,lines.findIndex(row=>row[0]>=z-1e-6))
    const a=lines[k-1],b=lines[k]
    const value=(j:number)=>a[j]+(b[j]-a[j])*(z-a[0])/(b[0]-a[0])
    return new Vector4(z,value(1),value(3),value(2))
  })
  const sections=uniformArray<'vec4'>(ribs,'vec4')
  const breadth=uniformArray<'vec4'>(ribs.map(r=>{
    const w=(u:number)=>shape.breadth(r.z+(r.w-r.z)*u,r.x)
    return new Vector4(w(.03),w(.28),w(.53),w(.78))
  }),'vec4')
  const tick=uniform(0),fraction=uniform(0),crossing=uniform(-1),span=uniform(0)
  const time=uniform(0),dt=uniform(0)
  const records=new StorageBufferAttribute(n*count,4)
  const history=storage(records,'vec4')
  const height=n*(trail?1+rows:1)
  const map=new StorageTexture(count,height)
  map.type=HalfFloatType
  map.minFilter=map.magFilter=LinearFilter
  const pass=Fn(()=>{
    const i=instanceIndex,j=i.mod(uint(count)),side=i.div(uint(count))
    const hull=matrices.element(side.div(uint(2)))
    const rib=sections.element(j)
    const sign=side.mod(uint(2)).equal(uint(0)).select(-1,1)
    const old=history.element(i)
    const initial=dt.equal(0).select(0,old.x)
    const w=breadth.element(j)
    const f=initial.sub(rib.z).div(rib.w.sub(rib.z)).sub(.03).mul(4)
    const beam=mix(mix(w.x,w.y,f.saturate()),mix(w.z,w.w,f.sub(2).saturate()),f.sub(1).saturate())
    const x=beam.mul(sign)
    const at=hull.mul(vec4(x,0,rib.x,1)).xyz
    const up=hull.mul(vec4(0,1,0,0)).xyz
    const sample=level(at.xz.add(up.xz.mul(initial)),time)
    const next=(retain(old,dt,sample,at,rib,up.y) as Node<'vec4'>).toVar()
    if(trail)If(crossing.greaterThanEqual(0),()=>{
      const row=uint(tick.add(1)).mul(uint(n)).add(side)
      textureStore(map,uvec2(j,row),mix(old,next,crossing)).toWriteOnly()
    })
    old.assign(next)
    textureStore(map,uvec2(j,side),next).toWriteOnly()
  })().compute(records.count).setName('Hull immersion and drainage')
  function sample(z:Node<'float'>,side:Node<'float'>,id:Node<'float'>,age?:Node<'float'>){
    const u=z.sub(start).div(length).mul(count-1).add(.5).div(count)
    const v=id.mul(2).add(side.greaterThan(0).select(1.5,.5))
    const at=(row:Node<'float'>)=>texture(map,vec2(u,v.add(row.mul(n)).div(height))).level(float(0))
    if(!trail||!age)return at(float(0))
    // Read the water at birth. The wave now passing the launch XZ
    // should have no influence on a drop already in flight.
    const offset=age.min(span).mul(rate).sub(fraction)
    const first=offset.floor()
    const slot=(j:Node<'float'>)=>tick.sub(j).add(rows).mod(rows).add(1)
    const a=offset.lessThan(0).select(float(0),slot(first))
    const f=offset.lessThan(0).select(age.mul(rate).div(fraction.max(.0001)),offset.fract())
    return mix(at(a),at(slot(first.add(1))),f.saturate())
  }
  const id=reference('userData.hullContact','float',null) as Node<'float'>
  const q=positionGeometry
  const mark=sample(q.z,q.x,id)
  let last:number|undefined,begin=0
  return {
    sample,
    level:id.lessThan(0).select(q.y,q.y.sub(mark.x)),
    paint(c:Node<'vec3'>){
      return coating(c,q,mark,time,id,length/13.72) as Node<'vec3'>
    },
    step(renderer:WebGPURenderer,t:number){
      if(t===last)return
      time.value=t
      dt.value=last===undefined||t-last>.1?0:Math.max(0,t-last)
      if(trail){
        if(!dt.value)begin=t
        span.value=t-begin
        const k=Math.floor(t*rate+1e-6)
        tick.value=k%rows
        fraction.value=Math.max(0,t*rate-k)
        const crossed=last===undefined||k>Math.floor(last*rate+1e-6)
        crossing.value=!dt.value?1:crossed?Math.min(1,1-fraction.value/(rate*dt.value)):-1
      }
      for(const boat of boats)boat.updateWorldMatrix(true,false)
      renderer.compute(pass)
      last=t
    },
    dispose(){pass.dispose();map.dispose();records.dispose()},
  }
}
