import {garment} from './boat-fittings'
import {Float32BufferAttribute,Vector3 as V} from 'three/webgpu'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {Batch,type Tint} from './assets-geometry'

const {PI,cos,sin,abs,max}=Math
const tau=PI*2
const ink=0x111d2c,carbon=0x243344,nylon=0x233e55,bone=0xf3e7b6,teal=0x21c5c5
const melon=0xf87719,oxide=0xb93313,orange=0xffb11c,red=0xe4411c
const point=(x:number,y:number,z:number)=>new V(x,y,z)

// Static groups are welded separately so a sharp material edge stays
// sharp and a continuous fabric or wood panel picks up smooth highlights.
class Loft extends Batch{
  finish=0
  kinds:number[]=[]
  override vertex(p:V,c:Tint){
    super.vertex(p,c)
    this.kinds.push(this.finish)
  }
  build(){
    const raw=this.geometry(false)
    raw.setAttribute('coating',new Float32BufferAttribute(this.kinds,1))
    const g=mergeVertices(raw,.000015)
    raw.dispose();g.computeVertexNormals()
    return g
  }
  tube(points:V[],r:number,c:Tint,segments=6){
    for(let i=1;i<points.length;i++)this.rod(points[i-1],points[i],r,c,r,segments)
  }
  // Rows of [height, lateral radius, fore-aft radius, forward offset].
  lathe(rows:number[][],c:Tint,segments=24,x=0){
    const at=([y,w,r,z=0]:number[],a:number)=>point(x+w*cos(a),y,z+r*sin(a))
    for(let i=1;i<rows.length;i++)for(let j=0;j<segments;j++){
      const u=j*tau/segments,v=(j+1)*tau/segments
      this.quad(at(rows[i-1],u),at(rows[i],u),at(rows[i],v),at(rows[i-1],v),c)
    }
  }
  oval(x:number,y:number,z:number,w:number,h:number,d:number,c:Tint,n=16){
    const rows=[]
    for(let j=0;j<=10;j++){
      const a=(j/10-.5)*PI
      rows.push([y+h*sin(a),w*cos(a),d*cos(a),z])
    }
    this.lathe(rows,c,n,x)
  }
  loop(y:number,z:number,xr:number,zr:number,r:number,c:Tint){
    const p=Array.from({length:41},(_,i)=>point(xr*sin(tau*i/40),y,z+zr*cos(tau*i/40)))
    this.tube(p,r,c)
  }
}

export const bowLight=point(0,.412,1.61)
export const grip=.342,bladeCentre=.937

