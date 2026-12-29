import {gelcoat} from './vessel-paint'
import {bevel} from './boat-fittings'
import {
  AdditiveBlending, Color, DoubleSide, Float32BufferAttribute, Group,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3 as V, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, uniform, uv, wgslFn } from 'three/tsl'
import { hullProfile } from './hull-profile'
import {BoatLines,Hardware} from './boat-lines'

const navy=0x102439, keel=0x811e12, rubber=0x161a20, steel=0x9aa9ae, pipe=0x485461
const deck=0x637177, white=0xeeeadd, orange=0xff4805, shade=0xb82c05, gold=0xffb013
const glass=0x0b1c27, lamp=0xffe8b1, red=0xf91d07, green=0x09ea52, flash=0x167fff
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const add=(p:V,x:number,y:number,z:number)=>v(p.x+x,p.y+y,p.z+z)
const mix=(p:V,q:V,t:number)=>p.clone().lerp(q,t)
const tau=Math.PI*2

class Yard extends Hardware {
  box(p:V,w:number,h:number,d:number,color:number){
    bevel(this,p,w,h,d,color)
  }
  skin(a:V[],b:V[],color:number){
    for(let i=0;i<a.length;i++){
      const j=(i+1)%a.length
      this.quad(a[i],b[i],b[j],a[j],color)
    }
  }
  lid(a:V[],color:number){
    const center=a.reduce((p,q)=>p.add(q),v(0,0,0)).multiplyScalar(1/a.length)
    for(let i=0;i<a.length;i++)this.tri(center,a[i],a[(i+1)%a.length],color)
  }
  post(x:number,z:number,base:number,top:number,r:number,color:number,r2=r){
    this.rod(v(x,base,z),v(x,top,z),r,color,r2,12)
  }
  line(points:V[],r:number,color:number){
    for(let i=1;i<points.length;i++)this.rod(points[i-1],points[i],r,color,r,6)
  }
  // Assign material response once. All fixed details share one draw.
  finish(){
    const geo=this.geometry(false)
    const attr=geo.attributes.color
    const code=new Float32Array(attr.count)
    const light=[lamp,red,green,flash]
    const c=new Color()
    for(let i=0;i<attr.count;i+=3){
      const tint=c.fromBufferAttribute(attr,i).getHex()
      const id=tint===glass?1:tint===steel?2:tint===rubber?3:light.includes(tint)?4+light.indexOf(tint):0
      code.fill(id,i,i+3)
    }
    geo.setAttribute('finish',new Float32BufferAttribute(code,1))
    return geo
  }
}

// Hull stations: z, beam/2, deck and keel. Rake the stem back below the chine.
const stations=[
  [-6.6,1.75,1.14,-.76],[-5.5,1.93,1.15,-.82],[-3.8,2.04,1.16,-.91],
  [-2,2.105,1.17,-.95],[0,2.12,1.185,-.96],[1.6,2.09,1.21,-.92],
  [2.95,1.97,1.26,-.81],[4.1,1.76,1.34,-.6],[5.1,1.45,1.46,-.32],
  [5.92,1.05,1.57,-.115],[6.53,.59,1.65,.34],[6.94,.22,1.7,.99],[7.12,0,1.72,1.56],
]
function station(z:number){
  const i=stations.findIndex(p=>p[0]>=z)
  if(i===0)return stations[0]
  if(i<0)return stations[stations.length-1]
  const a=stations[i-1],b=stations[i]
  return a.map((u,j)=>u+(b[j]-u)*(z-a[0])/(b[0]-a[0]))
}
function cutterRib([z,w,h,k]:number[],s=1){
  const point=(u:number,y:number)=>v(s*w*u,y,z)
  const high=(u:number,f:number)=>point(u,k+(h-k)*f)
  return [
    point(0,k),high(.78,.24),high(.835,.27),high(.895,.31),high(.911,.35),
    high(.918,.39),high(.961,.69),high(.967,.73),high(.983,.8),
    high(.984,.845),high(1,.875),high(1,.966),point(.975,h),point(.86,h),point(0,h),
  ]
}
export {stations as cutterStations}
export const cutterContact=hullProfile(stations.map(r=>r[0]),stations.map(r=>cutterRib(r).map(p=>[p.x,p.y])))

