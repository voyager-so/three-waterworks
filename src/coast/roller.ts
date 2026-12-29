import {barrelRoll,type Barrel} from './barrel.js'
import {foamLightWGSL} from '../spectral/froth.js'
import {
  BufferAttribute,IcosahedronGeometry,InstancedBufferGeometry,Mesh,
  MeshBasicNodeMaterial,StorageBufferAttribute,type Node,type Scene,type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn,If,mix,atomicAdd,atomicStore,cameraPosition,instanceIndex,positionGeometry,positionWorld,
  storage,texture3D,uint,varying,vec2,vec3,vec4,wgsl,wgslFn,
} from 'three/tsl'
import {noiseVolume} from '../noise-volume.js'
import {lip} from './front.js'
import type {CoastField} from './field.js'

// Fit overlapping lobes to the moving jump. The normal component of the
// velocity distinguishes the advancing upper face from the return flow.
const place=wgslFn(`fn boreLobe(p:vec2f,t:f32,c:vec4f,a:vec4f,g:vec2f)->vec4f{
  let u=c.yz/max(.01,c.x);
  let d=g/max(.001,length(g));
  let push=dot(d,u);
  let stage=c.w+c.x;
  let lip=coastLip(p,t);
  let spill=smoothstep(.46,.97,a.w+.22*lip.x)*smoothstep(.31,1.23,push);
  let rise=smoothstep(.18,.48,length(g))*smoothstep(.16,.58,c.x);
  let strength=rise*spill*smoothstep(-.14,.22,stage);
  let radius=strength*(.055+.211*lip.x)*(.98+.23*lip.y);
  let bound=smoothstep(.06,.23,radius);
  let origin=p+d*(.092*push+radius*.8-.18*(1.-bound));
  return vec4f(origin.x,stage+.15*strength+.11*lip.y*strength-.085*(1.-bound),origin.y,radius);
}`,[lip])

// Rotate the material through the lobe, sampling a volume in metres so
// folds can turn vertical without dragging a strip of projected texture.
const roll=wgslFn(`fn boreRoll(q:vec3f,centre:vec4f,dir:vec2f,age:f32,offset:vec3f,eye:vec3f,
  volume:texture_3d<f32>,smp:sampler,foam:f32)->vec3f{
  if(centre.w<=0.||age>=1.){return vec3f(0.);}
  let d=length(centre.xyz-eye);
  let radius=centre.w*(.84+.16*smoothstep(0.,.24,age))*(1.-smoothstep(17.,32.,d))*saturate(foam);
  let tangent=vec2f(dir.y,-dir.x);
  let side=tangent*q.x*1.85+dir*(q.z-.22*q.y*q.y);
  let shape=vec3f(side.x,q.y*(1.17-.66*age),side.y);
  let st=centre.xyz+radius*shape;
  let cloud=textureSampleLevel(volume,smp,(st+offset)*.82,0.);
  let swell=clamp(1.+(cloud.a-.5)*.81+(cloud.r-.5)*.53,.67,1.33);
  return centre.xyz+shape*radius*swell;
}`)

const lather=wgslFn(`fn boreLight(p:vec3f,q:vec3f,age:f32,eye:vec3f,offset:vec3f,sun:vec3f,key:vec3f,
  volume:texture_3d<f32>,smp:sampler)->vec4f{
  let st=(p+offset)*.84;
  let a=textureSampleLevel(volume,smp,st,0.);
  let b=textureSampleLevel(volume,smp,st*2.81+a.rga*.082,0.);
  let light=textureSampleLevel(volume,smp,st+sun*.093,0.);
  let occlusion=saturate(.53+2.3*(a.x-light.x)+.35*(a.b-.5));
  let face=normalize(q+1.27*(a.rgb-.5)+.68*(b.rgb-.5));
  let exposure=saturate(.21+.76*dot(face,sun)+.5*face.y);
  let shade=mix(vec3f(.104,.179,.19),vec3f(.43,.58,.62),smoothstep(-.61,.62,face.y));
  let pores=.74+.48*b.x+.22*(b.b-.5);
  // Taper the unperturbed silhouette before lighting. Using the noisy
  // normal here would punch hard holes through the underside.
  let edge=smoothstep(.13,.69,dot(q,normalize(eye-p)));
  let life=smoothstep(0.,.16,age)*(1.-smoothstep(.54,1.,age));
  let density=edge*life*smoothstep(.22,.66,.53*a.r+.47*b.g+.25*(b.r-.5)-.26*pow(length(q.xz),5.)+.09*face.y);
  let beam=exposure*(.18+.9*occlusion)*smoothstep(-.52,.35,face.y);
  let back=saturate(dot(normalize(p-eye),sun));
  return vec4f(foamLight(shade,key,shade*.5,density,pores,beam,back),density);
}`,[wgsl(foamLightWGSL)])

