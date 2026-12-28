import {
  DoubleSide,Group,Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3 as V,
  type BufferGeometry,type Node,
} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionWorld,uv,wgslFn} from 'three/tsl'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {Batch,type Tint} from './assets-geometry'

const v=(x:number,y:number,z:number)=>new V(x,y,z)
const up=v(0,1,0)
const navy=0x172c47,mid=0x314965,ice=0xe0e8de,teal=0x0a899b,ink=0x101921
const ochre=0xd66511,amber=0xffad17,cloth=0xffd739,skin=0xbd724d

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

function skipper(){
  const b=new Tailor()
  b.stitch([[-.018,.157,.108],[.107,.167,.12],[.175,.156,.122],[.34,.184,.14],
    [.415,.218,.114],[.476,.157,.089],[.516,.061,.053]],teal)
  // Segmented PFD with webbing, retroreflective shoulder strips and buckle.
  b.stitch([[.111,.156,.123],[.137,.187,.143],[.328,.208,.155],
    [.43,.17,.117],[.484,.142,.106],[.495,.112,.086]],ochre)
  b.stitch([[.124,.184,.146],[.164,.194,.153]],ink)
  b.stitch([[.224,.202,.157],[.248,.204,.158]],navy)
  b.stitch([[.46,.115,.104],[.517,.095,.092],[.528,.076,.069]],navy)
  b.oval(0,.337,-.123,.148,.148,.055,amber)
  b.rod(v(-.068,.39,-.17),v(.068,.39,-.17),.011,ice)
  b.rod(v(0,.16,.152),v(0,.445,.127),.012,ink)
  b.oval(0,.149,.146,.041,.026,.012,mid)
  for(const s of [-1,1]){
    b.oval(s*.178,.398,0,.082,.081,.087,teal)
    b.oval(s*.079,.323,.118,.083,.162,.069,amber)
    b.oval(s*.09,.264,.148,.069,.081,.046,cloth)
    b.rod(v(.043*s,.303,.19),v(.121*s,.318,.184),.005,ink)
    b.rod(v(.115*s,.414,.164),v(.107*s,.467,.127),.018,ice)
    b.rod(v(.107*s,.467,.127),v(.111*s,.49,-.055),.025,amber)
    b.rod(v(.119*s,.499,-.073),v(.116*s,.434,-.115),.017,ice)
    b.rod(v(.145*s,.182,.082),v(.17*s,.181,-.073),.015,ink)
  }
  return b.build()
}

function visor(){
  const b=new Tailor()
  b.oval(0,.019,-.008,.054,.098,.059,0x854131)
  b.stitch([[.012,.027,.033,.053],[.03,.047,.059,.039],[.073,.074,.078,.021],
    [.126,.081,.089,.007],[.17,.077,.082],[.213,.05,.053],[.225,.004,.004]],skin,0,24)
  b.oval(0,.085,.099,.014,.021,.017,skin)
  b.rod(v(-.014,.062,.101),v(.014,.062,.101),.0026,0x773327)
  b.oval(0,.128,-.045,.086,.084,.072,0x452719)
  b.oval(0,.081,-.074,.065,.046,.043,0x5b2d1a)
  b.oval(0,.067,-.109,.041,.037,.047,0x382320)
  b.oval(0,.026,-.148,.046,.073,.042,0x543223)
  b.stitch([[.137,.093,.116],[.157,.097,.113],[.196,.083,.095],
    [.222,.049,.054],[.229,.002,.002]],ice,0,24)
  b.stitch([[.135,.095,.116],[.144,.096,.117]],navy,0,24)
  b.oval(0,.136,.124,.103,.007,.072,navy,24)
  b.oval(0,.141,.123,.104,.007,.072,ice,24)
  b.oval(0,.229,0,.009,.006,.009,navy)
  for(const s of [-1,1]){
    b.oval(s*.082,.095,.004,.011,.022,.012,skin)
    b.rod(v(s*.077,.112,.077),v(s*.083,.114,-.016),.005,ink)
    b.oval(s*.037,.111,.092,.042,.022,.012,ink)
    b.oval(s*.036,.111,.095,.038,.018,.011,0x157a9b)
    b.rod(v(s*.014,.116,.106),v(s*.044,.117,.106),.002,0x89ddf6)
  }
  b.rod(v(-.018,.115,.103),v(.018,.115,.103),.004,ink)
  return b.build()
}

