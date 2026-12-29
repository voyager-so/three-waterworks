import {DoubleSide,HalfFloatType,InstancedBufferAttribute,InstancedBufferGeometry,LinearFilter,
  Mesh,MeshBasicNodeMaterial,PlaneGeometry,StorageBufferAttribute,StorageTexture,
  type BufferGeometry,type Node,type Scene,type WebGPURenderer} from 'three/webgpu'
import {Fn,attribute,float,instanceIndex,positionWorld,storage,texture,textureStore,uint,uniform,
  uvec2,uv,varying,vec2,vec3,vec4,wgsl,wgslFn} from 'three/tsl'
import type {createBluewater,InteractionField} from '../src'
import {createLocalSampler} from '../src/spectral/local'
import {frothTexture} from '../src/spectral/froth'
import {rockSlices} from './rock-slices'

const n=512,dx=.25,x0=-16,z0=-64
const slice=wgsl(`fn ledgeGap(d:vec4f,h:f32)->f32{
  let at=clamp(h/.75+1.5,0.,3.);
  let i=min(2,i32(at));
  return mix(d[i],d[i+1],at-f32(i));
}`)

// Measure the rise at a fixed point, not on a moving FFT parcel. A short
// head builds up against the exposed face. On retreat the fast sheet
// drains before the stain. Entrained air can escape the contact entirely.
const wash=wgslFn(`fn ledgeWash(h:f32,dt:f32,d:vec4f,e:vec4f,n:vec4f,
    old:vec4f,mass:f32,west:f32,east:f32,south:f32,north:f32)->vec4f{
  let gap=ledgeGap(d,h);
  let gradient=vec2f(ledgeGap(e,h),ledgeGap(n,h))-gap;
  let normal=gradient/max(.035,length(gradient));
  let wind=vec2f(.2385,.9711);
  let facing=max(0.,-dot(normal,wind));
  let v=select(0.,clamp((h-old.x)/max(.001,dt),-3.,3.),dt>0.);
  let incident=smoothstep(.18,1.65,v)*(.17+.83*facing);
  let reach=exp(-2.2*gap*gap);
  let lift=max(reach*.54*incident,old.y-.98*dt);
  let level=h+lift;
  let film=select(level,max(level,old.z-.34*dt),dt>0.);
  let stain=select(level,max(level,old.w-.083*dt),dt>0.);
  let outflow=smoothstep(.03,.36,film-level)*smoothstep(.12,1.2,-v);
  let birth=exp(-1.97*gap*gap)*(4.3*incident+1.65*outflow);
  let drift=.48*wind+normal*(.57+1.05*outflow)*reach;
  let flux=abs(drift)*dt*4.;
  let upstream=select(vec2f(east,north),vec2f(west,south),drift>vec2f(0.));
  let carried=mass+dot(flux,upstream-mass);
  let air=min(1.,carried*exp(-.74*dt)+birth*dt);
  return vec4f(stain,film,lift,air);
}`,[slice])

const froth=wgslFn(`fn ledgeFroth(sea:vec3f,p:vec3f,mass:f32,t:f32,foam:f32,
    tile:texture_2d<f32>,smp:sampler)->vec3f{
  let uv=(p.xz-vec2f(.114,.466)*t)*.29;
  let u=dpdx(uv);
  let v=dpdy(uv);
  if(mass<.005){return sea;}
  let cells=textureSampleGrad(tile,smp,uv,u,v);
  let fine=textureSampleGrad(tile,smp,uv*3.3+cells.xy*.072,u*3.3,v*3.3);
  let air=sqrt(mass)*(.10+cells.y+.78*fine.x-.53*fine.z+.27*fine.w);
  let haze=mix(sea,vec3f(.057,.208,.227),smoothstep(.02,.79,mass)*.63);
  let white=vec3f(.45,.58,.64)*(.41+.49*cells.x+.61*fine.y);
  return mix(sea,mix(haze,white,smoothstep(.24,.96,air)),saturate(foam));
}`)

// Short sheets peel away only at drops in the scanned ledge. A vertex
// farther down the arc was released earlier, when the film was fuller.
const spill=wgslFn(`fn ledgeSpill(q:vec2f,rim:vec4f,normal:vec2f,h:vec4f,t:f32)->vec4f{
  let age=(1.-q.y)*.47;
  let seed=fract(rim.w*.618);
  let depth=rim.y-h.x-h.y;
  let feed=smoothstep(.0,.17,h.z+.34*age-rim.y);
  let stream=feed*smoothstep(.04,.35,depth)*smoothstep(.01,.23,h.w-rim.y);
  let along=(.37+.43*seed)*age+.014*sin(8.*t+rim.x*11.-age*17.);
  let across=(q.x-.5)*(.12+.19*seed)*(1.-age);
  let xz=rim.xz+along*normal+across*vec2f(-normal.y,normal.x);
  let y=rim.y+.016-age*(.13+4.905*age);
  return vec4f(xz.x,y,xz.y,stream);
}`)
const strands=wgslFn(`fn ledgeThreads(q:vec2f,p:vec3f,t:f32,amount:f32)->vec4f{
  let u=q.x;
  let f=sin(32.*p.y+39.*t+p.x*52.);
  let thread=sin(27.*u+f+7.*sin(p.z*13.+p.x*8.));
  let air=.61+.26*thread+.13*f;
  let opacity=smoothstep(.0,.32,min(u,1.-u))*smoothstep(.02,.39,q.y)*amount;
  return vec4f(vec3f(.37,.5,.53)*air,opacity*air*.73);
}`)

