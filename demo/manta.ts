import {
  DataTexture,DoubleSide,LinearFilter,Mesh,MeshBasicNodeMaterial,RedFormat,
  Vector3 as V,type Node,type Scene,
} from 'three/webgpu'
import {
  attribute,cameraPosition,normalGeometry,positionGeometry,positionWorld,modelWorldMatrix,vec4,varying,wgsl,smoothstep,texture,uniform,vec2,wgslFn,
} from 'three/tsl'
import {SUN} from '../src/waves'
import {chords,halfRows,mantaGeometry,span} from './manta-geometry'

const {PI,sin,cos,abs,min,max,atan2,exp}=Math
const tau=2*PI
const radius=1.24,run=10.25,arc=PI*radius,lap=2*(run+arc)
export const mantaPeriod=tau/.26
const speed=lap/mantaPeriod
const smooth=(x:number)=>{x=max(0,min(1,x));return x*x*(3-2*x)}

function course(time:number,p:V){
  const a=time*.26
  const s=((speed*time+6.93)%lap+lap)%lap
  const h=s%(run+arc),side=s<run+arc?1:-1
  const u=min(PI,max(0,(h-run)/radius))
  const l=min(run,h)
  const z=-5.875+side*(l-run*.5+radius*sin(u))
  const bank=1-smooth(min(l,run-l)/2.9)
  const x=.395*sin(.52*z)+side*cos(u)*(.625+.615*bank)
  return p.set(x,-3.61+.24*cos(2*a-.8)+.156*sin(3*a+.4)+.047*cos(a*9)+.48*exp(-((sin(.5*a-1.18)/.219)**2)),z)
}
export interface MantaPose {x:number;y:number;z:number;yaw:number;pitch:number;roll:number}
const p0=new V(),p1=new V(),p2=new V()
export function mantaPose(t:number,out:MantaPose={x:0,y:0,z:0,yaw:0,pitch:0,roll:0}){
  course(t,p0);course(t-.37,p1);course(t+.37,p2)
  const dx=p2.x-p1.x,dz=p2.z-p1.z
  const before=atan2(p0.x-p1.x,p0.z-p1.z),after=atan2(p2.x-p0.x,p2.z-p0.z)
  const turn=atan2(sin(before-after),cos(before-after))
  out.x=p0.x;out.y=p0.y;out.z=p0.z
  out.yaw=atan2(dx,dz)
  out.pitch=atan2(p1.y-p2.y,Math.hypot(dx,dz))*.73
  out.roll=1.33*turn+.038*sin(t*.78)
  return out
}

const eyeDefault=new V(),targetDefault=new V()
const cameraPose=mantaPose(0)
const camera={eye:eyeDefault,target:targetDefault}
/** Borrowed vectors, reused on subsequent calls. Track from slightly
 * above to show the shoulder blazes, banking into profile on the bends. */
export function mantaCamera(time:number,eye=eyeDefault,target=targetDefault){
  course(time,target)
  const spin=mantaPose(time,cameraPose)
  const profile=sin(spin.yaw)**2
  const reverse=.5-.5*cos(spin.yaw)
  eye.set(target.x-1.08+.4*sin(time*.32),-.81+.12*sin(time*.68),target.z+3.2+1.35*profile+1.84*reverse**2)
  target.z+=1.26*reverse-.15
  target.x-=.14*sin(spin.yaw)
  camera.eye=eye;camera.target=target
  return camera
}

// The projected span shortens as the disc flexes. The travelling wave
// lags along the chord and across the span, with a shallower stroke on
// banked turns. The CPU only evaluates this function at the shadow knots.
export function mantaPoint(p:V,t:number,roll:number){
  const epoch=t*9*.26+.26*sin(t*.52)
  const bank=1-.49*min(1,abs(roll)*1.9)
  let {x,y,z}=p
  const r=abs(x)
  if(r>.396){
    const length=r-.396,u=length/(span-.396)
    const phase=epoch-1.24*u+.91*z+.11*x
    const theta=bank*(.65*sin(phase)+.06)*u**.76
    x=Math.sign(x)*(.396+length*(1-.54*theta*theta)-y*theta*.8)
    y+=length*sin(theta)
    z+=.085*u*u*cos(phase+.82)
  }
  if(z< -1.04){
    const u=(-z-1.04)/1.728
    x+=u*u*(.25*sin(1.82*t-u*2.84)-.83*roll)
    y+=.119*u*sin(epoch-2.41*u)
  }
  if(z>.67){
    const u=smooth((z-.67)/.63)
    x+=u*(.042*sin(t*1.04)*Math.sign(x)+.033*cos(epoch))
    y+=u*(.047*sin(t*1.56+.61*x)+.051*sin(epoch))
  }
  return p.set(x,y,z)
}

