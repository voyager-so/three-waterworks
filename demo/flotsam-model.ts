import { Float32BufferAttribute, IcosahedronGeometry, Vector3 as V } from 'three/webgpu'
import { plinths } from './town-layout'
import { Batch, type Tint } from './assets-geometry'

interface Item {
  kind:'box'|'fruit'|'spar'|'chair'|'cloth'
  x:number;z:number;yaw:number;draft:number;radius:number
  halfX:number;halfZ:number
}

/** Every object starts on unobstructed cobbles. Keep the middle lane
 * open and reserve turning clearance even for the long timber pieces. */
export function cargoManifest(market=true){
  const items:Item[]=[]
  for(const [x,z,yaw] of [[-4.09,-14.8,.39],[-4.29,-13.59,.07],[3.91,-10.41,.72],
    [4.32,-4.74,.13],[-4.13,-2.55,-.58],[4.22,4.87,-.42],[-4.36,8.13,.43],[5.37,12.82,-.66]]){
    items.push({kind:'box',x,z,yaw,draft:.166,radius:.484,halfX:.382,halfZ:.27})
  }
  for(const [x,z,yaw] of [[4.12,-15.8,1.22],[-3.33,-8.16,-1.18],[3.49,-2.12,.95],
    [-4.08,2.43,-1.36],[4.19,7.19,.33],[-4.26,12.29,.54]]){
    items.push({kind:'spar',x,z,yaw,draft:.068,radius:.756,halfX:.74,halfZ:.086})
  }
  let seed=2416
  const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  for(const at of [1,2,4,5,6]){
    let count=0
    for(let i=0;i<120&&count<8;i++){
      const a=rand()*Math.PI*2,r=.592+rand()*1.22
      const x=items[at].x+Math.cos(a)*r,z=items[at].z+Math.sin(a)*r
      if(Math.abs(x)<2.47||Math.abs(x)>5.13||items.some(o=>Math.hypot(x-o.x,z-o.z)<o.radius+.099))continue
      items.push({kind:'fruit',x,z,yaw:a,draft:.071,radius:.082,halfX:.074,halfZ:.074})
      count++
    }
  }
  // Leave space for the chair to rotate as the front lifts it.
  if(market)for(let j=0;j<12;j++){
    const kind=j%3===0?'cloth':'chair'
    const radius=kind==='cloth'?.82:.59
    for(let k=0;k<180;k++){
      const x=(j%2?1:-1)*(3.18+rand()*1.22),z=-15.8+rand()*26
      if(items.some(o=>Math.hypot(x-o.x,z-o.z)<o.radius+radius+.04))continue
      if(plinths.some(o=>Math.hypot(Math.max(0,Math.abs(x-o.x)-o.w/2),
        Math.max(0,Math.abs(z-o.z)-o.d/2))<radius+.04))continue
      items.push({x,z,kind,radius,yaw:rand()*6.28,halfX:radius*.71,halfZ:.32,
        draft:kind==='chair'?.19:.044})
      break
    }
  }
  return items
}

const v=(x:number,y:number,z:number)=>new V(x,y,z)
const cedar=[0x925736,0xd49350,0xa26642,0xebae67,0xb97747]
const paint=[0x2c6974,0xbf3e25,0x387354]
const citrus=[0xff9324,0xfc6505,0xffae16,0xf57d0a]
const metal=0x403a31

class Cargo extends Batch{
  id=0
  kind=0
  values:number[]=[]
  override vertex(p:V,c:Tint){
    super.vertex(p,c)
    this.values.push(this.id,this.kind)
  }
  build(){
    const g=this.geometry(false)
    g.setAttribute('cargo',new Float32BufferAttribute(this.values,2))
    return g
  }
  board(x:number,y:number,z:number,w:number,h:number,d:number,tint:number,kind=1){
    this.kind=kind
    const p=(i:number,j:number,k:number)=>v(x+i*w*.5,y+j*h*.5,z+k*d*.5)
    for(const s of [-1,1]){
      this.quad(p(s,-1,-1),p(s,1,-1),p(s,1,1),p(s,-1,1),tint)
      this.quad(p(-1,s,-1),p(-1,s,1),p(1,s,1),p(1,s,-1),tint)
      this.quad(p(-1,-1,s),p(1,-1,s),p(1,1,s),p(-1,1,s),tint)
    }
  }
}

