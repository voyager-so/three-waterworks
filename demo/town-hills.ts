import { Color, DoubleSide, Mesh, Float32BufferAttribute, MeshBasicNodeMaterial, PlaneGeometry,
  Vector3, type Node, type Scene, type StorageBufferAttribute } from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, storage, uint, uniform,
  vec3, vertexIndex, wgsl, wgslFn } from 'three/tsl'
import { Batch } from './assets-geometry'
import { FLOOD_GRID } from './flood-field'
import { townSun } from './town-light'

const seaLevel=3.16
const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const {sin,cos,exp}=Math
const hill=(x:number,c:number,s:number)=>exp(-((x-c)**2)/(s*s))

/** Limestone weathering and cloud shadows continue over mesh seams.
 * The same world-space shader paints the two distant villages. */
const grain=wgsl(`
fn hillHash(uv:vec2f)->f32{
  var n=fract(uv.xyx*vec3f(.1197,.1071,.103));
  n+=dot(n,n.yzx+27.95);
  return fract((n.x+n.y)*n.z);
}
fn hillGrain(p:vec2f)->f32{
  let cell=floor(p);
  let q=fract(p);
  let f=q*q*(3.-2.*q);
  return mix(mix(hillHash(cell),hillHash(cell+vec2f(1.,0.)),f.x),
    mix(hillHash(cell+vec2f(0.,1.)),hillHash(cell+1.),f.x),f.y)-.5;
}`)
const limestone=wgslFn(`fn headlandStone(p:vec3f,c:vec3f,terrain:f32,eye:vec3f,sun:vec3f)->vec3f{
  let d=distance(eye,p);
  let pixel=length(fwidth(p));
  let slope=p.y+.31*p.x+.44*p.z;
  let spine=hillGrain(vec2f(p.x-.57*p.z,slope)*.175);
  let dip=slope+spine*1.78;
  let ledge=hillGrain(vec2f(.48*p.x,1.47*dip));
  let fissure=hillGrain(vec2f(p.x*.88+.13*p.y,p.y*.47-.85*p.z)+.52*ledge);
  let grit=hillGrain(vec2f(p.x+.73*p.z,p.y)*4.7+.43*fissure)*(1.-smoothstep(.06,.32,pixel));
  let base=c*(1.+.19*fissure+.28*grit);
  let bush=smoothstep(.08,.47,spine+.62*ledge+.38*fissure+.71*grit);
  let exposure=mix(.92+.43*spine+.39*fissure+.61*ledge+.57*grit,.58,bush);
  let rock=c*vec3f(1.-.22*bush,1.,1.-.34*bush)*clamp(exposure,.21,1.57);
  let dark=mix(.56,1.,smoothstep(3.1,4.8,p.y+.65*ledge));
  let haze=1.-exp(-.0034*max(0.,d-42.)*(1.14-.34*smoothstep(3.,22.,p.y)));
  let air=mix(vec3f(.73,.619,.52),vec3f(.482,.546,.657),smoothstep(80.,312.,d));
  let glow=pow(saturate(dot(normalize(p-eye),sun)),14.);
  let spray=.69*glow*(1.-exp(-.017*max(0.,d-19.)));
  return mix(mix(mix(base,rock,terrain)*dark,air,haze),vec3f(1.71,1.24,.79),spray);
}`,[grain])

