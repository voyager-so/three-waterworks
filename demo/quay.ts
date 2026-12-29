import {
  BackSide, DoubleSide, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry,
  type Node, type Scene, type StorageBufferAttribute, Vector3,
} from 'three/webgpu'
import {attribute,cameraPosition,positionWorld,storage,uint,uniform,vec2,varying,wgsl,wgslFn} from 'three/tsl'
import {Batch} from './assets-geometry'

type Light=(p:Node<'vec3'>)=>Node<'float'>
const street=wgsl(`
fn portHash(p:vec2f)->f32{
  var q=fract(p.xyy*vec3f(.1031,.11369,.13787));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn portNoise(p:vec2f)->f32{
  let i=floor(p);
  let a=fract(p);
  let w=a*a*(3.-2.*a);
  return mix(mix(portHash(i),portHash(i+vec2f(1.,0.)),w.x),
    mix(portHash(i+vec2f(0.,1.)),portHash(i+1.),w.x),w.y);
}
fn portSky(ray:vec3f,sun:vec3f)->vec3f{
  let dotS=saturate(dot(ray,sun));
  let atmosphere=mix(vec3f(.83,.89,.91),vec3f(.074,.229,.45),smoothstep(-.04,.58,ray.y));
  let q=ray.xz/max(.05,ray.y);
  let streak=portNoise(q*vec2f(.47,1.41))+.36*portNoise(q*vec2f(1.14,3.3));
  let cirrus=.38*smoothstep(.8,1.21,streak)*smoothstep(.03,.28,ray.y);
  return mix(atmosphere,vec3f(1.65,1.25,.88),cirrus)
    +vec3f(1.,.72,.45)*(.63*pow(dotS,8.)+2.4*pow(dotS,180.)+7.*smoothstep(.99989,.99996,dotS));
}
`)
const sky=wgslFn(`fn quaySky(p:vec3f,eye:vec3f,sun:vec3f)->vec3f{
  return portSky(normalize(p-eye),sun);
}`,[street])
const cobbles=wgslFn(`fn quayRoad(p:vec3f,eye:vec3f,lit:f32,water:f32,sun:vec3f,gap:f32)->vec3f{
  let uv=p.xz;
  let stone=portNoise(uv*2.77);
  let nicks=portNoise(uv*22.);
  let moss=portNoise(uv*.73);
  let left=abs(p.x);
  let edge=abs(left-4.73);
  let drain=edge<.34;
  let border=abs(left-3.98)<.12;
  let scale=select(vec2f(.512,.282),vec2f(.29,.68),border||drain);
  let q=uv/scale;
  let xy=vec2f(q.x+.5*floor(q.y)+.12*portHash(vec2f(floor(q.y),.1)),q.y);
  let jitter=portHash(floor(xy));
  let dhex=fract(xy)-.5;
  let bevel=(.5-abs(dhex))*scale;
  let separation=min(bevel.x,bevel.y)+.014*(nicks-.56);
  let width=max(.002,.63*length(fwidth(uv)));
  let block=mix(smoothstep(.007-width,.011+width,separation),.9,smoothstep(.029,.108,width));
  let chip=(1.-smoothstep(.004,.027+width,separation))*(1.-smoothstep(.006,.042,width));
  let bevelXY=select(vec2f(0.,sign(dhex.y)),vec2f(sign(dhex.x),0.),bevel.x<bevel.y);
  let slope=bevelXY*.37*chip+.058*vec2f(stone-.5,nicks-.5);
  let area=cross(dpdx(p),dpdy(p));
  let paving=area*sign(area.y)*inverseSqrt(max(1e-22,dot(area,area)));
  let n=normalize(paving+vec3f(slope.x,0.,slope.y));
  let dry=mix(vec3f(.241,.172,.121),vec3f(.435,.375,.299),jitter);
  let binding=vec3f(.112,.088,.061)*(.64+.72*nicks);
  let wheelMarks=smoothstep(.0,.21,abs(left-1.12))*.16+.84;
  let granite=mix(dry,vec3f(.141,.123,.101),select(.0,.85,border||drain));
  let base=mix(binding,granite,block)*wheelMarks*(.57+.33*stone+.21*nicks+.27*moss);
  let slots=abs(fract(uv.y*8.)-.5);
  let grate=select(.0,1.,drain&&abs(fract(uv.y*.38)-.5)<.16);
  let bars=mix(.07,.88,smoothstep(.265-width*5.,.3+width*5.,slots));
  let drainColor=mix(vec3f(.035,.043,.045)*bars,base,smoothstep(.27,.31,edge));
  // Mortar holds a continuous film as the stone faces dry.
  let wet=smoothstep(.01,.91,water*(1.04+.4*chip)+.21*water*(moss+stone-1.));
  let albedo=mix(base,drainColor,grate)*(1.-wet*(.36+.25*stone));
  let v=normalize(eye-p);
  let r=reflect(-v,n);
  let key=vec3f(1.68,1.27,.82);
  let travel=(p.z+19.)/(-sun.z);
  let gateX=p.x+travel*sun.x;
  let gateY=p.y+travel*sun.y;
  let gateShade=smoothstep(gap-.08,gap+.08,abs(gateX))*(1.-smoothstep(5.2,5.4,abs(gateX)))*
    (1.-smoothstep(3.34,3.51,gateY))*smoothstep(.0,.2,travel);
  let exposure=lit*(1.-gateShade);
  let skyFactor=.38+.62*exposure;
  let diffuse=vec3f(.255,.332,.407)*(.75+.25*skyFactor);
  let body=albedo*(diffuse+key*exposure*saturate(dot(n,sun)));
  let f=.032+.74*pow(1.-saturate(dot(n,v)),5.);
  let shine=skyFactor*portSky(r,sun)*(.06+wet*.88)*f;
  return body+shine+key*exposure*pow(saturate(dot(r,sun)),91.)*(.055+.9*wet);
}`,[street])

