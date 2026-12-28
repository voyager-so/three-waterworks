import { DoubleSide, MeshBasicNodeMaterial, Vector3 as V, type Node } from 'three/webgpu'
import { attribute, cameraPosition, normalWorld, positionGeometry, positionWorld, wgslFn } from 'three/tsl'
import { SUN } from '../src/waves'
import { hullProfile } from './hull-profile'
import { Batch, ShellBatch } from './assets-geometry'

const ink=0x0b1320,white=0xfffaf0,chrome=0x91b5c9,glass=0x12354a
const liveries=[
  [0xff3107,0xffbe17,7],[0x00cde7,0x0b42bc,23],[0xffd30b,0x68125b,51]
]
const v=(x:number,y:number,z:number)=>new V(x,y,z)

// A radiused spray rail, dark lower chine, racing stripe and a shallow
// tunnel between the runners. Z, half-beam, deck edge and keel in metres.
const stations=[
  [-1.94,.715,.373,-.23],[-1.52,.76,.39,-.235],[-.93,.797,.407,-.23],
  [-.34,.8,.413,-.216],[.19,.79,.42,-.19],[.77,.748,.428,-.147],
  [1.24,.624,.439,-.073],[1.65,.469,.45,.018],[1.97,.31,.457,.133],
  [2.24,.152,.46,.268],[2.4,.019,.459,.394],
]
function raceRib([z,w,h,k]:number[],s=1){
  const at=(u:number,t:number)=>v(w*u*s,k+(h-k)*t,z)
  return [at(0,.31),at(.59,.28),at(.8,0),at(.95,.05),at(.992,.4),
    at(.98,.45),at(.984,.51),at(.995,.848),at(1,.895),at(.99,.96),at(.97,1),
    v(.8*w*s,h+w*.044,z),v(.51*w*s,h+w*.067,z),v(.38*w*s,h+w*.095,z),v(0,h+w*.122,z)]
}
export const raceContact=hullProfile(stations.map(r=>r[0]),stations.map(r=>raceRib(r).map(p=>[p.x,p.y])))

function shell(b:Batch,paint:number,accent:number){
  for(const s of [-1,1]){
    const rings=stations.map(r=>raceRib(r,s))
    const colors=[ink,ink,accent,ink,white,accent,paint,white,ink,paint,paint,accent,white,paint]
    for(let i=1;i<rings.length;i++){
      const a=rings[i-1],c=rings[i]
      for(let j=0;j<colors.length;j++)b.quad(a[j],a[j+1],c[j+1],c[j],colors[j])
    }
    for(const row of [rings[0],rings[rings.length-1]]){
      const center=row[0].clone().lerp(row[row.length-1],.5)
      for(let j=1;j<row.length;j++)b.tri(center,row[j-1],row[j],ink)
    }
    for(let i=1;i<5;i++){
      const p=rings[i][11]
      b.rod(p.clone().add(v(0,.02,.03)),p.clone().add(v(-s*.172,.03,.20)),.022,ink)
    }
  }
}

// Seven-segment numerals on a slanted rectangular field. The outboard
// faces read from either side, and the deck plate reads from a chase cam.
function number(b:Batch,id:number,at:(u:number,t:number)=>V){
  function patch(x:number,y:number,w:number,h:number,tint:number){
    b.quad(at(x,y),at(x+w,y),at(x+w,y+h),at(x,y+h),tint)
  }
  const digits=String(id)
  const paths=['','25','02346','02356','','01356','','025']
  for(let i=0;i<digits.length;i++){
    const start=digits.length===1?.32:.08+.46*i
    for(const segment of paths[Number(digits[i])]){
      const k=Number(segment)
      if(k===0||k===3||k===6)patch(start,.865-.13*k,.34,.09,ink)
      else patch(start+(k===2||k===5?.254:0),k<=2?.51:.095,.086,.4,ink)
    }
  }
}
function decals(b:Batch,id:number){
  const deck=(u:number,t:number)=>v((.5-u)*.49-.048*t,.536-.006*t,.84+.55*t)
  const plate=[deck(0,0),deck(1,0),deck(1,1),deck(0,1)]
  b.quad(plate[0],plate[1],plate[2],plate[3],white)
  for(let i=0;i<4;i++){
    const a=plate[i],c=plate[(i+1)%4]
    b.quad(a,c,c.clone().add(v(0,-.1,0)),a.clone().add(v(0,-.1,0)),ink)
  }
  number(b,id,(u,t)=>deck(u,t).add(v(0,.003,0)))
  for(const s of [-1,1]){
    const panel=(u:number,t:number)=>v(s*(.799+.009*t),.077+.217*t,-.62-s*(u-.5)*.51+.032*t)
    b.quad(panel(0,0),panel(1,0),panel(1,1),panel(0,1),white)
    number(b,id,(u,t)=>panel(u,t).add(v(s*.003,0,0)))
  }
}

