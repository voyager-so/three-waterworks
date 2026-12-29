import {garment} from './boat-fittings'
import {
  Color,DoubleSide,Group,Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3 as V,
  type BufferGeometry,type Node,
} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionWorld,uv,wgslFn} from 'three/tsl'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {Batch,type Tint} from './assets-geometry'

const v=(x:number,y:number,z:number)=>new V(x,y,z)
const up=v(0,1,0)
const navy=0x172636,mid=0x455262,ice=0xe0e8de,oilskin=0xef940d,ink=0x101921
const ochre=0xc6630d,skin=0xbd724d

class Tailor extends Batch {
  stitch(rows:number[][],color:Tint,x=0,n=16){
    const at=([y,w,d,z=0]:number[],i:number)=>{
      const a=i*2*Math.PI/n
      return v(x+w*Math.cos(a),y,z+d*Math.sin(a))
    }
    for(let j=1;j<rows.length;j++)for(let i=0;i<n;i++)
      this.quad(at(rows[j-1],i),at(rows[j],i),at(rows[j],i+1),at(rows[j-1],i+1),color)
  }
  oval(x:number,y:number,z:number,w:number,h:number,d:number,color:Tint,n=12){
    const rows=[]
    for(let i=0;i<=8;i++){
      const a=(i-4)*Math.PI/8
      rows.push([y+h*Math.sin(a),w*Math.cos(a),d*Math.cos(a),z])
    }
    this.stitch(rows,color,x,n)
  }
  build(){
    const raw=this.geometry(false),g=mergeVertices(raw,.00001)
    raw.dispose()
    g.computeVertexNormals()
    return g
  }
}

function skipper(detail=false){
  const b=new Tailor()
  b.stitch([[-.018,.157,.108],[.024,.183,.142],[.063,.177,.139],[.078,.187,.144],
    [.11,.163,.126],[.124,.182,.136],[.17,.155,.131],[.34,.184,.14],
    [.415,.218,.114],[.476,.157,.089],[.516,.061,.053]],oilskin)
  // A high storm collar, folded hood and a close-fitting dark harness.
  b.stitch([[.433,.124,.115,-.021],[.491,.141,.132,-.029],[.55,.118,.109,-.017],
    [.565,.106,.102,-.013],[.552,.086,.084]],oilskin)
  b.stitch([[.547,.113,.105,-.011],[.564,.109,.106,-.013]],ink)
  b.stitch([[.363,.077,.026,-.136],[.391,.117,.041,-.145],[.429,.145,.046,-.144],
    [.452,.141,.039,-.135],[.48,.133,.036,-.138],[.507,.101,.03,-.136]],ochre)
  b.stitch([[.122,.181,.148],[.161,.19,.151],[.276,.196,.158],[.359,.189,.157],
    [.411,.177,.137],[.466,.157,.106],[.498,.127,.086]],navy)
  b.stitch([[.12,.182,.149],[.154,.196,.159]],ink)
  b.stitch([[.206,.201,.16],[.232,.202,.164]],ink)
  b.rod(v(-.067,.325,-.151),v(.067,.325,-.151),.009,ice)
  b.rod(v(0,.147,.156),v(0,.418,.134),.011,ink)
  b.oval(0,.143,.161,.041,.024,.012,mid)
  for(const s of [-1,1]){
    if(detail){
      // Tensioned seat harness, twin adjusters and a zip pull.
      b.rod(v(.061*s,.151,.153),v(.058*s,.218,.183),.01,mid)
      b.rod(v(.045*s,.214,.185),v(.073*s,.214,.185),.006,ice)
      b.rod(v(.045*s,.23,.186),v(.073*s,.23,.186),.005,mid)
      b.rod(v(.009*s,.254,.161),v(.006*s,.377,.154),.003,mid)
      b.rod(v(0,.361,.157),v(.011*s,.328,.17),.004,ochre)
    }
    b.oval(s*.178,.398,0,.082,.081,.087,oilskin)
    b.stitch([[.151,.045,.02,.14],[.173,.062,.033,.146],[.223,.064,.036,.153],
      [.334,.059,.034,.149],[.405,.054,.034,.121],[.469,.044,.027,.084]],ink,.085*s)
    b.rod(v(.044*s,.298,.179),v(.132*s,.319,.171),.004,ochre)
    b.rod(v(.094*s,.371,.171),v(.098*s,.432,.14),.015,ice)
    b.rod(v(.107*s,.454,.113),v(.121*s,.489,-.058),.019,ink)
    b.rod(v(.148*s,.145,.082),v(.162*s,.142,-.073),.016,ink)
    for(let i=0;i<3;i++)b.rod(v(.144*s,.264+.029*i,.11),v(.184*s,.261+.029*i,.057),.007,mid)
  }
  return b.build()
}

