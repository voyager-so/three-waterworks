import { DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicNodeMaterial, Vector3 as V,
  type Scene, type Node } from 'three/webgpu'
import { uniform, attribute, positionGeometry, positionWorld, cameraPosition, modelWorldMatrixInverse, vec4, wgsl, wgslFn } from 'three/tsl'
import { fordBed } from './ford-bed'
import { Batch } from './assets-geometry'

const v=(x:number,y:number,z:number)=>new V(x,y,z)
const {sin,cos,PI}=Math
const enamel=0xa96422, cream=0xe1d5b9, rubber=0x232529, steel=0x899299, dark=0x363b41, seal=0x13151a
const GLASS=1, METAL=2, MATTE=3, LAMP=4

class Parts extends Batch {
  private ids:number[]=[]
  finish=0
  override vertex(p:V,c:number){
    super.vertex(p,c)
    this.ids.push(this.finish)
  }
  override geometry(){
    const g=super.geometry(false)
    g.setAttribute('finish',new Float32BufferAttribute(this.ids,1))
    return g
  }
  box(x:number,y:number,z:number,w:number,h:number,d:number,c:number,angle=0){
    const a=cos(angle),b=sin(angle)
    const at=(i:number,j:number,k:number)=>v(x+i*w/2,y+(j*h*a-k*d*b)/2,z+(k*d*a+j*h*b)/2)
    const corners=(i:number)=>[at(i,-1,-1),at(i,1,-1),at(i,1,1),at(i,-1,1)]
    const l=corners(-1),r=corners(1)
    this.quad(l[0],l[1],l[2],l[3],c)
    this.quad(r[3],r[2],r[1],r[0],c)
    for(let i=0;i<4;i++)this.quad(l[i],r[i],r[(i+1)%4],l[(i+1)%4],c)
  }
}

// Axis +X, rolling towards +Z. The same casting doubles as the tailgate spare.
function wheel(high:boolean){
  const b=new Parts(7000)
  b.finish=MATTE
  const wall=[[-.15,.20],[-.15,.34],[-.125,.399],[.125,.399],[.15,.34],[.15,.20]]
  const at=(i:number,j:number)=>v(wall[j][0],wall[j][1]*cos(i*PI/20),wall[j][1]*sin(i*PI/20))
  for(let i=0;i<40;i++){
    for(let j=0;j<wall.length-1;j++)b.quad(at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1),rubber)
    for(const s of [-1,1]){
      const a=(i+.34*s)*PI/20
      b.box(.079*s,.402*cos(a),.402*sin(a),.136,.034,.046,i%3===0?0x34302c:0x292826,a)
    }
  }
  if(high)for(let j=0;j<40;j++){
    const a=j*PI/20
    b.box(0,.403*cos(a),.403*sin(a),.091,.031,.036,0x141514,a)
    for(const s of [-1,1])b.box(.143*s,.361*cos(a),.361*sin(a),.012,.047,.023,0x221e1b,a)
  }
  const disk=(x:number,r:number,d:number,c:number)=>b.rod(v(x,0,0),v(x+d,0,0),r,c,r,32)
  disk(-.15,.201,.257,dark)
  b.finish=METAL
  disk(.105,.225,.025,cream)
  disk(.13,.197,.006,steel)
  disk(.136,.163,.005,0xb4ad96)
  disk(.14,.082,.009,dark)
  disk(.148,.047,.002,steel)
  for(let j=0;j<12;j++){
    const a=j*PI/6,y=cos(a),z=sin(a)
    b.rod(v(.141,.135*y,.135*z),v(.143,.135*y,.135*z),.026,seal)
    if(j%2===0)b.rod(v(.149,.064*y,.064*z),v(.15,.064*y,.064*z),.01,cream,.01,6)
  }
  return b.geometry()
}

