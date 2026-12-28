import { Float32BufferAttribute, Vector3 as V } from 'three/webgpu'
import { Batch, type Tint } from './assets-geometry'

const v=(x:number,y:number,z:number)=>new V(x,y,z)
const bronze=0xb88042,verdigris=0x407369,black=0x192331,oxide=0x945236
const ivory=0xf8e9bd,enamel=0xf26421,slate=0x26485a,concrete=0x94877a
const {cos,sin,PI}=Math

// One draw for the structure. Material IDs distinguish stone, oxide,
// porcelain and light without texture dependencies or shadow maps.
class Room extends Batch{
  finish=0
  scale=1
  private ids:number[]=[]
  override vertex(p:V,c:Tint){
    super.vertex(this.scale===1?p:v(p.x*this.scale,p.y>3.65?3.65+(p.y-3.65)*1.96:p.y,p.z*this.scale),c)
    this.ids.push(this.finish)
  }
  build(){
    const geometry=this.geometry(false)
    geometry.setAttribute('finish',new Float32BufferAttribute(this.ids,1))
    return geometry
  }
  block(x:number,y:number,z:number,w:number,h:number,d:number,color:Tint){
    const ring=(s:number)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,t])=>v(x+u*w*.5,y+s*h*.5,z+t*d*.5))
    const a=ring(-1),b=ring(1)
    for(let i=0;i<4;i++){
      const j=(i+1)%4
      this.quad(a[i],a[j],b[j],b[i],color)
    }
    for(const q of [a,b])this.quad(q[0],q[1],q[2],q[3],color)
  }
  digit(n:number,point:(u:number,t:number)=>V,color:Tint){
    const draw=(u:number,t:number,w:number,h:number)=>
      this.quad(point(u,t),point(u+w,t),point(u+w,t+h),point(u,t+h),color)
    for(const code of ['012456','25','02346','02356','1235','01356','013456','025','0123456','012356'][n]){
      const k=Number(code)
      if(k%3===0)draw(0,.88-.44*(k/3),1,.12)
      else draw(k%3===1?0:.8,k<3?.45:0,.2,.55)
    }
  }
}