function runoff(top:Float32Array,record:StorageBufferAttribute,t:Node<'float'>){
  const rims=[],normals=[]
  const edges=[1,-1,n,-n]
  for(let i=n;i<top.length-n;i++){
    const y=top[i]
    if(y<-.61||y>1.48)continue
    let step=1
    for(const k of edges)if(top[i+k]<top[i+step])step=k
    if(top[i+step]>y-.54||Math.abs(top[i-step]-y)>.23)continue
    rims.push(i%n*dx+x0,y,Math.floor(i/n)*dx+z0,i)
    normals.push(step%n,Math.trunc(step/n))
  }
  const g=new InstancedBufferGeometry(),plane=new PlaneGeometry(1,1,2,6)
  g.setAttribute('position',plane.attributes.position)
  g.setAttribute('uv',plane.attributes.uv)
  g.setIndex(plane.index)
  g.setAttribute('ledge',new InstancedBufferAttribute(new Float32Array(rims),4))
  g.setAttribute('outward',new InstancedBufferAttribute(new Float32Array(normals),2))
  g.instanceCount=rims.length/4
  const rim=attribute('ledge','vec4')
  const state=storage(record,'vec4').toReadOnly().element(uint(rim.w))
  const at=spill(uv(),rim,attribute('outward','vec2'),state,t) as Node<'vec4'>
  const skin=strands(uv(),positionWorld,t,varying(at.w)) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,side:DoubleSide,depthWrite:false})
  material.forceSinglePass=true
  material.positionNode=at.xyz
  material.colorNode=skin.xyz
  material.opacityNode=skin.w
  const mesh=new Mesh(g,material)
  mesh.frustumCulled=false
  mesh.name='Ledge runoff'
  return {mesh,dispose(){mesh.removeFromParent();g.dispose();material.dispose();plane.dispose()}}
}

export function rockWash(scene:Scene,sea:ReturnType<typeof createBluewater>,pool:InteractionField,t:Node<'float'>){
  const map=new StorageTexture(n,n)
  map.type=HalfFloatType
  map.minFilter=map.magFilter=LinearFilter
  const sample=(p:Node<'vec2'>)=>texture(map,p.sub(vec2(x0,z0)).div(dx).add(.5).div(n)).level(float(0))
  const material=sea.mesh.material
  const surface=material.positionNode as Node<'vec3'>
  const water=sample(surface.xz)
  material.positionNode=surface.add(vec3(0,water.z,0))
  const tile=texture(frothTexture())
  material.colorNode=froth({sea:material.colorNode!,p:positionWorld,mass:varying(water.w),t,foam:sea.foam,tile,smp:tile}) as Node<'vec3'>

  function bake(parts:BufferGeometry[]){
    const {distances,top}=rockSlices(parts,n,dx,x0,z0)
    // Update only the skerries and the 2.5 m apron around their lowest cut.
    const active=[]
    for(let i=n;i<n*(n-1);i++)if(distances[i*4]<2.5)active.push(i)
    const index=new StorageBufferAttribute(new Uint32Array(active),1)
    const rock=new StorageBufferAttribute(distances,4)
    const previous=new StorageBufferAttribute(n*n,4)
    const falls=runoff(top,previous,t)
    scene.add(falls.mesh)
    const bubbles=new StorageBufferAttribute(n*n*2,1)
    const at=storage(index,'uint').toReadOnly(),sdf=storage(rock,'vec4').toReadOnly()
    const states=storage(previous,'vec4'),air=storage(bubbles,'float')
    const dt=uniform(0),row=uniform(0,'uint')
    const local=createLocalSampler(pool)
    function band(j:number,p:Node<'vec2'>){
      const {shape,length,size}=sea.waves.bands[j]
      return texture(shape,p.div(length).add(.5/size)).level(float(j===2?2:0))
    }
    const pass=Fn(()=>{
      const i=at.element(instanceIndex),j=i.add(row)
      const coord=uvec2(i.mod(uint(n)),i.div(uint(n)))
      const p=vec2(coord).mul(dx).add(vec2(x0,z0))
      const first=p.sub(band(0,p).xz)
      const q=p.sub(band(0,first).xz.add(band(1,first).xz))
      const h=band(0,q).y.add(band(1,q).y,band(2,q).y,local(p).x)
      const value=(wash(h,dt,sdf.element(i),sdf.element(i.add(uint(1))),sdf.element(i.add(uint(n))),
        states.element(i),air.element(j),air.element(j.sub(uint(1))),air.element(j.add(uint(1))),
        air.element(j.sub(uint(n))),air.element(j.add(uint(n)))) as Node<'vec4'>).toVar()
      states.element(i).assign(vec4(h,value.z,value.y,value.x))
      air.element(i.add(uint(n*n).sub(row))).assign(value.w)
      textureStore(map,coord,value).toWriteOnly()
    })().compute(active.length).setName('Skerry runup and backwash')
    let last:number|undefined
    function step(renderer:WebGPURenderer,time:number){
      if(last===undefined&&time>0)step(renderer,0)
      if(last===time)return
      sea.waves.update(renderer,time)
      dt.value=last===undefined?0:time-last
      renderer.compute(pass)
      row.value=n*n-row.value
      last=time
    }
    return {
      step,
      dispose(){falls.dispose();pass.dispose();index.dispose();rock.dispose();previous.dispose();bubbles.dispose()},
    }
  }
  return {bake,sample,dispose(){map.dispose();tile.value.dispose()}}
}
