import {wheelhouseCrew} from './sloop-crew'
import {gelcoat,grain} from './vessel-paint'
import {bevel} from './boat-fittings'
import {
  AdditiveBlending, Color, DoubleSide, Group, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, Vector3 as V, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, normalWorld, positionGeometry, positionWorld, uniform, uv, wgslFn } from 'three/tsl'
import { ShellBatch, type Tint } from './assets-geometry'

const v=(x:number,y:number,z:number)=>new V(x,y,z)
const shift=(p:V,x:number,y:number,z:number)=>v(p.x+x,p.y+y,p.z+z)
const tau=Math.PI*2
const keel=0x922e20,blue=0x286589,deep=0x143954,cream=0xe3d4ac,red=0xbc4123
const rail=0x9cacc0,pipe=0x546675,rubber=0x1b242c,brass=0xbb823f,tar=0x403932
const rope=0xc6a66d,wood=0x93522c,teak=0xaa7452,net=0x236568,orange=0xf47820
const bulb=new Color(16,7.8,2.5),amber=new Color(4.1,1.42,.28)
const lights=[new Color(.13,6,.88),new Color(8,.12,.035)]

class Shop extends ShellBatch {
  box(x:number,y:number,z:number,w:number,h:number,d:number,color:Tint){
    bevel(this,v(x,y,z),w,h,d,color)
  }
  cable(a:V,b:V,r:number,tint:Tint,sag=0){
    let p=a
    const n=sag?7:1
    for(let i=1;i<=n;i++){
      const u=i/n,q=a.clone().lerp(b,u)
      q.y-=4*sag*u*(1-u)
      this.rod(p,q,r,tint,r,5)
      p=q
    }
  }
  // Rings in the plane spanned by the two supplied axes.
  ring(p:V,u:V,w:V,r:number,bore:number,c:Tint,band?:Tint){
    const at=(i:number)=>p.clone().addScaledVector(u,r*Math.cos(tau*i/20)).addScaledVector(w,r*Math.sin(tau*i/20))
    for(let i=0;i<20;i++)this.rod(at(i),at(i+1),bore,band&&i%5===0?band:c,bore,7)
  }
}

