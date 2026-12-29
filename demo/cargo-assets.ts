import { BoxGeometry, Color, BufferGeometry, Float32BufferAttribute,
  Vector3 as V } from 'three/webgpu'
import { Batch } from './assets-geometry'
import { wheelhouseCrew } from './sloop-crew'
import { hullProfile } from './hull-profile'
import type { HullContactShape } from '../src'

export interface CargoAsset {
  geometry?:BufferGeometry
  model?:{kind:'crate'|'barrel'|'ring';scale:number}
  proxy:BufferGeometry
  shape:HullContactShape
  half:V
  density:number
}

const wood=[0x806346,0x96714a,0x9c7951,0x736245,0xa17e55,0x87623c]
const steel=0x4f5656
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const unit=new BoxGeometry()
class Yard extends Batch{
  private finish:number[]=[]
  private mark(start:number,f:number){
    for(let i=start;i<this.vertexCount;i++)this.finish[i]=f
  }
  panel(a:V,b:V,c:V,d:V,tint:number,f:number){
    const start=this.vertexCount
    this.quad(a,b,c,d,tint)
    this.mark(start,f)
  }
  box(x:number,y:number,z:number,w:number,h:number,l:number,tint:number,f=0){
    const pos=unit.attributes.position,index=unit.index!
    const start=this.vertexCount
    const p=new V(),size=v(w,h,l),center=v(x,y,z)
    for(let i=0;i<index.count;i++){
      p.fromBufferAttribute(pos,index.getX(i)).multiply(size).add(center)
      this.vertex(p,tint)
    }
    this.mark(start,f)
  }
  strand(a:V,b:V,r:number){
    const start=this.vertexCount
    this.rod(a,b,r,0x68533a,r,7)
    this.mark(start,5)
  }
  skipper(){
    const start=this.vertexCount,source=new Batch()
    wheelhouseCrew(source)
    const geometry=source.geometry(false)
    const {position,color}=geometry.attributes
    const p=new V(),c=new Color()
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i)
      p.set(p.x,p.y-.94,p.z-1.43)
      this.vertex(p,c.fromBufferAttribute(color,i).multiplyScalar(1.97))
    }
    geometry.dispose()
    this.mark(start,4)
  }
  torus(radius:number,tube:number,y:number,band:number,base:number,phase=0){
    const n=64,m=12
    const at=(i:number,j:number)=>{
      const a=2*Math.PI*i/n,b=2*Math.PI*j/m
      const r=radius+tube*Math.cos(b)
      return v(r*Math.cos(a),y+tube*Math.sin(b),r*Math.sin(a))
    }
    for(let i=0;i<n;i++)for(let j=0;j<m;j++){
      const strip=(i+phase)%16
      this.panel(at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1),strip<3?band:base,strip<3?3:4)
    }
  }
  finishGeometry(){
    const geometry=this.geometry()
    geometry.setAttribute('cargoFinish',new Float32BufferAttribute(this.finish,1))
    return geometry
  }
}

function closedProxy(n:number,rows:readonly (readonly [number,number])[],close:boolean){
  const geometry=new BufferGeometry(),positions:number[]=[],indices:number[]=[]
  for(const [r,y] of rows)for(let i=0;i<n;i++){
    const a=i*Math.PI*2/n
    positions.push(r*Math.cos(a),y,r*Math.sin(a))
  }
  for(let j=0;j<rows.length-(close?0:1);j++)for(let i=0;i<n;i++){
    const next=(i+1)%n,k=(j+1)%rows.length
    indices.push(j*n+i,k*n+i,k*n+next,j*n+i,k*n+next,j*n+next)
  }
  if(!close){
    const base=rows.length*n,top=base-n
    positions.push(0,rows[0][1],0,0,rows.at(-1)![1],0)
    for(let i=0;i<n;i++){
      const j=(i+1)%n
      indices.push(base,i,j,base+1,top+j,top+i)
    }
  }
  geometry.setAttribute('position',new Float32BufferAttribute(positions,3))
  geometry.setIndex(indices)
  return geometry
}

function ringProxy(r:number,tube:number){
  return closedProxy(20,Array.from({length:8},(_,i)=>{
    const angle=i*Math.PI/4
    return [r+tube*Math.cos(angle),tube*Math.sin(angle)] as const
  }),true)
}

// The proxies follow the closed wooden shell and the foam core. The grab
// line, latch, handles and bung add almost no displaced water.
export function crate(scale:number,variant:number):CargoAsset{
  const x=.35*scale,y=.17*scale,z=.195*scale
  return {model:{kind:'crate',scale},proxy:new BoxGeometry(2*x,2*y,2*z),shape:{kind:'box',halfSize:[x,y,z]},
    half:v(x,y,z),density:500+variant%5*65}
}