const deformation=wgsl(`
fn swimDisc(p:vec3f,t:f32,roll:f32)->vec3f{
  var q=p;
  let epoch=2.34*t+.26*sin(.52*t);
  let bank=1.-.49*min(1.,abs(roll)*1.9);
  if(abs(p.x)>.396){
    let arm=abs(p.x)-.396;
    let u=arm/(2.24-.396);
    let phase=epoch-1.24*u+.91*p.z+.11*p.x;
    let theta=bank*(.65*sin(phase)+.06)*pow(u,.76);
    q.x=sign(p.x)*(.396+arm*(1.-.54*theta*theta)-p.y*theta*.8);
    q.y+=arm*sin(theta);
    q.z+=.085*u*u*cos(phase+.82);
  }
  if(q.z< -1.04){
    let u=(-q.z-1.04)/1.728;
    q.x+=u*u*(.25*sin(1.82*t-u*2.84)-.83*roll);
    q.y+=.119*u*sin(epoch-2.41*u);
  }
  if(q.z>.67){
    let u=smoothstep(.67,1.30,q.z);
    q.x+=u*(.042*sin(t*1.04)*sign(q.x)+.033*cos(epoch));
    q.y+=u*(.047*sin(t*1.56+.61*q.x)+.051*sin(epoch));
  }
  return q;
}`)
const bend=wgslFn(`fn flexDisc(p:vec3f,t:f32,roll:f32)->vec3f{
  return swimDisc(p,t,roll);
}`,[deformation])
const normal=wgslFn(`fn flexNormal(p:vec3f,n:vec3f,q:vec3f,t:f32,roll:f32)->vec3f{
  let axis=select(vec3f(1.,0.,0.),vec3f(0.,1.,0.),abs(n.x)>.88);
  let a=cross(n,axis)*.002;
  let b=cross(n,a);
  let du=swimDisc(p+a,t,roll)-q;
  let dv=swimDisc(p+b,t,roll)-q;
  let dir=cross(du,dv);
  return dir*inverseSqrt(max(1.e-18,dot(dir,dir)));
}`,[deformation])

// Project the deforming disc along exactly the same mean refracted ray
// as the four caustic layers. Scan convert the upper skin at low resolution
// in body-centred coordinates. No scene copy or receiver geometry.
const sun=new V(...SUN.reef).normalize()
const down=new V(sun.x,0,sun.z).multiplyScalar(-1/Math.sqrt(1.333**2-1+sun.y*sun.y))
export function mantaShadow(mesh:Mesh){
  const size=96
  const pixels=new Uint8Array(size*size),temp=new Uint16Array(size*size)
  const map=new DataTexture(pixels,size,size,RedFormat)
  map.minFilter=map.magFilter=LinearFilter
  const p=new V()
  const coords=new Float32Array(2*(halfRows+1)*6)
  function tri(a:number,b:number,c:number){
    const ax=coords[a],ay=coords[a+1],bx=coords[b],by=coords[b+1],cx=coords[c],cy=coords[c+1]
    const lo=max(0,Math.ceil(min(ay,by,cy))),hi=min(size-1,Math.floor(max(ay,by,cy)))
    for(let j=lo;j<=hi;j++){
      let left=size,right=0
      if((ay>j)!==(by>j)){const x=ax+(bx-ax)*(j-ay)/(by-ay);left=min(left,x);right=max(right,x)}
      if((by>j)!==(cy>j)){const x=bx+(cx-bx)*(j-by)/(cy-by);left=min(left,x);right=max(right,x)}
      if((cy>j)!==(ay>j)){const x=cx+(ax-cx)*(j-cy)/(ay-cy);left=min(left,x);right=max(right,x)}
      for(let k=max(0,Math.ceil(left));k<=min(size-1,right);k++)pixels[j*size+k]=255
    }
  }
  return {map,update(t:number,roll:number){
    const pos=mesh.geometry.attributes.position
    pixels.fill(0)
    const row=halfRows+1
    for(let j=0;j<=5;j++)for(let i=0;i<row;i++){
      const k=j*row+i
      p.fromBufferAttribute(pos,(j*chords/5)*(2*halfRows+1)+i*2)
      mantaPoint(p,t,roll).applyQuaternion(mesh.quaternion)
      coords[k*2]=(p.x+down.x*p.y)*size/6+size*.5-.5
      coords[k*2+1]=(p.z+down.z*p.y)*size/6+size*.5-.5
      if(i&&j){
        const a=2*(k-row-1),b=2*(k-row),c=2*k,d=2*k-2
        tri(a,b,c);tri(a,c,d)
      }
    }
    for(let i=2;i<pixels.length-2;i++)
      temp[i]=pixels[i-2]+pixels[i+2]+4*(pixels[i-1]+pixels[i+1])+6*pixels[i]
    for(let i=2*size;i<pixels.length-2*size;i++)
      pixels[i]=(temp[i-2*size]+temp[i+2*size]+4*(temp[i-size]+temp[i+size])+6*temp[i])>>8
    map.needsUpdate=true
  }}
}