export function marketGoods(items:readonly Item[]){
  const b=new Cargo(14500),decal=new Cargo(4*items.length)
  const sphere=new IcosahedronGeometry(1,1)
  const points=sphere.getAttribute('position')
  const fruit=(x:number,y:number,z:number,k:number)=>{
    b.kind=3
    const p=v(0,0,0)
    for(let i=0;i<points.count;i++){
      p.fromBufferAttribute(points,i)
      p.set(x+.072*p.x,y+.069*p.y,z+.072*p.z)
      b.vertex(p,citrus[k%4])
    }
    b.kind=4
    const stem=v(x,y+.067,z)
    const end=v(x+.047,y+.081,z+.018)
    b.tri(stem,end,v(x+.011,y+.082,z+.024),0x3a6826)
    b.tri(stem,end,v(x+.021,y+.091,z-.006),0x5d8828)
  }
  for(let j=0;j<items.length;j++){
    const item=items[j],tag=paint[j%3]
    b.id=decal.id=j
    // Shadow quad extends beyond the half extents to hold the penumbra.
    decal.kind=item.kind==='fruit'?1:0
    const dx=item.halfX+.15,dz=item.halfZ+.15
    decal.quad(v(-dx,0,-dz),v(dx,0,-dz),v(dx,0,dz),v(-dx,0,dz),0)
    if(item.kind==='fruit'){
      fruit(0,.069,0,j)
    }else if(item.kind==='chair'){
      // Overturned, with a slatted seat and the back against the ground.
      for(const s of [-1,1]){
        b.board(0,.025,s*.24,.94,.05,.049,tag)
        b.board(-.24,.452,s*.24,.462,.046,.048,tag)
        b.board(-.011,.24,s*.24,.053,.48,.046,tag,2)
        b.board(-.347,.227,s*.24,.034,.41,.036,cedar[0],2)
      }
      for(let k=0;k<5;k++)b.board(.019,.078+.084*k,0,.026,.073,.486,cedar[(j+k)%5],2)
      for(let k=0;k<3;k++)b.board(.213+.093*k,.061,0,.075,.032,.515,tag,2)
    }else if(item.kind==='cloth'){
      b.board(0,.032,-.27,1.41,.064,.064,cedar[0])
      b.kind=5
      const fold=(x:number,z:number)=>{
        const u=x/15,v0=z/9
        return v((u-.5)*1.38,.068+.045*Math.sin(27*u+v0*4)+.016*Math.cos(24*v0),
          -.27+v0*(.54+.095*Math.cos(17*u)))
      }
      for(let x=0;x<15;x++)for(let z=0;z<9;z++){
        if((x===4||x===11)&&z>=7)continue
        b.quad(fold(x,z),fold(x+1,z),fold(x+1,z+1),fold(x,z+1),x%2?0x942d18:0xefe3c9)
      }
    }else if(item.kind==='spar'){
      b.board(0,.064,0,1.48,.124,.172,cedar[j%5])
      for(const s of [-1,1]){
        b.board(s*.62,.064,0,.073,.127,.176,tag)
        b.board(s*.569,.064,0,.017,.128,.177,0xe0dabf)
        b.board(s*.44,.127,0,.022,.011,.023,metal)
      }
    }else{
      // Open slat construction. Paired handholds, nails, painted corners
      // and a diamond label distinguish intact crates from loose timber.
      b.board(0,.025,0,.756,.05,.49,0x613923)
      for(const s of [-1,1]){
        for(const k of [-1,1]){
          b.board(.331*s,.207,.204*k,.065,.414,.062,cedar[1],2)
          for(const y of [.085,.35])b.board(.332*s,y,.269*k,.016,.016,.006,metal)
        }
        for(let i=0;i<3;i++){
          const tint=cedar[(i+j)%5]
          b.board(0,.08+.133*i,.251*s,.764,.108,.036,i===2?tag:tint)
          if(i<2)b.board(.363*s,.08+.133*i,0,.035,.108,.464,tint,2)
        }
        for(const k of [-1,1])b.board(.363*s,.338,.158*k,.035,.106,.148,tag,2)
        b.board(.363*s,.403,0,.035,.047,.461,tag,2)
        const z=.27*s
        b.kind=4
        b.quad(v(-.107,.212,z),v(0,.296,z),v(.107,.212,z),v(0,.128,z),0xffe6ad)
        b.quad(v(-.068,.212,z*1.004),v(0,.26,z*1.004),v(.068,.212,z*1.004),v(0,.164,z*1.004),tag)
      }
      if(j%3!==1){
        b.board(0,.279,0,.628,.088,.362,0x663710)
        for(let i=0;i<4;i++)for(let k=0;k<3;k++){
          fruit((i-1.5)*.15,.385+.018*Math.sin(21*i+7*k+j),(k-1)*.146,i+2*k+j)
        }
      }
    }
  }
  sphere.dispose()
  return {cargo:b.build(),shadow:decal.build()}
}