// A tied net follows the wooden shell. Weave each crossing over and
// under its neighbour, retaining the bare crate as the hydrostatic proxy.
export function lashedCrate(scale:number){
  const asset=crate(scale,3),yard=new Yard()
  const {x,y,z}=asset.half
  const r=.0074*scale
  const knot=(i:number,j:number,side:number)=>{
    const u=i/4,w=j/2
    const slack=.0025*scale
    return v(u*(x+.56*r)+slack*Math.sin(j+2*i),y+r*(.86+.76*side*Math.cos(Math.PI*(i+j))),
      w*(z+.56*r)+slack*Math.cos(3*i-j))
  }
  for(let i=-4;i<=4;i++)for(let j=-2;j<=2;j++){
    if(i<4)yard.strand(knot(i,j,1),knot(i+1,j,1),r)
    if(j<2)yard.strand(knot(i,j,-1),knot(i,j+1,-1),r)
    if(Math.abs(i)===4||Math.abs(j)===2){
      const a=knot(i,j,1)
      yard.strand(a,a.clone().setY(-y),r)
    }
  }
  for(const s of [-1,1]){
    for(const h of [-.42,.34]){
      const a=v(-x,h*y,s*(z+r)),b=v(x,h*y,s*(z+r))
      yard.strand(a,b,r)
      yard.strand(v(s*(x+r),h*y,-z),v(s*(x+r),h*y,z),r)
    }
    yard.strand(knot(4,s*2,1),knot(-4,s*2,1),r*1.38)
  }
  asset.geometry=yard.finishGeometry()
  return asset
}

export function barrel(scale:number,variant:number):CargoAsset{
  const radius=.3715*scale,y=.45*scale
  const r=(f:number)=>radius*(1-.18*f*f)
  return {model:{kind:'barrel',scale},proxy:closedProxy(16,[-1,-.55,0,.55,1].map(f=>[r(f),y*f] as const),false),
    shape:{kind:'hull',halfBeam:radius,y:[-y,y],z:[-radius,radius],
      breadth:(height,z)=>Math.sqrt(Math.max(0,r(height/y)**2-z*z))},
    half:v(radius,y,radius),density:495+(variant%7)*43}
}

export function ring(scale:number,variant:number):CargoAsset{
  const radius=.304*scale,tube=.076*scale
  return {model:{kind:'ring',scale},proxy:ringProxy(radius,tube),shape:{kind:'ring',radius,tube},
    half:v(radius+tube,tube,radius+tube),density:260+variant%3*17}
}

export function plank(w:number,h:number,l:number,variant:number):CargoAsset{
  const yard=new Yard()
  yard.box(0,0,0,w,h,l,wood[variant%wood.length],1)
  for(const s of [-1,1]){
    yard.box(0,h*.502,s*l*.421,w,.009,.039,0x544637,3)
    yard.box(w*.29,h*.52,s*l*.421,.019,.009,.016,steel,3)
  }
  return {geometry:yard.finishGeometry(),proxy:new BoxGeometry(w,h,l),shape:{kind:'box',halfSize:[w/2,h/2,l/2]},
    half:v(w/2,h/2,l/2),density:390+variant*29}
}

export function rope():CargoAsset{
  const yard=new Yard()
  for(let i=0;i<4;i++)yard.torus(.14+.086*i,.047,.012*Math.sin(i*5),0x77624c,0xa8976a,i*3)
  const radius=.285,tube=.081
  return {geometry:yard.finishGeometry(),proxy:ringProxy(radius,tube),
    shape:{kind:'ring',radius,tube},half:v(.41,.06,.41),density:690}
}

