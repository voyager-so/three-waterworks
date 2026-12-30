import {riverCenter} from './scene-layout'
import {weatherFirs} from './inland-firs'
import { rapidAxis } from '../src/river-whitewater'
import { streamBed } from './stream-bed'
import { loadBoulders } from './materials/bay-maps'
import { rockBatch,shape } from './materials/bay-rock'
import { fullResolution } from './dive-quality'
import { createPlants, shadePlants, type Plant } from './plants'
import {
  BackSide, BufferAttribute, type BufferGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial, MeshBasicNodeMaterial, PlaneGeometry,
  SphereGeometry, Vector3 as V, type Node, type Scene, type StorageBufferAttribute,
} from 'three/webgpu'
import { attribute, cameraPosition, mix, normalWorld, positionGeometry, positionWorld, storage, texture, uint, varying, vec2, wgsl, wgslFn } from 'three/tsl'
import { frothTexture } from '../src/spectral/froth'
import { outcrop } from './outcrop'
import { Batch } from './assets-geometry'
import { clearanceMap } from './assets-camera'

const {sin,cos,abs,max,min}=Math
const grade=(z:number)=>1.5-z*3/64
export {riverCenter}

// Centre offset, downstream station, half widths, height above the gravel.
const boulders=[
  [-2.8,-25,1.5,1.14,1.31],[.8,-22,1.25,1.45,.73],[2.5,-21,.92,.78,.41],
  [-.4,-16.5,.96,.89,.48],[2.9,-14,1.86,1.75,1.48],[-1.2,-11,1.5,1.2,1.39],
  [-2.6,-9.7,.85,.94,.52],[1.6,-8,.92,.99,.4],[-3.8,-5,1.28,1.81,1.44],
  [.46,-3.8,1.54,1.86,1.66],[-1.35,-3,.82,.87,.66],[2.74,-1.2,1.11,1.26,.46],
  [-2.1,1.78,1.2,1.16,1.34],[.2,3.84,.81,1.23,.53],[3.1,4.9,1.46,1.37,1.6],
  [.78,5.98,1.08,1.04,.81],[-1.19,5.47,1.12,.94,.98],
  [-3.6,8,1.38,1.87,1.38],[.4,10,1.16,1.36,.68],[2,14.5,1.45,1.32,1.39],
  [-1.8,16,1.02,1.11,.57],[-3.7,20,1.41,1.66,1.65],[0,23.1,1.63,1.24,1.4],
  [2.6,26.3,1.51,1.35,1.32],
].map(([offset,z,rx,rz,h])=>({
  x:riverCenter(z)+offset,z,rx,rz,h,tilt:sin(1.4*z),
}))

/** Same continuous elevation field for the solver and the visible gravel bed.
 * Keep the two boundary strips free of obstructions for inflow and outflow. */
export function riverBed(x:number,z:number) {
  return bedHeight(x,z,boulders)
}