// Densify the viewing sector framed by the gate. Smooth adjacent normals
// on the broad folds but leave exposed limestone bedding sharply cut.
function promontory(sun:Vector3){
  const b=new Batch(18000)
  let seed=7721
  const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  const tint=new Color(),olive=new Color(0x515927)
  let rockCount=0
  for(const [layer,radius,count,bands] of [[0,274,205,6],[1,144,239,8],[2,76,146,7]]){
    const rows:Vector3[][]=[]
    const range=layer===2?1.14:1.35
    for(let i=0;i<=count;i++){
      const x=i*2/count-1
      const a=range*x*(.44+.56*x*x)
      const hills=layer===0?
        .073+.117*hill(a,-.374,.187)+.097*hill(a,.212,.206):
        layer===1?.004+.112*hill(a,-.486,.27)+.114*hill(a,.153,.156):
          -.052+.193*hill(a,.434,.195)+.247*hill(a,-.598,.273)
      const ridge=1+.11*sin(23*a+layer)+.046*sin(57*a+3*layer)+.043*sin(125*a+layer)+.08*(rand()-.5)
      const distance=radius*(.988+.052*sin(a*12+layer)+.029*sin(a*27))
      const row:Vector3[]=[]
      for(let j=0;j<=bands;j++){
        const f=j/bands
        const ravine=sin(52*a+1.04*f)+.51*sin(93*a-3.7*f)+.27*sin(172*a+4.12*f)
        const u=a+.0098*sin(f*3.2+a*22)+.002*rand()
        const r=distance+radius*(.134*f+.016*ravine+.013*sin(15*f+u*7)+.011*rand())
        const y=seaLevel+radius*hills*(.62*f+.38*f*f)*(ridge+.08*ravine+.069*(rand()-.5))
        row.push(v(sin(u)*r,j===0?-4:y,-cos(u)*r))
      }
      rows.push(row)
    }
    const colors=rows.map((row,i)=>row.map((p,j)=>{
      const tangent=rows[Math.min(count,i+1)][j].clone().sub(rows[Math.max(0,i-1)][j])
      const up=row[Math.min(bands,j+1)].clone().sub(row[Math.max(0,j-1)])
      const n=tangent.cross(up).normalize()
      if(n.dot(p)>0)n.negate()
      const key=Math.max(0,n.dot(sun))
      const c=new Color([0x435678,0x364257,0x4f493a][layer])
      c.lerp(olive,Math.max(0,n.y)*(.13+.25*layer)).multiplyScalar(.43+.38*n.y+.29*rand())
      c.r+=key*.297;c.g+=key*.181;c.b+=key*.082
      return c
    }))
    for(let i=0;i<count;i++)for(let j=1;j<=bands;j++){
      const emit=(a:number,k:number)=>b.vertex(rows[a][k],colors[a][k])
      emit(i,j-1);emit(i+1,j-1);emit(i,j)
      emit(i+1,j-1);emit(i+1,j);emit(i,j)
      rockCount+=6
    }
  }

  function block(x:number,y:number,z:number,w:number,h:number,d:number,color:number){
    const at=(i:number,j:number,k:number)=>v(x+i*w/2,y+j*h,z+k*d/2)
    for(const s of [-1,1]){
      b.quad(at(s,0,-1),at(s,1,-1),at(s,1,1),at(s,0,1),
        tint.set(color).multiplyScalar(s<0?1.27:.32))
      b.quad(at(-1,0,s),at(-1,1,s),at(1,1,s),at(1,0,s),
        tint.set(color).multiplyScalar(s>0?.413:1.47))
    }
    b.quad(at(-1,1,-1),at(-1,1,1),at(1,1,1),at(1,1,-1),color)
  }
  function cypress(x:number,y:number,z:number){
    const h=2.68+3.67*rand(),w=.082*h
    const base=v(x,y-.19,z),tip=v(x+.32,y+h,z)
    const ring=Array.from({length:5},(_,i)=>v(x+w*cos(i*1.257),y+.28*h,z+w*sin(i*1.257)))
    for(let i=0;i<5;i++){
      const a=ring[i],d=ring[(i+1)%5]
      b.tri(base,a,d,0x212c1b)
      b.tri(a,d,tip,i===2?0x474c21:0x263323)
    }
  }
  const plaster=[0xffebc8,0xf0b66b,0xd47348,0xe5aa79,0xfbe3b9]
  for(const [sign,edge,start] of [[-1,15,74],[1,3,94]]){
    for(let j=0;j<3;j++){
      const y=3.85+j*3.14,z=-start-j*5.07
      const x0=edge+j*(sign<0?2.14:1.41)
      block(sign*(x0+17),1,z,34,y-1,5.54,0x8d7255)
      for(let i=0;i<7;i++){
        const x=sign*(x0+2.53+i*4.56)+.37*rand(),w=2.69+1.25*rand()
        const high=2.28+rand()*1.45+Number(rand()>.8)*1.64
        const color=plaster[Math.floor(rand()*plaster.length)]
        const front=z+1.47+1.07*rand()
        const eave=y+high
        block(x,y,front-1.86,w,high,3.72,color)
        const at=(s:number,k:number)=>v(x+s*(w*.5+.19),eave+.11+(k===0?.67:0),front-1.86+2.06*k)
        for(const s of [-1,1]){
          b.quad(at(-1,s),at(1,s),at(1,0),at(-1,0),s===1?0xa94020:0xc86633)
          b.tri(at(s,1),at(s,0),at(s,-1),0xb17955)
        }
        block(x,eave-.06,front-1.84,w+.38,.19,4.01,0x753b25)
        if(rand()>.54)block(x-.72,eave+.08,front-1.13,.36,1.16,.43,color)
        const panel=(cx:number,base:number,width:number,h:number,d:number,tint:number)=>{
          const a=(s:number,k:number)=>v(cx+width*s*.5,base+k*h,front+d)
          b.quad(a(-1,0),a(-1,1),a(1,1),a(1,0),tint)
        }
        for(const s of [-1,1]){
          const cx=x+.232*w*s
          panel(cx,eave-1.79,1.09,1.17,.023,0x485447)
          panel(cx,eave-1.79,.563,1.17,.051,0x19242e)
          panel(cx,eave-1.88,.768,.134,.086,0xe7c8a3)
        }
        if(high>3.45)panel(x,y,.884,1.76,.03,0x462e21)
        if(i%2===0)cypress(x+2.19,y,z+1.07)
        if(j===0)block(x,2.4,z+2.83,.21,2.31,.24,0x684536)
      }
      for(let k=0;k<4;k++)cypress(sign*(x0+.38+rand()*.38),y,z+1.7-1.01*k)
    }
  }
  // Windward breakwater and a marker at its tip.
  block(-14.81,1,-69.6,3.74,2.91,5.71,0x897864)
  for(let i=0;i<62;i++){
    const x=-13.41-rand()*13.84,z=-67-rand()*3.45
    const top=3.3+.66*rand()
    b.rod(v(x,2.4,z),v(x-.47,top,z+.13),.794,tint.set(0x534d4c).multiplyScalar(.48+rand()),.53,5)
  }
  const at=(y:number)=>v(-14.8,y,-68.88)
  b.rod(at(3.83),at(8.71),1.131,0xe4d2bb,.81,11)
  b.rod(at(8.7),at(9.025),1.073,0xae4432,1.078,11)
  b.rod(at(9.01),at(10.1),.662,0x433738,.662,9)
  b.rod(at(10.08),at(10.84),.985,0x983721,.064,9)

  // Small day sailer crossing the gap between the terraces.
  const hull=(x:number,y:number,z=0)=>v(-3.84+x,seaLevel+y,z-60.2+.16*x)
  const mast=hull(0,4.67)
  b.rod(hull(0,.11),mast,.044,0x533527,.028,5)
  b.quad(hull(-1.91,.33),hull(-1.42,-.12),hull(1.19,-.13),hull(2.09,.48),0x263945)
  b.tri(hull(-1.64,.73),hull(-.063,.83),hull(-.061,4.47),0xe5be8d)
  b.tri(hull(.161,3.86),hull(.29,.86),hull(1.91,.64),0xe9e5d9)

  const g=b.geometry(false)
  const terrain=new Float32Array(g.attributes.position.count)
  terrain.fill(1,0,rockCount)
  g.setAttribute('terrain',new Float32BufferAttribute(terrain,1))
  return g
}