// Estimate the fall over the width of the hydraulic jump. The upper
// shoulder is still running forward while the toe meets the backwash.
// Centre each lobe between them and let it roll down across the step.
const shoulder=wgslFn(`fn shoreLobe(p:vec2f,t:f32,c:vec4f,a:vec4f,g:vec2f)->vec4f{
  let slope=length(g);
  let d=g/max(.001,slope);
  let push=dot(d,c.yz)/max(.02,c.x);
  let drop=min(.92,min(.79*slope,.97*c.x));
  let strength=smoothstep(.08,.52,a.w)*smoothstep(.36,1.38,push)*smoothstep(.08,.39,drop);
  let lip=coastLip(p,t);
  let radius=strength*(.061+.234*drop)*(.87+.32*lip.y+.23*lip.x);
  let origin=p+d*(.099*push+1.11*radius);
  return vec4f(origin.x,c.x+c.w+radius*(.58+.37*lip.y),origin.y,radius);
}`,[lip])

// Rotate the density around the horizontal axis of the lobe. The same
// coordinates carve the outline and cast a short shadow through the foam.
const spin=wgsl(`fn shoreSpin(p:vec3f,d:vec2f,age:f32)->vec3f{
  let a=age*2.57;
  let front=dot(p.xz,d);
  let offset=front*(cos(a)-1.)-p.y*sin(a);
  return p+vec3f(d.x*offset,front*sin(a)+p.y*(cos(a)-1.),d.y*offset);
}`)
const tumble=wgslFn(`fn shoreRoll(q:vec3f,centre:vec4f,dir:vec2f,age:f32,eye:vec3f,
  volume:texture_3d<f32>,smp:sampler,foam:f32)->vec3f{
  if(centre.w<=0.||age>=1.){return vec3f(0.);}
  let radius=centre.w*(1.-smoothstep(16.,31.,length(centre.xyz-eye)))*saturate(foam*1.71);
  let side=vec2f(dir.y,-dir.x)*q.x*1.29+dir*(q.z-.22*q.y*q.y);
  let shape=vec3f(side.x,q.y*(1.19-.57*age)-.24*age,side.y);
  let st=shoreSpin(shape*radius,dir,age)+vec3f(centre.w*14.);
  let cloud=textureSampleLevel(volume,smp,st*1.19,0.);
  let scale=clamp(1.+1.21*(cloud.a-.5)+.89*(cloud.r-.5)+.47*(cloud.g-.5),.52,1.48);
  let fold=vec3f(dir.x,0.,dir.y)*(.36*q.y+.53*(cloud.g-.5));
  return centre.xyz+(shape*scale+fold)*radius;
}`,[spin])

const tumblingLight=wgslFn(`fn shoreLight(p:vec3f,q:vec3f,centre:vec4f,dir:vec2f,age:f32,
    eye:vec3f,sun:vec3f,key:vec3f,volume:texture_3d<f32>,smp:sampler)->vec4f{
  let view=normalize(eye-p);
  let st=(shoreSpin(p-centre.xyz,dir,age)+vec3f(centre.w*14.))*1.19;
  let beam=shoreSpin(sun,dir,age);
  let a=textureSampleLevel(volume,smp,st,0.);
  let b=textureSampleLevel(volume,smp,st*3.47+.23*a.rga,0.);
  let grain=textureSampleLevel(volume,smp,st*9.18+.24*b.rgb,0.);
  let light=textureSampleLevel(volume,smp,st+.092*beam,0.);
  let depth=1.37*(a.a-.5)+1.21*(a.r-.5)+.74*(a.g-.5)+.98*(b.g-.5)+.79*(grain.g-.5);
  let face=normalize(q+1.33*(a.rgb-.5)+.87*(b.rgb-.5));
  let cavity=saturate(.52+2.48*(a.r-light.r)+.36*depth+.43*q.y);
  let incidence=saturate(.29+.73*dot(face,sun)+.42*face.y);
  let sky=smoothstep(-.68,.76,face.y);
  let fill=mix(vec3f(.079,.173,.19),vec3f(.59,.73,.81),sky);
  let sparkle=saturate(dot(-view,sun));
  let white=fill+key*(.08+1.19*incidence+.21*sparkle*sparkle);
  let edge=smoothstep(.19,.83,dot(q,view)+.44*depth+.39*(grain.r-.5));
  let life=smoothstep(0.,.14,age)*(1.-smoothstep(.48,1.,age));
  let alpha=life*edge*smoothstep(-.38,.24,depth+.17*q.y+.11*b.b);
  return vec4f(white*(.31+.83*cavity)*(.41+.72*b.r+.51*grain.b),alpha);
}`,[spin])