function trousers(){
  const b=new Tailor()
  b.oval(.681,.777,-1.756,.141,.106,.162,navy)
  for(const s of [-1,1]){
    const hip=v(.681+.048*s,.78,-1.756+.105*s)
    const knee=v(.286+.078*s,.74+.045*s,-1.553+.147*s)
    const ankle=v(.195+.08*s,.315,-1.526+.149*s)
    b.rod(hip,knee,.097,navy,.074,16)
    b.oval(knee.x,knee.y,knee.z,.083,.077,.081,mid)
    b.rod(knee,ankle,.069,navy,.045,16)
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
    b.stitch([[0,.062,.062],[.081,.078,.078],[.18,.063,.063],[.206,.066,.066],
      [.244,.056,.056],[.296,.061,.061],[.317,.051,.051]],teal)
    b.stitch([[.09,.079,.079],[.119,.077,.077]],ice)
    b.oval(0,.302,0,.058,.059,.058,navy)
  }else{
    b.stitch([[0,.054,.054],[.066,.064,.064],[.191,.047,.047],[.228,.045,.045],
      [.24,.048,.048],[.26,.037,.037]],teal)
    b.stitch([[.225,.047,.047],[.24,.051,.051]],ice)
    b.stitch([[.249,.044,.044],[.278,.038,.038],[.313,.036,.036]],ink)
  }
  return b.build()
}

function glove(){
  const b=new Tailor()
  b.oval(0,.024,0,.057,.035,.042,navy)
  b.oval(0,.045,0,.041,.016,.024,mid)
  for(let j=0;j<4;j++){
    const x=.023*j-.034
    b.rod(v(x,.031,.026),v(x,-.009,.034),.011,ink)
    b.rod(v(x,-.009,.034),v(x,-.026,.012),.011,skin,.009)
  }
  b.rod(v(-.034,.019,-.023),v(-.017,-.018,-.029),.014,ink)
  return b.build()
}

const suit=wgslFn(`fn sailingSuit(p:vec3f,eye:vec3f,n:vec3f,c:vec3f)->vec3f {
  let l=normalize(vec3f(-.45,.65,-.6));
  let view=normalize(eye-p);
  let face=n*select(-1.,1.,dot(n,view)>0.);
  let light=vec3f(.33,.4,.49)+face.y*vec3f(.12,.2,.19)+vec3f(1.25,1.11,.87)*saturate(dot(l,face));
  let rim=pow(1.-saturate(dot(face,view)),4.);
  return c*light+vec3f(.068,.096,.11)*rim;
}`)
const contact=wgslFn(`fn seatContact(st:vec2f)->f32{
  let d=2.*(st-.5);
  return .68*exp(-1.9*dot(d,d))*(1.-smoothstep(.84,1.,abs(d.y)));
}`)

/** Visual-only skipper. The design displacement already includes crew. */
export function createSloopCrew(boat:Group){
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
  const jacket=part('Buoyancy vest',skipper())
  jacket.position.set(.681,.766,-1.756)
  const head=part('Visor',visor(),jacket)
  head.position.set(0,.505,.024)
  const upper=sleeve(true),lower=sleeve(false),hand=glove()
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
    const haul=.047*Math.sin(2.11*time)
    jacket.rotation.set(.14+.55*duck+.024*Math.sin(1.9*time),-1.04+.046*Math.sin(.72*time),-.59*brace,'ZXY')
    head.rotation.set(-.06-.19*duck+.067*Math.sin(1.33*time),.83+.23*Math.sin(.86*time),-.29*brace)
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