function station(z:number){
  const t=abs(z/2.62)
  const w=.32*max(.002,1-t**1.72)*(.99-.063*z)
  const gunwale=.108+.058*t*t+.168*t**6
  const keel=-.145+.116*t*t+.259*t**7
  const camber=.063*(1-t**3)
  return {w,gunwale,keel,camber}
}
function deck(z:number,u:number,lift=0){
  const {w,gunwale,camber}=station(z)
  return point(w*u,gunwale+camber*(1-u*u)+lift,z)
}
export function kayakHull(){
  const b=new Loft(11000)
  b.finish=1
  const profile=(z:number,s:number)=>{
    const {w,gunwale,keel}=station(z)
    const f=(u:number,t:number)=>point(s*u*w,keel+t*(gunwale-keel),z)
    return [f(0,0),f(.38,.072),f(.76,.271),f(.943,.548),f(.988,.774),f(.992,.807),
      f(1,.878),f(1,1),deck(z,s*.95),deck(z,s*.903),deck(z,s*.85),deck(z,s*.61),deck(z,s*.126),deck(z,0)]
  }
  const finish=[0x246681,0x1c4e67,0x163e55,0xf1d296,teal,bone,ink,oxide,ink,bone,melon,orange,0xffcd55]
  for(const s of [-1,1]){
    for(let i=0;i<88;i++){
      const a=profile((i/44-1)*2.62,s),c=profile(((i+1)/44-1)*2.62,s)
      for(let k=0;k<finish.length;k++){
        b.finish=k===4?3:1
        const tint=i<3||i>=85?ink:finish[k]
        if(s===1)b.quad(a[k],a[k+1],c[k+1],c[k],tint)
        else b.quad(a[k],c[k],c[k+1],a[k+1],tint)
      }
    }
    b.finish=1
    for(const side of [-1,1]){
      const posts=(side===1?[.49,.78,1.09,1.43,1.85,2.18,2.46]:[.62,.93,1.27,1.62,1.98,2.38]).map(z=>deck(z*side,.81*s,.019))
      b.tube(posts,.0048,ink)
      for(const p of posts)b.oval(p.x,p.y-.006,p.z,.017,.011,.025,ink,8)
    }
    for(const z of [-1.78,-1.52,-.76,.51,.77,1.84,2.03]){
      b.tube([deck(z,.81*s,.018),deck(z+.103,0,.038),deck(z+.206,-.81*s,.018)],.0056,carbon)
    }
    b.tube([deck(2.42,.7*s,.015),point(.029*s,.311,2.48),point(.015*s,.357,2.56),deck(2.58,.6*s)],.007,ink)
  }
  // Rear day hatch and waterproof forward bulkhead.
  for(const [z,w,r] of [[-1.19,.165,.206],[1.263,.133,.164]]){
    const y=deck(z,0).y+.013
    b.oval(0,y,z,w,.039,r,ink,32)
    b.loop(y+.018,z,w*.9,r*.9,.009,carbon)
    b.loop(y+.033,z,w*.52,r*.52,.006,carbon)
    b.rod(point(-.04,y+.04,z),point(.04,y+.04,z),.0068,carbon)
  }
  b.finish=0
  b.oval(0,.17,-.073,.244,.044,.48,ink,44)
  b.loop(.187,-.073,.244,.479,.015,carbon)
  b.loop(.202,-.073,.239,.475,.0058,bone)
  b.lathe([[.182,.232,.46,-.073],[.22,.185,.361,-.106],[.259,.144,.182,-.11]],nylon,40)
  for(const s of [-1,1])b.tube([point(.08*s,.248,-.01),point(.111*s,.221,.15),point(.068*s,.207,.318)],.004,ink)
  b.tube([point(-.031,.219,.31),point(0,.219,.375),point(.031,.219,.31)],.01,red)
  // Deck lamp on a low mounting shoe with a wire cage.
  const z=bowLight.z
  b.finish=1
  for(const [a,c,r,tint] of [[.172,.204,.085,ink],[.20,.33,.023,carbon],[.316,.351,.063,ink],
      [.342,.358,.065,orange],[.465,.485,.069,ink],[.485,.498,.039,carbon]]){
    b.rod(point(0,a,z),point(0,c,z),r,tint,r,18)
  }
  for(let j=0;j<6;j++){
    const p=point(.056*sin(tau*j/6),.358,z+.056*cos(tau*j/6))
    b.rod(p,p.clone().setY(.47),.0036,carbon)
  }
  b.finish=2
  b.rod(point(0,.358,z),point(0,.466,z),.052,bone,.052,24)
  return b.build()
}

export function kayakPaddle(){
  const b=new Loft()
  b.finish=1
  b.rod(point(-.825,0,0),point(.825,0,0),.0163,carbon,.0163,14)
  for(const s of [-1,1]){
    for(const [x,w,r,tint] of [[.23,.22,.017,ink],[.524,.067,.018,teal],
      [.601,.014,.041,ink],[.62,.02,.021,carbon],[.756,.044,.023,orange]]){
      b.rod(point(s*x,0,0),point(s*(x+w),0,0),r,tint,r,14)
    }
    const rows=[[.744,.018,.016],[.799,.035,.018],[.87,.067,.021],
      [.948,.082,.022],[1.042,.095,.018],[1.112,.092,.012],[1.137,.071,.009],[1.145,.014,.006]]
    const at=([x,w,h]:number[],a:number)=>{
      const y=w*sin(a)
      return point(x*s,y+.026*s*(x-.744),h*cos(a)+3*y*y-.17*(x-.81)**2)
    }
    for(let i=1;i<rows.length;i++)for(let j=0;j<16;j++){
      const a=j*tau/16,c=(j+1)*tau/16
      const edge=j===3||j===4||j===11||j===12
      b.finish=i===5?3:1
      b.quad(at(rows[i-1],a),at(rows[i],a),at(rows[i],c),at(rows[i-1],c),
        edge?ink:i===5?bone:i>=6?melon:i===1?ink:0x148da3)
    }
    b.finish=0
    b.oval(grip*s,0,0,.059,.039,.045,ink)
    for(let k=0;k<4;k++)b.oval((grip+(k-1.5)*.021)*s,.015,.025,.013,.027,.021,nylon,10)
    b.oval((grip-.043)*s,-.019,.015,.029,.024,.018,carbon)
  }
  return b.build()
}