function coachwork(){
  const b=new Parts(12000)
  const box=b.box.bind(b),rod=b.rod.bind(b)
  // Frame rails, axle housings, coils and sill steps.
  b.finish=MATTE
  box(0,.61,.04,1.15,.47,3.74,seal)
  for(const s of [-1,1]){
    box(s*.48,.44,.06,.126,.14,3.96,dark)
    rod(v(-.72,.42,s*1.3),v(.72,.42,s*1.3),.066,dark)
    rod(v(-.16,.42,s*1.3),v(.16,.42,s*1.3),.128,rubber)
    box(s*.818,.405,0,.223,.063,1.395,dark)
    for(let j=0;j<12;j++)box(s*.86,.44,-.64+j*.115,.124,.01,.02,steel)
    for(const k of [-1,1])rod(v(s*.59,.43,k*1.3),v(s*.43,.86,k*1.3),.042,0xb05823)
  }

  b.finish=0
  box(0,1.072,.07,1.618,.25,3.82,enamel)
  box(0,.719,0,1.622,.553,1.505,enamel)
  box(0,.775,1.901,1.62,.39,.155,enamel)
  box(0,1.18,-.573,1.632,.15,2.53,enamel)
  box(0,1.223,1.337,1.513,.085,1.268,enamel,.044)
  box(0,1.264,1.312,1.139,.048,1.176,enamel,.044)
  for(const s of [-1,1]){
    // Rolled wheel arch lips, recessed black liners and inner panels.
    for(const k of [-1,1]){
      const arch=(j:number,r:number,x:number)=>{
        const a=PI*(j/18-.5)
        return v(s*x,.452+r*cos(a),k*1.3+r*sin(a))
      }
      for(let j=0;j<18;j++){
        b.finish=MATTE
        b.quad(arch(j,.478,.624),arch(j,.478,.966),arch(j+1,.478,.966),arch(j+1,.478,.624),seal)
        b.quad(arch(j,.477,.968),arch(j,.526,.968),arch(j+1,.526,.968),arch(j+1,.477,.968),rubber)
        b.finish=0
        b.quad(arch(j,.526,.969),arch(j,.557,.956),arch(j+1,.557,.956),arch(j+1,.526,.969),enamel)
        b.quad(arch(j,.557,.956),arch(j,.58,.798),arch(j+1,.58,.798),arch(j+1,.557,.956),enamel)
        const top=(i:number)=>v(s*.806,1.1,arch(i,.55,0).z)
        b.quad(arch(j,.544,.806),top(j),top(j+1),arch(j+1,.544,.806),enamel)
      }
      box(s*.811,.363,k*1.3-.525,.253,.193,.037,seal)
    }
    box(s*.818,.855,.095,.023,.763,1.129,rubber)
    box(s*.831,.854,.095,.016,.747,1.112,enamel)
    box(s*.836,1.133,-.592,.017,.022,2.456,0xfac044)
    box(s*.846,1.063,-.31,.019,.076,.184,dark)
    box(s*.865,1.075,-.31,.023,.023,.166,steel)
    for(const y of [.676,1.021])box(s*.85,y,.624,.056,.063,.118,0xb9842b)
    for(let i=0;i<7;i++)box(s*.817,1.103,.825+i*.049,.02,.093,.018,dark,.23)
    // Upper canopy pillars, rubber window surround and split side glass.
    box(s*.789,1.572,-.567,.041,.641,2.538,enamel)
    const side=(x:number,lo:number,hi:number,front:number,back:number,c:number)=>{
      b.quad(v(s*x,lo,back),v(s*x,hi,back),v(s*x,hi,front),v(s*x,lo,front),c)
    }
    for(const [l,r] of [[-1.746,-.561],[-.449,.594]]){
      side(.813,1.265,1.88,r,l,seal)
      b.finish=GLASS
      side(.818,1.292,1.852,r-.03,l+.031,0x25323a)
      b.finish=MATTE
      box(s*.821,1.576,l+.68,.012,.568,.022,dark)
    }
    rod(v(s*.827,1.239,.485),v(s*.937,1.411,.501),.023,rubber)
    box(s*.937,1.458,.499,.066,.183,.104,dark)
    box(s*.938,1.458,.443,.059,.155,.008,steel)
    b.finish=0
  }
  // Sloped screen and wipers. Interior silhouette sits in the dark glass.
  const screen=(x:number,y:number,offset=0)=>v(x,y,.964-(y-1.25)*.425+offset)
  b.quad(screen(-.793,1.228),screen(.793,1.228),screen(.793,1.927),screen(-.793,1.927),seal)
  b.finish=GLASS
  b.quad(screen(-.74,1.293,.006),screen(.74,1.293,.006),screen(.74,1.868,.006),screen(-.74,1.868,.006),0x222d33)
  // Split liftgate, recessed seals, brass hinges, latch and rear wiper.
  b.finish=0
  box(0,1.56,-1.83,1.584,.68,.039,enamel)
  box(0,.829,-1.832,1.56,.43,.036,enamel)
  b.finish=MATTE
  box(0,1.239,-1.854,1.019,1.232,.015,rubber)
  b.finish=0
  box(0,1.239,-1.864,.994,1.207,.015,enamel)
  box(0,1.566,-1.88,1.426,.531,.024,rubber)
  b.finish=GLASS
  box(0,1.566,-1.896,1.364,.483,.011,0x223039)
  b.finish=MATTE
  rod(v(.213,1.323,-1.918),v(-.08,1.471,-1.918),.014,dark)
  rod(v(-.36,1.409,-1.918),v(.172,1.517,-1.918),.013,seal)
  box(-.492,1.176,-1.913,.072,.182,.045,dark)
  box(-.493,1.181,-1.941,.029,.16,.03,steel)
  for(const y of [.801,1.192])box(.505,y,-1.907,.154,.056,.045,steel)
  b.finish=0
  for(const s of [-1,1]){
    rod(screen(s*.773,1.214),screen(s*.773,1.92),.046,enamel)
    b.tri(screen(s*.78,1.218),screen(s*.78,1.91),v(s*.78,1.218,.659),enamel)
    const x=.35*s
    rod(screen(x-.18,1.279,.022),screen(x,1.419,.022),.01,rubber)
    rod(screen(x-.206,1.358,.024),screen(x+.247,1.492,.024),.014,seal)
  }
  box(0,1.901,-.566,1.69,.049,2.606,dark)
  box(0,1.941,-.566,1.666,.061,2.571,cream)
  box(0,1.988,-.566,1.552,.051,2.479,cream)
  // Raised intake runs along the near A pillar. A second clamp holds the elbow.
  b.finish=MATTE
  const intake=[v(-.78,1.115,1.192),v(-.885,1.221,1.12),
    v(-.888,1.286,.972),v(-.88,1.918,.695),v(-.876,2.007,.694)]
  for(let i=1;i<intake.length;i++)rod(intake[i-1],intake[i],.067,rubber,.067,12)
  box(-.876,2.017,.73,.161,.122,.164,rubber)
  for(let i=0;i<4;i++)box(-.876,1.977+.026*i,.813,.133,.012,.008,0x838280)
  for(const y of [1.419,1.807]){
    const z=.966-(y-1.297)*.439
    rod(v(-.88,y,z),v(-.88,y+.022,z-.01),.07,steel,.07,12)
    box(-.832,y,z,.095,.027,.061,dark)
  }
  // Cowl air slots and rubber bonnet catches.
  for(let i=-11;i<=11;i++)box(.046*i,1.314,1.035,.018,.013,.103,dark,.044)
  for(const s of [-1,1]){
    box(.725*s,1.261,1.505,.009,.009,.895,0x926029,.044)
    box(.815*s,1.089,1.677,.037,.158,.046,dark)
    box(.833*s,1.123,1.677,.013,.066,.077,steel)
  }
  // Tubular expedition basket, bedroll and canvas equipment bags.
  b.finish=MATTE
  for(const s of [-1,1]){
    for(const y of [2.073,2.199])rod(v(s*.701,y,-1.69),v(s*.701,y,.407),.021,dark)
    for(let i=0;i<5;i++){
      const z=-1.688+i*.523
      rod(v(s*.701,2.074,z),v(s*.701,2.2,z),.014,dark)
      if(i%2===0)box(s*.706,2.04,z,.072,.079,.075,dark)
    }
    for(const z of [-1.686,.401])rod(v(0,2.196,z),v(s*.697,2.196,z),.022,rubber)
  }
  for(let i=0;i<9;i++)box(0,2.071,-1.676+i*.259,1.405,.032,.056,dark)
  box(.197,2.175,-.878,.793,.228,1.105,0x525546)
  box(.197,2.282,-.878,.815,.042,1.129,0x726f53)
  rod(v(-.41,2.206,-1.56),v(-.41,2.206,-.33),.148,0x9b5332,.146,16)
  for(const z of [-1.266,-.578]){
    box(.197,2.31,z,.826,.017,.05,rubber)
    rod(v(-.41,2.206,z),v(-.41,2.206,z+.05),.152,dark,.152,16)
  }
  // Recessed radiator, guards, projector headlights, recovery points.
  box(0,.906,1.996,.952,.495,.044,seal)
  box(0,.56,2.047,1.89,.184,.192,dark)
  box(0,.441,2.008,.864,.138,.111,steel)
  box(0,.56,-1.891,1.89,.184,.159,dark)
  for(let j=0;j<11;j++)box(0,.724+.038*j,2.022,.889,.012,.009,0x413d35)
  b.finish=METAL
  for(let i=-6;i<=6;i++)box(i*.071,.912,2.036,.018,.435,.037,0x77797b)
  for(const y of [.677,1.142])box(0,y,2.027,.955,.019,.044,steel)
  for(const x of [-.471,.471])box(x,.912,2.027,.021,.476,.044,steel)
  b.finish=MATTE
  box(0,.72,2.083,.553,.133,.134,dark)
  box(0,.711,2.154,.343,.093,.042,steel)
  box(0,.711,2.174,.268,.036,.001,seal)
  for(const s of [-1,1]){
    const x=s*.624
    const lamp=(r:number,z:number,c:number)=>rod(v(x,1.006,z),v(x,1.006,z+.02),r,c,r,32)
    b.finish=MATTE
    lamp(.155,1.975,seal)
    b.finish=METAL
    lamp(.13,1.995,steel)
    b.finish=MATTE
    box(s*.658,.943,-1.876,.216,.306,.083,seal)
    box(x,.805,1.99,.207,.079,.051,dark)
    b.finish=LAMP
    lamp(.107,2.015,0xffd48a)
    box(x,.805,2.0,.185,.055,.044,0xd07923)
    box(s*.658,.892,-1.897,.183,.168,.071,0x911d14)
    box(s*.658,1.018,-1.897,.183,.071,.071,0xbd5e15)
    b.finish=METAL
    // Rounded brush guard, bumper bolts and fairlead rollers.
    for(const u of [.325,.622,.852])rod(v(u*s,.585,2.141),v(u*s,.585,2.156),.019,steel,.019,6)
    rod(v(.411*s,.94,2.092),v(.837*s,.878,2.067),.019,dark)
    rod(v(.837*s,.878,2.067),v(.84*s,.623,2.063),.019,dark)
    for(const y of [.68,.744])rod(v(0,y,2.159),v(.15*s,y,2.159),.015,steel)
    rod(v(.45*s,.614,2.091),v(.411*s,.977,2.091),.028,steel)
    rod(v(.411*s,.977,2.091),v(0,.977,2.091),.028,steel)
    for(const z of [2.131,-1.965]){
      rod(v(s*.521,.563,z),v(s*.451,.454,z),.024,0xbb3523)
      rod(v(s*.381,.563,z),v(s*.451,.454,z),.024,0xbb3523)
    }
  }
  return b.geometry()
}

