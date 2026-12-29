import {bevel} from './boat-fittings'
import {wheelhouseCrew} from './sloop-crew'
import {gelcoat,grain} from './vessel-paint'
import type { Rain } from '../src/rain'
import { Color, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, Vector3 as V,
  type Node } from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, uniform, wgslFn } from 'three/tsl'
import { SUN, swellWGSL, type WaterStyle } from '../src/waves'
import { Batch } from './assets-geometry'

const ivory=0xf3f1e9, orange=0xff4606, vermilion=0xc12003, navy=0x0a2034, coal=0x172128
const steel=0x96a8b3, rubber=0x10151b, warm=0xf8d484, glass=0x113348, red=0xfc1103, green=0x05ee4b
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const add=(p:V,x:number,y:number,z:number)=>v(p.x+x,p.y+y,p.z+z)
const mix=(a:V,b:V,k:number)=>a.clone().lerp(b,k)
const tau=Math.PI*2

// Hull stations retain the simulation's 4.36 m hull, 1.52 m beam and
// waterline at y=0. All distances in metres, bow along local +Z.
const sections=[
  [-2.04,.69,.401,-.26],[-1.71,.724,.409,-.284],[-1.1,.749,.417,-.304],
  [-.36,.76,.429,-.31],[.1,.756,.437,-.305],[.43,.74,.446,-.29],
  [.79,.698,.459,-.257],[1.12,.626,.475,-.221],[1.46,.52,.496,-.153],
  [1.73,.393,.517,-.071],[1.97,.265,.541,.074],[2.18,.124,.572,.264],[2.32,0,.59,.505],
]
const coatings=new Map([[steel,1],[rubber,2],[glass,3],[warm,4],[red,5],[green,6]])

class Model extends Batch {
  skin(a:V[],b:V[],color:number){
    for(let i=0;i<a.length;i++){
      const j=(i+1)%a.length
      this.quad(a[i],a[j],b[j],b[i],color)
    }
  }
  close(points:V[],color:number,rise=0){
    const c=points.reduce((q,p)=>q.add(p),v(0,0,0)).multiplyScalar(1/points.length)
    c.y+=rise
    points.forEach((p,i)=>this.tri(p,points[(i+1)%points.length],c,color))
  }
  box(center:V,x:number,y:number,z:number,tint:number){
    bevel(this,center,x,y,z,tint)
  }
  line(points:V[],r:number,tint:number){
    for(let i=1;i<points.length;i++)this.rod(points[i-1],points[i],r,tint,r,6)
  }
  finish(){
    const geo=this.geometry(false)
    const colors=geo.attributes.color
    const coating=new Float32Array(colors.count),c=new Color()
    for(let i=0;i<colors.count;i+=3){
      const color=c.fromBufferAttribute(colors,i).getHex()
      coating.fill(coatings.get(color)??0,i,i+3)
    }
    geo.setAttribute('coating',new Float32BufferAttribute(coating,1))
    return geo
  }
}

