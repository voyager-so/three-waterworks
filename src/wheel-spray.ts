import { type Camera,
  DoubleSide, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, StorageBufferAttribute, Vector4,
  type Node, type Scene, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, cameraPosition, cameraProjectionMatrix, cameraWorldMatrix, float, instanceIndex, positionGeometry, positionWorld,
  storage, texture3D, uint, uniform, uv, varying, vec3, vec2, vec4, viewportSize, wgsl, wgslFn,
} from 'three/tsl'
import {bindLighting,lightSpray,type WaterLightingOptions} from './lighting.js'
import { noiseVolume } from './noise-volume.js'
import { riverLayout, type RiverLayout } from './river-layout.js'

/** Vehicle origin halfway between axles. Forward is local +Z. Heading
 * increases towards +X in radians. Signed speed is in metres per second. */
export interface WheelPose {x:number;z:number;heading:number;speed:number}
export interface WheelSprayOptions extends Pick<RiverLayout,'width'|'height'|'dx'> {
  lighting?:WaterLightingOptions
  track?:number
  wheelbase?:number
  radius?:number
  tireWidth?:number
}

const slots=96,drops=52
const contact=wgslFn(`fn tireContact(i:u32,pose:vec4f,body:vec4f,g:vec4f)->vec4f{
  let side=select(-1.,1.,i%2u==1u);
  let axle=select(-1.,1.,i<2u);
  let f=vec2f(sin(pose.z),cos(pose.z));
  let p=pose.xy+f*(.5*body.y*axle+.69*body.z*sign(pose.w))
    +side*vec2f(f.y,-f.x)*(.5*body.x+.47*body.w);
  let cell=floor(p/g.z+.5*g.xy);
  let q=clamp(cell,vec2f(0.),g.xy-1.);
  return vec4f(p,q.x+q.y*g.x,select(0.,1.,all(q==cell)));
}`)

const history=wgslFn(`fn tireImpulse(p:vec4f,c:vec4f,pose:vec4f,i:u32,r:f32)->vec4f{
  let side=select(-1.,1.,i%2u==1u);
  let lead=(i<2u)==(pose.w>=0.);
  let f=vec2f(sin(pose.z),cos(pose.z));
  let v=c.yz/max(.035,c.x);
  let slip=clamp(abs(pose.w)-.47*sign(pose.w)*dot(v,f),0.,12.);
  let wash=clamp(dot(v,vec2f(f.y,-f.x))*side,-2.,2.);
  let wet=p.w*smoothstep(.012,.36*r,c.x)*smoothstep(.38,2.5,abs(pose.w));
  let energy=slip*(.61+.39*smoothstep(.01,.98*r,c.x))*select(.74,1.,lead);
  return vec4f(pose.z,sign(pose.w)*energy,wet,wash);
}`)

// Both layers follow the same folded sheet. The toe is thrown forward
// while the outer edge sheds water sideways into a trailing curl.
const motion=wgsl(`
fn tireKick(u:f32,i:u32,h:vec4f,v:vec4f)->vec3f{
  let f=vec2f(sin(v.x),cos(v.x));
  let side=select(-1.,1.,i%2u==1u);
  let outward=side*vec2f(f.y,-f.x);
  let s=abs(v.y);
  let pulse=sin(h.w*26.+f32(i)*4.2+u*9.+sin(h.w*12.7+3.*u));
  let ridge=sin(h.w*46.+f32(i)*7.+u*22.);
  let lift=.12+.45*sin(.33+2.64*u)+.043*pulse+.021*ridge;
  let spread=.23+.39*sin(2.76*u)+.046*pulse;
  let planar=f*v.y*(.84-.89*u+.036*ridge)+outward*(s*spread+.36*v.w);
  return vec3f(planar.x,s*lift,planar.y);
}
`)

const fan=wgslFn(`fn tireFan(u:f32,i:u32,h:vec4f,v:vec4f,t:f32)->vec4f{
  let age=clamp(t-h.w,0.,.63);
  let kick=tireKick(u,i,h,v);
  let travel=age*(1.-.36*age);
  let xz=h.xz+kick.xz*travel;
  let rise=age*(kick.y-4.905*age);
  let fade=(1.-smoothstep(.19,.49,age))*smoothstep(-.07,.075,rise)
    *smoothstep(.0,.17,u)*(1.-smoothstep(.75,1.,u));
  return vec4f(xz.x,h.y+rise-.033,xz.y,fade*v.z);
}`,[motion])

