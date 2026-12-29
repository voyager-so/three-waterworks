import {StorageBufferAttribute,type Node,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,float,smoothstep,instanceIndex,storage,uint,uniform,vec2,wgslFn} from 'three/tsl'
import {plinths} from './town-layout'
import {FLOOD_GRID} from './flood-field'

// The solver's dry post cells are taller than the free surface. Clipping
// triangles against that bed leaves a conical air gap around the shaft.
// Continue the surrounding wet stage *inside* the iron and across the narrow wake for rendering only.
// The solid mesh and normal transmission test then cut the actual waterline.
const contact=wgslFn(`fn postLevel(a:vec4f,b:vec4f,c:vec4f,d:vec4f,street:f32,old:vec4f,weight:f32)->vec4f{
  let h=vec4f(a.x,b.x,c.x,d.x);
  let wet=smoothstep(vec4f(.018),vec4f(.08),h);
  let n=max(1.,dot(wet,vec4f(1.)));
  let level=h+vec4f(a.w,b.w,c.w,d.w);
  let top=dot(level,wet)/n;
  let sides=max(a.w+a.x,b.w+b.x);
  let fill=mix(top,max(top,sides),.41*wet.x*wet.y);
  let depth=max(0.,fill-street);
  let velocity=(a.yz*wet.x+b.yz*wet.y+c.yz*wet.z+d.yz*wet.w)/max(.1,dot(h,wet));
  return mix(old,vec4f(depth,depth*velocity*.35,street),weight);
}`)

// Replace the broad head over a foundation with a travelling upstream
// lip. The incoming trains move the foot of the jump. The steep upstream
// face releases as the head drops, leaving a longer downstream shoulder.
// Only the render field changes. Preserve the column velocity throughout.
const surge=wgslFn(`fn surgeRoll(c:vec4f,p:vec2f,t:f32,foundation:vec2f)->vec4f{
  let head=c.w+c.x+.04*p.y;
  let excess=max(0.,head-.52);
  let wet=smoothstep(.04,.37,c.x)*smoothstep(-18.9,-14.,p.y);
  let a=sin(2.65*p.y-8.63*t+1.53*sin(p.x*2.23+.83*t+.48*p.y));
  let b=sin(4.61*p.y+2.73*p.x-11.83*t+1.12*sin(3.36*p.x-1.3*t));
  let loss=min(.44*c.x,min(.76,excess)*(.36+.15*a+.093*b));
  let station=p.y-foundation.y;
  let phase=4.94*t+3.12*station+.41*sin(4.7*p.x-2.8*t)+.79*sin(2.34*p.x+1.78*t)+.57*sin(2.23*t+station);
  let load=smoothstep(-.86,.79,sin(phase)+.28*b);
  let crest=foundation.y+.43+.24*sin(phase+1.17)+.117*sin(3.9*p.x+2.71*t);
  let face=crest*select(2.37,4.37,crest<0.);
  let lip=exp(-face*face)*(.06+.26*load);
  let spill=foundation.x*smoothstep(.46,2.7,length(c.yz)/max(.035,c.x));
  let cut=min(.69*c.x,.075+.39*excess);
  let depth=c.x-wet*min(.65*c.x,loss+spill*(cut-lip+.039*b));
  return vec4f(depth,c.yz*(depth/max(.001,c.x)),c.w);
}`)

export function floodWater(input:StorageBufferAttribute){
  const {width,height,dx}=FLOOD_GRID
  const state=new StorageBufferAttribute(width*height,4)
  const time=uniform(0)
  const cells=storage(input,'vec4').toReadOnly(),out=storage(state,'vec4')
  const extend=Fn(()=>{
    const i=instanceIndex
    const cell=cells.element(i)
    const p=vec2(i.mod(uint(width)),i.div(uint(width))).add(.5).sub(vec2(width,height).mul(.5)).mul(dx)
    const street=p.y.mul(-.04)
    let weight:Node<'float'>=float(0)
    let anchor:Node<'uint'>=i
    const obstacle=vec2(0).toVar()
    for(const {x,z,h,w,d} of plinths){
      // Match the oblique stone courses used by the hydraulic bed.
      const u=p.x.sub(x)
      const v=p.y.sub(z).add(u.mul(.31*Math.sin(z)))
      const radius=vec2(u.div(w+.35),v.add(.19).div(1.28*d+.42)).length()
      const reach=smoothstep(.21,1,radius).oneMinus()
      If(reach.greaterThan(obstacle.x),()=>{obstacle.assign(vec2(reach,v))})
      if(h<=1||Math.abs(x)<=2.6)continue
      const span=p.sub(vec2(x,z+.19)).div(vec2(.77,1.14)).length()
      const k=Math.floor(z/dx+height/2)*width+Math.floor(x/dx+width/2)
      const influence=smoothstep(.52,1,span).oneMinus()
      anchor=influence.greaterThan(weight).select(uint(k),anchor)
      weight=weight.max(influence)
    }
    const column=cell.toVar()
    If(weight.greaterThan(0),()=>{
      const center=anchor.toVar()
      const tap=(offset:number)=>cells.element(offset<0?center.sub(uint(-offset)):center.add(uint(offset)))
      column.assign(contact(tap(-3),tap(3),tap(-3*width),tap(3*width),street,cell,weight) as Node<'vec4'>)
    })
    out.element(i).assign(surge(column,p,time,obstacle))
  })().compute(width*height).setName('Market post waterline')
  return {state,update(renderer:WebGPURenderer,t=0){time.value=t;renderer.compute(extend)},
    dispose(){extend.dispose();state.dispose()}}
}