function basin(b:Room){
  // Brass cladding and an undercut plinth. The tile tops are below y=0.
  b.block(0,-.465,0,6.51,.72,4.51,concrete)
  b.finish=1
  b.block(0,-.102,0,6.58,.133,4.58,black)
  b.block(0,-.178,0,6.53,.041,4.53,bronze)
  b.block(0,-.045,0,6.08,.041,4.08,0x294149)
  b.finish=2
  for(let i=-12;i<12;i++)for(let j=-8;j<8;j++){
    const x=i*.25,z=j*.25
    const border=i===-12||i===11||j===-8||j===7
    const color=border?0x15465a:(i+j)%2===0?0xacc0bb:0x92b0ae
    const at=(u:number,t:number)=>v(x+.003+u*.244,-.011,z+.003+t*.244)
    b.quad(at(0,0),at(1,0),at(1,1),at(0,1),color)
  }
  const line=(x:number,z:number,w:number,d:number,y:number,color:Tint)=>{
    const p=(a:number,c:number)=>v(x+a*w/2,y,z+c*d/2)
    b.quad(p(-1,-1),p(1,-1),p(1,1),p(-1,1),color)
  }
  for(let i=-2;i<=2;i++)line(i,0,.023,3.5,-.009,slate)
  for(let j=-1;j<=1;j++)line(0,j,5.5,.023,-.008,slate)
  // Inlaid concentric survey marks around the nominal impact axis.
  for(const r of [.31,.66,1.02]){
    for(let j=0;j<120;j++){
      if(r>1&&j%5>2)continue
      const at=(k:number,d:number)=>v(.82+d*cos(k*PI/60),-.006,d*sin(k*PI/60))
      b.quad(at(j,r),at(j+1,r),at(j+1,r+.023),at(j,r+.023),r===.66?enamel:slate)
    }
  }
  for(const s of [-1,1]){
    line(0,s*1.766,5.5,.022,-.009,0xf6b843)
    line(s*2.766,0,.022,3.5,-.009,0xf6b843)
    for(let k=-29;k<=29;k++){
      const length=k%10===0?.175:k%5===0?.11:.059
      line(k*.1,s*(2-length*.5),.014,length,-.007,ivory)
      if(Math.abs(k)<20)line(s*(3-length*.5),k*.1,length,.014,-.007,ivory)
    }
    for(let n=0;n<6;n++){
      b.digit(n+1,(u,t)=>v(s*(n-2.5+.085+.09*u),-.004,s*(1.966-.155*t)),ivory)
    }
    b.finish=1
    b.block(0,-.018,s*2.124,6.48,.078,.224,bronze)
    b.block(0,.018,s*2.121,6.46,.02,.115,black)
    b.block(s*3.124,-.018,0,.224,.078,4.04,bronze)
    b.block(s*3.12,.018,0,.115,.02,4.04,black)
    // The narrow sill locates the transparent wall without drawing any
    // translucent polygons in front of the screen-space water surface.
    b.block(0,.049,s*2.027,6.15,.056,.034,slate)
    b.block(s*3.027,.049,0,.034,.056,4.05,slate)
    b.block(0,.08,s*2.027,6.15,.012,.023,0x84b8b8)
    b.block(s*3.027,.08,0,.023,.012,4.05,0x84b8b8)
    for(let k=-11;k<=11;k++){
      const x=k*.25
      b.rod(v(x,.023,s*2.12),v(x,.045,s*2.12),.03,bronze,.028,6)
      if(Math.abs(k)<8)b.rod(v(s*3.12,.023,x),v(s*3.12,.045,x),.03,bronze,.028,6)
    }
    b.finish=2
  }
  b.finish=1
  for(const x of [-3.13,3.13])for(const z of [-2.13,2.13]){
    const h=z<0?4.055:.53
    b.block(x,.06,z,.25,.116,.25,black)
    b.rod(v(x,.107,z),v(x,h,z),.072,bronze,.072,12)
    for(const y of [.12,h-.084])b.rod(v(x,y,z),v(x,y+.085,z),.102,verdigris,.102,12)
    if(z>0){
      b.finish=6
      // A half-metre collar on each front shoe.
      b.rod(v(x,.485,z),v(x,.515,z),.108,enamel,.108,12)
      b.finish=1
      continue
    }
    b.block(x,h/2,z,.22,h,.2,black)
    b.finish=6
    for(const s of [-1,1]){
      // Two-sided survey staff with 10 cm ticks and labelled metre bands.
      const face=z+s*.104
      for(let j=1;j<=40;j++){
        const width=j%10===0?.208:j%5===0?.148:.063
        const thick=j%5===0?.031:.015
        const p=(u:number,t:number)=>v(x+s*(-.102+width*u),j*.1+thick*(t-.5),face)
        b.quad(p(0,0),p(1,0),p(1,1),p(0,1),j%5===0?enamel:ivory)
        if(j%10===0)b.digit(j/10,(u,t)=>v(x+s*(-.017+.111*u),j*.1-.232+.19*t,face),ivory)
      }
    }
    b.finish=1
  }
}

// A headwall of staggered cast piers, with the exact opening projection
// used by the fragment shader at x=-11.69, 2.65 < y < 13.45.
function room(b:Room){
  b.finish=0
  b.block(0,-.929,0,28,.25,28,0x625e5b)
  b.block(-7.26,.875,0,.52,3.55,25,concrete)
  b.block(-7.26,9.325,0,.52,1.35,25,concrete)
  for(let i=-5;i<=5;i++){
    const z=i*2.4
    b.block(-7.26,5.65,z,.52,6,.86,0xb8a99a)
    b.block(-6.83,4.5,z,.35,10.8,.36,0x736f69)
    b.block(0,9.6,z,14,.8,.35,0x625851)
  }
  b.block(0,10.1,0,18,.3,25,0x6c655f)
  b.block(0,.12,-8.86,24,2,.68,concrete)
  b.block(0,6.83,-8.86,24,6.36,.68,concrete)
  b.block(0,4.5,10,24,11,.55,concrete)
  b.block(10,4.5,0,.75,11,22,concrete)
  for(let i=-2;i<=3;i++){
    const x=i*3+.21
    b.block(x,4.46,-8.41,.58,10.72,.96,0x877963)
    b.block(x,1.12,-8.03,3,.21,.66,0xb3ada1)
    b.block(x,3.63,-8.03,3,.36,.66,0x675b55)
    b.finish=1
    for(const dx of [-.81,.81])b.block(x+dx,2.35,-8.33,.047,2.5,.096,black)
    b.finish=0
  }
  // Buttresses, instrument bays and illuminated service slots also
  // frame the reverse orbit, looking back from the lighthouse windows.
  for(let i=-3;i<=3;i++){
    const a=i*2.55
    b.block(a,4,9.54,.44,9.6,.54,0x635950)
    b.block(9.47,4,a,.4,9.6,.44,0x60584f)
    b.finish=1
    b.block(a,1.38,9.19,.26,1.5,.19,black)
    b.block(9.16,1.38,a,.19,1.5,.26,black)
    b.finish=5
    b.block(a,1.42,9.08,.084,1.18,.048,ivory)
    b.block(9.05,1.42,a,.048,1.18,.084,ivory)
    b.finish=0
  }
  // The seaward slit looks out over distant basalt islands.
  b.finish=4
  for(let i=-90;i<90;i++){
    const at=(x:number,y:number)=>v(x,y,-41)
    const h=(x:number)=>1.1+1.6*sin(.19*x)+.65*cos(.51*x)+.22*sin(3.3*x)
    b.quad(at(i,-1),at(i,h(i)),at(i+1,h(i+1)),at(i+1,-1),0x866f6f)
  }
  b.finish=3
  b.block(0,9,-47,200,45,1,ivory)
  b.block(-38,10,0,1,42,200,ivory)
}

