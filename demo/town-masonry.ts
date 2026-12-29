import { Float32BufferAttribute, Vector3 } from 'three/webgpu'
import { Batch, type Tint } from './assets-geometry'

export const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
export const lime=0xead7b9,stone=0xb39b81,ledge=0xd6bd97,iron=0x363735,
  wood=0x664232,shadow=0x292321,roof=0xb85331,night=0x24323b
export const plaster=[0xd47d54,0xf2d4aa,0xd9ad72,0xc46850,0xead0ab,0xd1ab8b]
export const timber=[0x296059,0x496552,0x36616a,0x415369,0x88503a]

export class TownBatch extends Batch{
  market=false
  private ids:number[]=[]
  private panes:number[]=[]
  pane?:{center:Vector3;width:number;height:number}
  private seed=317
  kind=0
  random(){
    this.seed=(Math.imul(1664525,this.seed)+1013904223)>>>0
    return this.seed/4294967296
  }
  pick(colors:number[]){return colors[Math.floor(this.random()*colors.length)]}
  override vertex(p:Vector3,tint:Tint){
    super.vertex(p,tint)
    this.ids.push(this.kind)
    if(this.market){
      const a=this.pane
      if(a)this.panes.push((p.x+p.z-a.center.x-a.center.z)/a.width,(p.y-a.center.y)/a.height,a.width,a.height)
      else this.panes.push(0,0,0,0)
    }
  }
  build(){
    const g=this.geometry(false)
    g.setAttribute('finish',new Float32BufferAttribute(this.ids,1))
    if(this.market)g.setAttribute('pane',new Float32BufferAttribute(this.panes,4))
    return g
  }
  box(p:Vector3,w:number,h:number,d:number,c:Tint,kind=0){
    this.kind=kind
    const at=(i:number,j:number,k:number)=>v(p.x+i*w/2,p.y+j*h/2,p.z+k*d/2)
    for(const s of [-1,1]){
      this.quad(at(s,-1,-1),at(s,1,-1),at(s,1,1),at(s,-1,1),c)
      this.quad(at(-1,s,-1),at(-1,s,1),at(1,s,1),at(1,s,-1),c)
      this.quad(at(-1,-1,s),at(1,-1,s),at(1,1,s),at(-1,1,s),c)
    }
    this.kind=0
  }
  wire(a:Vector3,b:Vector3,r=.023,c=iron){
    this.rod(a,b,r,c,r,4)
  }
  lamp(p:Vector3){
    const at=(h:number)=>v(p.x,p.y+h,p.z)
    this.rod(at(-.24),at(-.17),.063,iron,.161,6)
    this.kind=7
    this.rod(at(-.17),at(.105),.141,0xffbe67,.164,6)
    this.kind=0
    this.rod(at(.105),at(.232),.243,iron,.041,6)
    for(let i=0;i<6;i++){
      const x=p.x+.15*Math.cos(i*Math.PI/3),z=p.z+.15*Math.sin(i*Math.PI/3)
      this.wire(v(x,p.y-.19,z),v(x,p.y+.128,z),.011)
    }
  }
}

// Local facade coordinates: u runs along the facade, y above threshold,
// d protrudes toward the street. End walls use the same ornament kit.
export class Wall{
  constructor(readonly b:TownBatch,readonly anchor:Vector3,readonly nx:number,readonly nz:number){}
  at(u:number,y:number,d:number){
    const {x,y:base,z}=this.anchor
    return v(x+this.nz*u+this.nx*d,base+y,z-this.nx*u+this.nz*d)
  }
  box(u:number,y:number,d:number,w:number,h:number,depth:number,c:Tint,kind=0){
    this.b.box(this.at(u,y,d),this.nx?depth:w,h,this.nx?w:depth,c,kind)
  }
  panel(u:number,y:number,d:number,w:number,h:number,c:Tint,kind=0){
    const p=(i:number,j:number)=>this.at(u+w*i/2,y+h*j/2,d)
    if(this.b.market&&kind===6)this.b.pane={center:this.at(u,y,d),width:w,height:h}
    this.b.kind=kind
    this.b.quad(p(-1,-1),p(1,-1),p(1,1),p(-1,1),c)
    this.b.kind=0
    this.b.pane=undefined
  }
  // An elliptical ring of voussoirs with a slightly proud keystone.
  arch(u:number,y:number,d:number,r:number,rise:number,thick:number,n:number,recess:boolean){
    const b=this.b,base=this.at(u,y,d-.045)
    for(let i=0;i<n;i++){
      const alcove=(t:number,k:number,off:number)=>{
        const a=t*Math.PI/n
        return this.at(u+Math.cos(a)*(r+thick*k),y+Math.sin(a)*(rise+thick*k),d+off)
      }
      if(recess)b.tri(base,alcove(i,0,-.045),alcove(i+1,0,-.045),shadow)
      const key=i*2===n-1
      const color=key?lime:b.pick([ledge,stone,0xdac5a5,0xcab295])
      const off=key?.055:0
      const a=alcove(i,0,off),c=alcove(i+1,0,off)
      b.quad(a,c,alcove(i+1,key?1.31:1,off),alcove(i,key?1.31:1,off),color)
      b.quad(a,c,alcove(i+1,0,-.085),alcove(i,0,-.085),stone)
    }
  }
}

// An overturned handcart lies across the central rise. Leave the long
// handles below the loaded axle so the silhouette breaks the first bore.
export function handcart(b:TownBatch,x:number,z:number){
  const at=(u:number,y:number,w:number)=>v(x+u,y-.04*(z+w),z+w)
  const oak=0x975934,paint=0x29544c
  for(let i=0;i<7;i++){
    const w=(i-3)*.146
    b.box(at(0,.282,w),2.11,.074,.14,b.pick([oak,0xb77b48,0x875d42]),5)
  }
  for(const s of [-1,1]){
    for(const y of [.078,.194]){
      b.box(at(0,y,s*.495),2.16,.11,.053,paint,5)
      b.box(at(1.04*s,y,0),.057,.11,.982,oak,5)
    }
    for(const u of [-.94,-.33,.33,.94]){
      b.box(at(u,.158,.531*s),.058,.312,.024,iron)
      for(const y of [.094,.249])b.rod(at(u,y,.54*s),at(u,y,.559*s),.014,ledge,.009,6)
    }
    b.box(at(-.47,.35,s*.325),3.45,.084,.078,oak,5)
    const wheel=(angle:number,r:number)=>at(.37+r*Math.cos(angle),.417+r*Math.sin(angle),s*.634)
    for(let j=0;j<28;j++){
      const a=j*Math.PI/14,d=(j+1)*Math.PI/14
      b.rod(wheel(a,.363),wheel(d,.363),.036,oak,.036,6)
      b.rod(wheel(a,.395),wheel(d,.395),.017,iron,.017,6)
      if(j%2===0)b.rod(wheel(a,.068),wheel(a,.352),.021,oak,.014,5)
    }
    b.rod(at(.37,.417,.571*s),at(.37,.417,.699*s),.088,oak,.072,12)
  }
  b.rod(at(.37,.417,-.727),at(.37,.417,.727),.041,iron,.041,10)
}