const film=wgslFn(`fn tireFilm(p:vec3f,eye:vec3f,phase:vec2f,age:f32,
    sun:vec3f,volume:texture_3d<f32>,smp:sampler)->vec4f{
  let face=cross(dpdx(p),dpdy(p));
  let n=face*inverseSqrt(max(1e-15,dot(face,face)));
  let ray=normalize(p-eye);
  let st=vec3f(phase*vec2f(.57,1.68),age*.46);
  let a=textureSampleLevel(volume,smp,st,0.);
  let b=textureSampleLevel(volume,smp,st*vec3f(4.,2.7,2.)+a.gba*.22,0.);
  let c=textureSampleLevel(volume,smp,st*vec3f(10.,6.1,3.7)+b.rgb*.18,0.);
  let lace=.41*a.r+.21*b.g+.26*c.g+.12*b.b;
  let ridge=1.-smoothstep(.015,.087,abs(.67*b.g+.33*c.b-.55));
  let foam=smoothstep(.35,.82,.39*age+.28*b.b+.28*b.r+.24*c.g+.15*ridge);
  let spec=pow(saturate(dot(reflect(ray,n),sun)),23.);
  let rim=pow(saturate(dot(ray,sun)),5.);
  let tint=mix(vec3f(.056,.21,.221),vec3f(1.12,1.09,.94),foam);
  let broken=smoothstep(.25,.56,lace-.48*age);
  let threads=.19*ridge*(1.-smoothstep(.21,.48,age));
  let key=.36+.58*abs(dot(sun,n))+.33*c.r+.37*rim;
  return vec4f(tint*key+vec3f(3.,2.52,1.88)*spec,
    (.29+.43*foam)*broken+threads);
}`)

const bead=wgslFn(`fn tireBead(q:vec2f,id:u32,h:vec4f,v:vec4f,t:f32,valid:u32,cam:mat4x4f,focal:f32)->vec4f{
  let record=id/52u;
  if(record>=valid*4u||v.z<=0.||t-h.w>=1.13){return vec4f(0.);}
  let slot=id%52u;
  let mist=slot<2u;
  let fleck=slot<11u;
  var hash=vec4u(id)*vec4u(747796405u,2246822519u,1274126177u,3266489917u)+2891336453u;
  hash=(hash^(hash>>vec4u(16u)))*2246822519u;
  let r=vec4f(hash^(hash>>vec4u(13u)))*(1./4294967296.);
  let age=t-h.w-r.y*.016;
  if(age<=0.){return vec4f(0.);}
  let kick=tireKick(.07+.89*r.x,record%4u,h,v);
  let speed=abs(v.y);
  let plane=kick.xz+(r.zw-.5)*speed*.34;
  let lift=kick.y*(.81+.53*r.y);
  let drag=select(.71,3.2,mist);
  let travel=(1.-exp(-drag*age))/drag;
  let xz=h.xz+plane*travel;
  let rise=select(age*(lift-4.905*age),lift*travel-.81*age,mist);
  let centre=vec3f(xz.x,h.y+rise,xz.y);
  let depth=dot(cam[3].xyz-centre,cam[2].xyz);
  let fade=smoothstep(.0,.055,age)*(1.-smoothstep(.66,1.13,age))
    *smoothstep(.1,.84,depth)*smoothstep(-.02,.12,rise);
  if(fade<=0.){return vec4f(0.);}
  let velocity=plane*exp(-drag*age);
  let vel=vec3f(velocity.x,lift-9.81*age,velocity.y);
  let projected=vec2f(dot(vel,cam[0].xyz),dot(vel,cam[1].xyz));
  let rate=length(projected);
  let axis=select(vec2f(0.,1.),projected/max(.001,rate),rate>.001);
  let radial=vec2f(axis.y,-axis.x);
  // Widen undersampled spray to a filtered footprint, preserving its
  // projected area. The shutter varies by parcel to break up lines.
  let physical=select(select(.003+.009*r.w*r.w,.006+.034*r.z*r.z,fleck),
    .059+.194*age+.052*r.w,mist)*sqrt(fade);
  let lengthwise=physical+rate*select(.002+.004*r.y,.034,mist);
  let filterRadius=1.08*depth/max(1.,focal);
  let width=max(physical,filterRadius);
  let span=max(lengthwise,filterRadius);
  let coverage=(physical/width)*(lengthwise/span);
  let local=q.x*width*radial+q.y*span*axis;
  let point=centre+local.x*cam[0].xyz+local.y*cam[1].xyz;
  let strength=select(select(1.09,.79,fleck),.119,mist);
  return vec4f(point,fade*v.z*strength*coverage);
}`,[motion])