const coat=wgslFn(`fn gatePaint(p:vec3f,eye:vec3f,sun:vec3f,c:vec3f,lit:f32)->vec3f{
  let v=normalize(eye-p);
  let a=cross(dpdx(p),dpdy(p));
  let n=a*sign(dot(v,a))*inverseSqrt(max(1e-19,dot(a,a)));
  let r=reflect(-v,n);
  let dulled=portNoise(p.xy*vec2f(21.,1.8));
  let stain=portNoise(p.xy*4.15);
  let oxide=smoothstep(.18,.81,stain+.31*dulled-.53*(p.y-1.36));
  let paint=mix(c,vec3f(.099,.031,.01),oxide*.68)*(.73+.31*dulled+.15*stain);
  let shine=pow(saturate(dot(sun,r)),67.)*lit;
  let light=vec3f(.34,.41,.52)*(.65+.39*n.y)+vec3f(1.56,1.23,.91)*lit*saturate(dot(n,sun));
  return paint*light+.46*shine+portSky(r,sun)*(.036+.18*pow(1.-saturate(dot(n,v)),3.));
}`,[street])

// One hinged-looking leaf with a straight sliding track. The two leaves
// share a geometry and paint shader. Both panels retract into the masonry.
function gateLeaf(radius:number){
  const g=new Batch()
  const box=(x:number,y:number,z:number,w:number,h:number,d:number,tint:number)=>{
    const p=Array.from({length:8},(_,i)=>new Vector3(
      x+(i&1?.5:-.5)*w,y+(i&2?.5:-.5)*h,z+(i&4?.5:-.5)*d))
    for(const [a,b,c,d] of [[0,2,3,1],[4,5,7,6],[0,4,6,2],[1,3,7,5],[0,1,5,4],[2,6,7,3]])
      g.quad(p[a],p[b],p[c],p[d],tint)
  }
  const steel=0x244e54,trim=0x17353f,brass=0xe6a338
  box(radius/2,2.04,0,radius,2.8,.21,steel)
  for(let k=0;k<=6;k++){
    const x=.069+(radius-.138)*k/6
    box(x,2.04,.14,.081,2.79,.121,trim)
    box(x,2.04,.207,.119,2.79,.026,steel)
    for(let i=0;i<8;i++)g.rod(new Vector3(x,.88+.341*i,.21),new Vector3(x,.88+.341*i,.24),.022,0x98a297,.022,6)
  }
  for(const y of [.87,2.06,3.35]){
    box(radius/2,y,.25,radius,.135,.17,trim)
    box(radius/2,y+.034,.344,radius,.062,.022,y>3?brass:steel)
  }
  for(let k=0;k<2;k++){
    const x=k*radius/2+.07
    g.rod(new Vector3(x,3.22,.269),new Vector3(x+radius/2-.14,2.16,.269),.072,steel,.072,6)
    g.rod(new Vector3(x,.94,.269),new Vector3(x+radius/2-.14,1.97,.269),.072,steel,.072,6)
  }
  box(.098,2.05,.296,.16,2.78,.249,trim)
  for(let i=0;i<10;i++){
    const y=.73+i*.27
    g.quad(new Vector3(.02,y,.425),new Vector3(.176,y+.06,.425),
      new Vector3(.176,y+.19,.425),new Vector3(.02,y+.13,.425),brass)
  }
  return g.geometry(false)
}

