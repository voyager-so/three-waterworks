import {
  BackSide, BufferAttribute, type BufferGeometry, Color, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, MeshBasicNodeMaterial, PlaneGeometry,
  SphereGeometry, Vector3 as V, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, normalWorld, positionGeometry, positionWorld, texture, uv, wgsl, wgslFn } from 'three/tsl'
import { frothTexture } from '../src/spectral/froth'
import { outcrop } from './outcrop'
import { Batch } from './assets-geometry'
import { clearanceMap } from './assets-camera'

const {sin,cos,abs,max,min}=Math
const grade=(z:number)=>1.5-z*3/64
export const riverCenter=(z:number)=>3.9*sin(.14*z+.45)

// Centre offset, downstream station, half widths, height above the gravel.
const boulders=[
  [-2.8,-25,1.5,1.14,1.31],[.8,-22,1.25,1.45,.73],[2.5,-21,.92,.78,.41],
  [-.4,-16.5,.96,.89,.48],[2.9,-14,1.86,1.75,1.48],[-1.2,-11,1.5,1.2,1.39],
  [-2.6,-9.7,.85,.94,.52],[1.6,-8,.92,.99,.4],[-3.8,-5,1.28,1.81,1.44],
  [.46,-3.8,1.54,1.86,1.66],[-1.35,-3,.82,.87,.66],[2.74,-1.2,1.11,1.26,.46],
  [-2.1,1.78,1.2,1.16,1.34],[.2,3.84,.81,1.23,.53],[3.1,4.9,1.46,1.37,1.6],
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
  return grade(z)+bank+gain*gravel+rock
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

const bedColor=wgslFn(`fn gravelBed(p:vec3f,n:vec3f,eye:vec3f,occlusion:f32,map:texture_2d<f32>,smp:sampler)->vec3f {
  let a=mineral(p*.13,n,map,smp);
  let b=mineral(p*.72,n,map,smp);
  let c=mineral(p*3.48,n,map,smp);
  let level=p.y-1.5+p.z*(3./64.);
  let channel=abs(p.x-3.9*sin(.14*p.z+.45));
  let above=level+.19*(b.g-.5)+.073*(c.r-.5);
  let wet=1.-smoothstep(1.09,1.23,above);
  let normal=normalize(n+.34*vec3f(b.r-.5,c.g-.5,c.r-.5));
  let sun=normalize(vec3f(-.45,.34,-.83));
  let shade=smoothstep(.41,.88,valleyNoise(.46*p.xz+vec2f(.27,.65)*p.y)+.31*a.r);
  let diffuse=max(0.,dot(normal,sun))*(.38+shade*.94);
  let light=vec3f(.39,.43,.54)*(.64+.36*normal.y)+vec3f(2.18,1.4,.54)*diffuse;
  let moss=smoothstep(1.06,1.53,above)*smoothstep(.41,.78,.43*a.g+.32*b.r+.25*c.g+.16*n.y);
  let rock=vec3f(.244,.226,.204)*mix(vec3f(.96),bedding(p,a,b,c),.78);
  let stone=mix(rock,vec3f(.14,.184,.036)*(.23+1.54*c.r),moss);
  let pebbles=textureSample(map,smp,p.xz*.53);
  let gravel=vec3f(.31,.228,.158)*(.37+.58*b.g+.68*c.r-.49*pebbles.b+.34*pebbles.a);
  let bank=mix(gravel,stone,smoothstep(.21,.59,level)*(1.-smoothstep(4.39,5.04,channel)));
  let leaf=smoothstep(1.26,1.94,above-.23*b.r+.3*c.g)*smoothstep(5.1,6.7,channel);
  let turf=mix(vec3f(.075,.079,.024),vec3f(.32,.195,.046),a.g)*(.52+.87*c.r);
  let bed=mix(bank,turf,leaf)*light*occlusion;
  let gloss=pow(saturate(dot(reflect(normalize(p-eye),normal),sun)),38.);
  let sheen=pow(1.-saturate(dot(normalize(eye-p),normal)),4.)*.085;
  return valleyHaze(p,eye,bed*(1.-.57*wet)+wet*(gloss*.41+sheen+.009));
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
  let shaded=mix(tint*(.44+.61*b.r),rock*(1.-.58*wet),stone);
  return valleyHaze(p,eye,shaded);
}`,[textureNoise,outcrop])

function valleyBed(map:ReturnType<typeof texture>,shade:Float32Array) {
  // 12.5cm tessellation in the playable area, sparse beyond the banks.
  const geometry=new PlaneGeometry(30,72,240,576).rotateX(-Math.PI/2)
  const p=geometry.attributes.position
  const extend=(u:number,limit:number)=>u+Math.sign(u)*max(abs(u)-limit,0)**2*2
  // The entire row shares the same downstream station. Cull boulders
  // once per row using the exact support interval from bedHeight.
  for(let row=0;row<p.count;row+=241){
    const z=extend(p.getZ(row),32)
    const candidates=boulders.filter(b=>abs(z-b.z)<=b.rz)
    for(let i=row;i<row+241;i++){
      const x=extend(p.getX(i),11)
      p.setXYZ(i,x,elevation(x,z,candidates),z)
    }
  }
  // Use opposite neighbours so the diagonal of a bed cell doesn't
  // bias the shading of a rounded shoulder.
  const normals=geometry.attributes.normal
  const normal=new V()
  for(let i=0;i<p.count;i++){
    const l=i%241?i-1:i,r=i%241<240?i+1:i
    const u=i>=241?i-241:i,d=i<p.count-241?i+241:i
    normal.set((p.getY(l)-p.getY(r))/(p.getX(r)-p.getX(l)),1,
      (p.getY(u)-p.getY(d))/(p.getZ(d)-p.getZ(u))).normalize()
    normals.setXYZ(i,normal.x,normal.y,normal.z)
  }
  geometry.setAttribute('shade',new BufferAttribute(shade,1))
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=bedColor({p:positionWorld,n:normalWorld,eye:cameraPosition,
    occlusion:attribute('shade','float'),map,smp:map}) as Node<'vec3'>
  return new Mesh(geometry,material)
}

const sun=new V(-.45,.34,-.83).normalize()
function scenery(){
  const foliage:{start:number,end:number}[]=[]
  // Two fans per spruce branch and four per aspen spray.
  const capacity=246*72*2+32*13*4
  const trees=new Batch(Math.ceil(capacity*4/3))
  const coords=new Float32Array(capacity*8),indices=new Uint32Array(capacity*6)
  const left=new V(),right=new V(),lo=new V(),hi=new V()
  function spray(a:V,b:V,span:V,tint:Color,fir:boolean){
    const i=trees.vertexCount
    const u=fir?.506:.006,v=u+.488
    coords.set([u,0,u,1,v,1,v,0],i*2)
    indices.set([i,i+1,i+2,i+2,i+3,i],i/4*6)
    trees.vertex(left.copy(a).sub(span),tint)
    trees.vertex(right.copy(a).add(span),tint)
    trees.vertex(hi.copy(b).add(span),tint)
    trees.vertex(lo.copy(b).sub(span),tint)
  }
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
  const b=new Batch(245000)
  const warm=new Color(1,.74,.37)
  const shade=new Color(.35,.41,.57)

  // Spruce boughs fan out in whorls. The narrow tops let the distant peaks
  // show between trees even at water level.
  function spruce(p:V,h:number){
    const tip=p.clone().add(new V(h*(rand()-.5)*.09,h,0))
    b.rod(p,tip,h*.016,0x422c22,.01,5)
    const tint=new Color(rand()<.5?0x415435:0x283e35)
    const width=h*(.11+.12*rand())
    const n=h>6?72:40
    const first=b.vertexCount
    contact(p,width,.4*h)
    for(let i=0;i<n;i++){
      const u=.19+.8*i/n,a=i*2.4+rand()*.96
      const reach=width*(.45+rand()*.69)*(1-u)**.64
      const dir=new V(cos(a),0,sin(a)),side=new V(-dir.z,0,dir.x)
      const stem=p.clone().lerp(tip,u)
      const bud=stem.clone().addScaledVector(dir,reach)
      bud.y-=reach*(.21+rand()*.38)
      const top=p.clone().lerp(tip,min(1,u+.1))
      const lit=shade.clone().add(warm.clone().multiplyScalar(max(0,dir.dot(sun))*2.4))
      const color=tint.clone().multiply(lit).multiplyScalar(.51+u)
      const run=stem.clone().lerp(bud,1.24)
      const span=side.clone().multiplyScalar(.56*reach)
      spray(stem,run,span,color,true)
      span.set(0,.59*reach,0)
      spray(stem,run,span,color,true)
      for(const s of [-1,1]){
        const point=stem.clone().lerp(bud,.56).addScaledVector(side,s*reach*.32)
        point.y-=.27*reach
        b.tri(top,point,bud,color)
        b.tri(stem,top,point,color)
      }
    }
    foliage.push({start:first,end:b.vertexCount})
  }

  // Warm backlit aspen crowns. Clustered sprays leave small openings
  // around the tips to break the silhouette against the sky.
  function aspen(p:V,h:number){
    const tip=p.clone().add(new V(h*(rand()-.5)*.29,h,0))
    contact(p,.19*h,.33*h)
    const bark=0x90765b
    b.rod(p,tip,.017*h,bark,.009,5)
    // Vary crown width and the height of the fullest boughs without
    // consuming layout randomness or changing the clearance envelope.
    const phase=3.27*p.x+.83*p.z
    const width=1.12+.27*sin(phase)
    const full=.68+.17*cos(phase*2.7)
    const autumn=new Color([0xf2a616,0xe48312,0xc8430c,0xedc02c][Math.floor(rand()*4)])
    for(let i=0;i<13;i++){
      const u=.29+.68*i/13,a=i*2.4+rand()*.73
      const reach=h*(.11+.22*rand())*(1-u)**.53
      const start=p.clone().lerp(tip,u)
      const end=start.clone().add(new V(reach*cos(a),h*.146,reach*sin(a)))
      b.rod(start,end,h*.005,bark,.003,3)
      const r=h*(.076+.068*rand())
      const gap=sin(phase+i*1.73)
      const spread=r*width*(1.16-.94*abs(u-full)+.19*gap)
      const rise=r*(.93+.29*cos(phase-a))
      for(let k=0;k<(gap<-.65?2:4);k++){
        const turn=a+k*2.4+phase
        const span=new V(-sin(turn),.29*cos(3*turn),cos(turn)).multiplyScalar(1.32*spread)
        const base=end.clone().add(new V(.41*spread*cos(turn),-1.13*rise,.41*spread*sin(turn)))
        const high=base.clone().add(new V(.68*spread*cos(turn),2.44*rise,.68*spread*sin(turn)))
        const lit=.27+.79*u+.39*cos(a+turn)
        spray(base,high,span,autumn.clone().multiplyScalar(lit),false)
      }
      const first=b.vertexCount
      for(let k=0;k<36;k++) {
        const angle=k*2.4
        const rise=rand()*2-1
        const spread=r*(1-rise*rise)**.5
        const q=end.clone().add(new V(spread*cos(angle),rise*r,spread*sin(angle)))
        const center=end.clone().lerp(q,.45)
        const tint=autumn.clone().multiplyScalar((.57+.42*rise+u*.43)*(.49+rand()*1.44))
        const left=q.clone().add(new V(-.41*r,.43*r*cos(angle),.19*r))
        const right=q.clone().add(new V(.37*r,.28*r*sin(angle),-.29*r))
        b.tri(center,left,right,tint)
        b.tri(left,q,right,tint)
        if(k%2===0){
          const sprig=q.clone().add(new V(.42*r*cos(angle),.43*r*rise,.47*r*sin(angle)))
          b.tri(left,sprig,q,tint.clone().multiplyScalar(.86))
          b.tri(right,sprig,q,tint)
        }
      }
      foliage.push({start:first,end:b.vertexCount})
    }
  }

  // Flat broken plates tilted together along the bedding plane.
  function slate(p:V,r:number,height:number){
    contact(p,1.42*r,height)
    const stone=new Color(rand()<.5?0x756861:0x4f4b48)
    const az=rand()*6.28,n=7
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
      spruce(p,4+8*rand())
    }
    for(let j=0;j<16;j++){
      const z=rand()*79-39.5
      const p=bank(z,6.9+rand()*3.4)
      aspen(p,3.6+rand()*4.2)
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
    for(let i=0;i<1850;i++){
      const z=rand()*72-36
      const p=bank(z,5.92+rand()*3)
      const h=.09+rand()**2*.39
      const gold=new Color(rand()<.45?0xba7119:0xb99138).multiplyScalar(.36+rand())
      for(let j=0;j<9;j++){
        const a=j*2.4,dir=new V(cos(a),0,sin(a))
        const tip=p.clone().addScaledVector(dir,h*rand())
        tip.y+=h*rand()
        const root=p.clone().addScaledVector(dir,.12*h)
        b.tri(p,root,tip,gold)
      }
    }
  }
  // The shallow-water patch continues as far as the next forested bend.
  for(const side of [-1,1])for(let i=0;i<36;i++){
    const x=rand()*32-16,z=side*(50+8*rand())
    const base=new V(x,elevation(x,z)-.8,z)
    spruce(base,3+8*rand())
    if(i%2===0)slate(base,3+2*rand(),2+rand()*3)
  }
  // Keep the original envelopes for camera clearance. Split off the
  // foliage afterwards so only leaves need coverage testing.
  const land=b.geometry(false)
  const floor=clearanceMap(land,2.5)
  const pos=land.attributes.position,rgb=land.attributes.color
  let cursor=0,read=0
  function retain(end:number){
    for(const a of [pos,rgb])a.array.copyWithin(cursor*3,read*3,end*3)
    cursor+=end-read
  }
  for(const {start,end} of foliage){
    retain(start)
    read=end
  }
  retain(pos.count)
  for(const key of ['position','color'])
    land.setAttribute(key,new BufferAttribute(land.attributes[key].array.subarray(0,cursor*3),3))
  const leaves=trees.geometry(false)
  leaves.setIndex(new BufferAttribute(indices.subarray(0,trees.vertexCount/4*6),1))
  leaves.setAttribute('uv',new BufferAttribute(coords.subarray(0,trees.vertexCount*2),2))
  return {land,leaves,shadow,floor}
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

// One branch at a time, with coverage averaged over subpixel leaves.
function twigs(){
  let seed=571
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const data=new Uint8Array(256*128*4)
  function spot(x:number,y:number,r:number,tone:number){
    for(let j=max(0,Math.ceil(y-r));j<=min(127,y+r);j++)for(let i=Math.ceil(x-r);i<=x+r;i++){
      if(i<0||i>=256||(i-x)**2+(j-y)**2>r*r)continue
      const k=(j*256+i)*4
      data[k]=tone*255
      data[k+3]=255
    }
  }
  for(let j=0;j<29;j++){
    const angle=j*2.4,r=Math.sqrt(rand())*46
    const x=64+r*cos(angle),y=64+r*sin(angle),tone=.23+.54*rand()+.17*y/128
    for(let i=0;i<19;i++){
      const a=rand()*6.28,d=rand()*16
      spot(x+d*cos(a),y+d*sin(a),1.3+2.92*rand(),tone*(.51+.52*rand()))
    }
  }
  for(let j=0;j<118;j++){
    const x=129+j,length=(.16+.84*rand())*(60-.38*j)
    const tone=.33+.62*rand()
    for(let k=-length;k<=length;k++)spot(x+.21*abs(k),64+k,.55+rand()*1.4,tone)
  }
  const atlas=new DataTexture(data,256,128)
  atlas.generateMipmaps=true
  atlas.minFilter=LinearMipmapLinearFilter
  atlas.magFilter=LinearFilter
  atlas.needsUpdate=true
  return atlas
}

const branch=wgslFn(`fn branch(p:vec3f,eye:vec3f,tint:vec3f,leaf:vec4f)->vec3f{
  let value=leaf.r/max(.08,leaf.a);
  return valleyHaze(p,eye,tint*(.09+2.04*value));
}`,[textureNoise])

export function createRiverTerrain(scene:Scene){
  const skyMat=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false})
  skyMat.positionNode=positionGeometry.add(cameraPosition)
  skyMat.colorNode=air({p:positionWorld,eye:cameraPosition}) as Node<'vec3'>
  const sky=new Mesh(new SphereGeometry(65,32,16),skyMat)
  sky.frustumCulled=false
  sky.renderOrder=-1000
  const tile=frothTexture(),map=texture(tile)
  tile.anisotropy=1
  const atlas=twigs(),sprig=texture(atlas,uv())
  const {land:terrain,leaves,shadow,floor}=scenery()
  const landMat=new MeshBasicNodeMaterial({side:DoubleSide})
  landMat.colorNode=canopy({p:positionWorld,eye:cameraPosition,tint:attribute('color','vec3'),map,smp:map}) as Node<'vec3'>
  const treeMat=new MeshBasicNodeMaterial({side:DoubleSide,alphaTest:.31})
  treeMat.colorNode=branch({p:positionWorld,eye:cameraPosition,tint:attribute('color','vec3'),leaf:sprig}) as Node<'vec3'>
  treeMat.opacityNode=sprig.a
  const trees=new Mesh(leaves,treeMat)
  const land=new Mesh(terrain,landMat)
  const bed=valleyBed(map,shadow)
  const range=new Mesh(mountains(),new MeshBasicMaterial({vertexColors:true,side:DoubleSide}))
  const objects=[sky,bed,land,range,trees]
  scene.add(...objects)
  indexCanopy(land.geometry)
  return {
    cameraFloor:(x:number,z:number)=>max(grade(z)+1.18,elevation(x,z)+.47,floor(x,z)),
    dispose(){
      tile.dispose();atlas.dispose()
      for(const mesh of objects){
        mesh.removeFromParent()
        mesh.material.dispose()
        mesh.geometry.dispose()
      }
    },
  }
}
