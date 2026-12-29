import {bevel,garment} from './boat-fittings'
import {gelcoat,grain} from './vessel-paint'
import { CatmullRomCurve3, DoubleSide, MeshBasicNodeMaterial, Vector3 as V, type Node } from 'three/webgpu'
import { attribute, cameraPosition, mix, normalWorld, positionGeometry, positionWorld, uniform, wgslFn } from 'three/tsl'
import { SUN } from '../src/waves'
import { hullProfile } from './hull-profile'
import { Batch, ShellBatch } from './assets-geometry'

const ink=0x0b1320,white=0xfffaf0,chrome=0x91b5c9,glass=0x12354a
const liveries=[
  [0xe8320a,0xe8a640,7],[0x0a94aa,0x173b62,23],[0xffb20c,0x47182f,51]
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
export {stations as raceStations}
export const raceContact=hullProfile(stations.map(r=>r[0]),stations.map(r=>raceRib(r).map(p=>[p.x,p.y])))

function shell(b:Racer,paint:number,accent:number,detailed:boolean){
  for(const s of [-1,1]){
    const ribs=stations.map(r=>raceRib(r,s))
    // Fair the keel and sheer independently through the survey stations.
    // Keep hard edges across the strakes, continuous normals fore to aft.
    const rails=detailed?ribs[0].map((_,j)=>new CatmullRomCurve3(ribs.map(row=>row[j])).getPoints(40)):[]
    const rings=detailed?rails[0].map((_,i)=>rails.map(r=>r[i])):ribs
    const colors=[ink,ink,accent,ink,white,accent,paint,white,ink,paint,paint,accent,white,paint]
    for(let i=1;i<rings.length;i++){
      const a=rings[i-1],c=rings[i]
      for(let j=0;j<colors.length;j++){
        if(!detailed){b.quad(a[j],a[j+1],c[j+1],c[j],colors[j]);continue}
        const normal=(k:number)=>{
          const next=rings[Math.min(k+1,rings.length-1)],prev=rings[Math.max(0,k-1)]
          return rings[k][j+1].clone().sub(rings[k][j]).cross(next[j].clone().sub(prev[j])).normalize()
        }
        const m=normal(i-1),n=normal(i),tint=colors[j]
        b.smooth(a[j],tint,m);b.smooth(a[j+1],tint,m);b.smooth(c[j+1],tint,n)
        b.smooth(c[j+1],tint,n);b.smooth(c[j],tint,n);b.smooth(a[j],tint,m)
      }
    }
    for(const row of [rings[0],rings[rings.length-1]]){
      const center=row[0].clone().lerp(row[row.length-1],.5)
      for(let j=1;j<row.length;j++)b.tri(center,row[j-1],row[j],ink)
    }
    for(let i=1;i<5;i++){
      const p=ribs[i][11]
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
    const n=18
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

function cockpit(b:Racer,paint:number,accent:number,detailed:boolean){
  const rod=(x:number,z:number,y:number,r:number,h:number,tint:number,end=r)=>
    b.rod(v(x,y,z),v(x,y+h,z),r,tint,end,12)
  // Bucket seat and shoulder bolsters. A swept split windscreen leaves
  // the helmet and the driver's hands visible in the three-quarter view.
  rod(0,-.36,.455,.33,.071,ink)
  // Moulded bucket with a thin shell and flared shoulder wings.
  const seat=(angle:number,y:number,w:number,d:number)=>v(w*Math.sin(angle),y,-.57-d*Math.cos(angle))
  for(let j=0;j<14;j++){
    const u=(j-7)*.24,a=u+.24
    const left=seat(u,.48,.306,.27),right=seat(a,.48,.306,.27)
    const top=seat(u,.931,.24,.31),next=seat(a,.931,.24,.31)
    const lip=seat(u,.953,.219,.288),end=seat(a,.953,.219,.288)
    b.quad(left,top,next,right,ink)
    b.quad(top,lip,end,next,chrome)
    b.quad(lip,end,right,left,ink)
  }
  for(const s of [-1,1]){
    const a=v(0,.493,.69),c=v(.396*s,.47,.26),d=v(.33*s,.735,.049),e=v(0,.817,.34)
    const lower=a.clone().lerp(c,.54).add(v(.034*s,0,.065))
    const upper=e.clone().lerp(d,.54).add(v(.026*s,.009,.05))
    b.quad(a,lower,upper,e,glass)
    b.quad(lower,c,d,upper,glass)
    b.rod(c,d,.012,ink,.012,5)
    b.quad(c,d,v(.33*s,.66,-.56),v(.38*s,.46,-.96),paint)
    if(detailed){
      // Gasket, light-alloy frame and over-centre catches.
      b.rod(c,d,.021,chrome,.018)
      for(let j=0;j<5;j++){
        const t=j/4,p=c.clone().lerp(d,t)
        b.rod(p,p.clone().add(v(s*.023,0,0)),.009,ink)
      }
      for(const z of [-.34,-.15]){
        bevel(b,v(s*.367,.576,z),.022,.039,.124,ink)
        bevel(b,v(s*.384,.58,z),.014,.015,.096,chrome)
      }
    }
    b.rod(d,upper,.015,chrome,.015,5)
    b.rod(upper,e,.015,chrome,.015,5)
    b.rod(d,v(.333*s,.657,-.56),.021,accent)
    b.rod(v(.28*s,.47,-.94),v(.174*s,.881,-.759),.032,accent)
  }
  b.rod(v(0,.596,.29),v(0,.734,.045),.033,chrome)
  b.rod(v(0,.723,.054),v(0,.75,.016),.16,ink)
  if(!detailed)pilot(b,paint,accent,false)
  // Trim ram, outboard lower unit, engine cowling and aft safety rail.
  b.rod(v(0,.103,-1.9),v(0,.199,-2.206),.107,chrome)
  rod(0,-2.196,-.317,.066,.645,ink,.134)
  if(detailed)outboard(b,paint,accent)
  else b.shell(-2.196,[[.313,.141],[.397,.19,ink],[.501,.2,ink],[.549,.199,paint],
    [.648,.179,ink],[.686,.158,ink],[.712,.118,chrome]])
  for(const s of [-1,1]){
    // Stern rub strip, brushed trim tab and twin mounting bolts.
    b.rod(v(.13*s,.379,-1.946),v(.681*s,.358,-1.946),.019,chrome,.019,6)
    b.quad(v(.24*s,.079,-1.944),v(.62*s,.079,-1.944),v(.62*s,.059,-2.031),v(.24*s,.059,-2.031),chrome)
    for(const x of [.28,.57])b.rod(v(x*s,.13,-1.939),v(x*s,.13,-1.952),.017,chrome,.017,5)
    b.rod(v(.31*s,.441,-1.81),v(.31*s,.562,-1.56),.022,chrome,.022,6)
    b.rod(v(.31*s,.562,-1.56),v(.31*s,.494,-1.17),.022,chrome,.022,6)
  }
}

function pilot(b:Racer,paint:number,accent:number,detailed:boolean){
  const rod=(x:number,z:number,y:number,r:number,h:number,tint:number,end=r)=>
    b.rod(v(x,y,z),v(x,y+h,z),r,tint,end,12)
  b.rod(v(0,.52,-.48),v(0,.896,-.402),.203,accent,.241)
  for(const s of [-1,1]){
    const shoulder=v(.197*s,.857,-.391),elbow=v(.253*s,.663,-.245),hand=v(.133*s,.775,.001)
    if(detailed){
      garment(b,shoulder,elbow,.094,.073,.78,paint)
      garment(b,elbow,hand,.075,.044,.26,accent)
      b.rod(elbow.clone().lerp(hand,.26),elbow.clone().lerp(hand,.4),.078,white,.073,18)
      b.rod(shoulder.clone().lerp(elbow,.21),shoulder.clone().lerp(elbow,.32),.098,ink,.092,18)
      // Reflective tape on the harness and a reinforced gauntlet.
      b.rod(v(s*.131,.899,-.584),v(s*.099,.763,-.624),.028,ink)
      b.rod(v(s*.131,.906,-.59),v(s*.117,.863,-.616),.024,white)
      for(let j=0;j<4;j++){
        const a=hand.clone().add(v(.038*s,.021*j-.013,.009))
        b.rod(a,a.clone().add(v(-.021*s,.013,.056)),.012,white,.009)
      }
    }else{
      b.rod(shoulder,elbow,.094,ink,.073)
      b.rod(elbow,hand,.076,paint,.051)
    }
    b.rod(hand,hand.clone().add(v(0,.039,.027)),.066,ink)
    b.rod(v(.112*s,.921,-.49),v(.085*s,.609,-.322),.029,ink)
  }
  if(detailed){
    // Raised collar, helmet seals, rear diffuser lip and crown vents.
    b.shell(-.424,[[.842,.211],[.878,.232,ink],[.917,.199,paint],[.931,.16,ink]])
    for(const s of [-1,1]){
      b.rod(v(.063*s,1.193,-.443),v(.057*s,1.202,-.32),.013,ink,.009)
      b.rod(v(.143*s,1.111,-.48),v(.042*s,1.118,-.551),.012,ink)
      b.rod(v(s*.114,1.052,-.203),v(.037*s,1.063,-.154),.004,0x78b9eb)
    }
    b.rod(v(-.043,1.118,-.551),v(.043,1.118,-.551),.012,ink)
  }
  // Helmet shell, smoked wraparound visor, chin bar and comms.
  rod(0,-.371,.887,.119,.073,ink,.165)
  b.shell(-.371,[[.95,.142],[.967,.155,ink],[.994,.163,accent],[1.006,.165,white],
    [1.066,.174,white],[1.08,.173,ink],[1.114,.166,paint],[1.15,.147,paint],
    [1.182,.119,white],[1.204,.085,white],[1.217,.049,white],[1.222,.024,accent]])
  b.shell(-.318,[[.973,.139],[1.017,.158,paint],[1.026,.161,ink],[1.075,.167,glass],
    [1.101,.162,glass],[1.109,.157,chrome]])
  for(const s of [-1,1]){
    b.rod(v(s*.16,1.057,-.377),v(s*.181,1.057,-.377),.042,ink,.042,6)
    b.rod(v(s*.181,1.057,-.377),v(s*.184,1.057,-.377),.018,chrome,.018,5)
    b.rod(v(s*.145,1.05,-.418),v(s*.088,1.03,-.535),.012,ink,.012,5)
  }
}

export function raceDriver(i:number){
  const b=new Racer(9600)
  pilot(b,liveries[i][0],liveries[i][1],true)
  return b.build()
}

function outboard(b:Racer,paint:number,accent:number){
  // Aft rake on the motor lid. Round the shoulders into the intake.
  const rows=[
    [.286,.127,.14,-2.18,ink],[.359,.192,.216,-2.18,ink],[.393,.196,.234,-2.184,chrome],
    [.402,.198,.237,-2.184,ink],[.484,.211,.245,-2.18,ink],[.563,.214,.246,-2.177,paint],
    [.591,.211,.242,-2.174,white],[.715,.205,.239,-2.16,ink],[.754,.191,.223,-2.147,ink],
    [.792,.127,.166,-2.115,accent],[.813,.039,.071,-2.099,ink],[.814,0,0,-2.099,ink],
  ]
  const rounded=(x:number)=>Math.sign(x)*Math.abs(x)**.61
  const at=([y,w,d,z]:number[],i:number)=>{
    const a=i*Math.PI/16
    return v(w*rounded(Math.cos(a)),y,z+d*rounded(Math.sin(a)))
  }
  for(let j=1;j<rows.length;j++)for(let i=0;i<32;i++){
    const a=rows[j-1],c=rows[j]
    b.tri(at(a,i),at(a,i+1),at(c,i),c[4])
    if(c[1])b.tri(at(c,i),at(a,i+1),at(c,i+1),c[4])
  }
  for(const s of [-1,1]){
    for(let i=0;i<5;i++)bevel(b,v(s*.209,.613+i*.021,-2.25+.011*i),.016,.011,.142,0x384150)
    b.rod(v(.19*s,.183,-1.933),v(.124*s,.358,-2.17),.028,chrome)
    b.rod(v(.19*s,.183,-1.933),v(.14*s,.286,-2.077),.042,ink)
    // Hydraulic and fuel lines run back to the splash well.
    const hose=new CatmullRomCurve3([v(s*.159,.367,-2.136),v(s*.26,.433,-2.035),
      v(s*.23,.554,-1.836),v(s*.117,.558,-1.637),v(s*.094,.391,-1.544)]).getPoints(24)
    for(let i=1;i<hose.length;i++)b.rod(hose[i-1],hose[i],.022,i%8===0?chrome:ink)
    // Recessed deck vents and quarter-turn fasteners.
    for(let j=0;j<6;j++){
      const z=-1.57+.064*j
      b.rod(v(.403*s,.448,z),v(.531*s,.436,z+.031),.019,ink)
    }
    for(const z of [-1.76,-.77,.11,.82]){
      b.rod(v(.523*s,.421,z),v(.523*s,.462,z),.016,chrome)
    }
  }
  bevel(b,v(0,.65,-2.402),.205,.079,.024,ink)
  for(let i=0;i<3;i++)bevel(b,v(0,.63+i*.019,-2.415),.184,.007,.008,0x536174)
}

export function raceBoat(i:number,detailed=false){
  const b=new Racer(3200)
  const [paint,accent,id]=liveries[i]
  shell(b,paint,accent,detailed)
  decals(b,id)
  cockpit(b,paint,accent,detailed)
  return b.build()
}

const finish=wgslFn(`fn raceFinish(p:vec3f,q:vec3f,eye:vec3f,tint:vec3f,a:vec3f,t:f32,line:f32)->vec3f{
  let view=normalize(eye-p);
  let n=select(-a,a,dot(a,view)>0.);
  let sun=normalize(vec3f(${SUN.sunset.join(',')}));
  let key=vec3f(2.25,.937,.32);
  let bounce=vec3f(.39,.448,.49)+n.y*vec3f(.074,.085,.14);
  let r=reflect(-view,n);
  let edge=pow(1.-saturate(dot(n,view)),4.);
  let uv=vec2f(q.z+.44*q.x,q.y+.53*q.x);
  let salt=chalk(uv*103.);
  let level=r.y+.031*(salt-.5);
  let clouds=mix(vec3f(1.44,.61,.27),vec3f(.193,.216,.39),smoothstep(.0,.75,r.y));
  let sky=mix(vec3f(.047,.029,.058),clouds,smoothstep(-.041,.078,level));
  let spec=pow(saturate(dot(r,sun)),118.);
  let pane=tint.r<.013 && tint.g<.05 && tint.b>.044;
  let coat=select(.051,.14+.21*smoothstep(.49,.83,q.y),pane);
  let rim=pow(saturate(dot(-sun,view)),5.)*edge;
  let chair=length((q.xz-vec2f(0.,-.34))*vec2f(2.1,1.08));
  let deck=smoothstep(.29,.39,q.y)*(1.-smoothstep(.46,.59,q.y));
  let seat=deck*smoothstep(.31,.72,abs(n.y))*(1.-smoothstep(.62,1.18,chair));
  let stern=1.-smoothstep(.12,.45,length(q.xz-vec2f(0.,-2.18)));
  let mount=stern*(1.-smoothstep(.26,.52,q.y));
  let collar=(1.-smoothstep(.12,.35,chair))*(1.-smoothstep(.88,1.07,q.y));
  let ao=(1.-.7*seat-.58*mount)*(1.-.64*collar);
  let stripe=smoothstep(.275,.32,q.y)*(1.-smoothstep(.32,.36,q.y));
  let steel=tint.b>.49 && tint.r<.42;
  let wet=1.-smoothstep(.054,.31,line+.089*(salt-.5));
  let film=mix(coat,.139,wet)*(1.+.36*(salt-.5));
  let varnish=select(film+.49*edge,.74,steel);
  // Split the sides with a swept livery and a fine contrasting pinstripe.
  let slash=q.z-1.36*q.y+.18*q.y*q.y;
  let panel=smoothstep(.28,.31,slash)*(1.-smoothstep(.58,.61,slash));
  let trim=smoothstep(.681,.702,slash)*(1.-smoothstep(.73,.745,slash));
  let side=smoothstep(.55,.63,abs(q.x))*(1.-smoothstep(.31,.37,q.y));
  let livery=mix(tint,vec3f(.009,.021,.045),side*panel)+side*trim*.67;
  let dye=livery*(.86+.13*salt-.13*wet)*(1.-.28*stripe);
  let color=ao*mix(dye*(bounce+key*saturate(dot(n,sun))),sky,varnish);
  let window=mix(vec3f(.006,.011,.019),sky,.24+.6*edge)+.16*exp(-32.*abs(level));
  let skin=topsides(color,q,p,n,view,t,line,.44,clouds,vec3f(.022,.061,.067));
  let shell=mix(color,skin,(1.-smoothstep(.32,.46,q.y))*smoothstep(.33,.69,abs(q.x)));
  let horizon=level+.145+.47*(q.y-.57)+.026*sin(34.*r.x+17.*r.z);
  let image=mix(vec3f(.019,.04,.072),clouds,smoothstep(-.13,.03,horizon));
  let visor=mix(window,image,.32+.27*edge)+.38*key*exp(-abs(horizon)*38.);
  return select(shell,visor,pane)+key*(2.21*spec+.22*rim);
}`,[grain,gelcoat])

export function raceColor(t:Node<'float'>,line:Node<'float'>){
  return finish({t,line,p:positionWorld,q:positionGeometry,a:normalWorld,eye:cameraPosition,tint:attribute('color','vec3')}) as Node<'vec3'>
}

export function racePaint(t=uniform(0)){
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=raceColor(t,mix(positionGeometry.y,positionWorld.y,.33))
  return material
}
