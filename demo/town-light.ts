import { DataTexture, DoubleSide, LinearFilter, MeshBasicNodeMaterial, RedFormat, Vector3, type StorageBufferAttribute, type BufferGeometry, type Node } from 'three/webgpu'
import { loadMasonry } from './materials/bay-maps'
import { storage, uint, attribute, float, cameraPosition, positionGeometry, positionWorld, texture, uniform, vec2, vec4, wgsl, wgslFn } from 'three/tsl'

export const townSun=new Vector3(-.5,.55,-.68).normalize()
export const marketSun=new Vector3(-.279,.19,-.978).normalize()
const resolution=1024
const step=64/resolution
const originX=-24
// A low sun projects the arch roof far down the beach. Follow its
// shadow, retaining the foreshore at the upstream end of the map.
export function shadowOriginZ(sun:Vector3){
  return Math.min(-6,-26+Math.max(0,-sun.z/sun.y-4)*5)
}

/** Project the static architecture down sun rays. No per-frame shadow
 * render or dependency on renderer shadow settings. Red stores height
 * along each ray, from -2 to 20 m, at 6.25 cm horizontal spacing. */
function project(g:BufferGeometry,heights:Uint8Array,sun:Vector3){
  const originZ=shadowOriginZ(sun)
  const a=g.attributes.position.array
  const sx=sun.x/sun.y,sz=sun.z/sun.y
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
}

export function bakeTown(g:BufferGeometry|BufferGeometry[],sun=townSun,
  map=new DataTexture(new Uint8Array(resolution**2),resolution,resolution,RedFormat)){
  const heights=map.image.data as Uint8Array
  heights.fill(0)
  for(const part of Array.isArray(g)?g:[g])project(part,heights,sun)
  map.magFilter=map.minFilter=LinearFilter
  map.needsUpdate=true
  return map
}