export function coastRoller(scene:Scene,{state,air,size,dx,half,tick}:CoastField,
    sun:Node<'vec3'>,key:Node<'vec3'>,foam:Node<'float'>,barrel?:Barrel,shorebreak=false){
  // Each fixed tick owns one row. A slot stays with its launch until its
  // opacity reaches zero, even if the next front crosses the same cell.
  const rows=20,batch=64,capacity=rows*batch
  const sphere=new IcosahedronGeometry(1,2),geometry=new InstancedBufferGeometry()
  // Share vertex work across the displaced triangles.
  const positions:number[]=[],indices:number[]=[],seen=new Map<string,number>()
  const vertices=sphere.attributes.position
  for(let i=0;i<vertices.count;i++){
    const x=vertices.getX(i),y=vertices.getY(i),z=vertices.getZ(i)
    const key=x+','+y+','+z
    if(!seen.has(key)){
      seen.set(key,positions.length/3)
      positions.push(x,y,z)
    }
    indices.push(seen.get(key)!)
  }
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(positions),3))
  geometry.setIndex(indices)
  geometry.instanceCount=capacity
  sphere.dispose()
  const cells=new StorageBufferAttribute(capacity,4),directions=new StorageBufferAttribute(capacity,4)
  const counter=new StorageBufferAttribute(new Uint32Array(1),1)
  const cursor=storage(counter,'uint').toAtomic().element(uint(0))
  const centres=storage(cells,'vec4'),axes=storage(directions,'vec4')
  const water=storage(state,'vec4').toReadOnly(),foamField=storage(air,'vec4').toReadOnly()
  const frame=uint(tick.mul(60).round()),start=frame.mod(uint(rows)).mul(uint(batch))
  const clear=Fn(()=>{
    If(instanceIndex.equal(uint(0)),()=>{atomicStore(cursor,uint(0))})
    centres.element(start.add(instanceIndex)).assign(vec4(0))
  })().compute(batch).setName('Retire coastal rollers')
  const detect=wgslFn(`fn boreGradient(i:u32,w:vec4f,e:vec4f,n:vec4f,s:vec4f)->vec4f{
    let p=vec2f(f32(i%${size}u),f32(i/${size}u))*${dx}-${half.toFixed(1)};
    let g=vec2f(w.x+w.w-e.x-e.w,n.x+n.w-s.x-s.w)*${.5/dx};
    return vec4f(p,g);
  }`)
  const fit=shorebreak?shoulder:place
  const emit=Fn(()=>{
    const i=instanceIndex,row=uint(size),a=foamField.element(i)
    // Stagger neighbours so a translating front feeds the roller gradually.
    const lip=barrel?.at(i)
    const interval=uint(shorebreak?9:6)
    const phase=i.mul(uint(747796405)).add(i.div(row).mul(uint(83))).mod(interval)
    If(frame.mod(interval).equal(phase).and((lip?a.w.max(lip.vertex.w):a.w).greaterThan(.22)).and(i.greaterThan(row)).and(i.lessThan(uint(size*size-size-1)))
      .and(i.mod(row).greaterThan(uint(0))).and(i.mod(row).lessThan(uint(size-1))),()=>{
      const f=(detect(i,water.element(i.sub(uint(1))),water.element(i.add(uint(1))),
        water.element(i.sub(row)),water.element(i.add(row))) as Node<'vec4'>).toVar()
      const lobe=(fit(f.xy,tick,water.element(i),a,f.zw) as Node<'vec4'>).toVar()
      if(lip){
        if(shorebreak){
          // Keep the hollow clear until impact. A fitted line persists
          // beyond the visible curl, where the bore still needs a roller.
          const tube=lip.section.xy.length().mul(lip.section.w.smoothstep(.53,.72).oneMinus())
          lobe.w.assign(lobe.w.mul(tube.max(lip.vertex.w).smoothstep(.03,.56).oneMinus()))
        }else lobe.assign(barrelRoll(lip.vertex,lip.section,lobe))
      }
      If(lobe.w.greaterThan(.056),()=>{
        const j=atomicAdd(cursor,uint(1)).toVar()
        If(j.lessThan(uint(batch)),()=>{
          const slot=start.add(j),cell=water.element(i)
          const speed=cell.yz.length().div(cell.x.max(.01)).add(.94).min(4.6)
          centres.element(slot).assign(lobe)
          axes.element(slot).assign(vec4(lip?mix(f.zw,lip.section.xy,lip.vertex.w).normalize():f.zw.normalize(),speed,tick))
        })
      })
    })
  })().compute(size*size).setName('Fit rollers to coastal fronts')
  // Carry launch momentum with the bore, then entrain the lobe in
  // local flow and settle it into the solver's advected surface foam.
  const transport=wgslFn(`fn boreTravel(p:vec4f,axis:vec4f,c:vec4f,age:f32)->vec4f{
    let drag=smoothstep(.15,.92,age);
    let velocity=mix(axis.xy*axis.z,c.yz/max(.03,c.x),drag);
    let xz=p.xz+velocity/60.;
    let surface=c.w+c.x+p.w*(.8-1.04*drag);
    let y=p.y+clamp(surface-p.y,-.046,.028)*(.18+.69*drag);
    return vec4f(xz.x,y,xz.y,p.w);
  }`)
  const carry=Fn(()=>{
    const i=instanceIndex,p=centres.element(i).toVar(),axis=axes.element(i)
    const age=tick.sub(axis.w).mul(60/rows)
    If(p.w.greaterThan(0).and(age.greaterThan(0)),()=>{
      const q=p.xz.sub(axis.xy.mul(age.oneMinus().mul(.4))).add(half).div(dx).round().clamp(0,size-1)
      const cell=water.element(uint(q.x.add(q.y.mul(size))))
      centres.element(i).assign(transport(p,axis,cell,age))
    })
  })().compute(capacity).setName('Advect coastal rollers')
  const map=noiseVolume(),volume=texture3D(map)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const centre=storage(cells,'vec4').toReadOnly().element(instanceIndex)
  const axis=storage(directions,'vec4').toReadOnly().element(instanceIndex)
  const dir=axis.xy,age=tick.sub(axis.w).mul(60/rows)
  const tangent=dir.yx.mul(vec2(1,-1))
  const q=positionGeometry
  const side=tangent.mul(q.x).add(dir.mul(q.z))
  // Keep the noise travelling with each launch, winding down the face.
  const shift=dir.mul(axis.z).mul(tick.sub(axis.w)).mul(-.83)
  const offset=vec3(shift.x,age.mul(.16),shift.y)
  material.positionNode=shorebreak?tumble(q,centre,dir,age,cameraPosition,volume,volume,foam) as Node<'vec3'>:
    roll(q,centre,dir,age,offset,cameraPosition,volume,volume,foam) as Node<'vec3'>
  const surface=shorebreak?tumblingLight(positionWorld,varying(vec3(side.x,q.y,side.y)),varying(centre),varying(dir),
    varying(age),cameraPosition,sun,key,volume,volume) as Node<'vec4'>:
    lather(positionWorld,varying(vec3(side.x,q.y,side.y)),varying(age),cameraPosition,varying(offset),sun,key,volume,volume) as Node<'vec4'>
  material.colorNode=surface.rgb
  material.opacityNode=surface.w
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.name='Coastal rollers'
  mesh.renderOrder=-99
  scene.add(mesh)
  return {
    step(renderer:WebGPURenderer){renderer.compute([clear,emit,carry])},
    dispose(){
      mesh.removeFromParent()
      for(const item of [clear,emit,carry,counter,cells,directions,geometry,material,map])item.dispose()
    },
  }
}