const shade=wgslFn(`fn tireShade(q:vec2f,id:f32,age:f32,p:vec3f,eye:vec3f,
    sun:vec3f,volume:texture_3d<f32>,smp:sampler)->vec4f{
  let d=dot(q,q);
  if(d>=1.){return vec4f(0.);}
  let rim=pow(saturate(dot(normalize(p-eye),sun)),5.);
  let slot=id%52.;
  let rand=fract(id*vec3f(.381966,.31018,.13803));
  let flicker=sin(2.4*rand.y+age*(8.+13.*rand.z));
  let beam=.43+.59*rand.x+.19*flicker;
  let core=1.-d;
  var density=core*(.6+.4*core);
  var tint=mix(vec3f(.32,.57,.65),vec3f(1.45,1.41,1.23),rand.z);
  if(slot<11.){
    // Tear holes across the large parcels instead of rendering full
    // discs. Shear the billows along their projected velocity.
    let st=vec3f(vec2f(.61,.34)*q+rand.xy,rand.z+.53*age);
    let a=textureSampleLevel(volume,smp,st,0.);
    let b=textureSampleLevel(volume,smp,2.42*st+.29*a.gba,0.);
    let tear=smoothstep(.32,.74,.55*a.r+.31*a.g+.44*b.r-.21*d);
    density*=tear*1.58*(.32+.83*b.b);
    tint=mix(vec3f(.28,.22,.149),vec3f(.87,1.,1.06),.36*a.b+.51*b.r);
    if(slot<2.){
      density*=core;
      tint=mix(tint,vec3f(.67,.48,.33),.42);
    }
  }
  let spec=pow(saturate(dot(vec3f(q,sqrt(core)),normalize(vec3f(.32,.41,.81)))),24.);
  let key=vec3f(1.16,.97,.76)*(rim*(.58+rand.x)+spec*(.16+2.8*rand.y));
  return vec4f(tint*beam+key,density);
}`)

/** Record four wet contacts per simulation tick. No readback or forces
 * on the solver. Use an identity scene transform and an initialized renderer. */