function hull(b:Yard){
  for(const s of [-1,1]){
    const rib=(row:number[])=>cutterRib(row,s)
    const bands=[keel,navy,keel,white,navy,navy,white,navy,orange,rubber,rubber,rubber,white,deck]
    const ribs=stations.map(rib)
    for(let j=0;j<bands.length;j++){
      for(let i=1;i<ribs.length;i++){
        const a=ribs[i-1],c=ribs[i]
        b.quad(a[j],a[j+1],c[j+1],c[j],bands[j])
      }
      const a=ribs[0],p=a[j],q=a[j+1]
      if(q.y>p.y)b.quad(p,q,v(0,q.y,q.z),v(0,p.y,p.z),bands[j])
    }
    // Orange slash and white retroreflective edging wrap around each flank.
    const flank=(z:number,f:number)=>{
      const ring=rib(station(z))
      return add(mix(ring[5],ring[6],f),.023*s,0,0)
    }
    for(const [z,w,color] of [[1.08,.13,white],[1.31,.84,orange],[2.26,.16,white]]){
      b.quad(flank(z,.24),flank(z+w,.24),flank(z+w+.46,1),flank(z+.46,1),color)
    }
    // Hull identifiers, drawn as polylines against the curved shell.
    const glyphs=[
      [[1,1],[0,1],[0,.5],[1,.5],[1,0],[0,0]],
      [[0,0],[.5,1],[1,0]],[[0,0],[0,1],[.94,1],[1,.54],[0,.5],[.5,.5],[1,0]],
      [[0,.7],[.5,1],[.5,0]],[[0,1],[1,1],[.35,0]],
    ]
    for(let i=0;i<glyphs.length;i++){
      const at=(u:number,w:number)=>flank(-1.41-s*((i-2)*.42+.266*(u-.5)+(i>=3?.16:0)),.36+.53*w)
      b.line(glyphs[i].map(([u,w])=>at(u,w)),.025,white)
      if(i===1)b.rod(at(.22,.42),at(.79,.42),.022,white)
    }
    for(const z of [-5.44,-4.9,-3.4,-1.95,-.37,1.04,2.6,4.62]){
      const [,w,h,k]=station(z)
      const p=v(s*(w+.008),k+.916*(h-k),z)
      b.box(p,.042,.188,.077,pipe)
      for(const y of [-.046,.046]) b.rod(add(p,s*.023,y,0),add(p,s*.032,y,0),.018,steel)
    }
    // Split working rails leave an opening at the recovery gate.
    for(const run of [[-6.44,-5.46,-4.54],[-3.4,-2.2,-.98,.25,1.38,2.6,3.78,4.79,5.64,6.28,6.78]]){
      const rail=(z:number,y:number)=>{
        const [,w,h]=station(z)
        return v(s*Math.max(.04,w-.19),h+y,z)
      }
      for(const z of run){
        b.rod(rail(z,0),rail(z,.81),.024,steel)
        b.rod(rail(z,0),rail(z,.085),.054,pipe)
      }
      b.line(run.map(z=>rail(z,.8)),.029,steel)
      b.line(run.map(z=>rail(z,.41)),.013,steel)
      b.line(run.map(z=>rail(z,.14)),.018,steel)
    }
    for(const z of [-5.6,-2.2,2.6,4.65]){
      const [,w,h]=station(z)
      const p=v(s*(w-.34),h,z)
      b.box(add(p,0,.035,0),.19,.07,.38,pipe)
      b.rod(p,add(p,0,.16,0),.06,steel)
      b.rod(add(p,0,.15,-.21),add(p,0,.15,.21),.044,steel)
    }
    // Twin waterjet buckets, trim plates and couplers.
    const jet=(y:number,z:number)=>v(s*.83,y,z)
    b.box(jet(-.37,-6.69),.86,.081,.58,pipe)
    b.rod(jet(-.16,-6.57),jet(-.16,-7.01),.355,steel,.27,14)
    b.rod(jet(-.16,-7),jet(-.16,-7.08),.208,rubber,.2,14)
    b.rod(jet(.43,-6.58),jet(-.03,-6.93),.057,pipe)
  }
  b.box(v(0,.69,-6.88),2.28,.12,.62,rubber)
  for(let i=-5;i<=5;i++)b.box(v(i*.192,.76,-6.88),.16,.034,.59,deck)
  b.box(v(0,1.55,5.15),.61,.21,.49,white)
  b.post(0,5.15,1.65,1.83,.23,pipe)
  b.post(0,5.15,1.83,1.88,.26,steel)
  b.line([v(0,1.72,5.26),v(0,1.84,6.61),v(0,1.78,7.15)],.047,pipe)
  for(let i=0;i<8;i++)b.box(v(0,1.745+.014*i,5.32+.15*i),.128,.052,.053,steel)
  b.box(v(0,1.73,6.96),.39,.17,.49,steel)
}