function shell(b:Model){
  // Wide chine, spray strake, boot stripe, sheer and rubber gunwale.
  const rows=[
    [0,0,navy],[.71,.196,navy],[.785,.25,steel],[.858,.274,navy],[.851,.314,navy],
    [.888,.386,ivory],[.912,.439,vermilion],[.927,.496,orange],[.971,.778,ivory],
    [.984,.826,ivory],[.99,.886,coal],[1,.907,rubber],[1,.961,steel],[.978,.988,ivory],
    [.91,1.009,navy],[.847,1.009,orange],[.73,1.011,ivory],[.59,1.019,0x9a6944],[0,1.035,0],
  ]
  for(const s of [-1,1]){
    const ribs=sections.map(([z,w,h,k])=>rows.map(([u,y])=>v(s*u*w,k+(h-k)*y,z)))
    for(let j=0;j<rows.length-1;j++){
      for(let i=1;i<ribs.length;i++){
        const a=ribs[i-1],c=ribs[i]
        b.quad(a[j],c[j],c[j+1],a[j+1],rows[j][2])
      }
      const p=ribs[0][j],q=ribs[0][j+1]
      if(q.y>p.y)b.quad(p,q,v(0,q.y,p.z),v(0,p.y,p.z),rows[j][2])
      const end=ribs.at(-1)![j]
      b.tri(end,ribs.at(-1)![j+1],v(0,sections.at(-1)![2],end.z),navy)
    }
    // Two swept white flashes and a midnight-blue inset.
    for(const i of [5,6]){
      const hull=(u:number,t:number)=>add(mix(mix(ribs[i][7],ribs[i][8],t),
        mix(ribs[i+1][7],ribs[i+1][8],t),u),s*.004,0,0)
      b.quad(hull(.02,0),hull(.45,0),hull(.98,1),hull(.55,1),i===5?ivory:navy)
    }
    // Continuous pulpit rails, with sockets recessed into the coaming.
    const post=(i:number,above:number)=>{
      const [z,w,h]=sections[i]
      return v(s*w*.885,h+above,z)
    }
    for(const run of [[0,1,2],[6,7,8,9,10,11]]){
      const height=run.length===3?.155:.186
      b.line(run.map(i=>post(i,height)),.014,steel)
      for(const i of run) {
        b.rod(post(i,0),post(i,height),.012,steel)
        b.rod(post(i,0),post(i,.045),.022,coal)
      }
    }
    for(const i of [1,4,9]){
      const p=post(i,.016)
      b.rod(p,add(p,0,.067,0),.021,steel)
      b.rod(add(p,0,.066,-.068),add(p,0,.066,.068),.016,steel)
    }
    // Eyelets on the dark rubbing strake.
    for(const i of [1,2,3,5,7,9]){
      const p=post(i,-.043)
      b.rod(p,add(p,s*sections[i][1]*.114,0,0),.013,steel)
    }
    b.box(v(s*.29,.255,-2.039),.253,.31,.104,steel)
  }
  // Foredeck hatch, fairlead and narrow teak-lined aft step.
  b.box(v(0,.526,1.418),.574,.056,.391,ivory)
  b.box(v(0,.566,1.418),.524,.035,.325,glass)
  b.rod(v(0,.54,1.94),v(0,.622,1.94),.071,steel)
  b.rod(v(0,.621,1.94),v(0,.651,1.94),.082,navy)
  b.box(v(0,.583,2.184),.173,.061,.214,steel)
  b.box(v(0,.443,-1.675),.94,.047,.654,ivory)
  for(let i=0;i<10;i++)b.box(v((i-4.5)*.087,.471,-1.675),.078,.019,.592,0xaf7542)
  b.rod(v(0,.473,-1.875),v(0,.622,-1.875),.034,steel)
  b.rod(v(-.123,.6,-1.875),v(.123,.6,-1.875),.023,steel)
}