// A directional approximation of broken sky, larches, shaded pines and
// rippled river. No extra scene capture or reflection texture per vehicle.
const valley=wgsl(`
fn trailHash(cell:vec2f)->vec3f{
  var t=fract(cell.xyx*vec3f(.117,.139,.153));
  t+=dot(t,t.yzx+31.76);
  return fract((t.xxy+t.yxx)*t.zyx);
}
fn trailReflection(r:vec3f,blur:f32)->vec3f{
  let x=atan2(r.x,r.z+.0001);
  let y=r.y;
  let slope=.39+.155*sin(5.*x)+.093*sin(13.*x)+.041*sin(37.*x);
  let granite=mix(vec3f(.195,.237,.254),vec3f(.432,.445,.434),.48+.36*sin(42.*x+6.*y));
  let sky=mix(vec3f(1.55,1.37,1.14),vec3f(.29,.52,.87),smoothstep(.29,.91,y));
  let sun=saturate(dot(r,normalize(vec3f(-.52,.56,-.65))));
  let skyLight=sky*(.75+.62*smoothstep(.1,.6,sin(25.*x+31.*y)+.65*sin(53.*y)))+vec3f(6.,4.,2.)*pow(sun,14.);
  let ridge=mix(granite,skyLight,smoothstep(slope-blur,slope+blur,y));
  let row=x*18.14366;
  let seed=trailHash(vec2f(floor(row),2.));
  let branch=abs(fract(row)-.5);
  let tip=.206+.57*seed.x+.088*cos(8.*x)-branch*(.88+.57*seed.y)+.045*cos(103.*y);
  let tree=mix(vec3f(.054,.098,.083),vec3f(.815,.376,.087),smoothstep(.71,.88,seed.z));
  let forest=mix(tree*(.67+.64*seed.y),ridge,smoothstep(tip-blur,tip+blur,y));
  let river=mix(vec3f(.029,.081,.079),vec3f(.315,.448,.434),.61+.33*sin(72.*y+sin(21.*x)));
  return mix(river,forest,smoothstep(-.146,.043,y));
}
fn trailCabin(q:vec3f,eye:vec3f)->vec3f{
  let ray=normalize(q-eye);
  // Project the view through the front seats and the rear bench.
  let p=q+ray*max(0.,dot(vec3f(-.357,1.56,.23)-q,ray));
  let other=q+ray*max(0.,dot(vec3f(.357,1.56,.23)-q,ray));
  let aft=q+ray*max(0.,dot(vec3f(0.,1.35,-.88)-q,ray));
  let head=min(length((p-vec3f(-.357,1.596,.23))*vec3f(1.,.75,.91)),
    length((other-vec3f(.357,1.596,.23))*vec3f(1.,.75,.91)));
  let shoulders=min(length((p-vec3f(-.357,1.31,.215))*vec3f(.84,1.,1.05)),
    length((other-vec3f(.357,1.31,.215))*vec3f(.84,1.,1.05)));
  let rear=smoothstep(.1,.21,length((aft-vec3f(0.,1.35,-.88))*vec3f(.23,1.,1.)));
  let silhouette=smoothstep(.0,.016,min(head-.102,shoulders-.205));
  let stripe=smoothstep(1.32,1.72,q.y)*(1.-smoothstep(1.76,1.87,q.y));
  return vec3f(.008,.012,.018)+silhouette*rear*(vec3f(.09,.137,.149)*stripe+.008);
}
fn trailDrop(uv:vec2f,amount:f32)->f32{
  let h=trailHash(floor(uv));
  let d=length(fract(uv)-.22-.56*h.xy);
  return (1.-smoothstep(.112,.295,d))*smoothstep(1.-amount,1.06-amount,h.z);
}`)