function bedHeight(x:number,z:number,candidates:typeof boulders) {
  const t=max(0,min(1,(30-abs(z))*.33))
  const gain=t*t*(3-2*t)
  const w=5+gain*(.4*sin(.59*z)+.21*cos(1.13*z))
  const d=abs(x-riverCenter(z))/w
  const s=min(1,d)
  const bank=.6*s**4+.47*w*max(0,d-1)
  const gravel=.059*sin(1.1*z+.41*x)+.028*cos(1.8*x-.48*z)+.016*sin(3.6*x)*cos(z*3.4)
  let rock=0
  for(const b of candidates) {
    if(abs(z-b.z)>b.rz)continue
    const dz=(z-b.z)/b.rz
    const dx=(x-b.x)/b.rx+.18*dz
    // Intersect three oblique fracture planes with a rounded footprint.
    // The quadratic shoulder meets the gravel at zero height and slope.
    const radius=max(dx*dx+dz*dz,(1.19*dx+.29*b.tilt*dz)**2,(1.17*dz-.25*dx)**2)
    if(radius<1) {
      const top=min(1+.28*dx-.13*dz,1.08-.32*dx+b.tilt*.32*dz,1.19-.13*dx-.52*dz)
      const notch=.11*max(0,1-abs(8*dx+4*dz+.87))
      rock=max(rock,b.h*(1-radius**3)**2*(top-notch))
    }
  }
  // Scoured steps across the thalweg. The rounded approach and steep
  // downstream edge accelerate a sheet into the deeper water below.
  function step(cx:number,cz:number,span:number,height:number,skew:number){
    // Outside the longest approach plus skew and both lip offsets the
    // kernel is exactly zero. Skip its trigonometry on the rest of the bed.
    if(abs(z-cz)>2.1+abs(skew)+.17+.09)return 0
    const u=(x-cx)/span
    if(abs(u)>=1)return 0
    const lip=z-cz-skew*u-.17*sin(2.1*x)-.09*cos(4.8*x)
    const v=lip/(lip>0?.76:2.1)
    return height*max(0,1-u**4)**2*max(0,1-v*v)**2
  }
  const sill=max(step(-2,-8.3,3.1,.7,-.85),step(2.6,-2.1,2.9,.75,.61),
    step(2.6,.95,2.4,.71,-.62),step(3.18,4.21,3.29,.75,.53),
    step(2.1,6.79,1.52,.27,-.28))
  return grade(z)+bank+gain*gravel+max(sill,rock)
}

// Beyond the simulated channel, continue the banks into a winding ravine
// and lift the far bed to occlude the end of the water mesh.
function elevation(x:number,z:number,candidates=boulders){
  const distance=max(0,abs(x-riverCenter(z))-8)
  const far=min(4.7,max(0,abs(z)-46))
  return bedHeight(x,z,candidates)+.18*far*far+
    distance*(.12*sin(x*.47+z*.14)+.061*cos(z*.58)-.18)
}

const textureNoise=wgsl(`
fn valleyNoise(p:vec2f)->f32 {
  let i=floor(p);
  let u=fract(p);
  let f=u*u*(3.-2.*u);
  let h=fract(dot(i,vec2f(.17371,.42287))+vec4f(0.,.17371,.42287,.59658));
  let n=fract((h+24.72)*h*38.8);
  return mix(mix(n.x,n.y,f.x),mix(n.z,n.w,f.x),f.y);
}
fn valleyHaze(p:vec3f,eye:vec3f,base:vec3f)->vec3f {
  let d=length(eye-p);
  let sun=normalize(vec3f(-.45,.34,-.83));
  let light=pow(saturate(dot(normalize(p-eye),sun)),6.);
  let density=1.-exp(-.00026*d*d*(.72+.54*light));
  let haze=mix(vec3f(.37,.39,.46),vec3f(1.35,.71,.31),light);
  return mix(base,haze,density*.92);
}`)

const air=wgslFn(`fn autumnSky(p:vec3f,eye:vec3f)->vec3f{
  let v=normalize(p-eye);
  let s=saturate(dot(v,normalize(vec3f(-.45,.34,-.83))));
  let glow=vec3f(1.,.65,.27)*(pow(s,16.)+1.7*pow(s,250.)+17.*smoothstep(.99986,.99992,s));
  let sky=mix(vec3f(1.33,.835,.48),vec3f(.115,.322,.58),smoothstep(.015,.76,v.y));
  let q=v.xz/max(.05,v.y)*vec2f(.82,1.7);
  let clouds=valleyNoise(q)+.51*valleyNoise(2.3*q)+.29*valleyNoise(5.1*q)+.14*valleyNoise(14.*q);
  let wisp=smoothstep(.98,1.6,clouds)*smoothstep(.05,.33,v.y);
  return mix(sky,vec3f(1.72,1.05,.68),wisp*.62)+glow;
}`,[textureNoise])