export function createWheelSpray(scene:Scene,state:StorageBufferAttribute,options:WheelSprayOptions={}){
  const {track=1.6,wheelbase=2.6,radius=.42,tireWidth=.3}=options
  if(![track,wheelbase,radius,tireWidth].every(k=>k>0&&Number.isFinite(Math.fround(k))))
    throw RangeError('Invalid wheel dimensions')
  const {grid:layout}=riverLayout({state,foam:state},{...options,upstreamExtension:0,downstreamExtension:0})
  const grid=uniform(layout),body=uniform(new Vector4(track,wheelbase,radius,tireWidth))
  const pose=uniform(new Vector4()),time=uniform(0),cursor=uniform(0),valid=uniform(0)
  const historyBuffer=new StorageBufferAttribute(slots*8,4)
  const write=storage(historyBuffer,'vec4'),read=storage(historyBuffer,'vec4').toReadOnly()
  const water=storage(state,'vec4').toReadOnly()
  const pass=Fn(()=>{
    const i=instanceIndex
    const p=(contact(i,pose,body,grid) as Node<'vec4'>).toVar()
    const c=water.element(uint(p.z)).toVar()
    const j=uint(cursor).mul(uint(4)).add(i).mul(uint(2))
    write.element(j).assign(vec4(p.x,c.x.add(c.w),p.y,time))
    write.element(j.add(uint(1))).assign(history(p,c,pose,i,body.z))
  })().compute(4).setName('Four wheel contacts')

  const noise=noiseVolume(),volume=texture3D(noise)
  function layer(sheet:boolean){
    const geometry=new InstancedBufferGeometry()
    const plane=sheet?new PlaneGeometry(1,1,22,slots-1):new PlaneGeometry(2,2)
    geometry.setIndex(plane.index)
    geometry.setAttribute('position',plane.attributes.position)
    geometry.setAttribute('uv',plane.attributes.uv)
    geometry.instanceCount=sheet?4:slots*4*drops
    const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
    if(sheet){material.side=DoubleSide;material.forceSinglePass=true}
    const id=instanceIndex
    // Each row of the fan uses a prior launch. Collapse unused rows
    // onto the first contact instead of stitching over the ring seam.
    const ago=uint(uv().y.mul(slots-1).add(.5).min(valid.sub(1).max(0)))
    const slot=uint(cursor).add(uint(slots)).sub(ago).mod(uint(slots))
    const j=(sheet?slot.mul(uint(4)).add(id):id.div(uint(drops))).mul(uint(2))
    const h=read.element(j),v=read.element(j.add(uint(1)))
    const args={h,v,t:time}
    const pos=(sheet?fan({...args,u:uv().x,i:id}):
      bead({...args,q:positionGeometry.xy,id,valid:uint(valid),cam:cameraWorldMatrix,
        focal:viewportSize.y.mul(cameraProjectionMatrix.mul(vec4(0,1,0,0)).y).mul(.5)})) as Node<'vec4'>
    const sun=bindLighting(options.lighting)?.sun??vec3(-.52,.56,-.65).normalize()
    const common={sun,p:positionWorld,eye:cameraPosition,volume,smp:volume,age:time.sub(varying(h.w))}
    const color=(sheet?film({...common,phase:vec2(uv().x,varying(h.w))}):
      shade({...common,q:uv().mul(2).sub(1),id:varying(float(id))})) as Node<'vec4'>
    material.positionNode=pos.xyz
    material.colorNode=color.xyz
    lightSpray(material,options.lighting)
    material.opacityNode=varying(pos.w).mul(color.w).min(1)
    const mesh=new Mesh(geometry,material)
    mesh.name=sheet?'Wheel fans':'Tire spray'
    mesh.renderOrder=sheet?3:4
    mesh.frustumCulled=false
    mesh.visible=false
    scene.add(mesh)
    return mesh
  }
  const layers=[layer(true),layer(false)]
  let owner:WebGPURenderer|undefined,disposed=false,enabled=false,previous=-1
  let x=0,z=0
  function visible(flag:boolean){for(const mesh of layers)mesh.visible=flag}
  return {
    mesh:layers[0],objects:layers,
    get time(){return time.value},
    update(_renderer:WebGPURenderer,t:number,{vehicle,enabled:show=true}:{vehicle:WheelPose;enabled?:boolean}){
      if(disposed)throw Error('Wheel spray disposed')
      const {x:px,z:pz,heading,speed}=vehicle
      if(t<0||![t,px,pz,heading,speed].every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v))))
        throw RangeError('Invalid wheel pose or time')
      const gap=t-previous
      if(!show||t<time.value||gap>.12||Math.hypot(px-x,pz-z)>.6+Math.max(0,gap)*15){
        valid.value=0
        previous=-1
        visible(false)
      }
      time.value=t
      pose.value.set(px,pz,heading,speed)
      enabled=show
    },
    prepare(renderer:WebGPURenderer,_camera:Camera){
      if(disposed)throw Error('Wheel spray disposed')
      if(!enabled)return
      if(!renderer.hasInitialized())throw Error('Initialize renderer before preparing wheel spray')
      if(owner&&owner!==renderer)throw Error('Wheel spray belongs to another renderer')
      if(time.value-previous<1/80-1e-8)return
      owner=renderer
      cursor.value=valid.value?(cursor.value+1)%slots:0
      renderer.compute(pass)
      valid.value=Math.min(slots,valid.value+1)
      previous=time.value
      x=pose.value.x
      z=pose.value.y
      visible(true)
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of layers){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      pass.dispose()
      noise.dispose()
      historyBuffer.dispose()
    },
  }
}