const shade=wgslFn(`fn portShadow(uv:vec2f,y:f32,taps:vec4f)->f32{
  let mask=smoothstep(vec4f(.076),vec4f(.206),22.*taps-vec4f(2.+y));
  let margin=min(uv,1.-uv);
  return 1.-smoothstep(0.,.045,min(margin.x,margin.y))*dot(mask,vec4f(.25));
}`)
// The headland is several metres up and the sun grazes the water.
// Project the wider solar footprint along the bearing of the light.
const penumbra=wgslFn(`fn inletShade(uv:vec2f,y:f32,axis:vec2f,map:texture_2d<f32>,smp:sampler)->f32{
  let along=normalize(axis);
  let across=vec2f(-along.y,along.x);
  var shadow=0.;
  for(var i=0;i<24;i++){
    let angle=f32(i)*2.399963;
    let v=(.265*along*cos(angle)+.118*across*sin(angle))*sqrt((f32(i)+.5)/24.);
    let h=textureSampleLevel(map,smp,uv+v/64.,0.).r*22.-2.;
    shadow+=smoothstep(.03,.34,h-y);
  }
  let margin=min(uv,1.-uv);
  return 1.-.985*smoothstep(0.,.045,min(margin.x,margin.y))*shadow/24.;
}`)
export function townVisibility(map:DataTexture,sun=townSun,soft=false){
  const originZ=shadowOriginZ(sun)
  const field=texture(map)
  const delta=vec2(sun.x/sun.y,sun.z/sun.y)
  return (p:Node<'vec3'>)=>{
    const uv=p.xz.sub(delta.mul(p.y)).sub(vec2(originX,originZ)).div(64)
    if(soft)return penumbra({uv,y:p.y,axis:delta,map:field,smp:field}) as Node<'float'>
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

export function townMaterial(sunAt:ReturnType<typeof townVisibility>,sun=townSun){
  const m=new MeshBasicNodeMaterial({side:DoubleSide})
  m.colorNode=finish({p:positionWorld,c:attribute('color','vec3'),eye:cameraPosition,
    sun:uniform(sun),direct:sunAt(positionWorld),kind:attribute('finish','float')}) as Node<'vec3'>
  return m
}

// Wind pulls at the free edge and leaves the wall attachment fixed.
const gust=wgslFn(`fn marketGust(p:vec3f,id:f32,t:f32)->vec3f{
  if(id!=9.){return p;}
  let free=saturate((6.12-abs(p.x))*.66);
  let pulse=sin(4.31*t-2.32*p.z)+.56*sin(7.92*t-4.21*p.z);
  let fold=sin(12.2*p.z+sin(6.08*t-p.z)+1.36*p.x);
  let flap=free*free*pulse;
  return p+vec3f(-sign(p.x)*.034*flap,.058*flap+.031*fold*free,.017*flap);
}`)

// A rising crest wets the masonry above the local free surface.
const rind=wgslFn(`fn saltCrust(p:vec3f,eye:vec3f,base:vec3f,id:f32,cell:vec4f,film:f32,t:f32,
    lit:f32,sun:vec3f,pane:vec4f,rock:texture_2d<f32>,stoneNormal:texture_2d<f32>,
    sand:texture_2d<f32>,grain:texture_2d<f32>,smp:sampler)->vec3f{
  let view=normalize(eye-p);
  let a=cross(dpdx(p),dpdy(p));
  let n=a*sign(dot(a,view))*inverseSqrt(max(1e-22,dot(a,a)));
  let coord=vec2f(p.x+p.z*(1.-abs(n.y)),p.y+p.z*abs(n.y));
  let q=coord*.347;
  let chalk=textureSample(sand,smp,q).rgb;
  let relief=textureSample(grain,smp,q).xy-.5;
  let cut=textureSample(rock,smp,q*.69).rgb;
  let chip=textureSample(stoneNormal,smp,q*.69).xy-.5;
  let kind=i32(round(id));
  let height=p.y+.04*p.z;
  let bands=limeNoise(vec2f(coord.x*6.,coord.y*.7)+cut.r);
  let scale=clamp(dot(cut,vec3f(.82,1.44,.74)),.08,1.2);
  let salt=smoothstep(.06,.46,.62*bands+.46*scale-.14);
  let stone=kind==2||kind==3;
  let slope=select(relief*.84,chip*1.84,stone);
  let tint=select(.5+dot(chalk,vec3f(.49,.66,.57)),.47+1.03*scale,stone);
  let normal=normalize(n+vec3f(n.z*slope.x,slope.y,-n.x*slope.x));
  let grainLight=dot(normal-n,sun)*lit;
  let paint=mix(base,base*vec3f(.62,.53,.44),salt*.73);
  let age=select(.27,.86,kind>0&&kind<4);
  let body=mix(base,paint*clamp(tint,.38,1.78),age)*(1.+age*grainLight);
  let jet=min(1.36,.045*length(cell.yz)/max(.08,cell.x)+.47*cell.x);
  let water=cell.x+cell.w+.04*p.z;
  let drip=limeNoise(vec2f(coord.x*53.,p.y*2.8+t*4.1)+bands);
  let reach=water+jet*(.93+.59*bands+.22*drip);
  let line=smoothstep(-.17,.09,max(film*.47,reach)-height+.07*slope.x)*film;
  let slick=line*(.69+.45*drip+.24*bands);
  let sky=smoothstep(-.24,.9,reflect(-view,normal).y);
  let glitter=pow(saturate(dot(sun,reflect(-view,normal))),76.)*lit;
  let drain=smoothstep(-.07,.28,bands+.23*relief.x)*(1.-smoothstep(.4,3.37,height+.41*bands));
  let soaked=body*(1.-.37*drain)*(1.-.68*slick);
  let wet=soaked+slick*(vec3f(.057,.084,.106)*sky+vec3f(1.71,.91,.38)*glitter);
  if(kind==8){
    let wear=smoothstep(.25,.54,cut.r+.16*bands+.15*chip.x);
    let oxide=mix(vec3f(.049,.058,.062),vec3f(.25,.092,.033),wear);
    let ray=reflect(-view,normal);
    let rim=pow(1.-saturate(dot(normal,view)),3.);
    let gleam=pow(saturate(dot(ray,sun)),32.)*lit;
    let iron=oxide*(.53+.41*sky+lit*saturate(dot(normal,sun)))*(1.-.63*line);
    let horizon=smoothstep(.06,.29,ray.y+.053*bands);
    let road=mix(vec3f(.064,.048,.032),vec3f(.36,.39,.43),horizon);
    let rub=smoothstep(.12,.28,chip.x+.76*relief.y);
    let polish=(.089+.21*line+.22*rub+.52*rim)*(.62+.31*sky);
    return iron+road*polish+vec3f(1.9,1.26,.65)*gleam;
  }
  if(kind==9){
    let stitch=1.-smoothstep(.004,.022,abs(fract(p.z*3.1)-.5));
    let cloth=.89+.24*relief.x-.18*stitch+.21*bands;
    let lamp=pow(saturate(dot(-view,sun)),3.);
    return base*cloth*(.63+.51*lamp+.39*abs(dot(n,sun)));
  }
  if(kind==6&&pane.z>.0){
    // A finite room behind the pane. Trace the view to a side wall,
    // floor or the back, then intersect a closer layer of net curtains.
    let tangent=vec3f(abs(n.z),0.,abs(n.x));
    let ray=-vec2f(dot(view,tangent),view.y)/max(.08,dot(view,n));
    let start=pane.xy*pane.zw;
    let side=(pane.zw*.5-sign(ray)*start)/max(vec2f(.001),abs(ray));
    let far=min(1.42,min(side.x,side.y));
    let hit=start+far*ray;
    let blinds=1.-smoothstep(.035,.089,abs(fract(hit.y*4.)-.5));
    let back=mix(vec3f(.025,.021,.016),vec3f(.186,.105,.057),blinds);
    let room=mix(vec3f(.01,.014,.017),back,smoothstep(.04,1.42,far));
    let curtain=start+.113*ray;
    let roomId=limeHash(round(vec2f(coord.x-start.x,p.y-start.y)*5.));
    let gauze=smoothstep(.17,.41,abs(curtain.x/pane.z)+.087*sin(4.*curtain.y+p.z))
      *smoothstep(.26,.72,roomId);
    let pleat=.61+.29*sin(curtain.x*73.+.28*sin(7.*curtain.y));
    let lamp=vec3f(.49,.26,.089)*smoothstep(.83,.96,roomId)*smoothstep(.06,.49,far);
    let inner=mix(room+lamp,vec3f(.25,.195,.13)*pleat,gauze*smoothstep(.08,.16,far));
    let facing=reflect(-view,normalize(n+.027*vec3f(chip.x,chip.y,chip.x)));
    let light=mix(vec3f(.074,.067,.051),vec3f(.48,.58,.71),smoothstep(.01,.49,facing.y));
    let edge=smoothstep(.26,.5,max(abs(pane.x),abs(pane.y)));
    let fresnel=.053+.69*pow(1.-saturate(dot(n,view)),5.);
    return (inner+light*fresnel+.26*wet)*(1.-.58*edge);
  }
  return wet;
}`,[pigment])

type Street={state:StorageBufferAttribute,wetness:StorageBufferAttribute,width:number,height:number,dx:number}
export function weatherTown(material:MeshBasicNodeMaterial,{state,wetness,width,height,dx}:Street,
  sunAt:ReturnType<typeof townVisibility>){
  const clock=uniform(0)
  material.positionNode=gust(positionGeometry,attribute('finish','float'),clock) as Node<'vec3'>
  const maps=loadMasonry(([rock,stoneNormal,sand,grain])=>{
    const x=positionWorld.x.clamp(-5.16,5.16).div(dx).add(width/2)
    const z=positionWorld.z.div(dx).add(height/2).clamp(0,height-1)
    const i=uint(z).mul(uint(width)).add(uint(x))
    const pigment=texture(rock)
    material.colorNode=rind({p:positionWorld,eye:cameraPosition,base:material.colorNode!,
      id:attribute('finish','float'),pane:attribute('pane','vec4'),cell:storage(state,'vec4').toReadOnly().element(i),
      film:storage(wetness,'float').toReadOnly().element(i),t:clock,lit:sunAt(positionWorld),
      sun:uniform(marketSun),rock:pigment,stoneNormal:texture(stoneNormal),sand:texture(sand),
      grain:texture(grain),smp:pigment}) as Node<'vec3'>
    material.needsUpdate=true
  })
  return {...maps,update(t:number){clock.value=t}}
}