const bedColor=wgslFn(`fn gravelBed(p:vec3f,n:vec3f,eye:vec3f,occlusion:f32,film:f32,map:texture_2d<f32>,smp:sampler)->vec3f {
  let a=mineral(p*.13,n,map,smp);
  let b=mineral(p*.72,n,map,smp);
  let c=mineral(p*3.48,n,map,smp);
  let level=p.y-1.5+p.z*(3./64.);
  let channel=abs(p.x-3.9*sin(.14*p.z+.45));
  let above=level+.19*(b.g-.5)+.073*(c.r-.5);
  let stain=smoothstep(.042,.57,film+.29*(c.r-.5));
  let wet=max(stain,1.-smoothstep(.89,1.16,above));
  let normal=normalize(n+.34*vec3f(b.r-.5,c.g-.5,c.r-.5));
  let sun=normalize(vec3f(-.45,.34,-.83));
  let shade=smoothstep(.41,.88,valleyNoise(.46*p.xz+vec2f(.27,.65)*p.y)+.31*a.r);
  let diffuse=max(0.,dot(normal,sun))*(.38+shade*.94);
  let light=vec3f(.39,.43,.54)*(.64+.36*normal.y)+vec3f(2.18,1.4,.54)*diffuse;
  let moss=smoothstep(1.06,1.53,above)*smoothstep(.41,.78,.43*a.g+.32*b.r+.25*c.g+.16*n.y);
  let strata=bedding(p,a,b,c);
  let joint=.47+.53*smoothstep(.08,.28,abs(sin(12.*p.y+4.3*p.x-2.9*p.z+1.6*a.r+.51*b.g)));
  let relief=mix(1.,joint*(.58+1.02*c.g),stain);
  let rock=vec3f(.244,.226,.204)*mix(vec3f(.96),strata,.94)*relief;
  let stone=mix(rock,vec3f(.14,.184,.036)*(.23+1.54*c.r),moss);
  let pebbles=textureSample(map,smp,p.xz*.53);
  let gravel=vec3f(.31,.228,.158)*(.37+.58*b.g+.68*c.r-.49*pebbles.b+.34*pebbles.a);
  let bank=mix(gravel,stone,smoothstep(.21,.59,level)*(1.-smoothstep(4.39,5.04,channel)));
  let leaf=smoothstep(1.26,1.94,above-.23*b.r+.3*c.g)*smoothstep(5.1,6.7,channel);
  let turf=mix(vec3f(.075,.079,.024),vec3f(.32,.195,.046),a.g)*(.52+.87*c.r);
  let bed=mix(bank,turf,leaf)*light*occlusion;
  let gloss=pow(saturate(dot(reflect(normalize(p-eye),normal),sun)),38.);
  let sheen=pow(1.-saturate(dot(normalize(eye-p),normal)),4.)*.085;
  let reflection=reflect(normalize(p-eye),normal);
  let slick=stain*smoothstep(.74,1.12,level)*smoothstep(-.16,.29,reflection.y);
  let sky=vec3f(.09,.14,.18)+vec3f(.72,.45,.19)*pow(saturate(dot(reflection,sun)),12.);
  return valleyHaze(p,eye,bed*(1.-.62*wet)+wet*(gloss*.53+sheen+.009)+sky*slick*(.27+2.1*sheen));
}`,[textureNoise,outcrop])