type Wiper={start:number,blade:number,end:number}
function house(b:Yard,wipers:Wiper[]){
  // Faceted self-righting wheelhouse with outward raked glazing.
  function rim(y:number,w:number,back:number,front:number,cut:number){
    const p=(x:number,z:number)=>v(x,y,z)
    return [p(-w+cut,front),p(w-cut,front),p(w,front-cut),p(w,back+cut),
      p(w-cut,back),p(-w+cut,back),p(-w,back+cut),p(-w,front-cut)]
  }
  const base=rim(1.09,1.49,-3.51,3.48,.5)
  const sill=rim(2.08,1.39,-3.23,2.81,.46)
  const lower=rim(2.32,1.33,-3.18,2.52,.43)
  const upper=rim(3.29,1.38,-3.11,2.77,.47)
  const roof=rim(3.44,1.4,-3.14,2.78,.48)
  const brim=rim(3.48,1.55,-3.26,2.95,.52)
  const cap=rim(3.59,1.51,-3.25,2.93,.52)
  b.skin(base,sill,orange)
  b.skin(sill,lower,orange)
  b.skin(lower,upper,orange)
  b.skin(upper,roof,orange)
  b.skin(roof,brim,rubber)
  b.skin(brim,cap,white)
  b.lid(cap,orange)
  for(let i=0;i<8;i++) {
    const j=(i+1)%8
    const normal=v(upper[i].z-upper[j].z,0,upper[j].x-upper[i].x).normalize()
    const count=[3,1,5,1,3,1,5,1][i]
    const at=(u:number,t:number,offset:number)=>mix(mix(lower[i],lower[j],u),
      mix(upper[i],upper[j],u),t).addScaledVector(normal,offset)
    for(let k=0;k<count;k++){
      const panel=(border:number,depth:number,tint:number)=>{
        const low=(k+border)/count,high=(k+1-border)/count
        b.quad(at(low,border,depth),at(high,border,depth),at(high,1-border,depth),at(low,1-border,depth),tint)
      }
      panel(.019,.014,rubber)
      panel(.067,.021,glass)
      if(i===0){
        const start=b.vertexCount
        b.line([at((k+.52)/count,.025,.08),at((k+.28)/count,.6,.08)],.019,rubber)
        const blade=b.vertexCount
        b.line([at((k+.28)/count,.25,.084),at((k+.28)/count,.84,.084)],.021,rubber)
        wipers.push({start,blade,end:b.vertexCount})
      }
    }
  }
  for(const s of [-1,1]){
    // Black-rimmed deadlights, kick trim, recovery sling and watertight hatch.
    for(const z of [-1.56,-.94,.85,1.49]){
      const p=v(s*1.432,1.72,z)
      b.rod(add(p,-.04*s,0,0),add(p,.038*s,0,0),.155,pipe,.155,16)
      b.rod(add(p,.039*s,0,0),add(p,.045*s,0,0),.111,glass,.111,16)
    }
    b.box(v(1.489*s,1.317,0),.044,.099,5.85,shade)
    const hatch=(y:number,z:number)=>v(s*(1.513-.101*(y-1.12)),y,z)
    const panel=(a:number,l:number,r:number)=> [hatch(a,l),hatch(a,r)]
    for(const [a,h,l,r,color] of [[1.39,2.08,-.64,.54,shade],[1.43,2.05,-.59,.49,orange]]){
      const q=[...panel(a,l,r),...panel(h,l,r).reverse()]
      if(color===orange)for(const p of q)p.x+=.011*s
      b.quad(q[0],q[1],q[2],q[3],color)
    }
    for(const z of [-.52,.42])b.box(v(1.516*s,1.49,z),.055,.084,.106,steel)
    b.box(v(1.461*s,1.945,-.04),.049,.061,.205,pipe)
    // Vent louvers and lower handrail.
    for(let j=0;j<11;j++)b.box(v(1.458*s,1.63,-2.84+j*.074),.047,.43,.042,pipe)
    b.rod(v(s*1.47,2.12,-2.59),v(s*1.47,2.12,2.37),.028,steel)
    for(const z of [-2.59,-1,.69,2.37])b.rod(v(s*1.35,2.12,z),v(s*1.47,2.12,z),.027,steel)
    b.line([v(s*1.23,3.58,-2.36),v(s*1.23,3.82,-2.25),v(s*1.23,3.82,2.25),v(s*1.23,3.58,2.39)],.027,steel)
    for(const z of [-1.18,0,1.18])b.post(s*1.23,z,3.59,3.82,.024,steel)
    b.box(v(s*1.29,3.68,1.66),.29,.2,.4,rubber)
    b.post(s*1.43,1.66,3.64,3.8,.082,s>0?red:green)
    // Double horn and bow-mounted searchlight.
    const x=s*.83
    b.box(v(x,3.72,2.51),.39,.22,.32,pipe)
    b.rod(v(x,3.84,2.4),v(x,3.84,2.79),.164,white,.214,14)
    b.rod(v(x,3.84,2.79),v(x,3.84,2.83),.188,lamp,.183,14)
    b.rod(v(s*.26,3.72,1.48),v(s*.26,3.72,2.06),.039,steel,.122,10)
    b.rod(v(s*.26,3.72,2.06),v(s*.26,3.72,2.079),.108,rubber)
  }
  // Weathertight forepeak access. The raised lip and two hinges sit
  // on the sloping forward face, clear of the handrails at its sides.
  const door=(x:number,y:number,d:number)=>v(x,y,3.48-(y-1.09)*.67/.99+d)
  for(const [w,lo,hi,d,color] of [[.53,1.43,2.04,.012,shade],[.49,1.47,2,.028,orange]]){
    b.quad(door(-w,lo,d),door(w,lo,d),door(w,hi,d),door(-w,hi,d),color)
  }
  for(const s of [-1,1]){
    const x=s*.331
    b.rod(door(x-.086,1.48,.043),door(x+.086,1.48,.043),.029,steel)
    b.line([door(x,1.89,.037),door(x,1.91,.124),door(.216*s,1.91,.124)],.024,pipe)
    for(const y of [1.54,1.92])b.rod(door(.442*s,y,.027),door(.442*s,y,.058),.021,steel)
    b.rod(door(.52*s,2.045,.015),door(.52*s,2.045,.051),.021,rubber)
  }
  // Bow access rails, skylight and roof markings for aerial recognition.
  for(const s of [-1,1]){
    b.line([v(.69*s,1.55,3.19),v(.69*s,1.96,2.94),v(.69*s,2.09,2.81)],.026,steel)
    b.box(v(.78*s,3.63,.48),.23,.077,1.13,white)
    b.box(v(.78*s,3.645,.48),.81,.069,.23,white)
    for(let i=0;i<5;i++)b.box(v(.69*s,3.614,-.11-.163*i),.61,.059,.086,shade)
  }
  b.box(v(0,3.627,1.64),1.26,.067,.79,rubber)
  b.box(v(0,3.678,1.64),1.18,.052,.706,glass)
  for(const x of [-.4,0,.4])b.box(v(x,3.711,1.64),.024,.027,.703,pipe)
  b.box(v(0,1.78,-3.446),.91,1.21,.177,shade)
  b.box(v(0,1.82,-3.546),.79,1.21,.072,orange)
  b.box(v(0,2.79,-3.182),.775,1.11,.134,orange)
  b.box(v(0,2.81,-3.26),.54,.67,.033,glass)
  b.box(v(.283,2.09,-3.64),.19,.037,.082,steel)
  for(const z of [3.74,4.25])b.box(v(0,1.4,z),1.18,.16,.45,white)
  b.box(v(0,1.492,3.997),1.03,.04,.78,glass)
}