const stations=[
  // z, half beam, sheer height, keel height
  [-3,.807,.75,-.25],[-2.6,.895,.73,-.38],[-2.1,.961,.715,-.46],
  [-1.4,1.005,.705,-.52],[-.65,1.025,.708,-.55],[.05,1.023,.73,-.54],
  [.65,1.002,.765,-.51],[1.24,.957,.82,-.46],[1.76,.847,.894,-.36],
  [2.19,.684,.98,-.24],[2.52,.482,1.05,-.04],[2.76,.268,1.12,.29],
  [2.91,.127,1.16,.68],[3,0,1.19,1.11],
]
function buildHull(b:Shop){
  for(const side of [-1,1]){
    function rib([z,w,h,k]:number[]){
      const p=(a:number,u:number)=>v(side*a*w,k+(h-k)*u,z)
      // Curved bilge, boot stripe, flared topsides, rubbing rail, a
      // varnished cap and the inside bulwark down to the planked sole.
      return [p(0,0),p(.48,.068),p(.72,.16),p(.85,.27),p(.912,.402),
        p(.925,.434),p(.957,.64),p(.97,.759),p(.974,.805),p(.982,.863),
        p(1,.882),p(1,.928),p(.976,.935),p(.981,.982),p(.984,1),
        p(.896,1),p(.896,.955),p(.887,.87),v(.865*w*side,Math.max(.415,h-.47,k+.86*(h-k)*Math.max(0,(z-2.5)*2)),z)]
    }
    const colors=[keel,keel,keel,keel,cream,blue,blue,cream,deep,rubber,rubber,rubber,deep,cream,teak,wood,cream,0x608393]
    const ribs=stations.map(rib)
    // Fair the bilge along the station tangents, stopping at the rub rail.
    const normals=ribs.map((row,i)=>row.slice(0,9).map((_,j)=>{
      const lo=ribs[Math.min(i,ribs.length-2)]
      const tangent=ribs[Math.min(i+1,ribs.length-1)][j].clone().sub(ribs[Math.max(0,i-1)][j])
      const section=lo[j+1].clone().sub(lo[Math.max(0,j-1)])
      return section.cross(tangent).normalize().multiplyScalar(side)
    }))
    for(let i=1;i<ribs.length;i++){
      const a=ribs[i-1],c=ribs[i]
      for(let j=0;j<8;j++){
        for(const [u,k] of [[i-1,j],[i-1,j+1],[i,j+1],[i,j+1],[i,j],[i-1,j]])
          b.smooth(ribs[u][k],colors[j],normals[u][k])
      }
      for(let j=8;j<colors.length;j++)b.quad(a[j],a[j+1],c[j+1],c[j],colors[j])
      const s=a.at(-1)!,e=c.at(-1)!
      for(let j=0;j<7;j++){
        const board=(p:V,k:number)=>v(p.x*k/7,p.y,p.z)
        b.quad(board(s,j),board(e,j),board(e,j+1),board(s,j+1),j%2?0xa27558:0x976b4e)
      }
    }
    const a=ribs[0]
    for(let j=0;j<14;j++){
      const mid=(i:number)=>v(0,a[i].y,-3)
      b.quad(a[j],a[j+1],mid(j+1),mid(j),colors[j])
    }
    const stem=[7,8,9,10,11,12,13]
    for(const j of stem){
      const p=j===13?shift(ribs[j][14],0,0,-.022):ribs[j][14]
      if(j<13)b.cable(p,j===12?shift(ribs[13][14],0,0,-.022):ribs[j+1][14],.021,cream)
      if(j%2===1){
        const top=shift(p,0,.31,0)
        b.cable(p,top,.017,rail)
        if(j>7)b.cable(shift(ribs[j-2][14],0,.31,0),top,.015,rail)
      }
    }
    // Two hanging cylindrical fenders and their tarred tails.
    for(const j of [1,8]){
      const [z,w,h]=stations[j],x=side*(w+.055)
      b.cable(v(side*w*.92,h+.02,z-.09),v(x,h-.1,z),.012,rope)
      b.rod(v(x,h-.1,z),v(x,h-.16,z),.026,deep,.071)
      b.rod(v(x,h-.16,z),v(x,h-.48,z),.071,cream,.071)
      b.rod(v(x,h-.48,z),v(x,h-.535,z),.071,deep,.033)
    }
    for(const [w,h,z] of [[.7,.75,-2.78],[.89,.74,-.36],[.48,1.04,2.44]]){
      b.box(w*side,h+.04,z,.054,.075,.075,pipe)
      b.box(w*side,h+.087,z,.065,.033,.21,rail)
    }
    // Bronze fairleads.
    b.ring(v(side*.744,.65,1.996),v(-.36*side,0,.933),v(0,1,0),.073,.021,brass)
  }
  // Painted registration, reading from the observer's left on either beam.
  function number(at:(u:number,y:number)=>V){
    const strokes=[
      [0,0,.142,.038],[0,.038,.036,.105],[0,.105,.142,.143],
      [.106,.143,.142,.21],[0,.21,.142,.25],[.187,.21,.329,.25],
    ]
    for(const [x,y,u,h] of strokes)b.quad(at(x,y),at(u,y),at(u,h),at(x,h),cream)
    b.quad(at(.209,0),at(.25,0),at(.329,.21),at(.288,.21),cream)
  }
  number((u,y)=>v(.165-u,.194+y,-3.004))
  for(const s of [-1,1])number((u,y)=>{
    const z=-1.03+s*(.165-u),w=1.005+.02*(z+1.4)/.75
    const x=w*(.925+.032*(.15+y+.52-.434*1.225)/(.206*1.225))
    return v(s*(x+.009),.15+y,z)
  })
  b.box(0,.57,-2.956,1.44,.33,.084,deep)
  b.box(0,.751,-2.956,1.54,.031,.084,teak)
  b.rod(v(0,.75,2.93),v(0,1.205,2.977),.019,cream,.022)
  b.rod(v(0,.75,1.84),v(0,.85,2.01),.115,pipe)
  b.box(0,.87,1.96,.24,.09,.29,deep)
  b.box(0,.598,1.647,.691,.27,.35,wood)
  b.box(0,.736,1.647,.737,.044,.373,blue)
  b.box(0,.759,1.647,.186,.02,.049,brass)
}

