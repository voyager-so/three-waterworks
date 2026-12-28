import { Float32BufferAttribute, Vector3 } from 'three/webgpu'
import { Batch, type Tint } from './assets-geometry'

const {sin,cos,PI}=Math
const tau=PI*2
const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const dark=0x182832,gunmetal=0x39434a,copper=0x417871,brass=0xd29748
const granite=0x898278,lime=0xece8da,red=0xb7281a,wood=0x245350
const light=0xffca64,glass=0x233b48
export const lighthouseLamp=v(-2,15.32,0)
const radius=(y:number)=>2.094-.078*(y-2.98)

class Lathe extends Batch {
  private finish:number[]=[]
  id=0
  constructor(private cx:number){super(12800)}
  override vertex(p:Vector3,c:Tint){
    super.vertex(p,c)
    this.finish.push(this.id)
  }
  build(){
    const g=this.geometry(false)
    g.setAttribute('coating',new Float32BufferAttribute(this.finish,1))
    return g
  }
  at(a:number,y:number,r:number){
    return v(this.cx+r*sin(a),y,r*cos(a))
  }
  shell(y:number,r:number,top:number,end:number,tint:number,id=0,n=52){
    this.id=id
    for(let i=0;i<n;i++){
      const a=i*tau/n,c=(i+1)*tau/n
      const lo=this.at(a,y,r),hi=this.at(a,top,end)
      if(r>0)this.tri(lo,this.at(c,y,r),hi,tint)
      if(end>0)this.tri(this.at(c,y,r),this.at(c,top,end),hi,tint)
    }
    this.id=0
  }
  band(y:number,h:number,inner:number,outer:number,tint:number,n=52){
    this.shell(y,inner,y,outer,tint,0,n)
    this.shell(y,outer,y+h,outer,tint,0,n)
    this.shell(y+h,outer,y+h,inner,tint,0,n)
  }
  bar(a:Vector3,b:Vector3,r:number,c=dark){this.rod(a,b,r,c,r,5)}
}

// Map tangent coordinates to the taper, so even the wide entrance
// surround sits on the masonry instead of hovering at its corners.
function opening(b:Lathe,heading:number,sill:number,door=false){
  const w=door?.546:.291,h=door?1.875:.87
  const center=sill+h
  const trim=door?.166:.101
  const at=(x:number,y:number,off:number)=>b.at(heading+x/radius(y),y,radius(y)+off)
  const quad=(x0:number,x1:number,y0:number,y1:number,d:number,c:number,id=0)=>{
    b.id=id
    b.quad(at(x0,y0,d),at(x1,y0,d),at(x1,y1,d),at(x0,y1,d),c)
    b.id=0
  }
  for(let i=0;i<8;i++){
    const x=w*(i/4-1)
    quad(x,x+w/4,sill,center,.016,door?wood:glass,door?0:3)
    if(door)quad(x,x+.009,sill,center,.019,dark)
  }
  // Granite reveals, arch stones and recessed fanlight.
  for(const s of [-1,1]){
    const x=s*w
    quad(x,x+s*trim,sill,center,.126,lime)
    for(const u of [x,x+s*trim])b.quad(at(u,sill,-.016),at(u,sill,.126),at(u,center,.126),at(u,center,-.016),granite)
  }
  for(let i=0;i<11;i++){
    const p=(j:number,width:number,d:number)=>at(width*cos(j*PI/11),center+width*sin(j*PI/11)*.81,d)
    b.id=3
    b.tri(at(0,center,.019),p(i,w,.019),p(i+1,w,.019),glass)
    b.id=0
    const y=i===5?.19:.128
    const r=w+trim*(i===5?1.41:1)
    b.quad(p(i,w,y),p(i+1,w,y),p(i+1,r,y),p(i,r,y),[lime,0xbda990,0xd9cdbc][i%3])
    for(const u of [r,w])b.quad(p(i,u,y),p(i+1,u,y),p(i+1,u,-.014),p(i,u,-.014),granite)
  }
  for(let i=-3;i<=3;i+=3)b.bar(at(0,center,.045),at(w*sin(i*.35),center+w*.81*cos(i*.35),.045),.013)
  for(const y of [sill,center])b.bar(at(-w-trim,y,.102),at(w+trim,y,.102),.055,lime)
  if(door){
    for(const y of [sill+.25,center-.22]){
      for(const s of [-1,1])quad(0,s*w,y-.04,y+.04,.051,dark)
    }
    b.bar(at(.326,sill+.77,.092),at(.326,sill+1.03,.092),.038,brass)
  }else{
    b.bar(at(0,sill,.045),at(0,center,.045),.026,lime)
    b.bar(at(-w,sill+h/2,.052),at(w,sill+h/2,.052),.023,lime)
  }
}

