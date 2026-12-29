import { Float32BufferAttribute, Vector3 } from 'three/webgpu'
import { Batch, type Tint } from './assets-geometry'

const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const add=(p:Vector3,x:number,y:number,z:number)=>v(p.x+x,p.y+y,p.z+z)
const {sin,cos,PI}=Math
const ink=0x0a192a,rubber=0x171c24,metal=0x94a9b5,alloy=0x4a5e71
const white=0xf9f7e8,orange=0xff4908,gold=0xffc32b,red=0xff1605,green=0x08ff93
const glass=0x082437,lamp=0xffe5a3,strobe=0xf5fcff,signal=0xff3504
const coatings=new Map([glass,metal,rubber,lamp,red,green,signal,strobe].map((c,i)=>[c,i+1]))

export const hoist=v(2.02,-1.08,.36)
export const tailHub=v(.39,-.38,-8.19)

// All the fixed equipment, glass, paintwork and lights share one draw.
class Tooling extends Batch{
  private ids:number[]=[]
  override vertex(p:Vector3,c:Tint){
    super.vertex(p,c)
    this.ids.push(typeof c==='number'?coatings.get(c)??0:0)
  }
  build(){
    // Weld the shading of neighbouring loft facets, even across paint
    // boundaries. Keep sharp changes of normal on door edges and fittings.
    const g=this.geometry()
    const {position,normal}=g.attributes
    const seams=new Map<string,number[]>()
    for(let i=0;i<position.count;i++){
      const key=position.getX(i)+','+position.getY(i)+','+position.getZ(i)
      const row=seams.get(key)
      if(row)row.push(i)
      else seams.set(key,[i])
    }
    const sum=v(0,0,0)
    for(const row of seams.values()){
      const faces=row.map(i=>new Vector3().fromBufferAttribute(normal,i))
      for(let i=0;i<row.length;i++){
        sum.set(0,0,0)
        for(const face of faces)if(face.dot(faces[i])>.61)sum.add(face)
        sum.normalize()
        normal.setXYZ(row[i],sum.x,sum.y,sum.z)
      }
    }
    g.setAttribute('coating',new Float32BufferAttribute(this.ids,1))
    return g
  }
  skin(a:Vector3[],b:Vector3[],c:number){
    for(let i=0;i<a.length;i++){
      const k=(i+1)%a.length
      this.quad(a[i],a[k],b[k],b[i],c)
    }
  }
  cap(a:Vector3[],c:number){
    for(let i=1;i<a.length-1;i++)this.tri(a[0],a[i],a[i+1],c)
  }
  prism(a:Vector3[],shift:Vector3,c:number){
    const b=a.map(p=>p.clone().add(shift))
    this.skin(a,b,c);this.cap(a,c);this.cap(b,c)
  }
  box(p:Vector3,w:number,h:number,d:number,c:number){
    this.prism([[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>add(p,i*w/2,-h/2,j*d/2)),v(0,h,0),c)
  }
  line(points:Vector3[],r:number,c:number){
    for(let i=1;i<points.length;i++)this.rod(points[i-1],points[i],r,c,r,6)
  }
  // Revolve along local Z. A single loft works for floats, nacelles and boom.
  loft(x:number,sections:number[][],colors:number[],n=12){
    const rings=sections.map(([z,y,w,h])=>Array.from({length:n},(_,i)=>{
      const a=i*2*PI/n
      return v(x+cos(a)*w,y+sin(a)*h,z)
    }))
    for(let i=1;i<rings.length;i++)this.skin(rings[i-1],rings[i],colors[i-1])
    this.cap(rings[0],colors[0])
    this.cap(rings[rings.length-1],colors[colors.length-1])
  }
}

// Fuselage stations: Z, half beam, crown and belly Y. A stepped belt
// line continues uninterrupted around the compound nose and across doors.
const cabin=[
  [-3.46,.255,-1.13,-1.7],[-2.95,.61,-1.048,-2.091],[-2.49,.88,-.968,-2.59],
  [-2.08,1.012,-.923,-2.849],[-1.64,1.083,-.89,-2.986],[-1.48,1.101,-.86,-3.029],
  [-.62,1.119,-.857,-3.086],[-.45,1.12,-.857,-3.09],[.85,1.119,-.857,-3.09],
  [1.045,1.114,-.867,-3.084],[1.99,1.058,-.929,-3.042],[2.328,.992,-1.031,-3.014],
  [2.774,.9,-1.243,-2.932],[3.197,.766,-1.54,-2.832],[3.534,.597,-1.893,-2.724],
  [3.761,.416,-2.107,-2.599],[3.92,.203,-2.28,-2.483],[3.95,0,-2.362,-2.392],
]
const section=[[0,0],[.59,.014],[.875,.099],[.982,.214],[1,.414],[1,.56],
  [.993,.62],[.979,.663],[.956,.746],[.87,.842],[.654,.946],[.34,.99],[0,1]]
function body(b:Tooling,s:number,canopy?:Tooling){
  const rings=cabin.map(([z,w,top,base])=>
    section.map(([u,t])=>v(w*s*u,top+(base-top)*t,z)))
  for(let i=1;i<rings.length;i++){
    const a=rings[i-1],q=rings[i]
    for(let j=0;j<a.length-1;j++){
      const cockpit=i>=10&&i<=14
      const window=(cockpit||i===6||i===8)&&j>=2&&j<5
      const overhead=i>=11&&i<=14&&j<2
      let paint=j>=9?ink:j===8?gold:j>=6?orange:j===5?ink:white
      if(j<5&&(i<5||i>14))paint=orange
      if(i===4&&j<9)paint=ink
      if(i===9&&j<5)paint=orange
      if(window||overhead)paint=glass
      if(s>0&&i===8&&j>=2&&j<=7)continue
      const panel=canopy&&paint===glass&&cockpit?canopy:b
      panel.quad(a[j],a[j+1],q[j+1],q[j],paint)
    }
  }
  b.cap(rings[0],orange)
  for(const [i,j] of [[5,6],[7,8],[9,14]]){
    const edge=(k:number)=>rings.slice(i,j+1).map(r=>r[k])
    b.line(edge(5),.037,rubber)
    b.line(edge(2),.043,ink)
    b.line(rings[i].slice(2,6),.046,white)
    b.line(rings[j].slice(2,6),.031,rubber)
  }
  // Windshield ribs and wipers follow the lofted canopy.
  b.line(rings[10].slice(0,3),.038,ink)
  b.line(rings[11].slice(0,6),.041,ink)
  b.line(rings[14].slice(0,3),.04,ink)
  if(s>0)b.line(rings.slice(10,15).map(row=>row[0]),.043,white)
  const wiper=add(rings[14][1],.04*s,.043,.038)
  b.line([wiper,add(rings[12][1],-.22*s,.047,0),add(rings[11][1],-.26*s,.042,0)],.016,rubber)
  // Door tracks, step, handgrip, air vents, nose lamps.
  b.rod(v(1.119*s,-1.215,-1.97),v(1.119*s,-1.215,1),.031,metal)
  b.rod(v(1.103*s,-2.472,-1.89),v(1.103*s,-2.472,.885),.036,ink)
  for(const z of [-.52,.931]){
    b.line([v(1.119*s,-1.274,z),v(1.13*s,-2.16,z),v(1.056*s,-2.532,z)],.015,rubber)
    b.box(v(1.14*s,-2.221,z-.168),.04,.062,.191,metal)
  }
  b.line([v(.93*s,-2.73,-.72),v(1.25*s,-2.864,-.72),v(1.25*s,-2.864,.953),v(.964*s,-2.73,.953)],.038,metal)
  for(let i=0;i<5;i++)b.box(v(1.043*s,-1.647,-1.741-.069*i),.049,.262,.031,ink)
  b.rod(v(.43*s,-2.315,3.619),v(.43*s,-2.315,3.74),.127,ink,.101)
  b.rod(v(.43*s,-2.315,3.739),v(.43*s,-2.315,3.752),.082,lamp)
  // Oblique rescue chevrons break the belt at the aft door.
  for(let i=0;i<3;i++){
    const z=-1.37+.188*i
    b.quad(v(1.042*s,-2.602,z),v(1.042*s,-2.602,z+.117),v(1.124*s,-2.253,z+.306),
      v(1.124*s,-2.253,z+.181),white)
  }
}

function equipment(b:Tooling,s:number){
  // Raised turboshaft fairings, ram-air scoops and dark exhaust bells.
  const x=.524*s
  b.loft(x,[[-2.51,-.983,.191,.152],[-2.09,-.833,.34,.289],[-1.51,-.732,.393,.388],
    [-.51,-.697,.425,.359],[.44,-.747,.405,.359],[.949,-.858,.329,.265],[1.12,-.966,.21,.154]],
    [alloy,ink,orange,orange,white,ink])
  b.rod(v(x,-.835,-1.95),v(.714*s,-.77,-2.54),.22,alloy,.249,16)
  b.rod(v(.714*s,-.77,-2.54),v(.72*s,-.766,-2.55),.211,rubber,.211,16)
  b.rod(v(x,-.72,.487),v(x,-.72,.931),.291,ink,.261,16)
  for(let i=0;i<6;i++)b.box(v(.928*s,-.723,-.295-.149*i),.042,.269,.064,alloy)
  // Fixed flotation gear. Full-length abrasion rail, tension straps,
  // two pairs of shock struts and an outer navigation lamp pod.
  for(const z of [-1.27,1.326]){
    b.rod(v(.682*s,-2.63,z),v(1.5*s,-3.35,z+.09),.105,ink,.079)
    b.rod(v(.984*s,-2.41,z-.368),v(1.477*s,-3.341,z+.093),.072,metal,.062)
  }
  b.loft(1.5*s,[[-2.09,-3.397,.113,.125],[-1.84,-3.39,.258,.267],
    [1.63,-3.389,.278,.289],[2.104,-3.325,.248,.233],[2.49,-3.188,.104,.099],[2.578,-3.13,.03,.036]],
    [ink,orange,orange,orange,ink],16)
  b.rod(v(1.751*s,-3.394,-1.81),v(1.77*s,-3.39,1.6),.038,ink,.039)
  for(const z of [-1.36,-.106,1.34]){
    b.rod(v(1.5*s,-3.39,z),v(1.5*s,-3.39,z+.118),.29,ink,.29,16)
  }
  b.rod(v(1.07*s,-2.263,1.127),v(1.293*s,-2.323,1.127),.091,ink,.102)
  b.rod(v(1.29*s,-2.323,1.127),v(1.42*s,-2.34,1.127),.093,s>0?red:green,.051)
}

function tail(b:Tooling){
  b.loft(0,[[-8.5,-.861,.125,.178],[-7.951,-.894,.157,.229],[-7.5,-.928,.216,.257],
    [-7.191,-.951,.229,.291],[-6.81,-.998,.249,.32],[-6.495,-1.035,.269,.35],
    [-5.8,-1.14,.32,.388],[-4.62,-1.259,.384,.45],[-2.74,-1.513,.493,.581]],
    [ink,orange,white,orange,white,orange,orange,white],12)
  const fin=[[-7.32,-1.106],[-7.83,.343],[-8.212,.654],[-8.702,.654],[-8.45,-1.081],
    [-8.194,-1.731],[-7.93,-1.717],[-7.798,-1.08]]
  b.prism(fin.map(([z,y])=>v(-.116,y,z)),v(.232,0,0),orange)
  b.box(v(0,.667,-8.436),.251,.127,.532,ink)
  b.box(v(0,.765,-8.548),.104,.126,.137,signal)
  b.rod(v(0,-.38,-8.19),tailHub,.146,metal,.119)
  b.rod(v(0,-1.569,-8.131),v(0,-1.84,-8.63),.022,alloy)
  for(const s of [-1,1]){
    b.prism([[0,-6.5],[1.701,-7.02],[1.74,-7.41],[0,-7.15]].map(([x,z])=>v(s*x,-1.092,z)),v(0,.082,0),white)
    b.box(v(s*1.716,-1.02,-7.17),.062,.21,.56,orange)
    b.box(v(s*1.72,-.878,-7.25),.06,.069,.127,strobe)
    // Tail number 07, following the taper on each side of the boom.
    const at=(u:number,h:number)=>{
      const z=-5.284-s*u,t=(z+5.8)/1.18
      const width=.32+.064*t,height=.388+.062*t
      const y=(h-.5)*.89
      return v(s*(width*(1-Math.abs(y)*Math.tan(PI/12))+.004),-1.14-.119*t+height*y,z)
    }
    // Stay on one facet per patch, including the diagonal leg of the seven.
    for(const [x,y,w,h,dx] of [[-.337,0,.21,.14,0],[-.337,.86,.21,.14,0],
      [-.337,.14,.048,.72,0],[-.175,.14,.048,.72,0],[-.017,.86,.23,.14,0],[.004,0,.052,.86,.157]]){
      const row=(v:number,d=0)=>at(x+dx*(v-y)/h+d,v)
      const strip=(a:number,c:number)=>b.quad(row(a),row(a,w),row(c,w),row(c),ink)
      if(y<.5&&y+h>.5){strip(y,.5);strip(.5,y+h)}
      else strip(y,y+h)
    }
  }
}

// Hook coordinates have their origin at the top of the block. The
// swimmer's weight is on the strop under the arms, knees slightly bent.
function rescueSuit(b:Tooling,door:boolean){
  const at=(x:number,y:number,z:number)=>door?v(1.1+.73*x,-1.93+.78*y,.04+.84*z):v(x,y-.72,z)
  const suit=door?0xb3360e:0x172c38
  const limb=(a:Vector3,c:Vector3,r:number,color:number,r2=r)=>b.rod(a,c,r,color,r2,7)
  limb(at(0,-.49,0),at(.024,.015,0),.146,suit,.213)
  limb(at(.013,-.21,0),at(.025,.047,0),.204,orange,.215)
  limb(at(.013,-.156,0),at(.014,-.1,0),.221,gold,.222)
  limb(at(.02,.017,0),at(.12,.21,0),.096,rubber,.118)
  limb(at(.089,.141,0),at(.137,.325,0),.144,gold,.125)
  limb(at(.133,.321,0),at(.144,.359,0),.128,gold,.076)
  limb(at(.198,.165,0),at(.231,.244,0),.089,glass,.107)
  for(const side of [-1,1]){
    const shoulder=at(.042,.019,side*.205)
    const wrist=door?at(.42,side*.34,side*.34):at(.11,.224,side*.064)
    const elbow=at(.219,-.16,side*.315)
    limb(shoulder,elbow,.091,suit,.075)
    limb(elbow,wrist,.073,suit,.056)
    limb(wrist,add(wrist,.044,.032,0),.064,rubber)
    const leg=at(0,-.446,side*.092)
    const knee=door?at(.235,-.694,side*.171):at(.084*side,-.847,.133*side)
    const foot=door?at(.21,-1.094,side*.194):at(-.127,-1.24,.171*side)
    limb(leg,knee,.099,suit,.082)
    limb(knee,foot,.084,rubber,.064)
    limb(foot,add(foot,door?.117:.065,-.048,0),.073,ink,.058)
    if(!door)limb(at(0,.287,0),at(0,-.204,.213*side),.021,gold)
  }
}

function flightDeck(b:Tooling){
  b.box(v(0,-1.91,1.092),1.95,1.72,.042,ink)
  b.box(v(0,-2.61,1.91),1.66,.078,1.52,rubber)
  b.box(v(0,-2.24,2.66),1.59,.46,.25,ink)
  b.rod(v(-.78,-2.,2.55),v(.78,-2.,2.55),.052,rubber)
  for(const s of [-1,1]){
    const x=.474*s
    b.box(v(x,-2.19,2.524),.42,.25,.017,0x126774)
    b.box(v(x,-1.996,1.55),.51,.84,.135,ink)
    b.box(v(x,-1.54,1.54),.323,.24,.16,rubber)
    // Flight suit, harness, helmet, dark visor and intercom.
    b.rod(v(x,-2.31,1.77),v(x,-1.76,1.82),.18,0x974721,.224)
    for(const side of [-1,1]){
      const shoulder=v(x+side*.192,-1.797,1.84)
      const elbow=v(x+side*.232,-2.073,1.986)
      b.rod(shoulder,elbow,.089,0xb95327,.074)
      b.rod(elbow,v(x+side*.11,-1.98,2.233),.073,0x633221,.044)
      b.rod(v(x+side*.14,-1.738,1.761),v(x+side*.087,-2.187,1.946),.031,ink)
    }
    b.loft(x,[[1.681,-1.54,.11,.112],[1.828,-1.536,.166,.18],
      [1.924,-1.525,.161,.164],[1.99,-1.504,.14,.118],[2.037,-1.521,.095,.063]],
      [0xd1cbb8,white,ink,rubber])
    b.rod(v(x-.17,-1.573,1.862),v(x+.17,-1.573,1.862),.078,alloy)
    b.line([v(x+.164*s,-1.573,1.862),v(x+.125*s,-1.679,2.),v(x,-1.655,2.023)],.013,rubber)
  }
}

export function airframe(detailed=false){
  const b=new Tooling(6250)
  const canopy=detailed?new Tooling(128):undefined
  for(const s of [-1,1]){body(b,s,canopy);equipment(b,s)}
  if(detailed)flightDeck(b)
  tail(b)
  // Recessed cabin behind the open starboard door.
  b.box(v(.73,-1.928,.193),.036,1.76,1.49,rubber)
  b.box(v(.906,-2.63,.193),.48,.058,1.45,metal)
  for(const z of [-.442,.836])b.box(v(.895,-1.88,z),.43,1.56,.042,alloy)
  b.box(v(1.085,-1.125,.18),.045,.035,.52,lamp)
  rescueSuit(b,true)
  b.rod(v(0,-3.089,2.954),v(0,-3.192,2.954),.174,lamp,.151,12)
  // Turret camera and hoist sheave on the port rescue door.
  b.rod(v(0,-2.593,2.954),v(0,-3.097,2.954),.235,white,.238,12)
  b.rod(v(0,-2.98,3.061),v(0,-2.98,3.186),.14,ink,.126)
  b.rod(v(0,-2.98,3.184),v(0,-2.98,3.205),.095,glass)
  b.rod(v(.655,-.988,.36),v(1.916,-.949,.36),.087,alloy)
  b.rod(v(1.074,-1.43,.36),v(1.91,-.949,.36),.046,metal)
  b.rod(v(1.882,-.947,.137),v(1.882,-.947,.583),.182,gold,.182,12)
  b.box(add(hoist,0,.068,0),.128,.136,.157,rubber)
  b.rod(v(0,-.93,0),v(0,-.027,0),.167,alloy,.101,16)
  return {body:b.build(),canopy:canopy?.build()}
}

// A shallow coning angle, pitch twist, swept tips and pitch links to
// the rotating swashplate. Tail blades use the same local +Y shaft.
export function rotor(main:boolean,blur=false){
  const b=new Tooling()
  const n=main?5:4,k=main?1:1.2/6.7
  b.rod(v(0,-.12*k,0),v(0,.116*k,0),.33*k,ink,.258*k,16)
  b.rod(v(0,.116*k,0),v(0,.156*k,0),.21*k,metal,.152*k,16)
  for(let i=0;i<n;i++){
    const angle=i*2*PI/n
    const at=(x:number,y:number,z:number)=>v(k*(x*cos(angle)-z*sin(angle)),k*y,k*(x*sin(angle)+z*cos(angle)))
    b.rod(at(.112,0,0),at(1.02,0,0),.114*k,metal,.076*k)
    b.rod(at(.245,-.263,.139),at(.805,.028,.132),.023*k,metal,.023*k,5)
    b.rod(at(.655,-.074,0),at(.655,.103,0),.078*k,rubber,.078*k,8)
    if(blur)continue
    const chord=(x:number,w:number,d:number)=>{
      const y=.047*(x-.9)
      const a=at(x,y+.041,-w*.58+d),c=at(x,y-.024,w*.42+d)
      return [a,c,add(c,0,-.035*k,0),add(a,0,-.035*k,0)]
    }
    const rings=[chord(.839,.24,0),chord(1.18,.424,0),chord(5.74,.37,0),chord(6.11,.348,.05),
      chord(6.32,.356,.087),chord(6.48,.336,.134),chord(6.7,.253,.206)]
    const palette=[alloy,ink,alloy,gold,rubber,gold]
    for(let j=0;j<6;j++)b.skin(rings[j],rings[j+1],palette[j])
    b.cap(rings[6],gold)
  }
  return b.build()
}

export function cable(){
  const b=new Tooling(32)
  b.rod(v(0,0,0),v(0,-1,0),.014,metal,.014,6)
  return b.build()
}
export function hook(){
  const b=new Tooling(500)
  rescueSuit(b,false)
  b.rod(v(0,0,0),v(0,-.133,0),.041,rubber,.078)
  b.rod(v(0,-.127,0),v(0,-.267,0),.088,gold,.071)
  b.rod(v(0,-.261,0),v(0,-.344,0),.057,ink,.035)
  const arc=Array.from({length:13},(_,i)=>{
    const a=i*PI/8
    return v(.079*sin(a),-.426+.079*cos(a),0)
  })
  b.line(arc,.028,gold)
  b.rod(v(0,-.357,0),v(-.077,-.428,0),.009,metal)
  return b.build()
}