function wheelhouse(b:Shop,glass:Shop){
  // Slightly raked windscreen with three lights. Leave the cabin hollow
  // so the console, wheel, chart lamp and backlit seat show in silhouette.
  b.box(0,.484,.697,1.39,.135,1.406,deep)
  b.box(0,.913,.695,1.314,.755,1.33,cream)
  b.box(0,1.316,.697,1.41,.067,1.41,wood)
  b.box(0,2.121,.746,1.437,.108,1.552,cream)
  b.box(0,2.186,.751,1.553,.082,1.678,blue)
  b.box(0,2.246,.751,1.584,.042,1.711,cream)
  b.box(0,2.065,.71,1.25,.035,1.38,teak)
  b.box(0,2.035,.69,.55,.043,.18,bulb)
  for(const s of [-1,1]){
    b.box(s*.66,1.713,.044,.073,.75,.082,cream)
    b.box(s*.66,1.713,.626,.05,.75,.054,wood)
    b.box(s*.66,1.713,1.283,.05,.75,.054,wood)
    b.box(s*.66,1.431,.65,.06,.082,1.27,cream)
    b.cable(v(s*.66,1.338,1.354),v(s*.66,2.121,1.485),.046,cream)
    b.cable(v(s*.22,1.338,1.354),v(s*.22,2.121,1.485),.024,cream)
    glass.quad(v(s*.66,1.34,.044),v(s*.66,1.34,1.354),v(s*.66,2.1,1.484),v(s*.66,2.1,.044),amber)
    b.box(s*.412,1.71,.044,.049,.75,.066,wood)
    b.box(s*.524,1.713,.077,.167,.65,.025,teak)
    b.cable(v(s*.734,.96,.19),v(s*.734,1.78,.19),.018,rail)
    for(const y of [.96,1.78])b.cable(v(s*.657,y,.19),v(s*.734,y,.19),.016,rail)
    b.box(s*.697,2.026,.393,.147,.134,.163,deep)
    b.box(s*.759,2.024,.39,.075,.081,.109,lights[s<0?0:1])
    const a=v(s*.635,2.325,.149),e=v(s*.635,2.325,1.387)
    b.cable(a,e,.014,rail)
    for(const p of [a,e])b.cable(p,shift(p,0,-.071,0),.014,rail)
    // Wheelhouse strip light and timber window reveals.
    b.box(s*.572,1.996,.717,.042,.026,1.28,amber)
    b.box(s*.613,1.353,.703,.056,.078,1.28,teak)
    // Lifebuoys.
    b.ring(v(s*.699,.987,.823),v(0,1,0),v(0,0,1),.217,.058,red,cream)
    b.ring(v(s*.694,.987,.823),v(0,1,0),v(0,0,1),.297,.012,rope)
  }
  glass.quad(v(-.66,1.34,1.354),v(.66,1.34,1.354),v(.66,2.1,1.484),v(-.66,2.1,1.484),amber)
  // A single rear pane avoids stacking two identical layers of glass.
  glass.quad(v(-.405,1.35,.045),v(.405,1.35,.045),v(.405,2.07,.045),v(-.405,2.07,.045),amber)
  b.box(0,1.717,.023,.028,.73,.044,wood)
  b.box(0,1.855,.023,.82,.029,.044,wood)
  b.box(0,1.356,.009,.92,.046,.116,teak)
  for(const s of [-1,1]){
    b.box(s*.66,1.866,.69,.046,.03,1.294,wood)
    b.box(s*.52,1.72,.041,.144,.62,.049,cream)
    b.box(s*.521,1.736,.013,.113,.438,.017,deep)
  }
  b.box(-.03,.902,.006,.671,.813,.065,wood)
  for(let i=-2;i<=2;i++)b.box(i*.122-.03,.905,-.028,.109,.695,.017,teak)
  b.box(-.28,1.1,-.063,.14,.032,.04,brass)
  b.box(-.23,1.57,.547,.432,.53,.098,tar)
  b.box(-.23,1.383,.71,.432,.076,.389,tar)
  b.box(0,1.39,1.19,1.17,.108,.27,wood)
  b.box(.236,1.538,1.23,.39,.227,.091,deep)
  b.box(.236,1.538,1.18,.34,.175,.034,new Color(.16,1.24,1.45))
  b.ring(v(-.22,1.55,.99),v(1,0,0),v(0,.89,.46),.159,.017,tar)
  for(let i=0;i<6;i++){
    const t=tau*i/6
    b.cable(v(-.22,1.55,.99),v(-.22+.16*Math.cos(t),1.55+.142*Math.sin(t),.99+.074*Math.sin(t)),.009,brass)
  }
  b.cable(v(-.22,1.55,.991),v(-.22,1.35,1.21),.038,pipe)
  // Parked wiper on centre windscreen.
  b.cable(v(-.113,2.05,1.493),v(.118,1.627,1.433),.011,rubber)
  b.cable(v(-.142,1.563,1.423),v(.164,1.632,1.435),.012,rubber)
}