const paint=wgslFn(`fn trailDust(p:vec3f,q:vec3f,eye:vec3f,localEye:vec3f,c:vec3f,finish:f32,time:f32,load:f32)->vec3f{
  let v=normalize(eye-p);
  let a=cross(dpdx(p),dpdy(p));
  let n=a*inverseSqrt(max(1e-24,dot(a,a)))*sign(dot(a,v));
  let l=normalize(vec3f(-.52,.56,-.65));
  let sun=vec3f(2.1,1.56,1.06);
  let sky=mix(vec3f(.16,.17,.19),vec3f(.54,.66,.82),.5+.5*n.y);
  let r=reflect(-v,n);
  let h=saturate(dot(r,l));
  let f=pow(1.-saturate(dot(n,v)),4.);
  let k=i32(round(finish));
  let footprint=length(fwidth(p));
  if(k==4){
    if(q.y>.88 && q.z>2.01){
      let xy=vec2f(abs(q.x)-.624,q.y-1.006);
      let rad=length(xy);
      let lens=.68+.25*cos(xy.x*336.)+.13*cos(xy.y*278.);
      let ring=smoothstep(.071,.089,rad)*(1.-smoothstep(.092,.107,rad));
      return c*(.18+lens*(.74+.75*ring+6.5*exp(-rad*rad*660.)));
    }
    return c*(1.7+.49*cos(186.*q.x));
  }
  let uv=vec2f(q.z+.7*q.x,q.y);
  let rain=trailHash(floor(vec2f(uv.x*86.,1.)));
  let run=sin(97.*uv.x+rain.x*3.5+.63*sin(17.*uv.y));
  let trail=load*smoothstep(.74,.99,run)*smoothstep(-.7,.38,sin(time*5.3+9.*uv.y+rain.z*8.));
  let grain=trailHash(floor(uv*108.)).x-.5;
  let breakup=.056*sin(17.*uv.x+9.*uv.y)+.087*cos(8.*uv.x-3.*uv.y)+.022*sin(48.*uv.x);
  if(k==1){
    let edge=min(q.y-1.29,1.855-q.y);
    let beads=trailDrop(uv*53.,.086)*(1.-smoothstep(.012,.031,footprint));
    let ripple=.017*sin(q.x*4.+q.z*3.)+.01*sin(q.y*6.)+.0018*grain;
    let imageDir=normalize(r+vec3f(.61*ripple,ripple,.83*ripple));
    let reflection=trailReflection(imageDir,clamp(footprint*1.91,.009,.078));
    let cabin=trailCabin(q,localEye);
    return (cabin+reflection*(.113+.46*f)+sun*pow(h,260.))*(.37+.63*smoothstep(0.,.09,edge))+beads*.28;
  }
  let bow=.06*sin(2.54*uv.x)+.038*sin(q.y*7.41)+.007*grain;
  let ray=normalize(r+vec3f(.45*bow,bow+.071*trail,.78*bow));
  let env=trailReflection(ray,select(.036,.014,k==2));
  let ao=.56+.44*smoothstep(.28,1.,q.y+.24*n.y);
  let light=sky*ao+sun*saturate(dot(n,l));
  let wheel=1.-smoothstep(.42,.91,length(vec2f(abs(q.z)-1.3,q.y-.42)));
  let spread=saturate(1.02+.38*wheel-.95*q.y+breakup+.23*grain);
  let spatter=trailDrop(uv*18.,.68*spread)+.77*trailDrop(uv*47.,.91*spread);
  let film=smoothstep(.0,.51,.87-q.y+.26*wheel+breakup+.37*grain);
  let wet=saturate(trail+.84*load*(1.-smoothstep(.72,1.15,q.y+breakup)));
  let mud=saturate(.73*film+.87*spatter+.58*trailDrop(uv*92.,spread));
  let pigment=vec3f(.156,.086,.042)*(.78+.61*grain+breakup);
  let dust=mix(c,pigment,mud)*(1.-.48*wet);
  if(k==2){return dust*(light*.45+env*.83)+sun*pow(h,112.)*(1.-mud);}
  if(k==3){return dust*light+env*.018;}
  let coat=env*(.186+.68*f+.32*wet)+sun*(.69+wet)*pow(h,123.);
  let edge=smoothstep(.41,.52,abs(q.y-1.08))*.11;
  return dust*light*(1.-edge)+coat*(1.-mud*.58);
}`,[valley])