const stipple=wgsl(`
fn dermis(uv:vec2f)->f32{
  let b=fract(uv);
  let w=b*b*(3.-2.*b);
  let q=fract(dot(floor(uv),vec2f(.1937,.4171))+vec4f(0.,.1937,.4171,.6108));
  let f=fract((q+13.13)*q*198.3);
  return mix(mix(f.x,f.y,w.x),mix(f.z,f.w,w.x),w.y);
}
`)
const skin=wgslFn(`fn mantaSkin(p:vec3f,q:vec3f,n:vec3f,eye:vec3f,kind:f32,flux:f32)->vec3f{
  let v=normalize(eye-p);
  let face=n*inverseSqrt(max(1e-12,dot(n,n)))*select(-1.,1.,dot(n,v)>0.);
  let source=normalize(vec3f(-.45,.82,-.36));
  let uv=q.xz;
  let x=abs(q.x);
  let z=q.z;
  let soft=clamp(length(fwidth(q)),.003,.05);
  let fine=1.-smoothstep(.006,.026,soft);
  let grain=dermis(uv*vec2f(21.,28.)+.32*q.y);
  let pores=mix(.5,dermis(uv*vec2f(75.,91.)+q.y*31.),fine);
  let grit=(pores-.5)*1.4+(grain-.5);
  let folds=dermis(uv*8.3+grain*.32);
  let warp=.031*cos(13.*x+8.*z)+.014*sin(31.*z-12.*x)+.011*grit;
  let shoulder=x+.058*cos(z*7.)+.43*z+warp+.063*(folds-.5);
  let blaze=smoothstep(.367,.441,shoulder)*(1.-smoothstep(.64,.75,shoulder))
    *smoothstep(-.27,.22,z-.53*x+.53+warp)*(1.-smoothstep(.43,.61,z+.27*x+warp));
  let trailing=-1.057+.541*(x/2.24)+.314*pow(x/2.24,7.);
  let crescent=1.-smoothstep(.015,.062,abs(z-trailing+.91*warp));
  let mottles=sin(14.*x+4.8*z)*cos(z*13.-7.*q.x)+.63*sin(29.*z+4.*q.x)+.29*grit;
  let lines=sin(94.*z+34.*x+.75*mottles);
  let dark=vec3f(.016,.031,.051)*(.68+.65*folds+.27*mottles+.12*lines);
  let dotsTop=smoothstep(.78,.941,grain+.11*grit)*smoothstep(.24,.87,x)*(.42+.58*folds);
  let porcelain=vec3f(.83,.845,.797);
  var pigment=mix(dark,vec3f(.456,.522,.498),saturate(blaze*(.63+.086*mottles+.21*grit)+.21*crescent+.33*dotsTop));
  if(kind>.5&&kind<1.5){
    let d=uv*vec2f(8.6,10.1)+vec2f(.53*sin(z*11.),.63*sin(q.x*8.));
    let id=floor(d);
    let hash=fract(sin(dot(id,vec2f(57.4,17.9)))*1134.55);
    let spot=length(fract(d)-vec2f(.32+.36*hash,.53+.24*cos(hash*32.)));
    let dots=(1.-smoothstep(.051,.117+soft*4.,spot-.119*hash))*smoothstep(.42,.82,hash);
    let scattered=dots*smoothstep(-1.,-.38,z+.31)*(1.-smoothstep(.68,1.32,x+z*.33));
    let back=1.-smoothstep(.017,.111,z-trailing+.65*warp);
    let tip=smoothstep(1.69,2.23,x+.69*warp);
    let ventral=mix(porcelain,vec3f(.32,.407,.46),saturate(tip+.54*back));
    pigment=mix(ventral,dark,saturate(.95*scattered+.095*grit+.12*back));
  }else if(kind>1.5&&kind<2.5){
    let sieve=smoothstep(.57,.94,sin(149.*q.x+q.y*17.))*(1.-smoothstep(.703,.764,z));
    pigment=vec3f(.015,.007,.013)+sieve*vec3f(.061,.034,.032);
  }else if(kind>2.5&&kind<3.5){
    pigment=mix(dark,porcelain,.32*smoothstep(.73,.81,z)*(1.-smoothstep(.31,.36,x)));
  }else if(kind>3.5&&kind<4.5){
    pigment=vec3f(.001,.002,.003);
  }else if(kind>4.5&&kind<5.5){
    pigment=vec3f(.61,.425,.136);
  }else if(kind>5.5&&kind<6.5){
    pigment=vec3f(2.3);
  }else if(kind>6.5&&kind<8.5){
    let margin=1.-smoothstep(-.059,.012,q.y+.061*(z-.74)+.026*grit);
    pigment=mix(dark,porcelain,select(.025+.35*margin,.14+.41*margin,kind>7.5));
  }else if(kind>8.5&&kind<9.5){
    pigment=vec3f(.007,.012,.017);
  }else if(kind>9.5&&kind<10.5){
    pigment=porcelain*.44;
  }else if(kind>10.5&&kind<12.5){
    pigment=select(dark*.46,porcelain*.69,kind>11.5);
  }else if(kind>12.5){
    pigment=mix(dark,porcelain,.16+.31*smoothstep(.83,1.26,z));

  }
  let direct=saturate(dot(face,source));
  let edge=pow(1.-saturate(dot(face,v)),3.7);
  let shine=pow(saturate(dot(face,normalize(v+source))),74.);
  let ambient=vec3f(.235,.448,.54)*(.93+.21*face.y);
  let key=vec3f(.92,1.,.86)*(.31+flux*1.31);
  let underside=select(1.,.23,kind>.5&&kind<1.5);
  let fill=pigment*underside*(ambient+key*direct)*(.96+.22*grit+.097*(folds-.5));
  return fill+vec3f(.11,.256,.34)*edge*(.26+.39*direct)+shine*key*select(.041,.51,kind>3.5&&kind<6.5);
}`,[stipple])