function equipment(b:Shop){
  // Stern trawl gallows, support stays, hanging blocks and net drum.
  for(const s of [-1,1]){
    const top=v(.663*s,2.017,-2.542)
    b.rod(v(.762*s,.44,-2.36),top,.046,cream,.036)
    b.rod(v(.828*s,.688,-1.788),v(.698*s,1.562,-2.496),.033,blue)
    b.rod(v(.762*s,.454,-2.36),v(.742*s,.82,-2.397),.063,red)
    b.cable(v(.69*s,1.68,-2.51),v(.392*s,2.02,-2.542),.025,cream)
    b.cable(top,v(0,3.21,.22),.009,tar,.108)
    b.rod(v(.393*s,1.91,-2.56),v(.393*s,1.83,-2.56),.057,brass)
    b.cable(v(.393*s,1.86,-2.56),v(.38*s,.98,-2.22),.014,rope)
    b.box(.462*s,.639,-2.08,.087,.44,.272,blue)
    b.rod(v(.376*s,.84,-2.08),v(.413*s,.84,-2.08),.34,red,.34,20)
    b.rod(v(.505*s,.84,-2.08),v(.56*s,.84,-2.08),.087,pipe)
    for(let i=0;i<5;i++){
      const p=v(s*(.55+.031*Math.sin(i)),.564,-1.84+i*.21)
      b.rod(shift(p,0,-.087,0),p,.065,i%2?cream:orange,.101)
      b.rod(p,shift(p,0,.085,0),.101,i%2?cream:orange,.063)
    }
    // Pair of aft-facing lamps under the eaves.
    b.box(.48*s,2.132,-.052,.242,.153,.129,rubber)
    b.box(.48*s,2.133,-.123,.204,.108,.019,bulb)
    b.box(.48*s,2.215,-.087,.256,.017,.16,pipe)
  }
  b.rod(v(-.765,2.02,-2.542),v(.765,2.02,-2.542),.043,cream)
  b.rod(v(-.374,.84,-2.08),v(.374,.84,-2.08),.245,net,.245,20)
  for(let i=-6;i<=6;i++){
    const x=.057*i
    b.rod(v(x-.024,.84,-2.08),v(x+.024,.84,-2.08),.266+.03*Math.sin(i),i%3?net:0x3e796a,.268,16)
  }
  // Stack of vented fish boxes with ice and silver catch on top.
  for(let j=0;j<2;j++){
    const y=.428+j*.224
    const c=j?0x2e777c:red
    b.box(-.08,y+.023,-.924,.675,.046,.525,c)
    for(const s of [-1,1]){
      b.box(-.08+s*.317,y+.118,-.924,.044,.22,.523,c)
      for(let k=0;k<3;k++)b.box(-.08,y+.066+k*.066,-.924+s*.24,.67,.047,.034,c)
      b.box(-.08,y+.209,-.924+s*.24,.69,.04,.055,cream)
    }
  }
  b.box(-.08,.84,-.924,.59,.051,.43,rail)
  for(let i=0;i<4;i++){
    const p=v(-.087,.874,-1.073+i*.1)
    b.rod(shift(p,-.242,0,-.018),p,.017,pipe,.053)
    b.rod(p,shift(p,.156,.003,.015),.053,rail,.014)
  }
  for(let i=0;i<4;i++)b.ring(v(.389,.441+i*.031,-.34),v(1,0,0),v(0,0,1),.161,.021,rope)

  // Raked mast, steaming light, radar base, aerial and short diesel stack.
  b.rod(v(0,2.244,.32),v(0,3.579,.16),.05,cream,.022)
  b.rod(v(-.437,3.02,.224),v(.437,3.02,.224),.024,cream)
  for(const s of [-1,1]){
    b.cable(v(s*.437,3.02,.224),v(.712*s,2.248,1.25),.008,tar)
    b.cable(v(s*.437,3.02,.224),v(0,3.434,.18),.009,rope)
  }
  b.rod(v(0,3.535,.166),v(0,3.653,.166),.061,bulb)
  b.rod(v(0,3.663,.166),v(0,3.68,.166),.076,pipe)
  b.rod(v(-.539,2.23,.75),v(-.549,3.383,.598),.015,rubber,.006)
  b.rod(v(.456,2.24,.33),v(.456,2.768,.236),.098,red)
  b.rod(v(.456,2.665,.263),v(.456,2.812,.23),.107,rubber)
  b.rod(v(.456,2.777,.24),v(.456,2.814,.055),.087,pipe)
  b.rod(v(0,2.264,1.012),v(0,2.397,1.012),.173,deep,.128,16)
  b.rod(v(0,2.397,1.012),v(0,2.506,1.012),.108,rail)
}