function outfit(b:Yard){
  // Raked A-frame and stays. The rotating scanner clears the roof forward.
  for(const s of [-1,1]){
    const leg=(u:number)=>v(s*(.86-.71*u),3.56+2.62*u,-1.13-u*.54)
    b.rod(leg(0),leg(1),.113,white,.064,10)
    b.rod(v(s*.85,3.57,-2.62),leg(.92),.062,steel)
    b.rod(v(s*.72,3.57,-.08),leg(.96),.016,pipe)
    b.rod(leg(.32),leg(.69).multiply(v(-1,1,1)),.037,white)
    b.rod(leg(.58),v(s*1.16,5.08,-1.46),.052,white)
    b.post(s*1.11,-1.46,5.08,6.95,.021,pipe,.008)
    b.post(s*1.11,-1.46,5.08,5.32,.051,white)
    b.rod(v(s*.91,3.58,-2.87),v(s*1.02,5.92,-3.05),.022,steel,.008)
    // Sealed life raft canisters with a pair of weathered webbing bands.
    const x=s*.73
    b.box(v(x,3.648,-2.28),.62,.14,1.36,pipe)
    b.rod(v(x,3.937,-2.87),v(x,3.937,-1.72),.282,white,.282,16)
    for(const z of [-2.65,-1.91])b.rod(v(x,3.937,z),v(x,3.937,z+.053),.292,navy,.292,16)
    // Stern rails drop to the recovery ladder. Orange and silver lifebuoys.
    const x0=s*1.59
    b.line([v(x0,1.15,-6.39),v(x0,2.06,-6.39),v(s*.51,2.06,-6.39),v(s*.51,1.15,-6.39)],.037,steel)
    b.rod(v(x0,1.64,-6.39),v(s*.51,1.64,-6.39),.02,steel)
    const at=(j:number)=>v(s*1.05+.364*Math.cos(tau*j/28),1.71+.364*Math.sin(tau*j/28),-6.53)
    for(let j=0;j<28;j++)b.rod(at(j),at(j+1),.086,j%7<2?white:orange,.086,8)
    b.post(s*.34,-6.65,.37,1.3,.031,steel)
    // Towing posts and anti-slip aft lockers.
    b.box(v(s*1.06,1.52,-4.38),.81,.73,1.14,white)
    b.box(v(s*1.06,1.91,-4.38),.87,.111,1.19,rubber)
    b.box(v(s*1.06,1.982,-4.38),.85,.07,1.16,orange)
    b.box(v(s*1.06,1.78,-4.973),.243,.086,.06,pipe)
    b.post(s*1.29,-5.69,1.14,1.46,.11,steel)
    b.post(s*1.29,-5.69,1.46,1.53,.157,pipe)
  }
  for(let i=0;i<4;i++)b.rod(v(-.34,.41+i*.23,-6.65),v(.34,.41+i*.23,-6.65),.034,steel)
  // Towing winch, rope and fairlead.
  b.box(v(0,1.28,-5.52),1.13,.28,.74,rubber)
  b.rod(v(-.43,1.62,-5.52),v(.43,1.62,-5.52),.21,steel)
  for(let i=0;i<19;i++){
    const x=-.35+.036*i
    b.rod(v(x,1.62,-5.52),v(x+.032,1.62,-5.52),.243,gold,.247,12)
  }
  for(const s of [-1,1]) b.box(v(s*.462,1.55,-5.52),.083,.61,.62,shade)
  b.rod(v(0,1.83,-5.6),v(0,1.44,-6.44),.025,gold)
  b.box(v(0,1.36,-6.42),.49,.15,.19,steel)
  // Dorsal optics, VHF aerial and navigation lantern.
  b.box(v(0,6.17,-1.67),.66,.16,.45,white)
  b.post(0,-1.67,6.21,6.52,.172,pipe)
  b.post(0,-1.67,6.52,6.73,.105,lamp)
  b.post(0,-1.67,6.73,6.79,.128,navy)
  b.post(.22,-1.67,6.19,7.28,.024,steel,.009)
  b.box(v(0,5.12,-1.45),.96,.12,.47,pipe)
  b.post(0,-1.45,5.14,5.38,.225,white)
  b.post(0,-1.45,5.38,5.57,.225,white,.17)
  b.post(0,-1.45,5.57,5.66,.17,white,.06)
  b.box(v(0,4.49,-1.317),1.36,.116,.49,pipe)
  for(const x of [-.49,.49]){
    b.post(x,-1.33,4.53,4.61,.145,rubber)
    b.post(x,-1.33,4.61,4.78,.121,flash)
  }
  b.post(0,.61,3.58,3.99,.304,white,.221)
  b.post(0,.61,3.98,4.17,.228,pipe)
}