// Smooth the spun shells across paint boundaries, keeping a hard edge at
// each lip. Omit the hidden caps between successive sections.
class Racer extends ShellBatch {
  shell(z:number,profile:number[][]){
    const n=22
    const rows=profile.map(([y,r],j)=>{
      const [lo,a]=profile[Math.max(0,j-1)],[hi,b]=profile[Math.min(j+1,profile.length-1)]
      return Array.from({length:n},(_,i)=>{
        const t=i*2*Math.PI/n,x=Math.cos(t),u=Math.sin(t)
        return {p:v(r*x,y,z+r*u),normal:v(x,(a-b)/(hi-lo),u).normalize()}
      })
    })
    for(let j=1;j<rows.length;j++)for(let i=0;i<n;i++){
      const k=(i+1)%n,a=rows[j-1],b=rows[j]
      for(const {p,normal} of [a[i],b[i],a[k],a[k],b[i],b[k]]){
        this.smooth(p,profile[j][2],normal)
      }
    }
    const lid=rows.at(-1)!
    for(let i=0;i<n;i++)this.tri(lid[i].p,v(0,lid[i].p.y,z),lid[(i+1)%n].p,profile.at(-1)![2])
  }
}

function cockpit(b:Racer,paint:number,accent:number){
  const rod=(x:number,z:number,y:number,r:number,h:number,tint:number,end=r)=>
    b.rod(v(x,y,z),v(x,y+h,z),r,tint,end,12)
  // Bucket seat and shoulder bolsters. A swept split windscreen leaves
  // the helmet and the driver's hands visible in the three-quarter view.
  rod(0,-.36,.455,.33,.071,ink)
  b.rod(v(0,.46,-.79),v(0,.943,-.94),.354,ink,.216)
  for(const s of [-1,1]){
    const a=v(0,.493,.69),c=v(.396*s,.47,.26),d=v(.33*s,.735,.049),e=v(0,.817,.34)
    const lower=a.clone().lerp(c,.54).add(v(.034*s,0,.065))
    const upper=e.clone().lerp(d,.54).add(v(.026*s,.009,.05))
    b.quad(a,lower,upper,e,glass)
    b.quad(lower,c,d,upper,glass)
    b.rod(c,d,.012,ink,.012,5)
    b.quad(c,d,v(.33*s,.66,-.56),v(.38*s,.46,-.96),paint)
    b.rod(d,upper,.015,chrome,.015,5)
    b.rod(upper,e,.015,chrome,.015,5)
    b.rod(d,v(.333*s,.657,-.56),.021,accent)
    b.rod(v(.28*s,.47,-.94),v(.213*s,.944,-.947),.074,paint)
  }
  b.rod(v(0,.596,.29),v(0,.734,.045),.033,chrome)
  b.rod(v(0,.723,.054),v(0,.75,.016),.16,ink)
  b.rod(v(0,.52,-.48),v(0,.896,-.402),.203,accent,.241)
  for(const s of [-1,1]){
    const shoulder=v(.197*s,.857,-.391),elbow=v(.253*s,.663,-.245),hand=v(.133*s,.775,.001)
    b.rod(shoulder,elbow,.087,paint,.069)
    b.rod(elbow,hand,.068,white,.053)
    b.rod(hand,hand.clone().add(v(0,.039,.027)),.066,ink)
    b.rod(v(.112*s,.923,-.49),v(.085*s,.609,-.322),.035,ink)
  }
  // Helmet shell, smoked wraparound visor, chin bar and comms.
  rod(0,-.371,.887,.119,.073,ink,.165)
  b.shell(-.371,[[.95,.142],[1.006,.163,white],[1.066,.174,white],[1.114,.166,paint],
    [1.15,.147,paint],[1.182,.119,white],[1.2,.092,white],[1.218,.041,accent]])
  b.shell(-.318,[[.973,.139],[1.017,.158,paint],[1.026,.161,ink],[1.075,.167,glass],
    [1.101,.162,glass],[1.109,.157,chrome]])
  for(const s of [-1,1])b.rod(v(s*.16,1.057,-.377),v(s*.181,1.057,-.377),.042,ink)
  // Trim ram, outboard lower unit, engine cowling and aft safety rail.
  b.rod(v(0,.103,-1.9),v(0,.199,-2.206),.107,chrome)
  rod(0,-2.196,-.317,.066,.645,ink,.134)
  b.shell(-2.196,[[.313,.141],[.397,.19,ink],[.501,.2,ink],[.549,.199,paint],
    [.648,.179,ink],[.686,.158,ink],[.712,.118,chrome]])
  for(const s of [-1,1]){
    // Stern rub strip, brushed trim tab and twin mounting bolts.
    b.rod(v(.13*s,.379,-1.946),v(.681*s,.358,-1.946),.019,chrome,.019,6)
    b.quad(v(.24*s,.079,-1.944),v(.62*s,.079,-1.944),v(.62*s,.059,-2.031),v(.24*s,.059,-2.031),chrome)
    for(const x of [.28,.57])b.rod(v(x*s,.13,-1.939),v(x*s,.13,-1.952),.017,chrome,.017,5)
    b.rod(v(.31*s,.441,-1.81),v(.31*s,.562,-1.56),.022,chrome)
    b.rod(v(.31*s,.562,-1.56),v(.31*s,.494,-1.17),.022,chrome)
  }
}