const enamel=wgslFn(`fn trawlerFinish(p:vec3f,q:vec3f,eye:vec3f,tint:vec3f,face:vec3f,t:f32)->vec3f{
  let view=normalize(eye-p);
  let n=select(-face,face,dot(view,face)>0.);
  if(max(tint.x,max(tint.y,tint.z))>1.){return tint;}
  let key=normalize(vec3f(-.61,.56,-.81));
  let ambient=mix(vec3f(.09,.123,.18),vec3f(.47,.58,.8),.5+.5*n.y);
  let top=max(0.,dot(n,key));
  let fres=pow(1.-saturate(dot(view,n)),3.);
  let bisector=view+key;
  let glint=pow(saturate(dot(n,bisector)/max(.001,length(bisector))),62.);
  let x=abs(q.x);
  let cabin=(1.-smoothstep(.64,.69,x))*smoothstep(-.02,.12,q.z)*(1.-smoothstep(1.3,1.46,q.z));
  let inside=cabin*smoothstep(1.21,1.38,q.y)*(1.-smoothstep(2.03,2.12,q.y));
  let eave=(1.-smoothstep(.64,.89,x))*smoothstep(-.22,.03,q.z)*(1.-smoothstep(1.4,1.71,q.z))
    *smoothstep(1.87,2.15,q.y)*(1.-smoothstep(2.15,2.21,q.y));
  let flood=vec3f(x-.48,q.y-2.13,q.z+.11);
  let cone=smoothstep(0.,.57,-flood.z/max(.01,length(flood)));
  let work=cone/(.35+dot(flood,flood));
  let offset=vec3f(x-.65,q.y-1.67,q.z-.75);
  let spill=1./(1.+6.*offset.y*offset.y+3.*offset.z*offset.z+6.*offset.x*offset.x);
  let gold=vec3f(1.,.488,.132);
  let overhead=(.21+1.91*saturate(n.y+.13))/(.4+dot(q-vec3f(0.,2.1,.63),q-vec3f(0.,2.1,.63)));
  let warmth=gold*(inside*overhead+work*1.46+spill*.87);
  let uv=vec2f(q.z+q.x*.57,q.y);
  let scuff=chalk(uv*61.);
  let runs=chalk(uv*vec2f(51.,3.5)+.29*scuff);
  let rust=smoothstep(.57,.85,runs)*smoothstep(.28,.76,chalk(uv*4.));
  let salt=smoothstep(.34,.71,scuff)*(1.-smoothstep(.17,.36,q.y+.17*runs));
  let dry=smoothstep(-.05,.19,q.y);
  let sole=smoothstep(.33,.405,q.y)*(1.-smoothstep(.43,.67,q.y));
  let drum=length(max(abs(q.xz-vec2f(0.,-2.08))-vec2f(.43,.22),vec2f(0.)));
  let crates=length(max(abs(q.xz-vec2f(-.08,-.924))-vec2f(.33,.26),vec2f(0.)));
  let shade=1.-smoothstep(0.,.21,min(crates,drum));
  let base=smoothstep(-.34,.015,q.z)*(1.-smoothstep(1.32,1.63,q.z))*(1.-smoothstep(.57,.87,x));
  let ao=1.-.69*sole*max(shade,base);
  let rubbed=tint*(.71+.105*dry+.24*scuff)+salt*vec3f(.018,.03,.045);
  let paint=mix(rubbed,vec3f(.167,.052,.016),rust*.45)*(1.-.61*eave)*ao;
  let sky=vec3f(.37,.48,.7);
  let color=paint*(ambient+sky*top*.61+warmth)+gold*(inside*.037+work*.045+spill*.046)
    +sky*(.22*glint+fres*(.044+.061*(1.-dry)));
  let wet=1.-smoothstep(.07,.31,p.y+.07*runs);
  let shine=mix(vec3f(.017,.032,.061),sky,smoothstep(-.1,.11,reflect(-view,n).y));
  let coated=color*(1.-.31*wet)+shine*(.017+.15*wet);
  let shell=topsides(coated,q,p,n,view,t,mix(q.y,p.y,.44),.58,sky*.51,vec3f(.013,.031,.064));
  return mix(mix(shell,coated,smoothstep(.38,.61,q.y)),sky,.12*smoothstep(15.,64.,length(eye-p)));
}`,[grain,gelcoat])