// The torso pivot is seated just below the cockpit rim.
export function kayakJacket(){
  const b=new Loft(5500)
  b.lathe([[.018,.143,.123],[.137,.154,.131],[.282,.169,.138],[.425,.21,.124],[.49,.15,.103],[.533,.054,.057]],nylon)
  b.lathe([[.16,.161,.145],[.212,.187,.16],[.38,.196,.155],[.451,.178,.133],[.49,.144,.118],[.505,.094,.077]],oxide)
  b.lathe([[.165,.17,.152],[.194,.181,.161]],ink)
  b.lathe([[.251,.195,.171],[.277,.196,.171]],ink)
  b.lathe([[.447,.101,.106],[.527,.087,.093],[.546,.076,.083]],carbon)
  b.lathe([[.502,.093,.096],[.512,.091,.095]],melon)
  for(const s of [-1,1]){
    b.oval(.179*s,.422,0,.079,.079,.085,nylon)
    b.oval(.084*s,.353,.114,.083,.151,.057,red)
    b.oval(.086*s,.306,.14,.081,.076,.038,melon)
    b.tube([point(.026*s,.348,.171),point(.106*s,.357,.176),point(.147*s,.364,.152)],.0068,ink)
    b.tube([point(.144*s,.34,-.112),point(.139*s,.473,-.083),point(.121*s,.503,-.027),
      point(.12*s,.5,.041),point(.134*s,.457,.113),point(.142*s,.383,.129)],.022,ink,9)
    b.finish=3
    b.rod(point(.139*s,.437,.134),point(.14*s,.39,.149),.016,bone)
    b.rod(point(.116*s,.407,-.124),point(.093*s,.45,-.129),.014,bone)
    b.finish=0
    for(let k=0;k<3;k++)b.rod(point(.155*s,.221+.05*k,-.105),point(.189*s,.236+.05*k,-.042),.008,ink)
  }
  b.rod(point(0,.19,.163),point(0,.448,.162),.008,carbon)
  b.lathe([[.219,.072,.027,-.145],[.237,.113,.044,-.143],[.351,.121,.046,-.139],
    [.406,.091,.039,-.135],[.42,.06,.03,-.131]],oxide)
  for(const s of [-1,1])b.rod(point(.087*s,.231,-.174),point(.067*s,.404,-.169),.008,ink)
  b.rod(point(-.11,.31,-.186),point(.11,.31,-.186),.009,ink)
  b.finish=3
  b.rod(point(-.047,.389,-.184),point(.047,.389,-.184),.008,bone)
  return b.build()
}

export function kayakHead(){
  const b=new Loft(4300)
  const skin=0xcb8453,cap=0xe25018
  b.oval(0,.007,0,.054,.111,.053,0x8c4835)
  b.lathe([[.004,.027,.032,.057],[.021,.051,.055,.043],[.061,.077,.074,.023],
    [.106,.084,.088,.008],[.146,.083,.085,.006],[.199,.066,.057],[.221,.004,.004]],skin,30)
  b.oval(0,.084,.098,.014,.024,.017,skin)
  b.oval(0,.047,.098,.019,.0036,.002,0x602b27)
  b.oval(0,.139,-.033,.09,.1,.082,0x221828)
  b.oval(0,.103,-.065,.073,.085,.051,0x2c2025)
  for(const s of [-1,1]){
    b.oval(.082*s,.082,0,.012,.027,.015,skin)
    b.oval(.052*s,.075,.078,.017,.007,.005,0xba6345)
    b.rod(point(.056*s,.122,.089),point(.084*s,.091,-.016),.005,carbon)
    b.oval(.035*s,.109,.091,.038,.026,.012,ink,24)
    b.finish=1
    b.oval(.035*s,.109,.097,.033,.021,.009,0x235271,24)
    b.finish=0
  }
  b.rod(point(-.023,.113,.102),point(.023,.113,.102),.004,ink)
  // Ribbed watch cap, with a folded cuff.
  b.lathe([[.137,.093,.111],[.187,.094,.108],[.234,.074,.086,-.018],
    [.253,.046,.054,-.029],[.264,.002,.002,-.023]],cap)
  b.lathe([[.135,.095,.113],[.142,.098,.117],[.177,.096,.116],[.183,.094,.111]],melon,32)
  for(let i=0;i<40;i++){
    const x=sin(i*tau/40),z=cos(i*tau/40)
    b.rod(point(.097*x,.139,.116*z),point(.095*x,.178,.116*z),.0016,orange,.0018,4)
  }
  b.oval(0,.156,.116,.023,.019,.004,ink)
  b.oval(0,.156,.121,.014,.009,.002,bone)
  return b.build()
}

export function kayakSleeve(upper:boolean){
  const b=new Loft()
  if(upper){
    garment(b,point(0,0,0),point(0,.318,0),.073,.057,.78,nylon)
    b.lathe([[.133,.075,.077],[.161,.073,.074]],teal,18)
    b.oval(0,.316,0,.062,.062,.062,carbon)
  }else{
    garment(b,point(0,0,0),point(0,.271,0),.062,.042,.24,nylon)
    b.lathe([[.187,.054,.054],[.203,.052,.055]],melon,18)
    b.lathe([[.254,.047,.045],[.305,.04,.041],[.351,.031,.032]],ink)
    b.finish=3
    b.lathe([[.264,.048,.047],[.278,.046,.046]],bone)
  }
  return b.build()
}
