import type { InteractionField } from './interaction.js'
import { DataTexture, FloatType, Matrix4, RGBAFormat, Vector3, type MeshBasicNodeMaterial,
  type Node, type Object3D } from 'three/webgpu'
import { cameraPosition, float, materialColor, positionWorld, texture, uniform, vec3, wgsl, wgslFn } from 'three/tsl'

export type HullContactShape=
  | {kind:'box'; halfSize:readonly [number,number,number]}
  | {kind:'cylinder'; radius:number; halfLength:number}
  | {kind:'ring'; radius:number; tube:number}
  | {kind:'hull'; y:readonly [number,number]; z:readonly [number,number]; halfBeam:number;
      /** Half-breadth in metres at a local height and station. */
      breadth:(y:number,z:number)=>number}

export interface HullContactOptions {
  capacity?:number
  quality?:'low'|'medium'|'high'|'ultra'
}

type Motion={x:number;y?:number;z:number}
type Height=(x:number,z:number,id:number)=>number
type Drain=(x:number,y:number,z:number,vx:number,vy:number,vz:number)=>void
const cells=32,cellSize=4,linksPerBody=96,linkWidth=256
const columns=48,stations=16,levels=8
const reach=.15

const localPoint=wgsl(`fn hullLocal(p:vec3f,tex:texture_2d<f32>,id:i32)->vec3f{
  let q=vec4f(p,1.);
  return vec3f(dot(q,textureLoad(tex,vec2i(0,id),0)),
    dot(q,textureLoad(tex,vec2i(1,id),0)),dot(q,textureLoad(tex,vec2i(2,id),0)));
}`)
const shapeDistance=wgsl(`fn hullDistance(q:vec3f,dims:vec4f,bounds:vec4f,
    tex:texture_2d<f32>,id:i32)->f32 {
  if(dims.w==1.){
    let d=vec2f(length(q.xz)-dims.x,abs(q.y)-dims.y);
    return length(max(vec2f(0.),d))+min(0.,max(d.x,d.y));
  }
  if(dims.w==2.){return length(vec2f(length(q.xz)-dims.x,q.y))-dims.y;}
  if(dims.w==3.){
    let at=clamp((q.yz-bounds.xz)/(bounds.yw-bounds.xz),vec2f(0.),vec2f(1.))*vec2f(7.,15.);
    let i=vec2i(floor(at));
    let j=min(i+vec2i(1),vec2i(7,15));
    let a=textureLoad(tex,vec2i(16+2*i.y+i.x/4,id),0)[i.x%4];
    let b=textureLoad(tex,vec2i(16+2*i.y+j.x/4,id),0)[j.x%4];
    let c=textureLoad(tex,vec2i(16+2*j.y+i.x/4,id),0)[i.x%4];
    let d=textureLoad(tex,vec2i(16+2*j.y+j.x/4,id),0)[j.x%4];
    let beam=mix(mix(a,b,fract(at.x)),mix(c,d,fract(at.x)),fract(at.y));
    // An empty section below a lifted bow is not a zero-width keel.
    // Fade its exterior distance beyond the contact radius.
    let side=abs(q.x)-beam+.16*(1.-smoothstep(0.,.018,beam));
    let end=max(bounds.z-q.z,q.z-bounds.w);
    let vertical=max(bounds.x-q.y,q.y-bounds.y);
    let edge=vec3f(side,vertical,end);
    return length(max(vec3f(0.),edge))+min(0.,max(side,max(end,vertical)));
  }
  let d=abs(q)-dims.xyz;
  return length(max(vec3f(0.),d))+min(0.,max(d.x,max(d.y,d.z)));
}`)

const flecks=wgsl(`fn hullFlecks(p:vec2f)->f32{
  let i=floor(p);
  let r=fract(p);
  let f=r*r*(3.-2.*r);
  let n=dot(i,vec2f(59.31,17.79));
  let a=fract(sin(vec4f(n,n+59.31,n+17.79,n+77.10))*43758.5453);
  return mix(mix(a.x,a.y,f.x),mix(a.z,a.w,f.x),f.y);
}`)