export function createQuay(scene:Scene,sample:Light,direction:Vector3,
  wetness:StorageBufferAttribute,width:number,height:number,dx:number,radius:number,gateZ:number){
  const sun=uniform(direction.clone().normalize())
  const gap=uniform(0)
  const skyMat=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false})
  skyMat.colorNode=sky({p:positionWorld,eye:cameraPosition,sun}) as Node<'vec3'>
  const vault=new Mesh(new SphereGeometry(600,32,20),skyMat)
  vault.renderOrder=-100
  const bed=new PlaneGeometry(width*dx,height*dx,width,height).rotateX(-Math.PI/2)
  const pos=bed.getAttribute('position')
  for(let i=0;i<pos.count;i++)pos.setY(i,-.04*pos.getZ(i))
  // Interpolate wetness from cell centres to the four vertices of each slab.
  const film=storage(wetness,'float').toReadOnly()
  const cell=positionWorld.xz.div(dx).add(vec2(.5*width,.5*height)).round()
  const tap=(x:number,z:number)=>{
    const ij=cell.add(vec2(x,z)).clamp(0,1e6)
    return film.element(uint(ij.y.min(height-1)).mul(uint(width)).add(uint(ij.x.min(width-1))))
  }
  const moisture=varying(tap(-1,-1).add(tap(0,-1)).add(tap(-1,0)).add(tap(0,0)).mul(.25))
  const mat=new MeshBasicNodeMaterial()
  mat.colorNode=cobbles({p:positionWorld,eye:cameraPosition,lit:sample(positionWorld),water:moisture,sun,gap}) as Node<'vec3'>
  const floor=new Mesh(bed,mat)
  floor.name='Quayside paving'
  const leaf=gateLeaf(radius)
  const iron=new MeshBasicNodeMaterial({side:DoubleSide})
  iron.colorNode=coat({p:positionWorld,eye:cameraPosition,sun,c:attribute('color','vec3'),
    lit:sample(positionWorld)}) as Node<'vec3'>
  const left=new Mesh(leaf,iron),right=new Mesh(leaf,iron)
  left.scale.x=-1
  left.position.z=right.position.z=gateZ
  left.name='West sluice'
  right.name='East sluice'
  scene.add(vault,floor,left,right)
  return {
    update(fraction:number){
      gap.value=radius*fraction
      left.position.x=-gap.value
      right.position.x=gap.value
    },
    dispose(){
      scene.remove(vault,floor,left,right)
      for(const item of [vault.geometry,skyMat,bed,mat,leaf,iron])item.dispose()
    },
  }
}