const finish=wgslFn(`fn wetCoating(p:vec3f,q:vec3f,eye:vec3f,tint:vec3f,kind:f32,sun:vec3f,key:vec3f,t:f32,line:f32)->vec3f{
  let view=normalize(eye-p);
  let axis=cross(dpdx(p),dpdy(p));
  let n=axis*inverseSqrt(max(1e-24,dot(axis,axis)))*sign(dot(view,axis));
  let nv=saturate(dot(n,view));
  let nl=saturate(dot(n,sun));
  let nh=saturate(dot(n,normalize(sun+view)));
  let ray=reflect(-view,n);
  let fresnel=pow(1.-nv,4.);
  let dusk=1.-smoothstep(.09,.29,sun.y);
  let horizon=mix(vec3f(.38,.52,.65),vec3f(.73,.267,.112),dusk);
  let sky=mix(horizon,vec3f(.094,.21,.37)*(1.-.68*dusk),smoothstep(.02,.82,ray.y));
  let ripple=.017*sin(ray.x*42.+ray.z*23.+q.x*3.)+.014*sin(ray.z*57.-q.z*7.+t);
  let sea=mix(vec3f(.011,.048,.056),sky,smoothstep(-.065,.065,ray.y+ripple));
  let wet=1.-smoothstep(.29,1.15,line);
  let streak=.5+.5*sin(q.z*54.+sin(q.z*3.1)*5.+6.*q.x+.33*q.y);
  let spray=smoothstep(.2,.87,streak)*smoothstep(.0,.72,q.y)*(1.-smoothstep(.72,1.68,q.y));
  let metal=abs(kind-2.)<.1;
  let rubber=abs(kind-3.)<.1;
  let glass=abs(kind-1.)<.1;
  let hot=select(.08+.18*wet,.54,metal||glass);
  let clearcoat=select(hot,.035,rubber);
  let shine=pow(nh,select(88.,265.,metal||glass));
  let ambient=mix(vec3f(.13,.18,.22),vec3f(.53,.67,.82),n.y*.49+.51);
  let deck=smoothstep(1.08,1.22,q.y)*(1.-smoothstep(1.22,1.53,q.y));
  let overhang=1.-.49*smoothstep(2.9,3.46,q.y)*(1.-smoothstep(3.46,3.5,q.y));
  let floorShade=(1.-smoothstep(.0,.57,abs(q.x)-1.32))*(1.-smoothstep(3.,4.2,abs(q.z)));
  let ao=(1.-(.25+.5*floorShade)*deck)*overhang;
  let light=ambient*(.81+.31*key)+1.26*nl*key;
  var paint=tint*light*ao*(1.-.18*wet);
  paint+=clearcoat*((.12+.68*fresnel)*sea+2.34*key*shine);
  paint+=.027*spray*sea;
  let shell=topsides(paint,q,p,n,view,t,line,1.35,sky,vec3f(.025,.107,.124));
  paint=mix(paint,shell,(1.-smoothstep(1.13,1.46,q.y))*select(0.,1.,kind<.5));
  let enamelUV=vec2f(q.z+.63*q.x,q.y);
  let runs=chalk(enamelUV*vec2f(13.7,1.73)+.37*chalk(enamelUV*3.1));
  let fleck=chalk(enamelUV*54.);
  let bleach=(.55*runs+.45*fleck-.5);
  let drip=smoothstep(.55,.78,runs)*(1.-smoothstep(2.35,2.72,q.y));
  let edge=exp(-abs(q.y-2.08)*38.)+exp(-abs(q.y-3.42)*54.);
  let wall=tint.r>.35 && tint.g<.15 && q.y>1.;
  if(wall){
    paint=paint*(.89+.41*bleach-.28*drip-.17*edge)+sky*(.057+.075*edge+.22*fresnel);
    paint+=spray*vec3f(.049,.028,.013);
  }
  if(metal){paint=mix(paint,sea,.43)+.35*key*shine;}
  if(glass){
    let relief=ray.y+.38+(q.y-2.8)*.36+.023*sin(2.7*q.z+3.2*q.x);
    let beads=smoothstep(.72,.93,fleck)*(.3+.7*runs);
    let band=smoothstep(-.032,.035,relief);
    let glassTint=mix(vec3f(.003,.015,.023),vec3f(.026,.081,.113),band);
    let silver=exp(-abs(relief)*15.)*.11;
    let cabin=smoothstep(2.28,2.34,q.y)*(1.-smoothstep(2.34,2.65,q.y));
    paint=glassTint+sea*(.117+.47*fresnel)+sky*(.063*beads+.13*smoothstep(-.01,.21,relief))+shine*key*1.35+silver*sky
      +vec3f(.092,.031,.009)*cabin*(.58+.32*sin(q.z*8.5+q.x*11.));
  }
  if(kind>3.5){
    let pulse=smoothstep(.59,.79,cos(t*8.+sign(q.x)*1.57));
    paint=tint*select(4.,.46+pulse*9.,kind>6.5);
  }
  let fog=1.-exp(-.0018*max(0.,length(eye-p)-14.));
  return mix(paint,horizon*.73+key*.26,fog);
}`,[gelcoat])

