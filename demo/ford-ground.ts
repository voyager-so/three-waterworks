import { streamBed } from './stream-bed'
import type { Plant } from './plants'
import { Color, DoubleSide, Mesh, MeshBasicNodeMaterial, Vector3 as V, type Node,
  type PlaneGeometry, type Scene, type StorageBufferAttribute } from 'three/webgpu'
import { attribute, cameraPosition, normalWorld, positionWorld, storage, varying,
  vertexIndex, wgsl, wgslFn } from 'three/tsl'
import { Batch } from './assets-geometry'
import { fordBed, fordGrade } from './ford-bed'

const aggregate=wgsl(`
fn fordHash(cell:vec2f)->vec3f{
  var q=fract(cell.xyx*vec3f(.1031,.11369,.13787));
  q+=dot(q,q.yzx+27.19);
  return fract((q.xxy+q.yxx)*q.zyx);
}
fn fordNoise(q:vec2f)->f32{
  let a=floor(q);
  let b=fract(q);
  let t=b*b*(3.-2.*b);
  return mix(mix(fordHash(a).x,fordHash(a+vec2f(1.,0.)).x,t.x),
    mix(fordHash(a+vec2f(0.,1.)).x,fordHash(a+1.).x,t.x),t.y)-.5;
}
// Nearest rounded shard, returning a slope, smooth coverage and mineral index.
fn fordShard(q:vec2f)->vec4f{
  let cell=floor(q);
  let p=fract(q);
  var best=1.;
  var result=vec4f(0.);
  for(var i=-1;i<=1;i++){
    for(var j=-1;j<=1;j++){
      let k=vec2f(f32(i),f32(j));
      let seed=fordHash(cell+k);
      let d=p-k-.19-.62*seed.xy;
      let axis=vec2f(seed.x-.5,seed.z-.5);
      let a=d+axis*dot(axis,d)*1.97;
      let r=dot(a,a)/(.085+.208*seed.y);
      if(r<best){
        best=r;
        result=vec4f(a*(.64+.83*r),1.-smoothstep(.62,1.,r),seed.z-.5);
      }
    }
  }
  return result;
}
fn fordLit(n:vec3f,s:f32)->vec3f{
  let sun=normalize(vec3f(-.52,.56,-.65));
  return vec3f(.38,.5,.68)*(.61+.39*n.y)+vec3f(2.1,1.56,1.06)*s*max(0.,dot(n,sun));
}`)

const material=wgslFn(`fn alluvium(p:vec3f,n:vec3f,eye:vec3f,film:f32,s:f32)->vec3f{
  let x=p.xz;
  let pixel=length(fwidth(x));
  let stain=fordNoise(.83*x)+.54*fordNoise(x*2.8);
  let grit=fordNoise(x*36.)*(1.-smoothstep(.012,.062,pixel));
  let sandGrain=fordNoise(x*139.)*(1.-smoothstep(.003,.019,pixel));
  let moss=smoothstep(.06,.42,p.y+.019*p.z)*smoothstep(2.71,3.9,abs(x.y)+.89*stain+.47*grit);
  let roughness=smoothstep(1.1,3.95,abs(x.y));
  let track=abs(x.y)-.8+.029*stain;
  let rut=1.-smoothstep(.112,.251,abs(track));
  let stamp=abs(fract(x.x*12.3+.39*sign(track)+.115*stain)-.5);
  let imprint=(1.-smoothstep(.14,.29,stamp))*(1.-smoothstep(.024,.089,pixel))*rut;
  let wet=saturate(film+.18*rut+.16*stain+.13*grit);
  let d=fordShard(x*vec2f(7.8,9.7)+vec2f(.8*stain,.32*grit));
  let a=d.z*(1.-smoothstep(.038,.146,pixel))*(1.-moss)*(.72+.28*roughness-.55*rut);
  let slope=d.xy*a+vec2f(grit,sandGrain)*.26;
  let N=normalize(n+vec3f(slope.x,0.,slope.y));
  let rust=vec3f(.33,.242,.159);
  let pebble=mix(vec3f(.133,.128,.112),vec3f(.445,.412,.37),d.w+.5);
  let dirt=mix(rust,pebble,a)*(.79+.39*a+.35*stain+.59*grit+.72*sandGrain-.13*rut-.19*imprint);
  let turf=vec3f(.16,.2,.07)*(.87+.76*stain+.67*grit+.53*sandGrain);
  let albedo=mix(dirt,turf,moss)*mix(vec3f(1.),vec3f(.46,.436,.418),wet);
  let view=normalize(eye-p);
  let r=reflect(-view,N);
  let spec=pow(saturate(dot(r,normalize(vec3f(-.52,.56,-.65)))),77.);
  let sheen=.045+.31*pow(1.-saturate(dot(view,N)),4.);
  let glint=vec3f(.44,.57,.71)*sheen+vec3f(.89,.69,.42)*spec*s;
  return albedo*fordLit(N,s)+wet*glint*(.28+.72*smoothstep(-.16,.2,r.y));
}`,[aggregate])