function visor(detail=false){
  const b=new Tailor()
  b.oval(0,.019,-.008,.054,.098,.059,0x854131)
  b.stitch([[.012,.027,.033,.053],[.03,.047,.059,.039],[.073,.074,.078,.021],
    [.126,.081,.089,.007],[.17,.077,.082],[.213,.05,.053],[.225,.004,.004]],skin,0,24)
  b.stitch([[.069,.013,.014,.091],[.077,.016,.017,.101],[.089,.012,.016,.101],[.118,.009,.009,.091]],skin)
  b.rod(v(-.014,.062,.101),v(.014,.062,.101),.0026,0x773327)
  b.oval(0,.128,-.045,.086,.084,.072,0x452719)
  b.oval(0,.081,-.074,.065,.046,.043,0x5b2d1a)
  b.stitch([[.021,.059,.041,-.042],[.048,.071,.053,-.041],[.11,.088,.073,-.04]],0x412922)
  b.stitch([[.137,.093,.116],[.157,.097,.113],[.196,.083,.095],
    [.222,.049,.054],[.229,.002,.002]],navy,0,24)
  b.stitch([[.135,.095,.116],[.144,.096,.117]],navy,0,24)
  b.oval(0,.136,.124,.103,.007,.072,navy,24)
  b.oval(0,.141,.123,.104,.007,.072,mid,24)
  b.oval(0,.229,0,.009,.006,.009,navy)
  for(const s of [-1,1]){
    if(detail){
      b.oval(s*.087,.094,.009,.007,.014,.007,0x944835,8)
      b.oval(s*.04,.083,.08,.022,.014,.011,0xc67c56,10)
      b.rod(v(s*.078,.085,.022),v(s*.066,.059,.003),.007,0x552f25)
      b.rod(v(s*.079,.14,.07),v(s*.047,.204,.057),.0025,mid)
      b.rod(v(s*.076,.109,.078),v(s*.083,.117,.052),.006,mid)
    }
    b.oval(s*.082,.095,.004,.011,.022,.012,skin)
    b.rod(v(s*.077,.112,.077),v(s*.083,.114,-.016),.005,ink)
    b.oval(s*.037,.111,.092,.042,.022,.012,ink)
    b.oval(s*.036,.111,.095,.038,.018,.011,0x157a9b)
    b.rod(v(s*.014,.116,.106),v(s*.044,.117,.106),.002,0x89ddf6)
  }
  b.rod(v(-.018,.115,.103),v(.018,.115,.103),.004,ink)
  return b.build()
}

// A seated watch behind the wheelhouse glass. Bake the shared jacket
// and visor into the trawler batch instead of running a second rig.
export function wheelhouseCrew(batch:Batch){
  const tint=new Color(),point=new V()
  function sew(part:BufferGeometry){
    const {position,color}=part.attributes
    for(const i of part.index!.array){
      point.fromBufferAttribute(position,i)
      tint.fromBufferAttribute(color,i)
      batch.vertex(point,tint.multiplyScalar(.43))
    }
    part.dispose()
  }
  sew(skipper().rotateX(.098).translate(-.22,1.24,.71))
  sew(visor().rotateY(.23).translate(-.22,1.74,.782))
  for(const s of [-1,1]){
    const elbow=v(-.22+s*.218,1.451,.771)
    const hand=v(-.22+s*.151,1.59,1.011)
    garment(batch,v(-.22+s*.174,1.654,.748),elbow,.072,.066,.7,ochre)
    garment(batch,elbow,hand,.063,.044,.26,ochre)
    batch.rod(hand.clone().add(v(0,-.032,0)),hand.clone().add(v(0,.039,.016)),.044,ink)
  }
}

