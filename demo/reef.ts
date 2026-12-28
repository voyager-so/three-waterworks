import {
  Color, DoubleSide, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3 as V, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import { createShoal, reefChannel } from './shoal'
import { brain, plates, sponges } from './assets-coral'
import { Batch, type Tint } from './assets-geometry'

const {sin,cos,abs,min,max}=Math
const tau=Math.PI*2
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const offset=(p:V,x:number,y:number,z:number)=>v(p.x+x,p.y+y,p.z+z)
function random(seed:number){
  return ()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
}

// A 6 m wide sand channel leaves enough headroom for a diving camera.
const center=(z:number)=>.54*sin(z*.52)
const distance=(x:number,z:number)=>abs(x-center(z))
function bed(x:number,z:number){
  const d=distance(x,z)
  const ridge=.66+.33*sin(.86*z+.23*x)+.3*cos(.58*x-.31*z)
  const sand=.19*sin(x*.93+z*.39)+.16*cos(.89*z-.31*x)+.058*sin(x*3.51+z*.74)
  const wall=max(0,min(1,(d-2.8)/3.7))
  return -7.42+sand+wall*wall*(3-2*wall)*(1.19+ridge)
}

const textureNoise=wgsl(`
fn reefNoise(p:vec2f)->f32{
  let cell=floor(p);
  let f=fract(p);
  let u=f*f*(3.-2.*f);
  let k=fract(dot(cell,vec2f(.11783,.4913))+vec4f(0.,.11783,.4913,.60913));
  let n=fract(k*(k+37.2)*46.7);
  return mix(mix(n.x,n.y,u.x),mix(n.z,n.w,u.x),u.y);
}
fn reefSun(n:vec3f,light:f32)->vec3f{
  let nl=saturate(dot(n,normalize(vec3f(-.60,.64,-.48))));
  let ambient=vec3f(.24,.45,.51)*(.74+.27*n.y);
  return ambient+vec3f(.96,1.,.89)*nl*(.28+1.29*light);
}
`)

const bottom=wgslFn(`fn rippleSand(p:vec3f,light:f32)->vec3f {
  let uv=p.xz;
  let d=abs(p.x-.54*sin(.52*p.z));
  let size=length(fwidth(uv));
  let large=reefNoise(uv*.67);
  let drift=reefNoise(uv*2.6);
  let grit=reefNoise(uv*18.7);
  let detail=1.-smoothstep(.012,.067,size);
  let grain=(reefNoise(uv*66.)-.5)*detail;
  let dune=p.z*24.+p.x*7.+4.*large+.81*drift+.78*sin(4.*p.x+2.*p.z);
  let ripple=sin(dune)*(1.-smoothstep(.033,.19,size));
  let shell=smoothstep(.81,.96,grit)*detail;
  let fine=.66+.22*large+.19*drift+.21*grit+.39*grain+.107*ripple-.33*shell;
  let sand=mix(vec3f(.83,.703,.46),vec3f(.124,.176,.088),smoothstep(3.2,5.6,d+large+.45*grit));
  let n=normalize(vec3f(.22*(large-.5)+.064*ripple,1.,.18*ripple+.26*grain));
  return sand*fine*reefSun(n,.81*light)*(1.-.58*smoothstep(2.66,5.,d+.86*drift));
}`,[textureNoise])

const porous=wgslFn(`fn coralGarden(p:vec3f,eye:vec3f,c:vec3f,light:f32)->vec3f {
  let a=cross(dpdx(p),dpdy(p));
  let n=a*inverseSqrt(max(1e-24,dot(a,a)))*sign(dot(a,eye-p));
  let q=p.xy+p.z*vec2f(.34,-.46);
  let u=p.xz+p.y*vec2f(.53,.97);
  let variation=reefNoise(q*2.17);
  let pores=reefNoise(u*9.8+.61*variation);
  let spots=reefNoise(q*27.+pores);
  let teeth=.44*variation+.32*pores+.24*spots;
  let flecks=smoothstep(.67,.87,teeth);
  let crevice=reefNoise(vec2f(p.x+1.05*p.z,7.*p.y+.62*p.z+1.45*variation+.51*pores));
  let rough=(.22+teeth*1.16+.34*spots)*(.59+.74*crevice);
  let algae=mix(vec3f(.017,.052,.009),vec3f(.48,.39,.19),n.y*.5+.5);
  return (c*rough+algae*flecks*.32)*reefSun(n,light);
}`,[textureNoise])

function bottomGeometry(){
  const g=new PlaneGeometry(40,52,208,256).rotateX(-Math.PI/2)
  const a=g.attributes.position
  const widen=(x:number)=>x+Math.sign(x)*.66*max(0,abs(x)-14)**2
  for(let i=0;i<a.count;i++){
    const x=widen(a.getX(i)),z=widen(a.getZ(i))
    a.setXYZ(i,x,bed(x,z),z)
  }
  return g
}

function garden(){
  const rand=random(127486)
  const b=new Batch(195000)
  const obstacles:{p:V,r:number}[]=[]
  function branch(p:V,h:number){
    const c=new Color(rand()<.42?0xec6143:0xffb238)
    for(let i=0;i<9;i++){
      const a=i*2.4,r=h*(.27+.59*rand()),l=h*(.48+.49*rand())
      const q=offset(p,r*cos(a),l*.41,r*sin(a))
      b.rod(p,q,.087*h,c,.049*h,4)
      for(let j=0;j<3;j++){
        const f=.59+.2*j
        const start=p.clone().lerp(q,f)
        const tip=offset(start,h*(rand()-.5)*.27,l*(.28+rand()*.4),h*(rand()-.5)*.26)
        b.rod(start,tip,.055*h,c,.027*h,4)
        const split=tip.clone().lerp(start,.39)
        const finger=offset(tip,.15*h*cos(a+j),.094*h,.14*h*sin(a+j))
        b.rod(split,finger,.026*h,c,.012*h,4)
        b.rod(tip,offset(tip,0,.087*h,0),.028*h,0xffd89e,.01*h,4)
      }
    }
  }
  function shelves(p:V,r:number){
    plates(b,p,r,new Color(rand()<.5?0xd05b42:0xaf4679),6,tau*rand())
  }
  function tubes(p:V,r:number){
    sponges(b,p,r,new Color(rand()<.52?0xca5da6:0xf19722),rand)
  }
  function outcrop(x:number,z:number,r:number,h:number){
    const y=bed(x,z)-.18*r
    const n=r>1?21:9,m=r>1?8:4
    const phase=rand()*tau
    const drift=rand()-.5
    const base=new Color(rand()<.5?0x675441:0x746863)
    let prev:V[]=[]
    for(let j=0;j<=m;j++){
      const f=j/m
      const row=Array.from({length:n},(_,i)=>{
        const a=i*tau/n
        const radius=r*Math.sqrt(1-f**3)*(.87+.13*cos(3*a+phase)+.08*sin(a*8+2*f)+.12*rand())
        const level=y+h*f+.18*radius*(sin(a*3+phase)+.52*rand())
        return v(x+radius*cos(a)+drift*f*r*.33,j===0?y-1.26*r:level,z+radius*sin(a))
      })
      if(j)for(let i=0;i<n;i++){
        const k=(i+1)%n
        const color=(f>.56+rand()*.3?new Color(0x748635):base.clone()).multiplyScalar((.31+.8*f)*(.61+.6*rand()))
        b.tri(prev[i],row[i],prev[k],color)
        if(j<m)b.tri(prev[k],row[i],row[k],color)
      }
      prev=row
    }
    const top=prev[0]
    if(r>.39)obstacles.push({p:top,r:1.19*r})
    return top
  }

  for(const s of [-1,1]){
    for(let i=0;i<36;i++){
      const z=-24+1.34*i+.66*rand(),r=1.19+1.46*rand()
      const x=center(z)+s*(4.2+r+rand()*2.24)
      const top=outcrop(x,z,r,min(-2.8-bed(x,z),1.64+2.54*rand()))
      if(abs(z)<17)shelves(top,.8)
    }
    for(let i=0;i<54;i++){
      const z=-17+i*.64+.26*rand(),r=.39+rand()*.91
      const x=center(z)+s*(3.36+.97*r+rand()*1.29)
      const p=outcrop(x,z,r,r*(.94+rand()*.88))
      const coral=rand()
      if(coral<.31)branch(p,r*.81)
      else if(coral<.55)shelves(p,r*.74)
      else if(coral<.68)brain(b,p,r*.79,new Color(0xe89a43),z)
      else tubes(p,r*.7)
      obstacles.push({p:offset(p,0,r,0),r:.9*r})
    }
    for(let i=0;i<340;i++){
      const z=rand()*33-16.5
      const r=.049+.51*rand()**3
      const p=outcrop(center(z)+s*(2.59+rand()*2.3),z,r,r*(.48+rand()*.78))
      if(r>.34&&rand()>.7)tubes(p,r)
    }
    for(let i=0;i<1600;i++){
      const z=rand()*32-16,x=center(z)+s*(2.61+rand()*2.57)
      const p=v(x,bed(x,z)-.026,z)
      const size=.086+.49*rand()
      for(let j=0;j<9;j++){
        const a=j*2.4,l=size*(.52+.67*rand())
        const q=offset(p,l*cos(a)*.74,l*.93,l*sin(a)*.74)
        const edge=offset(p,.069*l*sin(a),.38*l,-.069*l*cos(a))
        b.tri(p,edge,q,rand()<.52?0x4b893d:0x8eae35)
      }
    }
  }
  // Gorgonians fan out across the current. Keep the fine branches near
  // the inner rim, where the sand silhouettes their red skeletons.
  for(const side of [-1,1])for(let i=0;i<10;i++){
    const z=i*2.78-12+.81*rand(),x=center(z)+side*(3.21+rand()*.61)
    const h=.71+.93*rand()
    const tint=new Color(rand()>.35?0xec304c:0xff9131)
    const origin=v(x,bed(x,z)-.06,z),theta=.64*sin(z)+side*.53
    const along=v(cos(theta),0,sin(theta))
    function twig(p:V,angle:number,size:number,order:number){
      const q=offset(p,0,size*cos(angle),.057*size).addScaledVector(along,size*sin(angle))
      const r=.012*h*order
      b.rod(p,q,r,tint,r*.66,4)
      if(order===1)return
      twig(q,angle+.22+rand()*.51,size*(.64+.22*rand()),order-1)
      twig(q,angle-.22-rand()*.51,size*(.65+.21*rand()),order-1)
    }
    twig(origin,.11*side,.341*h,6)
  }
  function cameraFloor(x:number,z:number){
    let h=bed(x,z)+.54
    for(const {p,r} of obstacles){
      const d=Math.hypot(x-p.x,z-p.z)
      h=max(h,p.y+.35-2.4*max(0,d-r))
    }
    return h
  }
  return {geometry:b.geometry(false),cameraFloor}
}

// A single scalar per vertex measures distance above the holdfast.
// The stem and its leaves all bend in the same travelling surge.
const surge=wgslFn(`fn kelpMotion(q:vec3f,h:f32,t:f32)->vec3f{
  let a=t*1.46+.81*q.y+.39*q.x+.71*q.z;
  let current=sin(a)*.37+.22*cos(a*1.63-.42*t);
  return q+h*vec3f(.124+.16*current,-.024-.016*current,.11*sin(.79*a));
}`)
function kelp(){
  const rand=random(8715)
  const heights:number[]=[]
  let baseY=0
  class Fronds extends Batch {
    override vertex(p:V,tint:Tint){
      heights.push(max(0,p.y-baseY))
      super.vertex(p,tint)
    }
  }
  const b=new Fronds(73000)
  function blade(p:V,h:number,theta:number){
    baseY=p.y
    const stem=(u:number)=>offset(p,.32*sin(u*4+theta)*u,h*u,.3*cos(u*2.4+theta)*u)
    const tone=new Color(rand()<.46?0x627924:0x709b29)
    for(let j=0;j<17;j++){
      const u=j/17
      const root=stem(u)
      b.rod(root,stem(u+1/17),.018,0x696321,.016,4)
      const a=j*2.4+theta
      const l=.41+.84*rand()
      const c=tone.clone().multiplyScalar(.36+u+.43*rand())
      const edge=(s:number,i:number)=>{
        const f=i/7
        const tip=offset(root,l*f*cos(a),l*(.67*f-.31*f*f+.046*sin(9*f)),l*f*sin(a))
        const w=s*.13*l*sin(f*Math.PI)*(.77+.25*cos(f*13+a))
        return offset(tip,-w*sin(a),w*sin(a+5*f),w*cos(a))
      }
      for(let i=0;i<7;i++){
        b.quad(edge(1,i),edge(-1,i),edge(-1,i+1),edge(1,i+1),c)
      }
    }
  }
  for(const s of [-1,1]){
    for(let i=0;i<16;i++){
      const z=1.95*i-14+rand()
      const x=center(z)+s*(4.49+rand()*1.92)
      for(let j=0;j<4;j++){
        const u=x+rand()*.55-.29,w=z+rand()-.53
        const p=v(u,bed(u,w)-.24,w)
        blade(p,-p.y-1.34-1.47*rand(),6*rand())
      }
    }
  }
  const geometry=b.geometry(false)
  geometry.setAttribute('sway',new Float32BufferAttribute(heights,1))
  return geometry
}

// A fusiform body, forked caudal fin, paired pectorals, separate pupils
// and an iridescent lateral line. Local +X is the swimming direction.
function shoal(){
  const rand=random(97),b=new Batch(360)
  const sections=[
    [-.36,.027,.022],[-.27,.069,.043],[-.13,.124,.069],[.04,.151,.082],
    [.17,.142,.081],[.29,.101,.059],[.36,.054,.034],[.403,.009,.007],
  ]
  const n=12
  const rings=sections.map(([x,h,w])=>Array.from({length:n},(_,i)=>v(x,h*cos(tau*i/n),w*sin(tau*i/n))))
  for(let j=1;j<rings.length;j++)for(let i=0;i<n;i++){
    const k=(i+1)%n,a=rings[j-1],c=rings[j]
    const color=[0x1a6576,0x27889c,0x72ced5,0xa4e0dd,0xe1efe0,0xffffeb][min(i,n-i-1)]
    b.quad(a[i],a[k],c[k],c[i],color)
  }
  for(const s of [-1,1]){
    const p=v(.24,.044,s*.079)
    b.rod(p,offset(p,0,0,.003*s),.032,0xffcb40,.032,9)
    b.rod(offset(p,0,0,.004*s),offset(p,0,0,.006*s),.022,0x061628,.022,9)
    b.tri(v(.18,-.03,.077*s),v(.08,-.021,.084*s),v(-.06,-.081,.183*s),0xf9b119)
    b.quad(v(-.36,.026*s,0),v(-.566,.164*s,0),v(-.456,0,0),v(-.35,-.016*s,0),0xffcb23)
    b.tri(v(-.24,.071*s,0),v(.13,.135*s,0),v(-.14,.203*s,0),s>0?0xe99813:0xdac571)
    for(let j=1;j<5;j++){
      const q=(i:number,o:number)=>v(sections[i][0],o,sections[i][2]*s*1.036)
      b.quad(q(j,0),q(j,.022),q(j+1,.022),q(j+1,0),0xffc920)
    }
  }
  const shape=b.geometry(false)
  const g=new InstancedBufferGeometry()
  g.setAttribute('position',shape.attributes.position)
  g.setAttribute('color',shape.attributes.color)
  g.instanceCount=129
  const seeds=new InstancedBufferAttribute(new Float32Array(4*g.instanceCount),4)
  for(let i=0;i<g.instanceCount;i++)seeds.setXYZW(i,rand(),rand(),rand(),i<78?0:i<116?1:2)
  g.setAttribute('fishSeed',seeds)
  return g
}

const swim=wgslFn(`fn shoalMotion(q:vec3f,seed:vec4f,pose:vec4f,course:vec4f)->vec3f{
  let heading=course.xyz;
  let side=normalize(cross(heading,vec3f(0.,1.,0.)));
  let across=side*cos(course.w)+cross(side,heading)*sin(course.w);
  let up=cross(across,heading);
  let size=select(.193+.12*seed.z,.45+.17*seed.z,seed.w>1.5);
  let flex=pow(.47-q.x,2.)*.15*sin(pose.w+q.x*6.7);
  return pose.xyz+size*(heading*q.x+up*q.y+across*(q.z+flex));
}`)

const scales=wgslFn(`fn reefFish(p:vec3f,eye:vec3f,q:vec3f,tint:vec3f,light:f32,kind:f32)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  let n=a*inverseSqrt(max(1e-24,dot(a,a)))*sign(dot(a,eye-p));
  let view=normalize(eye-p);
  let sheen=pow(1.-saturate(dot(n,view)),3.);
  let spark=pow(saturate(dot(n,normalize(view+vec3f(-.60,.64,-.48)))),60.);
  let stripe=smoothstep(.46,.88,sin(q.x*39.+q.y*3.));
  let pigment=select(tint,mix(tint,tint*vec3f(.24,.62,1.32),.76),kind>.5);
  let copper=vec3f(1.24,.55,.03)*(1.-.87*stripe);
  let body=select(pigment,copper,kind>1.5&&q.x<.19&&q.x> -.33);
  return body*(reefSun(n,.71*light)+.14)+vec3f(.26,.46,.51)*sheen+spark*.86;
}`,[textureNoise])

export function createDiveReef(scene:Scene,light:(p:Node<'vec3'>)=>Node<'float'>) {
  const time=uniform(0)
  const gardenBed=garden()
  const args={p:positionWorld,eye:cameraPosition,c:attribute('color','vec3'),light:light(positionWorld)}
  const sand=new MeshBasicNodeMaterial({side:DoubleSide})
  sand.colorNode=bottom({p:positionWorld,light:args.light}) as Node<'vec3'>
  const coral=new MeshBasicNodeMaterial({side:DoubleSide})
  coral.colorNode=porous(args) as Node<'vec3'>
  const greens=new MeshBasicNodeMaterial({side:DoubleSide})
  greens.positionNode=surge({q:positionGeometry,h:attribute('sway','float'),t:time}) as Node<'vec3'>
  greens.colorNode=porous(args) as Node<'vec3'>
  const silver=new MeshBasicNodeMaterial({side:DoubleSide})
  const seed=attribute('fishSeed','vec4')
  silver.positionNode=swim({q:positionGeometry,seed,
    pose:attribute('fishPose','vec4'),course:attribute('fishHeading','vec4')}) as Node<'vec3'>
  silver.colorNode=scales({p:positionWorld,eye:cameraPosition,q:positionGeometry,
    tint:args.c,light:args.light,kind:seed.w}) as Node<'vec3'>
  const fish=new Mesh(shoal(),silver)
  fish.frustumCulled=false
  const fronds=kelp()
  const animate=createShoal(fish.geometry,reefChannel(gardenBed.geometry,fronds))
  const objects=[new Mesh(bottomGeometry(),sand),new Mesh(gardenBed.geometry,coral),new Mesh(fronds,greens),fish]
  const names=['Rippled sand','Coral shelves','Kelp forest','Yellowtail shoals']
  objects.forEach((mesh,i)=>mesh.name=names[i])
  scene.add(...objects)
  let disposed=false
  return {
    cameraFloor:gardenBed.cameraFloor,
    swim(...args:Parameters<typeof animate>){
      if(disposed)throw new Error('Reef has been disposed')
      animate(...args)
    },
    update(t:number){
      if(disposed)throw new Error('Reef has been disposed')
      if(!Number.isFinite(t))throw new RangeError('Invalid reef time')
      time.value=t
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of objects){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