// Four chamfered corners carry the windscreen around onto the side windows.
function cabin(b:Model,panes?:Model){
  const section=(y:number,w:number,back:number,bow:number,bevel:number)=>{
    const p=(x:number,z:number)=>v(x,y,z)
    return [p(-w+bevel,bow),p(w-bevel,bow),p(w,bow-bevel),p(w,back+bevel),
      p(w-bevel,back),p(-w+bevel,back),p(-w,back+bevel),p(-w,bow-bevel)]
  }
  const foot=section(.38,.593,-1.362,1.262,.175)
  const sill=section(.612,.585,-1.311,1.114,.168)
  const low=section(.665,.571,-1.294,1.047,.165)
  const high=section(1.119,.489,-1.092,.391,.118)
  const brow=section(1.163,.538,-1.166,.464,.132)
  const roof=section(1.21,.521,-1.154,.452,.141)
  b.skin(foot,sill,ivory)
  b.skin(sill,low,orange)
  if(!panes)b.skin(low,high,rubber)
  else{
    // Dash, instrument binnacle, steering wheel and a pair of seat backs.
    // Leave air between the windows for parallax through the cabin.
    b.box(v(0,.614,.427),.987,.184,.386,navy)
    b.box(v(-.22,.726,.368),.338,.109,.19,coal)
    for(const s of [-1,1])b.box(v(s*.229,.629,-.332),.37,.466,.118,navy)
    const rim=[]
    for(let j=0;j<=24;j++){
      const a=tau*j/24
      const p=v(-.22+.15*Math.cos(a),.691+.146*Math.sin(a),.202+.035*Math.sin(a))
      rim.push(p)
      if(!(j%8))b.rod(p,v(-.22,.691,.228),.009,steel)
    }
    b.line(rim,.014,rubber)
  }
  b.skin(high,brow,navy)
  b.skin(brow,roof,ivory)
  b.close(roof,orange,.046)
  for(let i=0;i<8;i++){
    const next=(i+1)%8
    const axis=v(low[i].z-low[next].z,0,low[next].x-low[i].x).normalize()
    const at=(u:number,h:number,d:number)=>mix(mix(low[i],low[next],u),
      mix(high[i],high[next],u),h).addScaledVector(axis,d)
    const count=i%2===0?2:1
    for(let j=0;j<count;j++){
      const a=(j+.029)/count,c=(j+.971)/count
      if(panes){
        const gasket=(l:number,r:number,bottom:number,top:number)=>
          b.quad(at(l,bottom,0),at(r,bottom,0),at(r,top,0),at(l,top,0),rubber)
        gasket(j/count,a,0,1)
        gasket(c,(j+1)/count,0,1)
        gasket(a,c,0,.062)
        gasket(a,c,.945,1)
      }
      const pane=panes??b
      const inset=panes?0:.009
      pane.quad(at(a,.062,inset),at(c,.062,inset),at(c,.945,inset),at(a,.945,inset),glass)
      if(i===0){
        b.rod(at(a+.23,.02,.037),at(a+.11,.56,.037),.012,coal)
        b.rod(at(a+.11,.24,.039),at(a+.11,.84,.039),.01,rubber)
      }
    }
    if(count===2)b.rod(at(.5,0,.016),at(.5,1,.016),.018,ivory)
    if(i%2)b.rod(at(.983,0,.009),at(.983,1,.009),.017,steel)
  }
  for(const s of [-1,1]){
    // Recessed intake grilles and longitudinal handrails.
    for(let i=0;i<6;i++)b.box(v(s*.592,.526,-1.08+.052*i),.027,.089,.028,navy)
    b.line([v(s*.409,1.211,-1),v(s*.409,1.312,-.907),v(s*.409,1.312,.178),v(s*.409,1.211,.261)],.014,steel)
    b.rod(v(s*.409,1.22,-.41),v(s*.409,1.312,-.41),.013,steel)
    b.rod(v(s*.575,.705,.46),v(s*.675,.788,.516),.017,steel)
    b.box(v(s*.675,.809,.524),.066,.098,.154,navy)
    b.box(v(s*.675,.815,.446),.062,.079,.017,steel)
    b.box(v(s*.489,1.231,.133),.08,.063,.121,s>0?red:green)
    // Raked arch over the aft roof supports the antennas and deck light.
    b.rod(v(s*.381,1.229,-.77),v(s*.221,1.462,-.963),.028,steel)
    b.rod(v(s*.36,1.22,-1.03),v(s*.221,1.462,-.963),.021,steel)
    b.box(v(s*.39,.571,-1.334),.136,.068,.074,red)
  }
  b.box(v(0,1.47,-.961),.602,.059,.17,ivory)
  b.rod(v(0,1.493,-.96),v(0,1.575,-.96),.085,navy)
  b.rod(v(0,1.575,-.96),v(0,1.668,-.96),.073,warm,.056,10)
  b.rod(v(.255,1.48,-.96),v(.255,1.93,-1.121),.012,navy,.005)
  b.rod(v(-.251,1.48,-.96),v(-.251,1.789,-1.078),.01,steel,.005)
  b.box(v(0,1.254,-.188),.537,.041,.514,rubber)
  b.box(v(0,1.286,-.188),.503,.027,.488,glass)
  for(let j=-1;j<=1;j++)b.box(v(j*.13,1.303,-.188),.012,.018,.487,steel)
  b.box(v(0,1.26,.362),.596,.084,.086,coal)
  for(let i=0;i<8;i++)b.box(v((i-3.5)*.069,1.26,.406),.049,.056,.013,warm)
}

export function launchGeometry(panes?:Model){
  const b=new Model(3400)
  shell(b)
  cabin(b,panes)
  return b.finish()
}

// Local origin at the steering hinge. Each unit yaws about its own mount.
function outboardGeometry(){
  const b=new Model()
  const p=(y:number,z=0)=>v(0,y,z)
  const profiles=[
    [.064,.096,.104,-.123,rubber],[.241,.121,.134,-.134,coal],[.29,.148,.171,-.16,navy],
    [.386,.168,.198,-.177,ivory],[.418,.176,.206,-.181,orange],[.462,.174,.204,-.191,navy],
    [.632,.173,.201,-.189,coal],[.691,.137,.167,-.17,steel],[.708,.117,.142,-.161,coal],
  ]
  let previous:V[]=[]
  for(const [y,xr,zr,z,color] of profiles) {
    const ring=Array.from({length:12},(_,i)=>{
      const a=tau*i/12
      return v(xr*Math.cos(a),y+.051*zr*Math.sin(a),z+zr*Math.sin(a))
    })
    if(previous.length)b.skin(previous,ring,color)
    previous=ring
  }
  b.close(previous,coal,.017)
  for(const s of [-1,1]){
    for(let j=0;j<6;j++)b.box(v(s*.166,.556,-.256+.025*j),.014,.086,.012,rubber)
    b.rod(v(s*.066,.124,-.115),v(s*.066,.315,.035),.027,steel)
  }
  b.box(v(0,.532,-.391),.104,.058,.017,ivory)
  b.box(v(0,.143,-.044),.162,.162,.205,navy)
  b.rod(p(-.39,-.135),p(.119,-.132),.05,navy,.103)
  b.box(p(-.215,-.149),.231,.027,.215,steel)
  b.rod(p(-.36,-.09),p(-.36,-.281),.062,steel,.043)
  return b.finish()
}