const canopy=wgslFn(`fn valleyLand(p:vec3f,eye:vec3f,tint:vec3f,map:texture_2d<f32>,smp:sampler)->vec3f{
  let n=normalize(cross(dpdx(p),dpdy(p)));
  let a=mineral(p*.14,n,map,smp);
  let b=mineral(p*.64,n,map,smp);
  let c=mineral(p*2.72,n,map,smp);
  let level=p.y-1.5+p.z*(3./64.)+.18*(b.g-.5);
  let moss=smoothstep(1.,1.52,level)*smoothstep(.53,.74,.44*a.g+.33*b.r+.23*c.g);
  let wet=1.-smoothstep(.95,1.26,level);
  let stone=(1.-smoothstep(.028,.084,abs(tint.r-tint.g)))*smoothstep(.19,.46,tint.b/max(.001,tint.r));
  let rock=(tint+.017)*bedding(p,a,b,c)*mix(vec3f(1.),vec3f(.68,1.09,.39),moss);
  let reflected=reflect(normalize(p-eye),n);
  let bankLight=pow(saturate(dot(reflected,normalize(vec3f(-.45,.34,-.83)))),57.);
  let slick=wet*smoothstep(.77,1.02,level+.07*a.g);
  let mirror=vec3f(.066,.09,.123)*smoothstep(-.02,.54,reflected.y)+vec3f(1.32,.78,.28)*bankLight;
  let shaded=mix(tint*(.44+.61*b.r),rock*(1.-.58*wet)+slick*mirror,stone);
  return valleyHaze(p,eye,shaded);
}`,[textureNoise,outcrop])

// Interpolate the recent wet front onto the finer rock mesh. Include a
// narrow splash margin so the stain extends above the still-water line.
function stain(field:StorageBufferAttribute){
  const wet=storage(field,'float').toReadOnly()
  const st=positionGeometry.xz.mul(4).add(vec2(63.5,127.5)).clamp(vec2(0),vec2(126.999,254.999))
  const i=uint(st.y).mul(uint(128)).add(uint(st.x))
  const sum=wet.element(i).add(wet.element(i.add(uint(1))))
    .add(wet.element(i.add(uint(128)))).add(wet.element(i.add(uint(129))))
  return varying(sum.mul(.25))
}

function valleyBed(map:ReturnType<typeof texture>,shade:Float32Array,wetness?:StorageBufferAttribute) {
  // Subdivide the submerged ledges, retaining all original vertices.
  // Interpolate contact shadows from the original 12.5 cm terrain grid.
  const columns=rapidAxis(241,120+8*3.5,19,2)
  const rows=rapidAxis(577,288+8*5.5,14,2)
  const width=columns.length
  const geometry=new PlaneGeometry(30,72,width-1,rows.length-1).rotateX(-Math.PI/2)
  const shadow=new Float32Array(width*rows.length)
  const p=geometry.attributes.position
  const extend=(u:number,limit:number)=>u+Math.sign(u)*max(abs(u)-limit,0)**2*2
  // The entire row shares the same downstream station. Cull boulders
  // once per row using the exact support interval from bedHeight.
  for(let row=0;row<rows.length;row++){
    const v=rows[row]
    const z=extend(v/8-36,32)
    const candidates=boulders.filter(b=>abs(z-b.z)<=b.rz)
    for(let col=0;col<width;col++){
      const i=row*width+col,u=columns[col]
      const x=extend(u/8-15,11)
      const a=Math.floor(v)*241,b=Math.ceil(v)*241
      const l=Math.floor(u),r=Math.ceil(u)
      shadow[i]=.25*(shade[a+l]+shade[a+r]+shade[b+l]+shade[b+r])
      const y=elevation(x,z,candidates)
      // Small strata break up the shoulders of the low, submerged ribs.
      // Cut into the stone, leaving the solver and camera clearance intact.
      const rock=max(0,min(1,(y-grade(z)-.47)*5))*max(0,min(1,(1.12-y+grade(z))*5))
      const fold=sin(13*x+7*z)+.71*cos(6*x-14*z)
      p.setXYZ(i,x,y-rock*(.042+.025*fold),z)
    }
  }
  // Use opposite neighbours so the diagonal of a bed cell doesn't
  // bias the shading of a rounded shoulder.
  const normals=geometry.attributes.normal
  const normal=new V()
  for(let i=0;i<p.count;i++){
    const l=i%width?i-1:i,r=i%width<width-1?i+1:i
    const u=i>=width?i-width:i,d=i<p.count-width?i+width:i
    normal.set((p.getY(l)-p.getY(r))/(p.getX(r)-p.getX(l)),1,
      (p.getY(u)-p.getY(d))/(p.getZ(d)-p.getZ(u))).normalize()
    normals.setXYZ(i,normal.x,normal.y,normal.z)
  }
  geometry.setAttribute('shade',new BufferAttribute(shadow,1))
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=bedColor({p:positionWorld,n:normalWorld,eye:cameraPosition,
    occlusion:attribute('shade','float'),film:wetness?stain(wetness):0,map,smp:map}) as Node<'vec3'>
  return new Mesh(geometry,material)
}

