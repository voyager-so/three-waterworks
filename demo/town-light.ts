import { DataTexture, DoubleSide, LinearFilter, MeshBasicNodeMaterial, RedFormat, Vector3, type BufferGeometry, type Node } from 'three/webgpu'
import { attribute, float, cameraPosition, positionWorld, texture, uniform, vec2, vec4, wgsl, wgslFn } from 'three/tsl'

export const townSun=new Vector3(-.5,.55,-.68).normalize()
const resolution=1024
const step=64/resolution
const originX=-24,originZ=-26

/** Project the static architecture down sun rays. No per-frame shadow
 * render or dependency on renderer shadow settings. Red stores height
 * along each ray, from -2 to 20 m, at 6.25 cm horizontal spacing. */
export function bakeTown(g:BufferGeometry){
  const a=g.attributes.position.array
  const heights=new Uint8Array(resolution**2)
  const sx=townSun.x/townSun.y,sz=townSun.z/townSun.y
  const x=(i:number)=>(a[i]-sx*a[i+1]-originX)/step-.5
  const z=(i:number)=>(a[i+2]-sz*a[i+1]-originZ)/step-.5
  // Rasterise a single horizontal span per row. Thin, diagonal ironwork
  // and cornices would otherwise scan mostly empty bounding boxes.
  for(let i=0;i<a.length;i+=9){
    let l=i,m=i+3,h=i+6
    if(z(m)<z(l)){const t=l;l=m;m=t}
    if(z(h)<z(l)){const t=l;l=h;h=t}
    if(z(h)<z(m)){const t=m;m=h;h=t}
    const ax=x(l),az=z(l),bx=x(m),bz=z(m),cx=x(h),cz=z(h)
    const area=(bx-ax)*(cz-az)-(bz-az)*(cx-ax)
    if(Math.abs(area)<1e-7)continue
    const z0=Math.max(0,Math.ceil(az)),z1=Math.min(resolution,Math.ceil(cz))
    const da=(cx-ax)/(cz-az)
    const db=bz===az?0:(bx-ax)/(bz-az)
    const dc=cz===bz?0:(cx-bx)/(cz-bz)
    const dy=((a[m+1]-a[l+1])*(cz-az)-(a[h+1]-a[l+1])*(bz-az))/area
    const rise=(a[h+1]-a[l+1])/(cz-az)
    for(let v=z0;v<z1;v++){
      const left=ax+(v-az)*da,right=v<bz?ax+(v-az)*db:bx+(v-bz)*dc
      const x0=Math.max(0,Math.ceil(Math.min(left,right)))
      const x1=Math.min(resolution-1,Math.floor(Math.max(left,right)))
      let y=a[l+1]+(v-az)*rise+(x0-left)*dy
      const row=v*resolution
      for(let u=x0;u<=x1;u++,y+=dy){
        const code=Math.round((y+2)*255/22)
        if(code>heights[row+u])heights[row+u]=Math.min(code,255)
      }
    }
  }
  const map=new DataTexture(heights,resolution,resolution,RedFormat)
  map.magFilter=map.minFilter=LinearFilter
  map.needsUpdate=true
  return map
}

const shade=wgslFn(`fn portShadow(uv:vec2f,y:f32,taps:vec4f)->f32{
  let mask=smoothstep(vec4f(.076),vec4f(.206),22.*taps-vec4f(2.+y));
  let margin=min(uv,1.-uv);
  return 1.-smoothstep(0.,.045,min(margin.x,margin.y))*dot(mask,vec4f(.25));
}`)
export function townVisibility(map:DataTexture){
  const field=texture(map)
  const delta=vec2(townSun.x/townSun.y,townSun.z/townSun.y)
  return (p:Node<'vec3'>)=>{
    const uv=p.xz.sub(delta.mul(p.y)).sub(vec2(originX,originZ)).div(64)
    const tap=(x:number,z:number)=>field.sample(uv.add(vec2(x/resolution,z/resolution))).level(float(0)).r
    return shade({uv,y:p.y,taps:vec4(tap(-.86,.27),tap(-.27,-.86),tap(.86,-.27),tap(.27,.86))}) as Node<'float'>
  }
}