export function raceBoat(i:number){
  const b=new Racer(3200)
  const [paint,accent,id]=liveries[i]
  shell(b,paint,accent)
  decals(b,id)
  cockpit(b,paint,accent)
  return b.build()
}

const finish=wgslFn(`fn raceFinish(p:vec3f,q:vec3f,eye:vec3f,tint:vec3f,a:vec3f)->vec3f{
  let view=normalize(eye-p);
  let n=select(-a,a,dot(a,view)>0.);
  let sun=normalize(vec3f(${SUN.sunset.join(',')}));
  let key=vec3f(2.25,.937,.32);
  let bounce=vec3f(.39,.43,.57)+n.y*vec3f(.135,.18,.24);
  let r=reflect(-view,n);
  let edge=pow(1.-saturate(dot(n,view)),4.);
  let sky=mix(vec3f(.046,.03,.058),vec3f(.91,.45,.29),smoothstep(-.13,.17,r.y));
  let spec=pow(saturate(dot(r,sun)),118.);
  let pane=tint.r<.013 && tint.g<.05 && tint.b>.044;
  let coat=select(.051,.14+.21*smoothstep(.49,.83,q.y),pane);
  let rim=pow(saturate(dot(-sun,view)),5.)*edge;
  let chair=length((q.xz-vec2f(0.,-.34))*vec2f(2.1,1.08));
  let deck=smoothstep(.29,.39,q.y)*(1.-smoothstep(.46,.59,q.y));
  let seat=deck*smoothstep(.31,.72,abs(n.y))*(1.-smoothstep(.62,1.18,chair));
  let stern=1.-smoothstep(.12,.45,length(q.xz-vec2f(0.,-2.18)));
  let mount=stern*(1.-smoothstep(.26,.52,q.y));
  let ao=1.-.59*seat-.53*mount;
  return ao*(tint*(bounce+key*saturate(dot(n,sun)))+sky*(coat+.46*edge))+key*(1.93*spec+.33*rim);
}`)

export function racePaint(){
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=finish({p:positionWorld,q:positionGeometry,a:normalWorld,eye:cameraPosition,tint:attribute('color','vec3')}) as Node<'vec3'>
  return material
}
