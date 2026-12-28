import { Float32BufferAttribute, Vector3 } from 'three/webgpu'
import { Batch, type Tint } from './assets-geometry'

export const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
export const lime=0xead7b9,stone=0xb39b81,ledge=0xd6bd97,iron=0x363735,
  wood=0x664232,shadow=0x292321,roof=0xb85331,night=0x24323b
export const plaster=[0xd47d54,0xf2d4aa,0xd9ad72,0xc46850,0xead0ab,0xd1ab8b]
export const timber=[0x296059,0x496552,0x36616a,0x415369,0x88503a]

export class TownBatch extends Batch{
  private ids:number[]=[]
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
  }
  build(){
    const g=this.geometry(false)
    g.setAttribute('finish',new Float32BufferAttribute(this.ids,1))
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
    this.b.kind=kind
    this.b.quad(p(-1,-1),p(1,-1),p(1,1),p(-1,1),c)
    this.b.kind=0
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