export function lighthouseShell(){
  const b=new Lathe(-2)
  const at=(a:number,y:number,r:number)=>b.at(a,y,r)
  // Tapered ashlar with oxide daymark. Broad bands remain legible in spray.
  b.shell(1.7,2.55,2.73,2.43,granite,1)
  b.shell(2.73,2.43,2.98,2.094,granite,1)
  b.band(2.894,.096,2.079,2.274,0xbba992)
  const levels=[2.98,6.01,8.71,11.48,12.77]
  for(let i=1;i<levels.length;i++){
    const lo=levels[i-1],hi=levels[i]
    b.shell(lo,radius(lo),hi,radius(hi),i%2?lime:red,1)
  }
  opening(b,0,3.021,true)
  for(const [y,offset] of [[5.71,1.24],[7.41,.02],[9.61,.73],[11.13,-.41]]){
    for(let k=0;k<3;k++)opening(b,offset+k*tau/3,y)
  }
  for(const y of [5.47,8.66,11.35]){
    b.band(y,.059,radius(y)-.017,radius(y)+.021,gunmetal)
  }
  // Descending lightning cable and wall fastenings.
  const cable=(y:number)=>at(-1.18,y,radius(y)+.062)
  b.bar(cable(2.96),cable(12.67),.027,copper)
  for(let j=0;j<11;j++){
    const y=3.27+j*.899
    b.bar(at(-1.18,y,radius(y)),cable(y),.064,dark)
  }
  // Cantilevered gallery with corbels, toe board and two pipe rails.
  b.shell(12.77,radius(12.77),13.48,1.821,lime,1)
  b.band(12.727,.09,1.316,1.479,granite)
  b.band(13.38,.22,1.16,1.966,granite)
  b.band(13.59,.107,1.054,2.018,red)
  b.band(13.686,.102,1.914,1.976,dark)
  for(let i=0;i<24;i++){
    const a=i*tau/24
    if(i%2===0)b.bar(at(a,12.623,1.38),at(a,13.41,1.916),.098,granite)
    b.bar(at(a,13.66,1.926),at(a,14.65,1.926),.03)
    b.bar(at(a,13.68,1.926),at(a,13.847,1.926),.051,gunmetal)
  }
  for(const y of [14.141,14.604])b.band(y,.054,1.896,1.958,dark,40)
  b.shell(13.56,1.168,14.49,1.027,red)
  b.band(14.398,.134,0,1.219,dark)
  b.band(14.527,.048,.66,1.11,brass)
  // Open lantern cage avoids a transparent surface between the reflector
  // and the viewer. Narrow brass Astragals catch the revolving beam.
  for(let i=0;i<12;i++){
    const a=(i+.25)*tau/12
    b.bar(at(a,14.5,1.032),at(a,16.118,1.032),.037,gunmetal)
    b.bar(at(a+.031,14.556,1.036),at(a+.031,16.12,1.036),.012,brass)
  }
  for(const y of [14.697,15.994])b.band(y,.036,1.012,1.062,dark,24)
  b.band(16.086,.129,0,1.267,dark)
  b.band(16.186,.082,1.099,1.292,brass)
  b.shell(16.238,1.236,16.481,.92,copper,2)
  b.shell(16.481,.92,16.809,.22,copper,2)
  for(let i=0;i<12;i++){
    const a=(i+.25)*tau/12
    b.bar(at(a,16.245,1.236),at(a,16.49,.92),.023)
    b.bar(at(a,16.49,.92),at(a,16.82,.212),.022)
  }
  b.band(16.778,.158,0,.249,dark,16)
  b.bar(at(0,16.879,0),at(0,17.6,0),.038,brass)
  b.bar(at(PI/2,17.331,-.427),at(PI/2,17.331,.427),.023)
  b.tri(v(-2.098,17.332,0),v(-2.447,17.483,0),v(-2.447,17.178,0),red)
  return b.build()
}

export function revolvingOptic(){
  const b=new Lathe(0)
  b.shell(-.821,.26,-.691,.44,gunmetal)
  b.band(-.71,.052,.18,.609,brass,28)
  b.band(.662,.044,.18,.609,brass,28)
  // Stepped dioptric rings narrow away from the optical axis.
  const r=(y:number)=>.683-.304*y*y
  for(let i=-8;i<8;i++){
    const y=i*.084
    b.shell(y,r(y),y+.074,r(y+.074)-.019,light,4,36)
    b.shell(y+.074,r(y+.074)-.019,y+.084,r(y+.084),0xea8e38,4,36)
  }
  for(let i=0;i<6;i++){
    const a=tau*(i+.5)/6
    b.bar(b.at(a,-.702,.695),b.at(a,.696,.695),.024,brass)
  }
  return b.build()
}
