import {weatherFirs} from './inland-firs'
import { streamBed } from './stream-bed'
import { escarpment,type Crag } from './escarpment'
import { createPlants,shadePlants,type Plant } from './plants'
import { fullResolution } from './dive-quality'
import { Color, DoubleSide, Mesh, MeshBasicNodeMaterial, Vector3 as V, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, normalWorld, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import { Batch } from './assets-geometry'
import { clearanceMap } from './assets-camera'
import type { Rock } from './assets-coast'

// World-space detail keeps seams continuous between blocks. Darken the wet
// line and soften distant fir silhouettes with blue light from the valley.
const noise=wgsl(`fn gorgeNoise(p:vec2f)->f32 {
  let cell=floor(p);
  let q=fract(p);
  let u=q*q*(3.-2.*q);
  let s=fract((dot(cell,vec2f(.1173,.3971))+vec4f(0.,.1173,.3971,.5144)));
  let a=fract(s*(s+32.72)*73.73);
  return mix(mix(a.x,a.y,u.x),mix(a.z,a.w,u.x),u.y);
}`)
const basalt=wgslFn(`fn shadeGorge(p:vec3f,eye:vec3f,tint:vec3f)->vec3f {
  let d=length(p-eye);
  let uv=p.xz+p.y*vec2f(.42,1.32);
  let uv2=p.xy-p.z*vec2f(.33,1.21);
  let a=gorgeNoise(uv*1.54);
  let b=gorgeNoise(uv2*5.4+a*.74);
  let c=gorgeNoise(uv*19.3);
  let grit=(gorgeNoise(uv2*65.)-.5)*(1.-smoothstep(.014,.045,length(fwidth(p))));
  let strata=gorgeNoise(vec2f(p.x+.43*p.z,p.y*13.+p.z*.86+2.1*a+.67*b));
  let rock=1.-smoothstep(1.1,1.31,tint.g/max(.001,tint.r));
  let patina=(a-.5)*.55+(b-.5)*.43+(c-.5)*.33+grit*.42;
  let lichen=smoothstep(.69,.86,b*.52+c*.27+a*.21);
  let wet=smoothstep(.13,.65,p.y+.22*b-.14*c);
  let moss=mix(.46,1.2,smoothstep(.34,.67,a*.31+b*.49+c*.2));
  let shaded=(tint*mix(moss,1.,rock)*(1.+patina+rock*(strata-.5)*.45)+lichen*rock*vec3f(.084,.119,.031))*(.33+.67*wet);
  let mist=1.-exp(-.000135*d*d);
  // Water seeps down the basalt behind the broken curtain.
  let spray=rock*(1.-smoothstep(3.7,5.3,abs(p.x)+.7*a))*(1.-smoothstep(8.8,9.6,p.y))
    *(1.-smoothstep(-4.,-1.,p.z));
  let film=smoothstep(.56,.83,.42*b+.32*c+.26*strata+.14*grit);
  let soaked=shaded*.52+vec3f(.13,.22,.26)*film;
  return mix(mix(shaded,soaked,spray),vec3f(.37,.58,.68),mist);
}`,[noise])

// Runoff clings to steep fractures. The narrow streams move downhill
// through a stationary wet mask and reflect the sky at glancing angles.
const runoff=wgslFn(`fn runoff(p:vec3f,n:vec3f,eye:vec3f,base:vec3f,t:f32,sun:vec3f)->vec3f{
  let view=normalize(eye-p);
  let wall=p.x+.43*p.z;
  let pitch=wall+.073*gorgeNoise(vec2f(wall*4.1,p.y*1.45));
  let uv=vec2f(pitch,p.y);
  let wet=gorgeNoise(uv*vec2f(2.6,.58));
  let plume=1.-smoothstep(3.8,8.7,length(p.xz)+1.77*wet);
  let line=1.-smoothstep(.12,.82,p.y+.45*wet);
  let film=max(plume,line)*smoothstep(-.07,.13,p.y);
  let anchor=gorgeNoise(uv*vec2f(57.,2.6));
  let drop=gorgeNoise(uv*vec2f(19.,7.8)+vec2f(0.,t*7.6)+anchor*.39);
  let bead=smoothstep(.51,.84,.54*anchor+.46*drop);
  let face=n*sign(dot(n,view));
  let ripple=normalize(face+vec3f(.13*(anchor-.5),.41*(drop-.5),.06*(wet-.5)));
  let ray=reflect(-view,ripple);
  let shine=pow(saturate(dot(ray,sun)),174.);
  let sky=smoothstep(.01,.43,ray.y)*(.09+.56*pow(1.-saturate(dot(view,ripple)),4.));
  let glint=vec3f(.48,.69,.83)*sky+vec3f(2.4,2.27,2.1)*shine;
  let canopy=p.xz-p.y*sun.xz/sun.y;
  let beam=smoothstep(.52,.86,gorgeNoise(canopy*.67)+.35*gorgeNoise(canopy*2.31)-.13);
  let dapple=mix(vec3f(.67,.78,.86),vec3f(2.14,1.56,1.04),beam);
  return dapple*base*(1.-film*(.21+.33*bead))+film*(.24+1.12*bead)*glint;
}`,[noise])

export function createGorge(scene:Scene) {
  const b=new Batch(330000),rocks:Rock[]=[]
  let seed=3734
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const sun=new V(-.286,.53,.8).normalize()
  const tau=Math.PI*2

  const grove:Plant[]=[],crags:Crag[]=[]
  const detailed=fullResolution(true)
  function fir(root:V,height:number) {
    const d=Math.hypot(root.x-4,root.z-9)
    grove.push({kind:'fir',root,height,width:.68+.47*rand(),
      minLevel:d>43?2:d>18?1:undefined})
  }

  // A stack of fracture planes with narrow recesses and a chipped bevel.
  function block(x:number,z:number,r:number,y:number,low:number,moss:boolean) {
    const n=6,angle=rand()*tau,stretch=.74+.39*rand()
    const first=b.vertexCount
    const stone=new Color(rand()<.6?0x635e59:0x535359).multiplyScalar(.5+.84*rand())
    const grass=new Color(0x48531e).multiplyScalar(.33+.74*rand())
    const profile=Array.from({length:n},(_,i)=>{
      const a=angle+(i+rand()*.23)*tau/n,d=r*(.84+rand()*.31)
      return new V(d*Math.cos(a),r*(rand()-.5)*.32,d*Math.sin(a)*stretch)
    })
    let prev:V[]=[]
    function ring(level:number,scale:number,shade:number) {
      const next=profile.map((p,i)=>{
        const split=scale+.082*Math.sin(i*2.7+level*1.56+angle)
        return new V(x+p.x*split,level+p.y*scale+.071*r*Math.cos(i*3.9+level),z+p.z*split)
      })
      if(prev.length)for(let i=0;i<n;i++) {
        const j=(i+1)%n
        const normal=next[i].clone().sub(prev[i]).cross(prev[j].clone().sub(prev[i])).normalize()
        const light=(.47+.27*normal.y+1.35*Math.max(0,sun.dot(normal)))*shade
        const color=(moss&&normal.y>.48?grass:stone).clone().multiplyScalar(light)
        b.quad(prev[i],next[i],next[j],prev[j],color)
      }
      prev=next
    }
    ring(low,1.1,1)
    const steps=Math.min(7,Math.floor((y-low)/1.56))
    for(let i=1;i<=steps;i++){
      const h=low+(y-low)*(i+rand()*.29)/(steps+1)
      const size=.94+rand()*.14
      ring(h-r*.05,size,.59+.34*rand())
      ring(h,size*.91,.53)
      ring(h+r*.053,size*.99,.38)
    }
    ring(y-.22*r,1,1)
    ring(y,.78,.98)
    const peak=new V(x,y+r*.05,z)
    for(let i=0;i<n;i++)b.tri(prev[i],peak,prev[(i+1)%n],(moss?grass:stone).clone().multiplyScalar(.85+rand()*.57))
    // Keep the low-resolution hull for camera clearance and while the
    // scans are in flight. The narrow lip follows the spillway exactly.
    const replace=detailed&&r>.18&&Math.abs(x)<17&&z>-6&&z<22&&
      (Math.abs(x)>4.7||z>0)&&low<0
    if(replace)crags.push({x,z,r,y,low,angle,first,end:b.vertexCount})
    // Moist joints support dense fans of bracken, with occasional low
    // shrubs where soil has collected away from the spray.
    if(moss&&Math.abs(x)<26&&z<39&&z>-28){
      for(let i=0;i<n;i++){
        if(rand()<.46)continue
        const root=peak.clone().lerp(prev[i],.54+rand()*.41)
        const outer=Math.abs(x)>8&&rand()<.17
        const height=Math.min(1.15,r)*(.25+.64*rand())*(outer?2.13:1)
        root.y-=height*.086
        const tint=outer?new Color(.76,.98,.67):new Color(1.26,1.72,.89)
        if(!replace)grove.push({kind:outer?'sumac':'fern',root,height,tint,
          distance:Math.min(Math.hypot(x,z-9),Math.hypot(x-10,z-15))})
      }
    }
    if(low<0&&y>0&&r>.5&&Math.abs(x)<26&&Math.abs(z)<26)rocks.push({x,z,radius:r*.76})
  }

  const p=(x:number,y:number,z:number)=>new V(x,y,z)
  // Shelf ends exactly beneath the crest. Undercut the face behind
  // the sheet so the wet joints do not form parallel vertical seams.
  b.quad(p(-5,9.4,-66),p(5,9.4,-66),p(5,9.4,-5),p(-5,9.4,-5),0x474038)
  if(detailed){
    const face=(i:number,j:number)=>{
      const x=i*.25,y=9.4-j*.31
      const seam=Math.sin(2.7*x+.6*y)+.48*Math.sin(6*x-2*y)+.3*Math.cos(8*y+x)
      return p(x,y,-5+Math.min(1,j*.24)*(.18*seam-.38))
    }
    for(let j=0;j<40;j++)for(let i=-20;i<20;i++)
      b.quad(face(i,j),face(i+1,j),face(i+1,j+1),face(i,j+1),0x231f1c)
  }else b.quad(p(-5,9.4,-5),p(5,9.4,-5),p(5,-3,-5),p(-5,-3,-5),0x231f1c)
  for(let i=-8;i<=8;i++)block(.55*i,detailed?-7:-4.94,.42,9.21+rand()*.08,-3,false)
  for(const s of [-1,1]){
    b.quad(p(s*4.15,9.23,-66),p(s*68,9.23,-66),p(s*68,9.23,-5),p(s*4.15,9.23,-5),0x294625)
    for(let j=0;j<52;j++){
      const z=-5.4-j*1.2
      block(s*(5.15+rand()*.32),z,1.2,9.75+.76*rand(),8.2,true)
    }
    for(let i=0;i<38;i++){
      const x=s*(4.93+i*.91),z=-4.2+.83*Math.sin(i*.59)
      const h=10.8+1.45*Math.cos(i*.57)+1.65*rand()
      block(x,z-1.4,1.69,h,-3,true)
      block(x,z,1.07,h-.78*rand(),-3,true)
      block(x,z+1,.81,(h-.38)*(.23+.71*rand()),-2,true)
      if(i>2&&rand()>.38)fir(p(x,h-.6,z),4+6*rand())
    }
    for(let i=0;i<66;i++)fir(p(s*(6+rand()*36),9.12,-7-34*rand()),4+12*rand())
  }
  block(-2.3,-10,.55,9.93,9.16,false)
  block(1.4,-16,.55,10.12,9.16,false)
  // Scoured plunge pool, transitioning to a shallow outlet downstream.
  const width=(z:number)=>10+4.7*Math.exp(-((z-16)**2)/23)+2.1*Math.sin(z*.19)+1.33*Math.cos(z*.33)
  const bed=(i:number,j:number)=>{
    const z=j-5,edge=width(z)
    const x=i*edge/16
    const scour=Math.exp(-((x/6.35)**2+((z-1.3)/5.8)**2))
    const bar=.23*Math.sin(x*.67+z*.64)+.14*Math.sin(x*1.7-z*.59)
    const shoal=detailed?.39*Math.exp(-((z-8.4)**2)/7):0
    return p(x,Math.min(-.16,shoal-.61-3.77*scour+.59*(i/16)**2+bar),z)
  }
  for(let j=0;j<68;j++){
    for(let i=-16;i<16;i++)
      b.quad(bed(i,j),bed(i+1,j),bed(i+1,j+1),bed(i,j+1),new Color(0x766d51).multiplyScalar(.43+.3*rand()))
    for(const s of [-1,1]){
      const z=j-5,x=s*width(z)
      const edge=(k:number)=>p(s*(width(k-5)+3),1.27,k-5)
      b.quad(bed(16*s,j),bed(16*s,j+1),edge(j+1),edge(j),0x354825)
      b.quad(edge(j),edge(j+1),p(s*64,1.27,z+1),p(s*64,1.27,z),0x354825)
      const h=1.95+.94*Math.sin(.72*j+s)+rand()*.94
      block(x,z,1.25,h,-2,true)
      block(x-s,z+rand()*.7,.79,h*.35,-1,true)
      if(j%2===0) {
        block(x+s*2.36,z,2.7,h+rand()*2,-1,true)
        if(s<0||z<4||z>31)fir(p(x+s*2.36,h,z),3+rand()*8)
        fir(p(x+s*14,1,z),6+rand()*10)
      }
      for(let k=0;k<6;k++){
        const r=.08+.46*rand()
        block(x-s*(.84+rand()*1.77),z+rand(),r,r*(rand()+.09),-1,false)
      }
    }
  }
  for(const [x,z,r,h] of [[-6.3,1.7,1.51,1.48],[-5.6,3.2,.9,.6],[6.5,-1.6,1.55,1.8],[-3,10,.67,.56],[6.4,5,.74,.69]]){
    block(x,z,r,h,-1,h>1)
    for(let j=0;j<12;j++){
      const a=j*2.4,d=r*(.77+rand()*.66)
      block(x+d*Math.cos(a),z+d*Math.sin(a),r*(.18+.3*rand()),h*rand()*.33,-1,false)
    }
  }
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=basalt({p:positionWorld,eye:cameraPosition,tint:attribute('color','vec3')}) as Node<'vec3'>
  const gravel=detailed?streamBed(material,0):undefined
  if(detailed)weatherFirs(grove,b)
  const land=new Mesh(b.geometry(false),material)
  shadePlants(land.geometry,grove,sun)
  const plants=createPlants(scene,grove,{sun,key:new Color(1.16,1.19,.88),fill:new Color(.38,.52,.63),
    haze:new Color(.31,.54,.62),density:.006,clear:10})
  const time=uniform(0)
  const cliff=detailed?escarpment(scene,grove,sun,undefined,{land:land.geometry,crags,
    film:base=>runoff({p:positionWorld,n:normalWorld,eye:cameraPosition,base,t:time,sun:uniform(sun)}) as Node<'vec3'>,
  }):undefined
  const floor=clearanceMap(land.geometry,2.5,48,grove)
  scene.add(land)
  return {
    rocks,sun,
    cameraFloor:(x:number,z:number)=>Math.max(.94,floor(x,z)),
    ready:Promise.all([plants.ready,cliff?.ready,gravel?.ready]).then(()=>{}),
    update(t:number){time.value=t;plants.update(t);cliff?.update(t);gravel?.update(t)},
    dispose(){
      gravel?.dispose()
      cliff?.dispose()
      plants.dispose()
      land.removeFromParent()
      land.geometry.dispose()
      material.dispose()
    },
  }
}