export function buoyGeometry(){
  const b=new Model()
  const at=(y:number)=>v(0,y,0)
  const band=(a:number,h:number,r:number,c:number,top=r)=>b.rod(at(a),at(a+h),r,c,top,20)
  band(-.36,.37,.153,coal,.32)
  band(.01,.15,.32,orange,.307)
  band(.16,.038,.31,rubber)
  band(.198,.093,.308,vermilion,.23)
  band(.291,.028,.232,ivory)
  band(.319,.095,.18,orange,.13)
  band(.414,.25,.113,ivory,.084)
  band(.664,.223,.084,orange,.074)
  band(.887,.029,.142,steel)
  band(.916,.043,.106,rubber)
  band(.959,.149,.086,warm,.063)
  band(1.108,.043,.076,coal)
  for(let i=0;i<6;i++){
    const a=tau*i/6
    const p=(y:number,r:number)=>v(r*Math.cos(a),y,r*Math.sin(a))
    b.line([p(.91,.134),p(1.085,.125),p(1.16,.071)],.012,steel)
    b.rod(p(.281,.196),p(.632,.089),.014,vermilion)
  }
  return b.finish()
}

// One paint shader for the hull, outboards and channel marks. Contact sheen
// follows the analytic surface at the fragment, including pitch and roll.
function clearCoat(style:WaterStyle){
  const storm=style==='storm',dusk=style==='sunset'
  const key=storm?[.54,.62,.68]:dusk?[2.2,.85,.34]:[1.55,1.4,1.12]
  const sky=storm?[.15,.22,.31]:dusk?[.74,.28,.22]:[.33,.7,1.13]
  const water=storm?[.011,.041,.051]:dusk?[.13,.067,.084]:[.027,.34,.33]
  return wgslFn(`fn launchFinish(world:vec3f,q:vec3f,eye:vec3f,t:f32,tint:vec3f,kind:f32,rainWet:f32,flash:f32)->vec3f{
    let view=normalize(eye-world);
    let a=cross(dpdx(world),dpdy(world));
    let n=a*inverseSqrt(max(1e-25,dot(a,a)))*sign(dot(view,a));
    let p=world.xz;
    var swell=vec3f(0.);
    ${swellWGSL(style)}
    let sun=normalize(vec3f(${SUN[style].join(',')}));
    let key=vec3f(${key.join(',')});
    let sky=vec3f(${sky.join(',')});
    let sea=vec3f(${water.join(',')});
    let reflected=reflect(-view,n);
    let nv=saturate(dot(n,view));
    let nl=saturate(dot(n,sun));
    let nh=saturate(dot(n,normalize(sun+view)));
    let edge=pow(1.-nv,4.);
    let d=world.y-swell.x;
    let breakup=sin(13.*p.x+t*2.6)*cos(24.*p.y-3.6*t);
    let wet=max(1.-smoothstep(.028,.333,d+.039*breakup),rainWet*(.62+.34*n.y));
    let line=exp(-abs(d)*32.)*(.39+.31*breakup);
    let metal=abs(kind-1.)<.1;
    let rubber=abs(kind-2.)<.1;
    let glass=abs(kind-3.)<.1;
    let coat=select(select(.047+.19*wet,.018,rubber),.57,metal);
    let uv=vec2f(q.z+.49*q.x,q.y);
    let fleck=chalk(uv*101.);
    let salt=chalk(uv*vec2f(29.,4.)+.33*fleck);
    let horizon=reflected.y+.017*(fleck-.5)+.057*sin(13.*reflected.x+8.*reflected.z+.49*t);
    let env=mix(sea,sky,smoothstep(-.07,.15,horizon))+.32*sky*exp(-abs(horizon)*9.);
    let gloss=pow(nh,select(103.,245.,metal));
    let ambient=vec3f(.17,.19,.21)+(.32+.28*n.y)*sky+.21*sea;
    let contact=1.-smoothstep(.012,.145,abs(q.y-.469));
    let ao=1.-.37*contact*(1.-smoothstep(.39,.61,abs(q.x)));
    let direct=nl*key+vec3f(.53,.70,1.)*flash*(.55+.43*n.y);
    let chalking=(.92+.12*fleck+.08*(salt-.5))*(1.-.21*wet);
    var paint=tint*ao*(direct+ambient)*chalking;
    paint+=vec3f(.035,.039,.04)*smoothstep(.54,.8,salt)*exp(-abs(q.y-.128)*11.);
    paint+=coat*(env*(.49+edge*.69)+key*gloss*3.);
    paint+=line*vec3f(.47,.62,.66);
    let sides=topsides(paint,q,world,n,view,t,d,.43,sky,sea);
    paint=mix(paint,sides,(1.-smoothstep(.35,.53,q.y))*select(0.,1.,kind<.5));
    if(glass){
      // Droplets travel down in local window coordinates, independent of yaw.
      let lane=(q.x+.91*q.z)*41.;
      let id=fract(sin(floor(lane)*15.73)*395.31);
      let drop=vec2f(fract(lane)-.5,fract(q.y*4.+id*4.+t*(.46+.93*id))-.5);
      let bead=rainWet*exp(-dot(drop*drop,vec2f(68.,32.)))*smoothstep(.19,.61,id);
      let level=horizon+(q.y-.84)*.31+bead*.19;
      let band=smoothstep(-.061,.09,level);
      let glint=exp(-abs(level)*16.);
      let console=exp(-abs(q.y-.703)*19.)*(.24+.13*cos(q.z*34.));
      let window=mix(.15*sea,.41*sky,band);
      paint=window*(.67+.59*edge)+sky*glint*.23+key*gloss*1.4+vec3f(.27,.14,.045)*console;
      paint+=vec3f(.58,.76,1.)*(bead*.13+flash*(.18+.14*band));
    }
    if(kind>3.5){
      let beacon=smoothstep(.92,.99,cos(3.7*t+round(world.x)));
      let mark=select(0.,1.,q.y>.90 && q.y<1.15);
      paint=tint*(${dusk?3.25:storm?2.39:1.42}+beacon*mark*4.);
    }
    return paint;
  }`,[grain,gelcoat])
}