const sun=new V(-.45,.34,-.83).normalize()
function scenery(){
  const plants:Plant[]=[]
  const shadow=new Float32Array(241*577).fill(1)
  function contact(p:V,r:number,h:number){
    const x=120+8*p.x-3*h*sun.x,z=288+8*p.z-3*h*sun.z
    const radius=8*r+1
    for(let j=max(32,Math.ceil(z-radius));j<=min(544,z+radius);j++){
      for(let i=max(32,Math.ceil(x-radius));i<=min(208,x+radius);i++){
        const d=((i-x)**2+(j-z)**2)/(radius*radius)
        const k=j*241+i
        shadow[k]=min(shadow[k],.34+.66*d)
      }
    }
  }
  let state=74111
  const rand=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  const gravel=new Batch(48000),outcrops=new Batch(4200)
  const ledges:{p:V,r:number,height:number,angle:number}[]=[]
  const warm=new Color(1,.74,.37)
  const shade=new Color(.35,.41,.57)

  function tree(root:V,height:number,gold=false){
    const distance=Math.hypot(root.x,Math.max(0,abs(root.z)-13))
    const sapling=gold&&sin(root.z*3.2+root.x)<-.39
    const width=gold?.44+rand()*.19:.76+rand()*.45
    const radius=height*width*(gold?.57:.26)
    contact(root,.72*radius,0)
    contact(root,radius,.73*height)
    const tint=gold?new Color(3.48+rand()*1.94,.66+rand()*1.24,.29):new Color(.84,1,1.14)
    root.y-=.32
    plants.push({root,height,width,tint,kind:sapling?'sumac':gold?'island':'fir',distance,
      minLevel:distance>38?2:distance>17?1:undefined})
  }

  // Flat broken plates tilted together along the bedding plane.
  function slate(p:V,r:number,height:number){
    contact(p,1.42*r,height)
    const stone=new Color(rand()<.5?0x756861:0x4f4b48)
    const az=rand()*6.28,n=7
    const b=r>1.35?outcrops:gravel
    if(b===outcrops)ledges.push({p,r,height,angle:az})
    const ring=Array.from({length:n},(_,i)=>{
      const a=az+(i+rand()*.39)*6.283/n
      const w=r*(.68+rand()*.47)
      const x=w*cos(a),z=.88*w*sin(a)
      return new V(x,-.18*x+.082*z+.11*height*rand(),z)
    })
    let prev:V[]=[]
    const layer=(h:number,w:number,dark:number)=>{
      const next=ring.map(v=>p.clone().addScaledVector(v,w).add(new V(.14*h,h,0)))
      if(prev.length)for(let i=0;i<n;i++){
        const j=(i+1)%n
        const normal=next[i].clone().sub(prev[i]).cross(prev[j].clone().sub(prev[i])).normalize()
        const tint=shade.clone().add(warm.clone().multiplyScalar(2.2*max(0,normal.dot(sun))))
        b.quad(prev[i],next[i],next[j],prev[j],tint.multiply(stone).multiplyScalar(dark))
      }
      prev=next
    }
    layer(-height-.35*r,1.1,1)
    if(r>.65) {
      if(r>1.35){
        layer(-height*.28,1.04,.69)
        layer(-height*.18,.91,.31)
        layer(-height*.11,1.06,.37)
      }
      layer(height*.19,1.05,.78)
      layer(height*.26,.85,.34)
      layer(height*.34,1,.29)
    }
    if(r>1.35){
      layer(height*.54,.94,.94)
      layer(height*.56,.89,.46)
      layer(height*.62,.97,.64)
    }
    layer(height*.74,.95,.92)
    layer(height,.64,1.12)
    const top=p.clone().add(new V(0,height*1.09,0))
    const cap=stone.multiply(new Color(1.37,1.05,.82))
    for(let i=0;i<n;i++)b.tri(top,prev[i],prev[(i+1)%n],cap)
  }

  for(const side of [-1,1]) {
    const bank=(z:number,d:number)=> {
      const x=riverCenter(z)+side*d
      return new V(x,elevation(x,z),z)
    }
    for(let i=0;i<87;i++){
      const z=rand()*98-49
      const p=bank(z,8+rand()*18)
      tree(p,4+8*rand())
    }
    for(let j=0;j<16;j++){
      const z=rand()*79-39.5
      const p=bank(z,6.9+rand()*3.4)
      tree(p,3.2+rand()*4.15,true)
    }
    for(let i=0;i<26;i++){
      const z=rand()*84-42
      const scale=z>3&&z<13?.62:1
      slate(bank(z,8.47+rand()*3.7),scale*(1.8+rand()*2.6),scale*(1+rand()*3.9))
    }
    for(let i=0;i<136;i++){
      const z=rand()*82-41
      const r=.16+rand()**2*.99
      slate(bank(z,5.08+.85*r+rand()*1.25),r,r*(.24+.67*rand()))
    }
    for(let i=0;i<600;i++){
      const z=rand()*66-33
      const r=.03+rand()**2*.19
      slate(bank(z,4.4+rand()*1.34),r,.45*r)
    }
    // Damp bracken low on the bank, taller deciduous thickets above
    // the high-water line. Leave the middle of the meanders clear.
    for(let i=0;i<520;i++){
      const z=rand()*72-36
      const d=6.18+rand()*3.69
      if(.46*sin(1.51*z)+.53*cos(1.7*d+z)+rand()<.21)continue
      const root=bank(z,d)
      const low=d<7.13||rand()<.47
      const height=low?.16+rand()*.49:.47+rand()**2*1.74
      const tint=rand()<.51?new Color(2.16,1.17,.58):new Color(1.15,1.24,.84)
      root.y-=.044
      plants.push({kind:low?'fern':'sumac',root,height,tint,
        distance:Math.hypot(d,max(0,abs(z)-14))})
      contact(root,height*(low?.92:.39),.22*height)
    }
  }
  // The shallow-water patch continues as far as the next forested bend.
  for(const side of [-1,1])for(let i=0;i<36;i++){
    const x=rand()*32-16,z=side*(50+8*rand())
    const base=new V(x,elevation(x,z)-.8,z)
    tree(base,3+8*rand())
    if(i%2===0)slate(base,3+2*rand(),2+rand()*3)
  }
  // Break up the dark strip at the toe with loose, low ground cover.
  for(let i=0;i<450;i++){
    const z=rand()*58-29,side=i%2?1:-1
    const x=riverCenter(z)+side*(5.86+rand()*1.71)
    const root=new V(x,elevation(x,z)-.035,z)
    const height=.11+.39*rand()
    if(root.y-grade(z)<1.13||cos(1.13*z+side)+sin(3.56*x)<-.58)continue
    plants.push({kind:rand()>.5?'scrub':'fern',height,width:1.19,root,
      tint:new Color(1.6,.93,.58),distance:Math.hypot(6,max(0,abs(z)-14))})
    contact(root,.78*height,.21*height)
  }
  // Clusters of smaller plants follow the edge of the shade rather
  // than the shoreline, rooting on the downhill side of each outcrop.
  for(const {p,r} of ledges){
    if(abs(p.z)>30)continue
    const side=Math.sign(p.x-riverCenter(p.z))
    for(let i=0;i<12;i++){
      const z=p.z+(rand()-.5)*r*2.1
      const x=p.x-side*r*(.64+rand()*.43)
      if(side*(x-riverCenter(z))<6.25)continue
      const root=new V(x,elevation(x,z)-.06,z)
      const height=.27+.61*rand()
      plants.push({kind:i%3?'fern':'sumac',root,height,width:1.32,
        tint:new Color(1.47,1.37,.67),distance:Math.hypot(x,max(0,abs(z)-14))})
      contact(root,.8*height,height*.3)
    }
  }
  if(fullResolution(true))weatherFirs(plants,gravel)
  const land=gravel.geometry(false),walls=outcrops.geometry(false)
  shadePlants(land,plants,sun)
  shadePlants(walls,plants,sun)
  const ground=clearanceMap(land,2.5,48,plants),ridge=clearanceMap(walls,2.5)
  const floor=(x:number,z:number)=>max(ground(x,z),ridge(x,z))
  return {land,walls,ledges,plants,shadow,floor}
}

