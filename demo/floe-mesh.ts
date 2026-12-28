import { BufferAttribute, type BufferGeometry, Color, DoubleSide, MeshBasicNodeMaterial, Vector3, type Node } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, wgsl, wgslFn } from 'three/tsl'
import { Batch } from './assets-geometry'
import type { Point } from './floes'

const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const tint=(c:number,k:number)=>new Color(c).multiplyScalar(k)
const noise=wgsl(`
fn firn(p:vec2f)->f32{
  let i=floor(p);let f=fract(p);
  let u=f*f*(3.-2.*f);
  let h=fract(dot(i,vec2f(.1031,.11369))+vec4f(0.,.1031,.11369,.21679));
  let n=fract(126.73*h*(h+33.33));
  return mix(mix(n.x,n.y,u.x),mix(n.z,n.w,u.x),u.y);
}`)

const shade=wgslFn(`fn seaIce(p:vec3f,q:vec3f,eye:vec3f,tint:vec3f,spine:vec3f)->vec3f{
  let view=normalize(eye-p);
  let sun=normalize(vec3f(-.69,.27,-.66));
  let raw=cross(dpdx(p),dpdy(p));
  let n=raw*sign(dot(raw,view))*inverseSqrt(max(1e-18,dot(raw,raw)));
  let pixel=max(.001,length(fwidth(p)));
  let st=q.xz+q.y*vec2f(.34,.59);
  let wind=vec2f(st.x-.7*st.y,.7*st.x+st.y);
  let drift=firn(wind*vec2f(.48,1.7));
  let ripple=firn(wind*vec2f(1.7,12.)+drift*2.8);
  let fleck=(firn(st*53.)-.5)*(1.-smoothstep(.018,.073,pixel));
  let rime=firn(13.*st+.63*drift);
  // Perturb the snow normal with filtered wind grooves. Limit the
  // gradient as fragments grow broad in low-angle views.
  let grainSlope=vec2f(ripple-.5,rime-.5)*vec2f(.14,.22)*(1.-smoothstep(.03,.18,pixel));
  let crust=normalize(n+vec3f(grainSlope.x,0.,grainSlope.y));
  // The sparse pressure ridge shades the snow nearest its base. Work
  // in the original plate frame so the shading follows both fragments.
  let ridge=exp(-2.*spine.x*spine.x-16.*spine.y*spine.y);
  let occlusion=ridge*(1.-smoothstep(-.02,.11,spine.z))*(.8+.34*rime);
  let snow=smoothstep(.43,.76,tint.r);
  let key=max(0.,dot(crust,sun));
  let pearly=vec3f(.19,.31,.50)+vec3f(.12,.13,.16)*n.y;
  let warmth=vec3f(2.28,1.39,.85);
  let grain=1.+.28*(drift-.5)+.18*(ripple-.5)+.29*fleck;
  // The jagged boundary between wind-packed snow and polished blue ice.
  let basin=firn(st*.81+.061*ripple+.13*drift);
  let frost=smoothstep(.48,.84,basin+.31*drift+.15*ripple+.095*rime);
  let shell=mix(vec3f(.11,.43,.59),tint,frost);
  let powder=shell*grain*(pearly+warmth*key)*(1.-occlusion*vec3f(.72,.64,.46));
  let wet=1.-smoothstep(.0,.18,q.y);
  let edge=pow(1.-saturate(dot(n,view)),3.);
  let through=pow(saturate(dot(-view,sun)),2.);
  let vein=firn(vec2f(q.x+.94*q.z,24.*q.y)+drift*.6);
  let cyan=tint*(.21+1.19*key+.34*vein+.18*rime)+vec3f(.009,.094,.14)*(.16+through+edge);
  let scattering=vec3f(.018,.105,.12)*through*exp(-15.*abs(q.y-.08));
  let solid=mix(cyan*(1.-.47*wet)+scattering,powder,snow);
  let reflected=reflect(-view,n);
  let shine=pow(saturate(dot(reflected,sun)),76.);
  let gloss=(edge*.18+shine*.89)*(1.-.76*snow);
  let haze=1.-exp(-.00031*dot(eye-p,eye-p));
  return mix(solid+gloss*vec3f(1.,.88,.8),vec3f(.56,.735,.91),haze);
}`,[noise])

export function iceMaterial(){
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=shade({p:positionWorld,q:attribute('grainFrame','vec3'),eye:cameraPosition,tint:attribute('color','vec3'),spine:attribute('ridgeFrame','vec3')}) as Node<'vec3'>
  return material
}

