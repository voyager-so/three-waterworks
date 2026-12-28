import { Color, DoubleSide, Mesh, MeshBasicNodeMaterial, Vector3 as V, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, wgsl, wgslFn } from 'three/tsl'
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

export function createGorge(scene:Scene) {
  const b=new Batch(330000),rocks:Rock[]=[]
  let seed=3734
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const sun=new V(-.60,.64,-.48).normalize()
  const tau=Math.PI*2

  // Douglas fir sprays overlap in irregular whorls around an exposed trunk.
  function fir(base:V,h:number) {
    const lean=(rand()-.5)*.13*h
    const peak=base.clone().add(new V(lean,h,0))
    b.rod(base,peak,.019*h,0x38261b,.001*h,5)
    const width=.1+.14*rand(),n=h>6?76:44
    const green=new Color(rand()>.45?0x224738:0x345222)
    for(let i=0;i<n;i++){
      const u=.23+.77*i/n,angle=i*2.4+.9*rand()
      const dir=new V(Math.cos(angle),0,Math.sin(angle)),side=new V(-dir.z,0,dir.x)
      const r=h*width*(.45+.78*rand())*(1-u)**.63
      const root=base.clone().lerp(peak,u)
      const tip=root.clone().addScaledVector(dir,r)
      tip.y-=r*(.13+rand()*.49)
      const crown=base.clone().lerp(peak,Math.min(1,u+.095))
      const color=green.clone().multiplyScalar((.24+u)*(.48+rand()*.35+Math.max(0,sun.dot(dir))))
      for(const s of [-1,1]) {
        const flank=root.clone().lerp(tip,.66).addScaledVector(side,s*r*.275)
        flank.y-=.17*r
        b.tri(crown,tip,flank,color)
        b.tri(crown,root,flank,color)
        if(h>6&&i%2===0) {
          const spur=tip.clone().lerp(flank,.76).addScaledVector(side,s*r*.17)
          spur.y-=r*.21
          b.tri(spur,flank,crown,color.clone().multiplyScalar(.56))
        }
      }
    }
  }
  function tuft(p:V,r:number){
    for(let i=0;i<24;i++){
      const a=i*2.4,l=r*(.55+.67*rand())
      const d=new V(Math.cos(a),0,Math.sin(a)),side=new V(-d.z,0,d.x)
      const tip=p.clone().addScaledVector(d,l)
      tip.y+=l*(1.25-1.6*i/24)
      const arc=p.clone().lerp(tip,.57)
      arc.y+=l*.4
      const tint=new Color(i<10?0x9eb837:0x427326).multiplyScalar(.42+rand()*.78)
      for(const s of [-1,1]){
        const edge=arc.clone().addScaledVector(side,l*.097*s)
        edge.y-=l*.09
        b.tri(p,arc,edge,tint)
        b.tri(edge,arc,tip,tint)
      }
    }
  }

  // A stack of fracture planes with narrow recesses and a chipped bevel.
  function block(x:number,z:number,r:number,y:number,low:number,moss:boolean) {
    const n=6,angle=rand()*tau,stretch=.74+.39*rand()
    const stone=new Color(rand()<.6?0x635e59:0x535359).multiplyScalar(.5+.84*rand())
    const grass=new Color(0x57702a).multiplyScalar(.53+.7*rand())
    const profile=Array.from({length:n},(_,i)=>{
      const a=angle+(i+rand()*.23)*tau/n,d=r*(.84+rand()*.31)
      return new V(d*Math.cos(a),r*(rand()-.5)*.32,d*Math.sin(a)*stretch)
    })
    let prev:V[]=[]
    function ring(level:number,scale:number,shade:number) {
      const next=profile.map(p=>new V(x+p.x*scale,level+p.y*scale,z+p.z*scale))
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
      ring(h,size*.91,.29)
      ring(h+r*.053,size*.99,.24)
    }
    ring(y-.22*r,1,1)
    ring(y,.78,.98)
    const peak=new V(x,y+r*.05,z)
    for(let i=0;i<n;i++)b.tri(prev[i],peak,prev[(i+1)%n],(moss?grass:stone).clone().multiplyScalar(.85+rand()*.57))
    if(moss && rand()>.28)tuft(peak,r*(.32+.21*Math.sin(x+z)))
    // Trailing plants root on the outer bevel of sheltered rock shelves.
    if(moss && y>1 && Math.abs(x)<16 && Math.abs(z)<19) {
      for(let i=0;i<n;i++){
        const side=profile[i]
        const count=Math.ceil(9*Math.sin(side.x*18+x+z))
        for(let k=0;k<count;k++){
          const stem=side.clone().lerp(profile[(i+1)%n],.43*k/count)
          const a=new V(x+stem.x*.67,y+stem.y*.67,z+stem.z*.67)
          const start=new V(x+stem.x*1.095,y+stem.y-.16*r,z+stem.z*1.095)
          const l=r*(.5+.32*Math.cos(k+stem.z)+.25*Math.sin(x+2*z))
          let from=a
          for(let j=0;j<8;j++){
            const to=start.clone()
            to.y-=l*j/7
            to.x+=.04*Math.sin(k*3+j)
            const sideway=new V(-stem.z*.08,0,stem.x*.08)
            b.tri(from,to,to.clone().add(sideway),new Color(0x667c25).multiplyScalar(.9-.07*j))
            from=to
          }
        }
      }
    }
    if(low<0&&y>0&&r>.5&&Math.abs(x)<26&&Math.abs(z)<26)rocks.push({x,z,radius:r*.76})
  }

  const p=(x:number,y:number,z:number)=>new V(x,y,z)
  // Shelf ends exactly beneath the crest. The first row of columns hides
  // the seam without poking through the launch surface.
  b.quad(p(-5,9.4,-66),p(5,9.4,-66),p(5,9.4,-5),p(-5,9.4,-5),0x474038)
  b.quad(p(-5,9.4,-5),p(5,9.4,-5),p(5,-3,-5),p(-5,-3,-5),0x231f1c)
  for(let i=-8;i<=8;i++)block(.55*i,-4.94,.42,9.21+rand()*.08,-3,false)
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
    return p(x,-3.34+2.89*(i/16)**2+.23*Math.sin(x*.67+z),z)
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
  const land=new Mesh(b.geometry(false),material)
  const floor=clearanceMap(land.geometry,2.5)
  scene.add(land)
  return {
    rocks,
    cameraFloor:(x:number,z:number)=>Math.max(.94,floor(x,z)),
    update(_t:number){},
    dispose(){
      land.removeFromParent()
      land.geometry.dispose()
      material.dispose()
    },
  }
}