// Angular ridges, cool in shadow and peach on the sun-facing slopes.
function mountains(){
  const b=new Batch(26000)
  const tau=Math.PI*2,n=720
  for(const layer of [0,1]){
    let prev:V[]=[]
    for(let j=0;j<=9;j++){
      const f=j/9
      const row:V[]=[]
      for(let i=0;i<n;i++){
        const a=i*tau/n
        const u=a+layer+f*.069
        const radius=93+84*layer+21*f+12*sin(u*19)+4*cos(u*47)
        const peak=.74+.29*sin(u*8)+.125*cos(u*19)+.075*cos(u*43)+.042*sin(u*123)+.022*sin(u*207)+.016*cos(u*164)
        const h=(layer?53:19)*peak
        row.push(new V(radius*cos(a),f*h-4*(1-f),radius*sin(a)))
      }
      if(j)for(let i=0;i<n;i++){
        const k=(i+1)%n
        const a=prev[i],c=prev[k],d=row[i]
        const normal=c.clone().sub(a).cross(d.clone().sub(a)).normalize()
        const snow=d.y>32+6*sin(i*.71)&&normal.y>.08
        const col=new Color(snow?0xf4e4cf:layer?0x88797c:0x544f56)
        col.multiplyScalar(.47+1.68*max(0,normal.dot(sun)))
        b.quad(a,c,row[k],d,col.lerp(new Color(0xebaf83),layer?.54:.35))
      }
      prev=row
    }
  }
  return b.geometry(false)
}