function trousers(){
  const b=new Tailor()
  b.oval(.681,.777,-1.756,.141,.106,.162,navy)
  for(const s of [-1,1]){
    const hip=v(.681+.048*s,.78,-1.756+.105*s)
    const knee=v(.286+.078*s,.74+.045*s,-1.553+.147*s)
    const ankle=v(.195+.08*s,.315,-1.526+.149*s)
    garment(b,hip,knee,.106,.089,.63,navy)
    b.oval(knee.x,knee.y,knee.z,.094,.087,.092,navy)
    b.oval(knee.x-.064,knee.y-.014,knee.z+.022,.042,.083,.062,ink)
    garment(b,knee,ankle,.082,.059,.78,navy)
    b.rod(ankle,v(ankle.x+.015,.389,ankle.z),.048,ink,.054)
    b.oval(ankle.x-.035,.28,ankle.z+.018,.124,.055,.058,mid)
    b.oval(ankle.x-.035,.241,ankle.z+.018,.123,.016,.062,ice)
    b.rod(v(ankle.x-.059,.318,ankle.z-.021),v(ankle.x-.059,.315,ankle.z+.058),.008,ice)
  }
  return b.build()
}

function sleeve(upper:boolean){
  const b=new Tailor()
  if(upper){
    garment(b,v(0,0,0),v(0,.31,0),.083,.066,.81,oilskin)
    b.stitch([[.092,.088,.088],[.122,.09,.09]],ice)
    b.oval(0,.301,0,.066,.067,.065,ochre)
  }else{
    garment(b,v(0,0,0),v(0,.245,0),.071,.05,.3,oilskin)
    b.stitch([[.215,.059,.059],[.234,.056,.056]],ink)
    b.stitch([[.249,.044,.044],[.278,.038,.038],[.313,.036,.036]],ink)
  }
  return b.build()
}

function glove(detail:boolean){
  const b=new Tailor()
  b.oval(0,.024,0,.057,.035,.042,navy)
  b.oval(0,.045,0,.041,.016,.024,mid)
  for(let j=0;j<4;j++){
    const x=.023*j-.034
    if(detail){
      b.oval(x,.04,.024,.01,.009,.012,mid,8)
      b.rod(v(x,-.026,.012),v(x,-.023,-.002),.009,skin,.007)
    }
    b.rod(v(x,.031,.026),v(x,-.009,.034),.011,ink)
    b.rod(v(x,-.009,.034),v(x,-.026,.012),.011,skin,.009)
  }
  if(detail)b.rod(v(-.017,-.018,-.029),v(.009,-.02,-.022),.011,skin,.009)
  b.rod(v(-.034,.019,-.023),v(-.017,-.018,-.029),.014,ink)
  return b.build()
}

const suit=wgslFn(`fn sailingSuit(p:vec3f,eye:vec3f,n:vec3f,c:vec3f)->vec3f {
  let l=normalize(vec3f(-.6,.42,-.48));
  let view=normalize(eye-p);
  let face=n*select(-1.,1.,dot(n,view)>0.);
  let light=vec3f(.33,.4,.49)+face.y*vec3f(.12,.2,.19)+vec3f(1.25,1.11,.87)*saturate(dot(l,face));
  let rim=pow(1.-saturate(dot(face,view)),3.);
  let sheen=pow(saturate(dot(normalize(view+l),face)),26.);
  let cloth=mix(c,c.bgr,.038)*(.78+.22*smoothstep(-.45,.35,face.y));
  return cloth*light+vec3f(.071,.089,.12)*(.61*rim+.42*sheen);
}`)
const contact=wgslFn(`fn seatContact(st:vec2f)->f32{
  let d=2.*(st-.5);
  return .68*exp(-1.9*dot(d,d))*(1.-smoothstep(.84,1.,abs(d.y)));
}`)