// Keep snow and grain coordinates attached to each shard during fracture.
type Ridge={x:number,z:number,u:number,w:number,radius:number,top:number}
function finish(b:Batch,offset:Point,ridge?:Ridge){
  const geo=b.geometry(false)
  const coords=(geo.attributes.position.array as Float32Array).slice()
  for(let i=0;i<coords.length;i+=3){
    coords[i]+=offset.x
    coords[i+2]+=offset.z
  }
  const spine=new Float32Array(coords.length)
  for(let i=0;i<coords.length;i+=3){
    if(ridge){
      const x=coords[i]-ridge.x,z=coords[i+2]-ridge.z
      spine[i]=(x*ridge.u+z*ridge.w)/ridge.radius
      spine[i+1]=(z*ridge.u-x*ridge.w)/ridge.radius
      spine[i+2]=coords[i+1]-ridge.top
    }else spine[i+2]=1
  }
  geo.userData.ridge=ridge
  geo.setAttribute('ridgeFrame',new BufferAttribute(spine,3))
  geo.setAttribute('grainFrame',new BufferAttribute(coords,3))
  return geo
}

export function iceGeometry(poly:Point[],h:number,seed:number,offsetUV:Point){
  const b=new Batch(1500)
  let state=seed*4294967296>>>0
  const rand=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  const top=.255*h
  const rim:Vector3[][]=[]
  let a=poly.at(-1)!,perimeter=0,inner=Infinity
  for(const q of poly){
    const dx=q.x-a.x,dz=q.z-a.z
    const length=Math.hypot(dx,dz)
    const count=Math.max(1,Math.round(length/.44))
    perimeter+=length
    inner=Math.min(inner,Math.abs(q.x*a.z-q.z*a.x)/length)
    for(let i=0;i<count;i++){
      const k=i/count,x=a.x+dx*k,z=a.z+dz*k
      const chip=1-.12*rand()**2
      const ledge=.032*Math.sin(4*x+3.1*z+seed*47)
      const bevel=.95-.08*Math.cos(3.7*z-1.6*x+seed*21)
      const at=(r:number,y:number)=>v(x*r,y*h,z*r)
      rim.push([
        at(.79,-.71),at(chip*.98,-.22),at(chip,-.012+rand()*.023),
        at(chip,.062+.024*rand()+ledge),at(chip*.997,.105+rand()*.023+ledge),
        at(chip*bevel,.16+rand()*.032+ledge),at(chip*.92,.197+.047*rand()),
        at(.78+.6*ledge,.255),at(.53,.255),
      ])
    }
    a=q
  }
  // Horizontal compression bands and broken overhanging snow shelves.
  const strata=[0x126a80,0x158aa1,0x2ab9c8,0x89dfed,0x62ccd9,0xa2dfeb,0xc1edf6,0xf0faff]
  const peak=v(0,top,0)
  for(let i=0;i<rim.length;i++){
    const row=rim[i],next=rim[(i+1)%rim.length]
    const frost=.71+.33*rand()
    for(let k=0;k<strata.length;k++){
      const paint=tint(strata[k],k<6?frost:.92+.12*rand())
      b.quad(row[k],next[k],next[k+1],row[k+1],paint)
    }
    b.tri(row[0],next[0],v(0,-.72*h,0),0x116477)
    b.tri(row[8],next[8],peak,tint(0xf0faff,.93+rand()*.09))
  }

  // Wind-packed snow banks tipped with angular blue slabs. Their long
  // direction follows the compression front instead of each chip normal.
  const angle=rand()*6.28,u=Math.cos(angle),w=Math.sin(angle)
  const offset=(rand()-.5)*inner*.67
  const ridge=perimeter>15 || (perimeter>9 && rand()>.39)
  if(ridge){
    const n=Math.ceil(inner*9)
    for(let i=0;i<n;i++){
      // A rubble spine of wedged rafts, with lesser chips on both sides.
      const dist=(rand()-.5)*inner*1.23
      const across=(rand()-.5)*inner*.48
      const x=u*dist-w*(across+offset),z=w*dist+u*(across+offset)
      const size=.51*rand()+.55
      const r=Math.min(inner*.2,.18+rand()*.29)*size
      const rise=h*(.08+rand()*.37)*size*(1-.67*Math.abs(across)/(inner*.24))
      const slope=(rand()-.5)*rise*1.23
      const toe:Vector3[]=[],cap:Vector3[]=[]
      const turn=angle+(rand()-.5)*1.1,cs=Math.cos(turn),sn=Math.sin(turn)
      const tilt=(rand()-.43)*1.65
      for(let k=0;k<5;k++){
        const theta=(k+.38*rand())*Math.PI*.4
        const a=r*Math.cos(theta),b=r*.72*Math.sin(theta)
        const dx=a*cs-b*sn,dz=a*sn+b*cs
        toe.push(v(x+dx,top-.067,z+dz))
        const lean=rise*tilt
        cap.push(v(x+.71*dx-lean*w,top+rise+b/r*slope,z+.71*dz+lean*u))
      }
      for(let k=0;k<5;k++){
        const j=(k+1)%5
        b.quad(toe[k],toe[j],cap[j],cap[k],tint(0x73bbda,.57+rand()*.55))
        if(k>0&&k<4)b.tri(cap[0],cap[k],cap[j],0xe9f7ff)
      }
    }
  }
  // Narrow tension scars branch from the rim and taper into the snow.
  for(let i=0;i<perimeter*.23;i++){
    const origin=rim[Math.floor(rand()*rim.length)][7]
    let p=origin.clone()
    p.y+=.003
    const toward=Math.atan2(-p.z,-p.x)
    const count=3+Math.floor(rand()*6)
    const length=Math.hypot(p.x,p.z)*(.17+.66*rand())/count
    for(let k=0;k<count;k++){
      const dir=toward+(rand()-.5)*1.05
      const r=.029*(1-k/count)
      const q=v(p.x+Math.cos(dir)*length,p.y,p.z+Math.sin(dir)*length)
      const edge=v(r*Math.sin(dir),0,-r*Math.cos(dir))
      b.quad(p,q,q.clone().add(edge),p.clone().add(edge),0x235e7a)
      if(k===2){
        const fork=dir+.68
        const tip=v(p.x+Math.cos(fork)*length*1.79,p.y,p.z+Math.sin(fork)*length*1.79)
        b.tri(p,tip,p.clone().add(edge),0x276988)
      }
      p=q
    }
  }
  const geo=finish(b,offsetUV,ridge?{
    x:offsetUV.x-w*offset,z:offsetUV.z+u*offset,u,w,radius:inner,top,
  }:undefined)
  // Keep the closed ice separate from the rubble and markings above it.
  geo.userData.solidVertices=rim.length*(strata.length*2+2)*3
  return geo
}