export function createManta(scene:Scene,light:(p:Node<'vec3'>)=>Node<'float'>){
  const geometry=mantaGeometry()
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const elapsed=uniform(0),angle=uniform(0)
  const deformed=bend(positionGeometry,elapsed,angle) as Node<'vec3'>
  const axis=normal(positionGeometry,normalGeometry,deformed,elapsed,angle) as Node<'vec3'>
  material.positionNode=deformed
  const facing=varying(modelWorldMatrix.mul(vec4(axis,0)).xyz)
  material.colorNode=skin(positionWorld,attribute('anatomy','vec3'),facing,cameraPosition,
    attribute('skin','float'),light(positionWorld)) as Node<'vec3'>
  const animal=new Mesh(geometry,material)
  animal.name='Reef manta'
  animal.frustumCulled=false
  const projection=mantaShadow(animal)
  const center=animal.position,forward=new V()
  const origin=uniform(center)
  const pose=mantaPose(0)
  let last=NaN,disposed=false
  function update(time:number){
    if(disposed)throw Error('Manta disposed')
    if(!Number.isFinite(time))throw RangeError('Invalid manta time')
    if(time===last)return
    const {x,y,z,yaw,pitch,roll}=mantaPose(time,pose)
    center.set(x,y,z)
    animal.rotation.set(pitch,yaw,roll,'YXZ')
    forward.set(0,0,1).applyQuaternion(animal.quaternion)
    elapsed.value=time%mantaPeriod
    angle.value=roll
    projection.update(elapsed.value,roll)
    last=time
  }
  update(0)
  scene.add(animal)
  return {
    center,forward,update,
    light(p:Node<'vec3'>){
      const q=p.sub(origin)
      const projected=q.xz.add(vec2(down.x,down.z).mul(q.y)).div(6).add(.5)
      const umbra=texture(projection.map,projected).x.mul(smoothstep(.06,.55,q.y.negate()))
      return light(p).mul(umbra.mul(-.86).add(1))
    },
    dispose(){
      if(disposed)return
      disposed=true
      animal.removeFromParent()
      projection.map.dispose()
      geometry.dispose();material.dispose()
    },
  }
}