const contact=wgslFn(`fn hullContact(p:vec3f,eye:vec3f,tex:texture_2d<f32>,bins:texture_2d<f32>,sun:vec3f,visual:f32)->vec4f{
  let cell=vec2i(floor(p.xz/4.)) & vec2i(31);
  let head=cell.x+cell.y*32;
  var link=i32(textureLoad(bins,vec2i(head%256,head/256),0).x);
  let pixel=clamp(max(length(dpdx(p)),length(dpdy(p))),.003,.12);
  let range=length(p-eye);
  let fade=visual*(1.-smoothstep(22.,48.,range));
  var result=vec4f(0.,0.,0.,1.);
  while(link!=0){
    let entry=textureLoad(bins,vec2i(link%256,link/256),0);
    link=i32(entry.x);
    let id=i32(entry.y);
    let scale=textureLoad(tex,vec2i(5,id),0);
    if(fade<=0.&&scale.y==0.){continue;}
    let q=hullLocal(p,tex,id);
    let dims=textureLoad(tex,vec2i(3,id),0);
    let bounds=textureLoad(tex,vec2i(4,id),0);
    let gap=max(abs(q.x)-scale.x,max(max(bounds.x-q.y,q.y-bounds.y),max(bounds.z-q.z,q.z-bounds.w)));
    if(gap*scale.w>.13){continue;}
    let d=hullDistance(q,dims,bounds,tex,id)*scale.w;
    let width=scale.z;
    if(scale.y>0. && d<-.004){result.w=0.;}
    if(fade<=0.||d>.13||d<-.015){continue;}
    let thin=width/(width+.56*pixel);
    let edge=1.-smoothstep(.001,width+pixel*.45,abs(d));
    let shade=1.-smoothstep(0.,.125,abs(d));
    let toward=hullLocal(p+.018*vec3f(sun.x,0.,sun.z),tex,id);
    let facing=(hullDistance(toward,dims,bounds,tex,id)*scale.w-d)/.018;
    let grain=hullFlecks(q.xz*48.+q.y*23.);
    // At the keel the sampled profile interpolates from an empty
    // section to a full rib. Keep highlights on the visible flanks.
    let flank=select(1.,smoothstep(.28,.55,abs(q.x)/scale.x),dims.w==3.);
    let glint=smoothstep(.28,.83,facing)*smoothstep(.53,.81,grain)*edge*thin*flank;
    // Wide near-horizontal caps just below the surface must not darken
    // the entire silhouette like a second, opaque object.
    let across=hullLocal(p+.018*vec3f(sun.z,0.,-sun.x),tex,id);
    let crossSlope=(hullDistance(across,dims,bounds,tex,id)*scale.w-d)/.018;
    let wall=smoothstep(.20,.61,length(vec2f(facing,crossSlope)));
    result.xy=max(result.xy,fade*wall*vec2f(.21*shade+.46*edge*thin,glint));
  }
  return result;
}`,[localPoint,shapeDistance,flecks])

const finish=wgslFn(`fn hullContactColor(c:vec3f,w:vec4f)->vec3f{
  return c*(1.-w.x*vec3f(.78,.62,.55))
    +w.y*vec3f(.58,.56,.50);
}`)

const film=wgslFn(`fn hullFilm(c:vec3f,p:vec3f,eye:vec3f,sun:vec3f,tex:texture_2d<f32>,id:f32,t:f32)->vec3f{
  let face=cross(dpdx(p),dpdy(p));
  if(id<0.){return c;}
  let index=i32(id);
  let q=hullLocal(p,tex,index);
  let bounds=textureLoad(tex,vec2i(4,index),0);
  let beam=textureLoad(tex,vec2i(5,index),0).x;
  let f=vec2f(clamp(.5+q.x/(2.*beam),0.,1.),clamp(((q.z-bounds.z)/(bounds.w-bounds.z)-.12)/.76,0.,1.)*2.);
  let a=min(1,i32(floor(f.y)));
  let left=mix(textureLoad(tex,vec2i(7+a*2,index),0),textureLoad(tex,vec2i(9+a*2,index),0),f.y-f32(a));
  let right=mix(textureLoad(tex,vec2i(8+a*2,index),0),textureLoad(tex,vec2i(10+a*2,index),0),f.y-f32(a));
  let wet=mix(left,right,f.x);
  if(wet.z<.5){return c;}
  let depth=p.y-wet.x;
  let st=vec2f(q.x+.71*q.z,q.y+.27*q.z);
  let variation=hullFlecks(st*13.)-.5;
  let beads=hullFlecks(st*vec2f(74.,22.));
  let top=min(.21,wet.y+.045)+variation*.066+.025*(beads-.5);
  let band=1.-smoothstep(top-.016,top+.009,depth);
  let view=normalize(eye-p);
  let normal=face*inverseSqrt(max(1e-20,dot(face,face)));
  let ray=reflect(-view,normal);
  let fresnel=pow(1.-abs(dot(view,normal)),4.);
  let shine=pow(saturate(dot(ray,sun)),54.);
  let sky=vec3f(.26,.41,.52)*(.46+.38*ray.y);
  let film=sky*(.03+.28*fresnel)+.38*shine;
  let runoff=smoothstep(.02,.09,wet.y)*smoothstep(.61,.91,beads)*(.6+.4*sin(q.y*90.+t*6.));
  return mix(c,c*(.56-.12*runoff)+film*(.67+.58*beads),band);
}`,[localPoint,flecks])