const pigment=wgsl(`
fn limeHash(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.103,.0973,.1079));
  q+=dot(q,q.yzx+31.71);
  return fract((q.x+q.y)*q.z);
}
fn limeNoise(p:vec2f)->f32{
  let i=floor(p);
  let f=fract(p);
  let w=f*f*(3.-2.*f);
  return mix(mix(limeHash(i),limeHash(i+vec2f(1.,0.)),w.x),
    mix(limeHash(i+vec2f(0.,1.)),limeHash(i+1.),w.x),w.y)-.5;
}`)
const finish=wgslFn(`fn ligurianLight(p:vec3f,c:vec3f,eye:vec3f,sun:vec3f,direct:f32,kind:f32)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  let v=normalize(eye-p);
  let n=a*sign(dot(a,v))*inverseSqrt(max(dot(a,a),1e-22));
  let pixel=length(fwidth(p));
  let wall=vec2f(p.x+p.z,p.y+p.z*n.y*n.y);
  let q=wall+.01*vec2f(limeNoise(wall*3.5),limeNoise(wall*3.1+7.2));
  let mottling=limeNoise(q*1.9);
  let chip=limeNoise(q*9.3+.76*mottling);
  let dust=limeNoise(q*39.+.65*chip)*(1.-smoothstep(.006,.038,pixel));
  let height=p.y+.04*p.z;
  let wet=1.-smoothstep(.36,1.19,height+.3*mottling+.14*chip);
  let id=i32(round(kind));
  var base=c;
  let rough=.26*mottling+.23*chip+.32*dust;
  if(id==1){
    let flake=1.-smoothstep(-.39,-.2,chip*.42+mottling+.38*dust);
    base=mix(c,c*.55+vec3f(.063,.043,.029),flake*.8)*(1.+rough);
  }else if(id==2){
    let row=q.y*2.9;
    let block=vec2f(q.x*1.47+.5*floor(row),row);
    let joint=abs(fract(block)-.5);
    let groove=smoothstep(.44-.59*pixel,.49+.59*pixel,max(joint.x,joint.y));
    let grout=.7*groove*(1.-smoothstep(.05,.22,pixel));
    base=c*(.91+rough+.25*limeHash(floor(block))-.59*grout);
  }else if(id==3){
    let tile=vec2f(p.z*5.5,p.x*3.);
    let trough=cos(6.283185*tile.x);
    base=c*(.77+.19*trough+.24*limeHash(floor(tile))+.22*chip);
  }else if(id==4){
    let groove=abs(fract(q.y*12.)-.5);
    base=c*(.77+.68*groove+.2*chip);
  }else if(id==5){
    base=c*(1.+.37*chip+.24*mottling);
  }
  let ambient=mix(vec3f(.26,.194,.148),vec3f(.44,.53,.67),.5+.5*n.y);
  let sky=ambient*(.69+.41*smoothstep(.18,6.5,height));
  let key=vec3f(2.35,1.57,.84)*direct*saturate(dot(n,sun));
  let reflected=reflect(-v,n);
  let aging=1.-wet*.38;
  var color=base*(sky+key)*(aging+.08*smoothstep(1.,3.,height));
  if(id==6){
    color=mix(color,vec3f(.29,.36,.39),.42*smoothstep(.04,.76,reflected.y));
  }
  if(id==7){color=c*4.;}
  let d=distance(eye,p);
  let haze=1.-exp(-.009*max(0.,d-4.));
  return mix(color,vec3f(.72,.55,.408),haze);
}`,[pigment])

export function townMaterial(sunAt:ReturnType<typeof townVisibility>){
  const m=new MeshBasicNodeMaterial({side:DoubleSide})
  m.colorNode=finish({p:positionWorld,c:attribute('color','vec3'),eye:cameraPosition,
    sun:uniform(townSun),direct:sunAt(positionWorld),kind:attribute('finish','float')}) as Node<'vec3'>
  return m
}