// A calm continuation beyond the simulated inlet. Wind ripples dissipate
// to a band of warm horizon haze before they become smaller than a pixel.
const bay=wgslFn(`fn distantBay(p:vec3f,eye:vec3f,t:f32,sun:vec3f)->vec3f{
  let q=p.xz;
  let sight=normalize(p-eye);
  let width=length(fwidth(q));
  let a=sin(dot(q,vec2f(.63,1.81))-.95*t);
  let b=sin(dot(q,vec2f(1.93,-2.45))-1.76*t+a);
  let c=cos(dot(q,vec2f(5.37,8.2))-3.6*t+b);
  let n=normalize(vec3f(.051*b,1.,.049*a)+vec3f(.064,.0,.076)*c*(1.-smoothstep(.1,.59,width)));
  let r=reflect(sight,n);
  // At this grazing angle the terraced shore blocks most of the sky.
  // Use its broad angular envelope to avoid a bright stripe at the inlet.
  let sky=mix(vec3f(.81,.71,.62),vec3f(.24,.41,.56),smoothstep(.02,.53,r.y));
  let headland=.092+.054*sin(8.4*r.x+.71)+.043*cos(13.87*r.x)+.014*b;
  let mask=smoothstep(.19,.65,-r.z)*(1.-smoothstep(headland-.075,headland+.06,r.y));
  let hillColor=mix(vec3f(.174,.195,.169),vec3f(.46,.343,.248),.48+.31*sin(24.*r.x+.38*b));
  let reflectedShore=mix(sky,hillColor,.85*mask);
  let f=.044+.87*pow(1.-saturate(dot(n,-sight)),5.);
  let glint=pow(saturate(dot(r,sun)),153.);
  let swell=mix(vec3f(.029,.187,.201),reflectedShore,f)+vec3f(1.58,.99,.52)*glint;
  return mix(swell,vec3f(.58,.59,.586),smoothstep(30.,264.,distance(p,eye)));
}`)