const herbs=wgslFn(`fn fordVerge(p:vec3f,tint:vec3f,s:f32)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  let n=a*inverseSqrt(max(1e-24,dot(a,a)));
  let up=normalize(n*sign(n.y)+vec3f(0.,.32,0.));
  return tint*fordLit(up,s);
}`,[aggregate])

// Seat the undersides below the local bed. Low fragments stay flush with
// the crossing while larger glacial cobbles and plants collect along its edges.
export function fordBanks(){
  const ferns:Plant[]=[]
  const b=new Batch(38000)
  let seed=491
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  const {sin,cos,abs,PI}=Math
  for(let i=0;i<1670;i++){
    const x=(rand()-.5)*39,z=(rand()-.5)*27
    const y=fordBed(x,z),dry=y+fordGrade*z
    if(dry>.3&&abs(z)>3.5&&rand()<.71)continue
    const r=.025+rand()**2*(abs(z)<3.2?.017:.127)
    const stone=new Color(rand()<.4?0x867469:0x888686).multiplyScalar((.53+.99*rand())*(dry<0?.47:1))
    const top=new V(x+.12*r,y+.45*r,z)
    const a=rand()*PI
    const ring=(j:number,h:number)=>{
      const u=cos(j*PI/3),w=sin(j*PI/3)*.71
      const f=r*(1.08-.41*h)
      return new V(x+f*(u*cos(a)-w*sin(a)),y+r*(.91*h-.647),z+f*(u*sin(a)+w*cos(a)))
    }
    for(let j=0;j<6;j++){
      const l=ring(j,1),k=ring(j+1,1)
      b.tri(l,k,top,stone)
      b.quad(ring(j,0),l,k,ring(j+1,0),stone)
    }
  }
  const base=new Color(0x41351e)
  for(let i=0;i<2350;i++){
    const x=(rand()-.5)*39,z=(rand()<.5?-1:1)*(3.47+rand()*9.95)
    const y=fordBed(x,z)
    if(y+fordGrade*z<.146||sin(2.4*x+.82*z)+cos(1.91*z-x)<-.34-rand())continue
    const height=.13+.267*rand()
    const blade=new Color(rand()<.25?0xb09a54:0x829043).multiplyScalar(.55+.66*rand())
    for(let j=0;j<8;j++){
      const a=rand()*PI*2,u=cos(a),w=sin(a),h=height*(.46+.62*rand())
      const c=new V(x+.078*u,y-.062,z+.078*w)
      b.vertex(c,base)
      b.vertex(new V(c.x+.032*w,c.y,c.z-.032*u),base)
      b.vertex(new V(c.x+h*(u*.62+.17),y+h,c.z+h*w*.64),blade)
    }
    if(rand()<.094)ferns.push({kind:'fern',root:new V(x,y-.038,z),height:.17+.61*height,
      distance:Math.max(3,Math.hypot(x,z)-4)})
    if(rand()<.133){
      const tip=new V(x+.05,y+height+.01,z+.045)
      b.tri(new V(x,y-.03,z),new V(x+.014,y-.03,z+.012),tip,0x535a22)
      const tint=rand()<.63?0xffc544:0xfce9cc
      for(let j=0;j<5;j++){
        const petal=(a:number)=>new V(tip.x+.029*cos(a),tip.y+.017,tip.z+.029*sin(a))
        b.tri(tip,petal(1.257*j),petal(1.257*j+1.05),tint)
      }
    }
  }
  return {geometry:b.geometry(false),ferns}
}

/** The caller owns the solver terrain and film. Grid vertices map one-to-one to cells. */
export function createFordGround(scene:Scene,geometry:PlaneGeometry,wetness:StorageBufferAttribute,
  sunAt:(p:Node<'vec3'>)=>Node<'float'>,banks?:ReturnType<typeof fordBanks>,high=false){
  if(wetness.count!==geometry.attributes.position.count||wetness.itemSize!==1)
    throw RangeError('Ford needs one wetness value per terrain vertex')
  const film=varying(storage(wetness,'float').toReadOnly().element(vertexIndex))
  const lit=sunAt(positionWorld)
  const mat=new MeshBasicNodeMaterial()
  mat.colorNode=material({p:positionWorld,n:normalWorld,eye:cameraPosition,film,s:lit}) as Node<'vec3'>
  const gravel=high?streamBed(mat,0,fordGrade):undefined
  const bed=new Mesh(geometry,mat)
  const border=new MeshBasicNodeMaterial({side:DoubleSide})
  border.colorNode=herbs({p:positionWorld,tint:attribute('color','vec3'),s:lit}) as Node<'vec3'>
  const verge=new Mesh((banks??fordBanks()).geometry,border)
  bed.name='Ford gravel'
  verge.name='Alpine verge'
  scene.add(bed,verge)
  return {ready:gravel?.ready,update:gravel?.update,dispose(){
    gravel?.dispose()
    scene.remove(bed,verge)
    mat.dispose()
    border.dispose()
    verge.geometry.dispose()
  }}
}