function positive(name:string,value:number){
  if(!Number.isFinite(value)||value<=0)throw RangeError(`Hull contact ${name}=${value} must be finite and > 0`)
}

function dimensions(shape:HullContactShape){
  if(shape.kind==='box'){
    const [x,y,z]=shape.halfSize
    positive('halfSize[0]',x)
    positive('halfSize[1]',y)
    positive('halfSize[2]',z)
    return {x,y0:-y,y1:y,z0:-z,z1:z,kind:0,radius:x,length:y}
  }
  if(shape.kind==='cylinder'){
    const {radius:r,halfLength:l}=shape
    positive('radius',r)
    positive('halfLength',l)
    return {x:r,y0:-l,y1:l,z0:-r,z1:r,kind:1,radius:r,length:l}
  }
  if(shape.kind==='ring'){
    const {radius:r,tube:t}=shape
    positive('radius',r)
    positive('tube',t)
    if(t>=r)throw RangeError(`Hull contact tube=${t} must be < radius (${r})`)
    return {x:r+t,y0:-t,y1:t,z0:-r-t,z1:r+t,kind:2,radius:r,length:t}
  }
  if(shape.kind!=='hull')throw RangeError(`Hull contact kind=${(shape as HullContactShape).kind} must be box, cylinder, ring or hull`)
  positive('halfBeam',shape.halfBeam)
  for(const axis of ['y','z'] as const){
    const [a,b]=shape[axis]
    if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)
      throw RangeError(`Hull contact ${axis}=[${a},${b}] must be finite and strictly increasing`)
  }
  return {x:shape.halfBeam,y0:shape.y[0],y1:shape.y[1],z0:shape.z[0],z1:shape.z[1],
    kind:3,radius:shape.halfBeam,length:0}
}

/** Local contact shading evaluated at the actual displaced water fragment.
 * Borrow the object transforms and keep the water and hull materials caller-owned. */