export function container():CargoAsset{
  const yard=new Yard(),w=2.05,h=1.97,l=4.88,x=w/2,y=h/2,z=l/2
  const paint=[0x853424,0x9a4432,0x803f2b],edge=0x423c34
  // Form each corrugation in one continuous sheet so a crushed flute
  // also pushes the valley underneath it into the box.
  function sheet(side:number,top:boolean,count:number){
    const span=top?w:l,steps=top?36:21
    const point=(j:number,k:number)=>{
      const u=(Math.floor(j/4)+[0,.18,.78,.96][j%4])/count-.5
      const v0=k/steps-.5
      const z0=top?v0*l:u*l
      const transverse=top?u*w:v0*h
      const d=(z0-.87*side)*1.77+transverse*.54
      const crease=Math.exp(-Math.abs(d)*1.97-(transverse-.14)**2*3.1)
      const buckle=Math.exp(-(((z0+1.34)*2.2)**2)-(transverse+.24)**2*6.8)
      const fold=(.173*crease+.081*buckle)*(1+.22*Math.sin(72*u))
      const rib=j%4===1||j%4===2?.023:-.024
      const shell=side*((top?y:x)+rib-fold)
      return top?v(u*span,shell,z0):v(shell,transverse,u*span)
    }
    for(let j=0;j<count*4;j++)for(let k=0;k<steps;k++){
      yard.panel(point(j,k),point(j+1,k),point(j+1,k+1),point(j,k+1),paint[Math.floor(j/4)%3],3)
    }
  }
  for(const s of [-1,1]){
    sheet(s,false,24)
    sheet(s,true,12)
    yard.box(0,0,s*(z-.048),w,h,.052,paint[0],3)
    yard.box(0,0,s*z,.054,h-.17,.054,edge,3)
    for(const sign of [-1,1])for(const y0 of [-.62,-.31,0,.31,.62]){
      yard.box(sign*.51,y0,s*(z-.021),.77,.22,.034,paint[1],3)
      yard.box(sign*.51,y0-.11,s*z,.77,.022,.055,edge,3)
    }
    for(const t of [-1,1]){
      yard.box(s*x,t*(y-.04),0,.10,.095,l+.04,edge,3)
      yard.box(0,s*(y-.04),t*z,w+.04,.095,.083,edge,3)
      yard.box(s*x,0,t*z,.109,h,.109,edge,3)
      yard.box(s*x*.53,0,t*z,.034,h-.25,.031,0x74807a,3)
      for(const u of [-1,1]){
        yard.box(s*x*.72,u*y*.64,t*(z+.019),.093,.061,.041,steel,3)
        yard.box(s*x*.42,u*.095,t*(z+.04),.221,.038,.038,steel,3)
      }
    }
    for(let i=0;i<9;i++)yard.box(s*(x+.014),.41+(i%3)*.044,-1.48+i*.081,.008,.028,.059,0xbfcec2,3)
  }
  return {geometry:yard.finishGeometry(),proxy:new BoxGeometry(w,h,l),shape:{kind:'box',halfSize:[x,y,z]},
    half:v(x,y,z),density:742}
}

export function skiff(){
  const yard=new Yard()
  const stations=[-1.47,-1.13,-.51,.15,.77,1.21,1.61]
  const beam=[.55,.68,.71,.68,.55,.35,.024]
  const bottom=[-.17,-.27,-.31,-.26,-.19,-.09,.15]
  const sheer=[.42,.45,.47,.50,.54,.59,.64]
  const outside=0x998b6d,inside=0x74766c
  const sections=stations.map((_,i)=>[[0,bottom[i]],[beam[i]*.72,bottom[i]+.13],[beam[i],sheer[i]]] as const)
  const shape=hullProfile(stations,sections)
  function flank(i:number,s:number,inner:boolean){
    const z=stations[i],w=beam[i],k=bottom[i],h=sheer[i]
    const inset=inner?.054:0
    return [v(0,k+inset,z),v(s*Math.max(0,w*.72-inset),k+.13+inset,z),
      v(s*Math.max(.009,w-inset),h,z)]
  }
  for(const s of [-1,1]){
    for(let i=1;i<stations.length;i++){
      const a=flank(i-1,s,false),b=flank(i,s,false),p=flank(i-1,s,true),q=flank(i,s,true)
      for(let j=1;j<a.length;j++){
        yard.panel(a[j-1],b[j-1],b[j],a[j],j===1?0x44423b:outside,3)
        yard.panel(p[j],q[j],q[j-1],p[j-1],inside,3)
      }
      const ridge=(i:number)=>v(s*(beam[i]+.009),sheer[i]-.021,stations[i])
      yard.panel(a[2],b[2],ridge(i),ridge(i-1),0x242322,4)
      yard.panel(ridge(i-1),ridge(i),ridge(i).sub(v(0,.037,0)),ridge(i-1).sub(v(0,.037,0)),0x332f27,4)
      yard.panel(a[2],b[2],q[2],p[2],0x30393a,4)
    }
    for(const i of [0,stations.length-1]){
      const edge=flank(i,s,false)
      yard.panel(edge[0],edge[1],edge[2],v(0,sheer[i],stations[i]),outside,3)
    }
  }
  for(const z of [-.89,.48]){
    yard.box(0,.31,z,1.1,.071,.27,0x806345)
    yard.box(0,.14,z,.073,.27,.10,steel,3)
  }
  yard.box(0,.35,-1.54,.39,.31,.35,0x252c2b,3)
  yard.box(0,.15,-1.55,.13,.45,.17,steel,3)
  yard.box(.31,.14,-.18,.35,.34,.43,0xa6ae9a,3)
  yard.box(.31,.37,-.23,.34,.13,.38,0xc3c4a2,3)
  yard.box(.31,.485,-.31,.25,.14,.053,0x274041,3)
  yard.box(.31,.39,-.451,.193,.063,.017,0x313b37,3)
  yard.box(.32,.032,-.62,.39,.116,.32,0xc44721,4)
  yard.skipper()
  yard.box(-.32,.027,.84,.24,.07,.16,0x577276,3)
  return {geometry:yard.finishGeometry(),shape}
}