function plant(b:Room){
  b.finish=1
  // Intake manifolds, flanged couplers and cast shutoff wheels.
  for(const x of [-5.5,4.65]){
    const z=-5.75
    b.rod(v(x,-.8,z),v(x,5.4,z),.195,verdigris,.195,16)
    for(const y of [-.57,.67,1.49,2.6,4.45]){
      b.rod(v(x,y,z),v(x,y+.075,z),.25,bronze,.25,16)
      b.rod(v(x,y+.08,z),v(x,y+.135,z),.239,oxide,.239,16)
    }
    b.rod(v(x,.96,z),v(x,.96,z+.58),.086,bronze)
    const wheel=(k:number,r:number)=>v(x+r*cos(k*PI/12),.96+r*sin(k*PI/12),z+.59)
    for(let k=0;k<24;k++){
      b.rod(wheel(k,.333),wheel(k+1,.333),.027,enamel,.027,6)
      if(k%4===0)b.rod(wheel(k,0),wheel(k,.333),.021,oxide,.021,6)
    }
  }
  for(const y of [-.51,-.15,.37]){
    const r=y<0?.136:.052
    b.rod(v(-6.85,y,-6.28),v(7,y,-6.28),r,y<0?verdigris:bronze,r,12)
    for(let k=-5;k<=6;k++)b.rod(v(k,y,-6.28),v(k+.086,y,-6.28),r+.03,bronze,r+.03,12)
  }
  for(let i=-5;i<=5;i++){
    b.rod(v(i*1.25,-.8,-6.28),v(i*1.25,.37,-6.28),.042,black)
    b.rod(v(-5.97,-.8,i*1.25),v(-5.97,.37,i*1.25),.042,black)
  }
  for(const y of [.37,-.145])b.rod(v(-5.97,y,-6.4),v(-5.97,y,6.4),.047,bronze)
  for(let i=-3;i<4;i++){
    const z=2.4*i
    b.block(-6.51,1.32,z,.23,.88,.38,black)
    b.finish=5
    b.block(-6.37,1.33,z,.09,.72,.215,ivory)
    b.finish=1
    for(let k=-2;k<=2;k++)b.block(-6.31,1.33+.145*k,z,.026,.024,.27,bronze)
  }
}

export function laboratory(){
  const b=new Room(20000)
  basin(b)
  // Drain channels around the dais. Stagger the short transverse ribs
  // to keep the oblique view from collapsing to a uniform line.
  b.finish=1
  for(const s of [-1,1]){
    b.block(0,-.794,3.04*s,8.18,.023,.22,black)
    b.block(4*s,-.794,0,.22,.023,5.85,black)
    for(let i=-39;i<=39;i++){
      const a=.1*i
      b.block(a,-.773,3.04*s,.032,.024,.203,bronze)
      if(Math.abs(i)<29)b.block(4*s,-.773,a,.203,.024,.032,bronze)
    }
    for(const side of [-1,1]){
      b.block(s*3.74,-.786,side*2.68,.39,.018,.052,enamel)
      b.block(s*3.91,-.786,side*2.49,.052,.018,.38,enamel)
    }
  }
  b.scale=1.67
  room(b)
  plant(b)
  return b.build()
}