export function createHullContact({capacity=128,quality='high'}:HullContactOptions={}){
  if(!Number.isInteger(capacity)||capacity<1||capacity>512)throw RangeError(`Hull contact capacity=${capacity} must be an integer in [1,512]`)
  if(!['low','medium','high','ultra'].includes(quality))
    throw RangeError(`Hull contact quality=${quality} must be low, medium, high or ultra`)
  const enabled=quality==='high'||quality==='ultra'
  const count=cells*cells
  const records=new Float32Array(columns*4*capacity)
  const bins=new Float32Array(Math.ceil((count+capacity*linksPerBody)/linkWidth)*linkWidth*4)
  const recordMap=new DataTexture(records,columns,capacity,RGBAFormat,FloatType)
  const binMap=new DataTexture(bins,linkWidth,bins.length/(4*linkWidth),RGBAFormat,FloatType)
  const tex=texture(recordMap),links=texture(binMap),time=uniform(0)
  const inverse=new Matrix4(),corner=new Vector3()
  const bodies=new Map<number,{
    object:Object3D; shape:HullContactShape; dim:ReturnType<typeof dimensions>; velocity:Vector3;
    peak:Float32Array; prior:Float32Array; budget:Float32Array
  }>()
  let disposed=false
  function add(object:Object3D,shape:HullContactShape,{clip=false,width=.009}:{
    clip?:boolean
    /** Contact band width in metres. Defaults to 0.009. Valid range is (0, 0.15]. */
    width?:number
  }={}){
    if(disposed)throw Error('Hull contact disposed')
    const dim=dimensions(shape)
    if(!Number.isFinite(width)||width<=0||width>.15)
      throw RangeError(`Hull contact width=${width} must be in (0,0.15] metres`)
    let id=0
    while(bodies.has(id))id++
    if(id>=capacity)throw RangeError(`Hull contact capacity=${capacity} exceeded. Add at most ${capacity} bodies`)
    const first=id*columns*4
    records.fill(0,first,first+columns*4)
    records.set([dim.radius,dim.length,dim.z1,dim.kind,dim.y0,dim.y1,dim.z0,dim.z1],first+12)
    records.set([dim.x,Number(clip),width,1],first+20)
    if(shape.kind==='hull'){
      for(let j=0;j<stations;j++)for(let i=0;i<levels;i++){
        const y=dim.y0+(dim.y1-dim.y0)*i/(levels-1),z=dim.z0+(dim.z1-dim.z0)*j/(stations-1)
        const breadth=shape.breadth(y,z)
        if(!Number.isFinite(breadth)||breadth<0||breadth>dim.x+1e-6)throw RangeError(`Hull breadth(${y},${z})=${breadth} must be in [0,${dim.x}] (halfBeam)`)
        records[first+64+j*levels+i]=breadth
      }
    }
    const body={object,shape,dim,velocity:new Vector3(),peak:new Float32Array(6).fill(-Infinity),
      prior:new Float32Array(6).fill(NaN),budget:new Float32Array(6)}
    bodies.set(id,body)
    let cooldown=0,previous=0
    return {
      id,
      /** Body velocity relative to local fluid, in world metres per second. */
      motion({x,y=0,z}:Motion){
        if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw RangeError('Invalid hull motion')
        body.velocity.set(x,y,z)
      },
      /** Feed the existing wave and foam solver at the onset of a plunge.
       * Call once per physics step after motion(), independently of drawing. */
      disturb(field:Pick<InteractionField,'splash'|'stroke'>,dt:number,height:number){
        if(!Number.isFinite(dt)||dt<0||!Number.isFinite(height))throw RangeError('Invalid contact step')
        if(!enabled||!dt||bodies.get(id)!==body)return
        cooldown=Math.max(0,cooldown-dt)
        const down=-body.velocity.y
        const entering=down>.19&&previous<=.19
        previous=down
        if(cooldown>0||!entering)return
        object.updateWorldMatrix(true,false)
        const m=object.matrixWorld.elements
        const span=Math.abs(m[1])*dim.x+Math.abs(m[5])*(dim.y1-dim.y0)*.5+Math.abs(m[9])*(dim.z1-dim.z0)*.5
        const y=m[13]+m[5]*(dim.y0+dim.y1)*.5+m[9]*(dim.z0+dim.z1)*.5
        if(Math.abs(height-y)>span+.03){previous=0;return}
        const {x,z}=body.velocity
        const speed=Math.hypot(x,z)
        field.splash(m[12],m[14],Math.min(.066,.017+.048*down))
        if(speed>.52){
          const back=Math.min(.75,dim.x)/speed
          field.stroke(m[12]-x*back,m[14]-z*back,x,z,Math.min(.18,.11*(speed-.52)))
        }
        cooldown=.42
      },
      remove(){if(bodies.get(id)===body)bodies.delete(id)},
    }
  }

  function update(t:number,height?:Height,drain?:Drain){
    if(disposed)throw Error('Hull contact disposed')
    if(!Number.isFinite(t))throw RangeError('Invalid hull contact time')
    const dt=Math.max(0,t-time.value)
    const seek=t<time.value
    time.value=t
    bins.fill(0,0,count*4)
    let tail=count,remaining=64
    for(const [id,{object,shape,dim,velocity,peak,prior,budget}] of bodies){
      if(seek){peak.fill(-Infinity);prior.fill(NaN);budget.fill(0)}
      object.updateWorldMatrix(true,false)
      const world=object.matrixWorld
      const determinant=world.determinant()
      if(!Number.isFinite(determinant)||Math.abs(determinant)<1e-10)continue
      const e=inverse.copy(world).invert().elements,offset=id*columns*4
      for(let i=0;i<3;i++)for(let j=0;j<4;j++)records[offset+i*4+j]=e[j*4+i]
      const scale=world.elements
      records[offset+23]=Math.min(Math.hypot(scale[0],scale[1],scale[2]),
        Math.hypot(scale[4],scale[5],scale[6]),Math.hypot(scale[8],scale[9],scale[10]))
      if(height)for(let j=0;j<3;j++)for(let side=0;side<2;side++){
        const k=j*2+side,sign=side*2-1
        const z=dim.z0+(dim.z1-dim.z0)*(.12+.38*j)
        corner.set(sign*dim.x,0,z).applyMatrix4(world)
        const y=height(corner.x,corner.z,id),level=y-corner.y
        if(!Number.isFinite(level))continue
        peak[k]=Math.max(level,peak[k]-.094*dt)
        const exposed=peak[k]-level
        records[offset+28+4*k]=y
        records[offset+29+4*k]=exposed
        records[offset+30+4*k]=1
        const rise=prior[k]-level
        prior[k]=level
        if(!drain||remaining===0||dt<=0||dt>.11||!(rise>.002)||exposed<.023)continue
        const localY=Math.max(dim.y0,Math.min(dim.y1,(level+exposed*.51)/Math.max(.45,scale[5])))
        const x=shape.kind==='hull'?shape.breadth(localY,z):shape.kind==='cylinder'?
          Math.sqrt(Math.max(0,shape.radius**2-z*z)):shape.kind==='ring'?
          Math.sqrt(Math.max(0,(shape.radius+shape.tube*.75)**2-z*z)):dim.x
        if(x<.025)continue
        corner.set(sign*(x+.011),localY,z).applyMatrix4(world)
        if(corner.y-y<.033)continue
        budget[k]+=Math.min(1.4,rise*27)
        while(budget[k]>=1&&remaining>0){
          budget[k]--
          remaining--
          drain(corner.x,corner.y,corner.z,
            velocity.x*.58+scale[0]*sign*.12,-.12,velocity.z*.58+scale[2]*sign*.12)
        }
      }
      let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity
      for(const x of [-dim.x,dim.x])for(const y of [dim.y0,dim.y1])for(const z of [dim.z0,dim.z1]){
        corner.set(x,y,z).applyMatrix4(world)
        x0=Math.min(x0,corner.x);x1=Math.max(x1,corner.x)
        z0=Math.min(z0,corner.z);z1=Math.max(z1,corner.z)
      }
      const left=Math.floor((x0-reach)/cellSize),right=Math.floor((x1+reach)/cellSize)
      const near=Math.floor((z0-reach)/cellSize),far=Math.floor((z1+reach)/cellSize)
      if(right-left>=cells||far-near>=cells||(right-left+1)*(far-near+1)>linksPerBody)throw RangeError('Hull contact footprint exceeds patch capacity')
      for(let z=near;z<=far;z++)for(let x=left;x<=right;x++){
        const cell=((z&(cells-1))*cells+(x&(cells-1)))*4
        bins[tail*4]=bins[cell]
        bins[tail*4+1]=id
        bins[cell]=tail++
      }
    }
    recordMap.needsUpdate=binMap.needsUpdate=true
  }

  let direction:Node<'vec3'>=vec3(-.6,.64,-.48)
  function apply(material:MeshBasicNodeMaterial,{clip=false,sun=direction}:{clip?:boolean;sun?:Node<'vec3'>}={}){
    direction=sun.normalize()
    if(!enabled&&!clip)return
    const weights=(contact(positionWorld,cameraPosition,tex,links,direction,float(Number(enabled))) as Node<'vec4'>).toVar()
    if(enabled)material.colorNode=finish((material.colorNode??materialColor) as Node<'vec3'>,weights) as Node<'vec3'>
    if(clip){
      const keep=weights.w.greaterThan(.5)
      material.maskNode=material.maskNode?(material.maskNode as Node<'bool'>).and(keep):keep
    }
    material.needsUpdate=true
  }

  return {
    add,update,apply,
    /** Apply after base hull shading. An ID below zero bypasses the film. */
    paint(color:Node<'vec3'>,id:number|Node<'float'>){
      return enabled?film(color,positionWorld,cameraPosition,direction,tex,typeof id==='number'?float(id):id,time) as Node<'vec3'>:color
    },
    dispose(){
      if(disposed)return
      disposed=true
      bodies.clear()
      recordMap.dispose()
      binMap.dispose()
    },
  }
}