function cutEnds(poly:Point[],n:Point,d:number,y:number){
  const ends:Vector3[]=[]
  let p=poly.at(-1)!
  for(const q of poly){
    const a=p.x*n.x+p.z*n.z-d,c=q.x*n.x+q.z*n.z-d
    if((a<0)!==(c<0)){
      const u=a/(a-c)
      ends.push(v(p.x+(q.x-p.x)*u,y,p.z+(q.z-p.z)*u))
    }
    p=q
  }
  return ends
}

export function fractureGeometry(poly:Point[],n:Point,d:number,h:number){
  const b=new Batch(64)
  const ends=cutEnds(poly,n,d,.255*h+.009)
  if(ends.length===2){
    const [start,end]=ends
    const side=v(n.x,0,n.z)
    let left=start,right=start
    for(let i=1;i<=32;i++){
      const q=start.clone().lerp(end,i/32).addScaledVector(side,.043*Math.sin(i*1.67)+.024*Math.sin(i*.42))
      const a=q.clone().addScaledVector(side,.027)
      const c=q.clone().addScaledVector(side,-.027)
      b.quad(left,right,c,a,0x08283d)
      left=a;right=c
    }
  }
  return finish(b,{x:0,z:0})
}

// Split the existing triangles in the same local plane as the rigid body.
// Retain the relief, grain and cracks, then fan the exposed blue cross-section
// to a point in the cut. Decorative chips never contribute to the face cap.
export function splitGeometry(parent:BufferGeometry,poly:Point[],cut:Point,offset:number,center:Point,grain:Point){
  const {position,color}=parent.attributes
  const data=new Batch(position.count/3+256)
  const paint=new Color()
  const [left,right]=cutEnds(poly,cut,offset,0)
  const anchor=left.lerp(right,.5).sub(v(center.x,0,center.z))
  const point=(i:number)=>v(position.getX(i)-center.x,position.getY(i),position.getZ(i)-center.z)
  const distance=(p:Vector3)=>cut.x*(p.x+center.x)+cut.z*(p.z+center.z)-offset
  let solidVertices=0
  for(let i=0;i<position.count;i+=3){
    const solid=i<parent.userData.solidVertices
    const tri=[point(i),point(i+1),point(i+2)]
    const inside:Vector3[]=[],edge:Vector3[]=[]
    let a=tri[2],da=distance(a)
    for(const p of tri){
      const d=distance(p)
      if((d<0)!==(da<0)){
        const intersection=a.clone().lerp(p,da/(da-d))
        inside.push(intersection)
        edge.push(intersection)
      }
      if(d<0)inside.push(p)
      a=p;da=d
    }
    paint.fromBufferAttribute(color,i)
    for(let k=2;k<inside.length;k++){
      data.tri(inside[0],inside[k-1],inside[k],paint)
      if(solid)solidVertices+=3
    }
    if(solid && edge.length===2){
      data.tri(edge[0],edge[1],anchor,0x55c4dc)
      solidVertices+=3
    }
  }
  const geo=finish(data,grain,parent.userData.ridge)
  geo.userData.solidVertices=solidVertices
  return geo
}