/** Visual-only skipper. The design displacement already includes crew. */
export function createSloopCrew(boat:Group,detail=false){
  const root=new Group()
  root.name='Helm'
  const cloth=new MeshBasicNodeMaterial({side:DoubleSide})
  cloth.colorNode=suit(positionWorld,cameraPosition,normalWorld,attribute('color','vec3')) as Node<'vec3'>
  const resources=new Set<BufferGeometry>()
  function part(name:string,geometry:BufferGeometry,parent:Mesh|Group=root){
    const o=new Mesh(geometry,cloth)
    resources.add(geometry)
    o.name=name
    parent.add(o)
    return o
  }
  part('Braced legs',trousers())
  const jacket=part('Buoyancy vest',skipper(detail))
  jacket.position.set(.681,.766,-1.756)
  const head=part('Visor',visor(detail),jacket)
  head.position.set(0,.505,.024)
  const upper=sleeve(true),lower=sleeve(false),hand=glove(detail)
  const arms=[-1,1].map(s=>({
    s,upper:part('Shoulder '+s,upper),lower:part('Forearm '+s,lower),
    hand:part(s<0?'Tiller glove':'Sheet glove',hand),
  }))
  const line=new Tailor()
  line.rod(v(0,0,0),v(0,1,0),.007,0xb53e17)
  const lead=part('Mainsheet return',line.build())
  const tail=part('Sheet tail',lead.geometry)
  const shade=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,color:0x0c151c})
  shade.opacityNode=contact(uv()) as Node<'float'>
  const patch=new PlaneGeometry(1,1)
  resources.add(patch)
  function shadow(x:number,y:number,z:number,w:number,d:number){
    const o=new Mesh(patch,shade)
    o.position.set(x,y,z)
    o.rotation.x=-Math.PI/2
    o.scale.set(w,d,1)
    root.add(o)
  }
  shadow(.731,.697,-1.731,.133,1.21)
  shadow(.553,.563,-1.691,.284,1.15)
  shadow(.164,.226,-1.536,.462,.93)
  const shoulder=new V(),wrist=new V(),axis=new V(),pole=new V(),elbow=new V(),aim=new V()
  const track=v(.185,.718,-2.691),end=v(.19,.24,-1.081)
  function connect(o:Mesh,a:V,b:V,length=1){
    o.position.copy(a)
    aim.subVectors(b,a)
    o.scale.y=aim.length()/length
    o.quaternion.setFromUnitVectors(up,aim.normalize())
  }
  function pose(time:number,angle:number,heel:number){
    if(!Number.isFinite(time)||!Number.isFinite(angle)||!Number.isFinite(heel))throw RangeError('Invalid crew pose')
    // Signed distance to the boom in plan. Duck before the spar sweeps across the seat.
    const gap=.681*Math.cos(angle)-2.386*Math.sin(angle)
    const duck=Math.exp(-5.8*gap*gap)
    const brace=Math.max(-.22,Math.min(.22,heel))
    // Rhythms drift apart as the helmsman watches the course and trims.
    const breath=Math.sin(1.49*time+.34*Math.sin(.71*time))
    const haul=.047*Math.sin(2.11*time+.22*breath)
    jacket.position.y=.766+.005*breath-.024*Math.abs(brace)
    jacket.rotation.set(.235+.48*duck+.024*Math.sin(1.9*time),-1.04+.046*Math.sin(.72*time)+.16*brace,-.59*brace,'ZXY')
    head.rotation.set(-.06-.19*duck+.067*Math.sin(1.33*time),.83+.23*Math.sin(.86*time)-.28*brace,-.29*brace)
    for(const arm of arms){
      const {s,hand}=arm
      if(s<0){
        hand.position.set(.493,.833,-1.928)
        hand.rotation.set(-.15,-.56,.16)
      }else{
        hand.position.set(.443+haul,1.006-.095*duck+haul,-1.353-haul)
        hand.rotation.set(.35,-1.49,-.32)
        connect(lead,track,hand.position)
        connect(tail,hand.position,end)
      }
      shoulder.set(.179*s,.402,.003).applyQuaternion(jacket.quaternion).add(jacket.position)
      wrist.set(0,.025,-.01).applyQuaternion(hand.quaternion).add(hand.position)
      axis.subVectors(wrist,shoulder)
      const d=Math.max(.001,axis.length())
      axis.divideScalar(d)
      const along=(d*d+.302**2-.309**2)/(2*d)
      pole.set(.42,-.69,.93*s)
      pole.addScaledVector(axis,-pole.dot(axis)).normalize()
      elbow.copy(shoulder).addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,.302**2-along*along)))
      connect(arm.upper,shoulder,elbow,.302)
      connect(arm.lower,elbow,wrist,.309)
    }
  }
  pose(0,1,0)
  boat.add(root)
  let disposed=false
  function dispose(){
    if(disposed)return
    disposed=true
    root.removeFromParent()
    for(const g of resources)g.dispose()
    cloth.dispose();shade.dispose()
  }
  return {root,pose,dispose}
}