function fitCabin(boat:Mesh,panes:Model,finish:MeshBasicNodeMaterial){
  const helm=new Model(12000)
  wheelhouseCrew(helm)
  const crew=helm.finish().translate(0,-.895,-.81)
  const windows=panes.finish()
  const glazing=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide,opacity:.58})
  glazing.colorNode=finish.colorNode
  boat.add(new Mesh(crew,finish),new Mesh(windows,glazing))
  return ()=>{crew.dispose();windows.dispose();glazing.dispose()}
}

export function createLaunch(style:WaterStyle,rain?:Rain,high=true){
  const time=uniform(0)
  const finish=new MeshBasicNodeMaterial({side:DoubleSide})
  finish.colorNode=clearCoat(style)({world:positionWorld,q:positionGeometry,eye:cameraPosition,
    tint:attribute('color','vec3'),kind:attribute('coating','float'),t:time,
    rainWet:rain?.wetness??uniform(0),flash:rain?.flash??uniform(0)}) as Node<'vec3'>
  if(rain)finish.colorNode=rain.haze(finish.colorNode as Node<'vec3'>)
  const panes=high?new Model(24):undefined
  const boat=new Mesh(launchGeometry(panes),finish)
  const releaseCabin=panes?fitCabin(boat,panes,finish):undefined
  boat.name='Coastal launch'
  const motor=outboardGeometry()
  const units=[-1,1].map(side=>{
    const unit=new Mesh(motor,finish)
    unit.position.set(.312*side,0,-2.025)
    unit.name=side===1?'Port outboard':'Starboard outboard'
    return unit
  })
  boat.add(...units)
  return {
    boat,finish,
    update(t:number,speed:number,yawRate:number){
      time.value=t
      // The aft steering hinge turns opposite the bow. Limit deflection
      // in tight bends and trim the drives as the launch comes onto plane.
      const angle=-Math.max(-.29,Math.min(.29,Math.atan2(1.9*yawRate,speed)))
      for(const drive of units)drive.rotation.set(-.036*speed/5,angle,0,'YXZ')
    },
    dispose(){
      boat.removeFromParent()
      boat.geometry.dispose()
      motor.dispose()
      releaseCabin?.()
      finish.dispose()
    },
  }
}