/** +Z is forward. Pose the root externally at the midpoint of the tyre contacts. */
export function createTruck(scene:Scene,high=true){
  const root=new Group()
  root.name='Trail wagon'
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const time=uniform(0),load=uniform(0)
  material.colorNode=paint({time,load,p:positionWorld,q:positionGeometry,eye:cameraPosition,localEye:modelWorldMatrixInverse.mul(vec4(cameraPosition,1)).xyz,
    c:attribute('color','vec3'),finish:attribute('finish','float')}) as Node<'vec3'>
  const body=new Mesh(coachwork(),material),tyre=wheel(high)
  const spare=new Mesh(tyre,material)
  spare.position.set(0,1.019,-2.025)
  spare.rotation.y=PI/2
  spare.name='Spare'
  body.name='Coachwork'
  root.add(body,spare)
  const wheels:Mesh[]=[]
  for(const x of [-.8,.8])for(const z of [-1.3,1.3]){
    const m=new Mesh(tyre,material)
    m.scale.x=Math.sign(x)
    m.position.set(x,.42,z)
    m.name='Wheel'
    root.add(m)
    wheels.push(m)
  }
  scene.add(root)
  const contact=new V()
  let travel=0,velocity=0,previousY=0,roadSpeed=0
  return {root,update(distanceMeters:number,seconds:number,suspension=false){
    const dt=Math.max(0,Math.min(1/30,seconds-time.value))
    time.value=seconds
    load.value=Math.max(load.value*Math.exp(-dt*.75),Math.min(1,Math.max(0,-root.position.y*3.4)))
    let compression=0
    for(const m of wheels){
      m.rotation.x=distanceMeters/.42
      if(!suspension)continue
      contact.set(m.position.x,0,m.position.z).applyQuaternion(root.quaternion).add(root.position)
      const offset=Math.min(.095,Math.max(-.095,fordBed(contact.x,contact.z)-contact.y))
      m.position.y=.42+offset
      compression+=offset*.25
    }
    // The chassis lags a change in road speed. The hubs stay on the
    // contact plane while the sprung mass settles after leaving a bank.
    if(suspension&&dt>0){
      const rate=(root.position.y-previousY)/dt
      velocity+=roadSpeed-rate
      roadSpeed=rate
      velocity+=(312*(compression-travel)-17*velocity)*dt
      travel=Math.max(-.091,Math.min(.091,travel+velocity*dt))
    }
    previousY=root.position.y
    body.position.y=travel
    spare.position.y=1.019+travel
  },dispose(){
    root.removeFromParent()
    body.geometry.dispose()
    tyre.dispose()
    material.dispose()
  }}
}