const flare=wgslFn(`fn lampFlare(uv:vec2f,t:f32,side:f32)->f32{
  let q=uv*2.-1.;
  let radius=length(q);
  let pulse=select(.72,smoothstep(.59,.79,cos(8.*t+side*1.57)),abs(side)>.5);
  return pulse*max(0.,exp(-radius*4.2)-.015);
}`)

/** Original twin-waterjet rescue cutter. Metres, local Y=0 at load waterline,
 * bow along +Z, port along +X. The caller owns root position and orientation. */
export function createCutter(scene:Scene,gale=false,high=false){
  const root=new Group()
  root.name='SAR 17'
  const wires=high?new BoatLines(.024):undefined
  const b=new Yard(22000,wires)
  hull(b)
  const wipers:Wiper[]=[]
  house(b,wipers)
  outfit(b)
  const release=wires?.install(root)
  const time=uniform(0),sun=uniform(v(0,1,0)),key=uniform(new Color())
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const paint=(line:Node<'float'>)=>finish({line,p:positionWorld,q:positionGeometry,eye:cameraPosition,
    tint:attribute('color','vec3'),kind:attribute('finish','float'),sun,key,t:time}) as Node<'vec3'>
  material.colorNode=paint(positionGeometry.y)
  const vessel=new Mesh(b.finish(),material)
  vessel.userData.hullContact=0
  // The three parallel-action blades stay within the original batch.
  // Only the rods and blades move, with the lower pivots fixed.
  const positions=vessel.geometry.getAttribute('position') as Float32BufferAttribute
  const sweeps=gale?wipers.map(({start,blade,end})=>{
    const rest=positions.array.slice(3*start,3*end)
    return (t:number)=>{
      const dx=.134+.193*Math.sin(t*5.36)
      for(let i=start;i<end;i++){
        const k=3*(i-start)
        const weight=i>=blade?1:Math.max(0,Math.min(1,(rest[k+1]-2.344)/.558))
        positions.setX(i,rest[k]+weight*dx)
      }
      positions.addUpdateRange(start*3,(end-start)*3)
    }
  }):[]
  vessel.name='Cutter hull and fittings'
  root.add(vessel)
  const scanner=new Yard()
  scanner.box(v(0,0,0),1.92,.134,.161,white)
  scanner.box(v(0,.02,0),.39,.204,.25,white)
  for(const x of [-.843,.843])scanner.box(v(x,0,0),.061,.142,.17,orange)
  const radar=new Mesh(scanner.finish(),material)
  radar.userData.hullContact=-1
  radar.name='Rotating radar'
  radar.position.set(0,4.223,.61)
  root.add(radar)

  // Depth-tested halos. Compute the offset in world space so that they remain
  // circular when the vessel rolls. The lamp bodies still occlude the far side.
  const lampGeometry=new PlaneGeometry()
  const halos:MeshBasicNodeMaterial[]=[]
  for(const side of [-1,1]){
    for(const emergency of [false,true]){
      const glow=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,blending:AdditiveBlending})
      glow.color.set(emergency?0x2288ff:0xffeaba)
      glow.opacityNode=flare({uv:uv(),t:time,side:uniform(emergency?side:0)}) as Node<'float'>
      const mesh=new Mesh(lampGeometry,glow)
      mesh.name=emergency?'Beacon halo':'Searchlight halo'
      mesh.position.copy(emergency?v(.49*side,4.708,-1.33):v(.83*side,3.84,2.86))
      mesh.scale.setScalar(emergency?1.35:1.82)
      const eye=new V(),rotation=root.quaternion.clone()
      mesh.onBeforeRender=(_r,_s,camera)=>{
        camera.getWorldQuaternion(rotation)
        root.getWorldQuaternion(mesh.quaternion).invert().multiply(rotation)
        mesh.updateMatrixWorld()
        if(!emergency){
          root.worldToLocal(camera.getWorldPosition(eye))
          const facing=eye.sub(mesh.position).normalize().z
          glow.color.set(0xffeaba).multiplyScalar(Math.max(0,facing))
        }
      }
      mesh.renderOrder=9
      root.add(mesh)
      halos.push(glow)
    }
  }
  scene.add(root)
  let disposed=false
  return {
    root,material,paint,
    update(t:number,direction:V,sunColor:Color){
      if(disposed)throw new Error('Cutter has been disposed')
      if(!Number.isFinite(t)||!Number.isFinite(direction.lengthSq())||!direction.lengthSq())
        throw new RangeError('Expected finite time and nonzero sun direction')
      time.value=t
      sun.value.copy(direction).normalize()
      key.value.copy(sunColor)
      if(gale){
        positions.clearUpdateRanges()
        for(const sweep of sweeps)sweep(t)
        positions.needsUpdate=true
      }
      radar.rotation.y=t*tau*.46
    },
    dispose(){
      if(disposed)return
      disposed=true
      root.removeFromParent()
      release?.()
      vessel.geometry.dispose()
      radar.geometry.dispose()
      material.dispose()
      lampGeometry.dispose()
      for(const mat of halos)mat.dispose()
    },
  }
}