// Exact local welding of the static, flat-coloured triangle stream. Match
// both position and tint, preserving sharp edges and draw order. A bounded
// window captures nearby rod/leaf duplicates without a scene-wide hash map.
export function indexCanopy(g:BufferGeometry){
  const p=g.attributes.position.array as Float32Array
  const c=g.attributes.color.array as Float32Array
  const ids=new Uint32Array(p.length/3)
  let n=0
  for(let i=0;i<p.length;i+=3){
    let j=n-3
    for(;j>=max(0,n-48);j-=3){
      if(p[j]===p[i] && p[j+1]===p[i+1] && p[j+2]===p[i+2] &&
         c[j]===c[i] && c[j+1]===c[i+1] && c[j+2]===c[i+2])break
    }
    if(j<max(0,n-48)){
      j=n
      p[j]=p[i];p[j+1]=p[i+1];p[j+2]=p[i+2]
      c[j]=c[i];c[j+1]=c[i+1];c[j+2]=c[i+2]
      n+=3
    }
    ids[i/3]=j/3
  }
  g.setAttribute('position',new BufferAttribute(p.slice(0,n),3))
  g.setAttribute('color',new BufferAttribute(c.slice(0,n),3))
  g.setIndex(new BufferAttribute(ids,1))
}

export function createRiverTerrain(scene:Scene,wetness?:StorageBufferAttribute){
  const skyMat=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false})
  skyMat.positionNode=positionGeometry.add(cameraPosition)
  skyMat.colorNode=air({p:positionWorld,eye:cameraPosition}) as Node<'vec3'>
  const sky=new Mesh(new SphereGeometry(65,32,16),skyMat)
  sky.frustumCulled=false
  sky.renderOrder=-1000
  const tile=frothTexture(),map=texture(tile)
  tile.anisotropy=1
  const {land:terrain,walls,ledges,plants,shadow,floor}=scenery()
  const trees=createPlants(scene,plants,{sun,key:new Color(2.41,1.57,.71),fill:new Color(.39,.41,.56),
    haze:new Color(.82,.52,.31),density:.014,clear:10})
  const landMat=new MeshBasicNodeMaterial({side:DoubleSide})
  landMat.colorNode=canopy({p:positionWorld,eye:cameraPosition,tint:attribute('color','vec3'),map,smp:map}) as Node<'vec3'>
  const land=new Mesh(terrain,landMat)
  const plates=new Mesh(walls,landMat)
  land.add(plates)
  // Keep the same dry-bank envelopes and clearance on the compact tier.
  // The outer apron is buried in the sloping bank on every side.
  const scans=fullResolution(true)?loadBoulders(({rock,farRock},maps)=>{
    const chunks=ledges.map(({p,r,height,angle})=>shape(abs(p.z)<16?rock:farRock,q=>{
      const u=q.x-.18,v=q.z+.19
      const x=p.x+r*.76*(cos(angle)*u-sin(angle)*v)
      const z=p.z+r*.66*(sin(angle)*u+cos(angle)*v)
      const local=elevation(x,z)
      // A scan of a rounded boulder can look balanced on a point
      // when stretched upright. Bury its shoulder on the downhill side.
      const thickness=min(.71*r,height)
      const crest=p.y+thickness*(1.45*q.y-.67)
      q.set(x,min(crest,local+thickness*(q.y*1.56-.69)),z)
    }))
    const rocks=rockBatch(chunks,maps,0)
    land.add(rocks)
    plates.visible=false
    return ()=>{
      rocks.removeFromParent()
      rocks.geometry.dispose()
      rocks.material.dispose()
    }
  }):undefined
  const bed=valleyBed(map,shadow,wetness)
  const stone=bed.material.colorNode as Node<'vec3'>
  const gravel=fullResolution(true)?streamBed(bed.material,2.45,3/64):undefined
  // Keep the bank and pool gravel, but never wrap its planar texture
  // across the shoulders of a low rock just below the mean water line.
  const bedReady=gravel?.ready.then(()=>{
    const p=positionWorld
    const channel=p.x.sub(p.z.mul(.14).add(.45).sin().mul(3.9)).abs()
    const shoulder=p.y.add(p.z.mul(3/64)).smoothstep(1.76,2.06)
    const weight=channel.smoothstep(3.8,4.65).oneMinus().mul(shoulder)
    bed.material.colorNode=mix(bed.material.colorNode as Node<'vec3'>,stone,weight)
    bed.material.needsUpdate=true
  })
  const range=new Mesh(mountains(),new MeshBasicMaterial({vertexColors:true,side:DoubleSide}))
  const objects=[sky,bed,land,range]
  scene.add(...objects)
  indexCanopy(land.geometry)
  return {
    ready:Promise.all([trees.ready,scans?.ready,bedReady]).then(()=>{}),
    update(t:number){trees.update(t);gravel?.update(t)},
    cameraFloor:(x:number,z:number)=>max(grade(z)+1.18,elevation(x,z)+.47,floor(x,z)),
    dispose(){
      gravel?.dispose();tile.dispose();trees.dispose();scans?.dispose();walls.dispose()
      for(const mesh of objects){
        mesh.removeFromParent()
        mesh.material.dispose()
        mesh.geometry.dispose()
      }
    },
  }
}