// Warm spill below the lintel, cool sky reflected above the horizon.
// The interior gear stays visible through the centre of each pane.
const glazing=wgslFn(`fn harborGlass(p:vec3f,q:vec3f,eye:vec3f)->vec3f{
  let view=normalize(eye-p);
  let a=cross(dpdx(p),dpdy(p));
  let n=a*inverseSqrt(max(1e-18,dot(a,a)));
  let edge=pow(1.-saturate(abs(dot(n,view))),3.);
  let ray=reflect(-view,n);
  let sky=mix(vec3f(.04,.09,.16),vec3f(.46,.68,1.08),smoothstep(-.15,.24,ray.y));
  let lamp=1.-smoothstep(.04,.86,length((q-vec3f(0.,2.04,.69))*vec3f(.76,1.55,.81)));
  let glow=vec3f(1.,.44,.125)*(.13+1.52*lamp+.42*smoothstep(1.57,2.04,q.y));
  return mix(.56*glow,sky,.39+.56*edge);
}`)

const halo=wgslFn(`fn trawlerHalo(st:vec2f)->f32{
  let radius=length(st*2.-1.);
  return max(0.,.5*exp(-radius*5.2)-.003);
}`)

/** Six-metre inshore trawler. +Z bow, +X port, loaded waterline at y=0.
 * Pose and water coupling are owned by the host. */
export function createTrawler(scene:Scene){
  const root=new Group()
  root.name='Inshore trawler'
  const b=new Shop(13000),glass=new Shop(24),scanner=new Shop(60)
  buildHull(b)
  wheelhouse(b,glass)
  wheelhouseCrew(b)
  equipment(b)
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  const clock=uniform(0)
  paint.colorNode=enamel({t:clock,face:normalWorld,p:positionWorld,q:positionGeometry,eye:cameraPosition,tint:attribute('color','vec3')}) as Node<'vec3'>
  const boat=new Mesh(b.build(),paint)
  boat.name='Trawler hull and gear'
  root.add(boat)
  const panes=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide,opacity:.27})
  panes.forceSinglePass=true
  panes.colorNode=glazing({p:positionWorld,q:positionGeometry,eye:cameraPosition}) as Node<'vec3'>
  const windows=new Mesh(glass.geometry(false),panes)
  windows.name='Wheelhouse windows'
  windows.renderOrder=3
  root.add(windows)
  scanner.box(0,0,0,.724,.092,.11,cream)
  scanner.box(0,0,0,.165,.137,.167,pipe)
  const radar=new Mesh(scanner.geometry(),paint)
  radar.name='Trawler radar'
  radar.position.set(0,2.534,1.012)
  root.add(radar)

  const disc=new PlaneGeometry()
  const glow=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,blending:AdditiveBlending})
  glow.color.setRGB(3.6,1.33,.31)
  glow.opacityNode=halo(uv()) as Node<'float'>
  for(const side of [-1,1,0]){
    const lamp=new Mesh(disc,glow)
    lamp.name=side?'Deck lamp halo':'Masthead halo'
    lamp.position.copy(side?v(side*.48,2.136,-.161):v(0,3.604,.166))
    lamp.scale.setScalar(side?.81:.49)
    lamp.renderOrder=4
    const rotation=root.quaternion.clone()
    lamp.onBeforeRender=(_renderer,_scene,camera)=>{
      camera.getWorldQuaternion(rotation)
      root.getWorldQuaternion(lamp.quaternion).invert().multiply(rotation)
      lamp.updateMatrixWorld()
    }
    root.add(lamp)
  }
  let disposed=false
  scene.add(root)
  return {
    root,
    update(seconds:number){
      if(disposed)throw Error('Trawler has been disposed')
      if(!Number.isFinite(seconds))throw RangeError('Invalid trawler time')
      clock.value=seconds
      radar.rotation.y=seconds*tau*.386
    },
    dispose(){
      if(disposed)return
      disposed=true
      root.removeFromParent()
      for(const g of [boat.geometry,windows.geometry,radar.geometry,disc])g.dispose()
      for(const m of [paint,panes,glow])m.dispose()
    },
  }
}