export function createTownHills(scene:Scene,state:StorageBufferAttribute,sun=townSun){
  const {width,height,dx}=FLOOD_GRID
  const edge=(height-1)*dx/2
  const surface=new PlaneGeometry((width-1)*dx,1,width-1,6).rotateX(-Math.PI/2)
  const position=surface.attributes.position
  const ranges=[361,180,90,46,32,26,edge]
  for(let j=0;j<ranges.length;j++)for(let i=0;i<width;i++){
    const k=j*width+i
    const span=j>=ranges.length-2?(width-1)*dx:724
    position.setXYZ(k,(i/(width-1)-.5)*span,seaLevel,-ranges[j])
  }
  const near=storage(state,'vec4').toReadOnly().element(vertexIndex.mod(uint(width)))
  const time=uniform(0)
  const mat=new MeshBasicNodeMaterial()
  const level=positionGeometry.z.greaterThan(-edge-.01).select(near.x.add(near.w),positionGeometry.y)
  mat.positionNode=vec3(positionGeometry.x,level,positionGeometry.z)
  mat.colorNode=bay({p:positionWorld,eye:cameraPosition,t:time,sun:uniform(sun)}) as Node<'vec3'>
  const water=new Mesh(surface,mat)
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.colorNode=limestone({p:positionWorld,c:attribute('color','vec3'),terrain:attribute('terrain','float'),eye:cameraPosition,sun:uniform(sun)}) as Node<'vec3'>
  const land=new Mesh(promontory(sun),paint)
  water.name='Harbour approach'
  land.name='Terraced headlands'
  scene.add(water,land)
  return {
    update(t:number){time.value=t},
    dispose(){
      for(const m of [land,water]){
        m.removeFromParent()
        m.geometry.dispose()
        m.material.dispose()
      }
    },
  }
}
