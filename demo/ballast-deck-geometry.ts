import { Float32BufferAttribute, Vector3 } from 'three/webgpu'
import { Batch, type Tint } from './assets-geometry'

const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const {PI,sin,cos,abs}=Math
const navy=0x193650,rubber=0x101823,steel=0x849aa6,zinc=0xc3cace
const yellow=0xca8619,orange=0xee4614,cream=0xfff0c8,deck=0x526167
const tau=2*PI

// Batch the weather deck and rig into a single draw. Only the measuring
// bed gets a second material so its optional caustics stay off the ship.
class Metal extends Batch{
  finish=0
  private kinds:number[]=[]
  override vertex(p:Vector3,c:Tint){
    super.vertex(p,c)
    this.kinds.push(this.finish)
  }
  build(){
    const geometry=this.geometry(false)
    geometry.setAttribute('finish',new Float32BufferAttribute(this.kinds,1))
    return geometry
  }
  box(x:number,y:number,z:number,w:number,h:number,d:number,c:number){
    const end=(s:number)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,t])=>v(x+u*w/2,y+h*s/2,z+t*d/2))
    const a=end(-1),b=end(1)
    for(let i=0;i<4;i++){
      const j=(i+1)%4
      this.quad(a[i],a[j],b[j],b[i],c)
    }
    for(const row of [a,b])this.quad(row[0],row[1],row[2],row[3],c)
  }
  tile(x:number,y:number,z:number,w:number,d:number,c:number){
    const at=(i:number,j:number)=>v(x+w*i/2,y,z+d*j/2)
    this.quad(at(-1,-1),at(1,-1),at(1,1),at(-1,1),c)
  }
  number(n:number,at:(u:number,t:number)=>Vector3){
    const rect=(u:number,t:number,w:number,h:number)=>
      this.quad(at(u,t),at(u+w,t),at(u+w,t+h),at(u,t+h),cream)
    for(const id of ['','25','02346','02356','1235','01356','013456','025','0123456'][n]){
      const k=Number(id)
      if(k%3===0)rect(0,.88-.44*k/3,1,.12)
      else rect(k===1||k===4?0:.8,k<3?.45:0,.2,.55)
    }
  }
  stud(x:number,y:number,z:number,r=.035){
    this.rod(v(x,y,z),v(x,y+.022,z),r,zinc,.93*r,6)
  }
}

export function measuringBed(){
  const b=new Metal(800)
  b.tile(0,.487,0,8,2.2,navy)
  for(let i=0;i<32;i++)for(let j=0;j<8;j++){
    b.tile((i-15.5)*.25,.49,(j-3.5)*.25,.245,.245,(i+j)%2?0xb7d5d6:0x92bfc4)
  }
  for(let i=-3;i<=3;i++)b.tile(i,.492,0,.032,2.03,navy)
  for(const s of [-1,1]){
    b.tile(0,.493,s*.9,8,.2,navy)
    b.tile(0,.494,s*.794,8,.018,yellow)
    for(let i=-39;i<40;i++){
      const l=i%10===0?.166:i%5===0?.093:.046
      b.tile(i*.1,.496,s*(.81+l*.5),.016,l,cream)
    }
    for(let i=1;i<=8;i++)b.number(i,(u,t)=>v(s*(i-4.39+.095*u),.497,s*(.985-.146*t)))
  }
  b.tile(0,.495,0,8,.029,orange)
  return b.build()
}

// One-metre bands and 10 cm divisions on both faces of the frame.
function rule(b:Metal,x:number,s:number){
  const z=1.298*s
  const at=(u:number,y:number)=>v(x+s*u,y,z)
  b.finish=4
  for(let i=0;i<=30;i++){
    const y=.5+i*.1
    const w=i%10===0?.225:i%5===0?.145:.07
    const h=i%5===0?.036:.018
    b.quad(at(-.114,y-h/2),at(w-.114,y-h/2),at(w-.114,y+h/2),at(-.114,y+h/2),i%5?cream:yellow)
    if(i&&i%10===0)b.number(i/10,(u,t)=>at(-.02+u*.12,y-.241+t*.209))
  }
  b.finish=0
}

function instrument(b:Metal,x:number){
  // Sealed inclinometer with a luminous dial, mounted beside the valve.
  b.box(x,1.61,1.136,.378,.536,.202,navy)
  const tube=(z:number,d:number,r:number,c:number)=>b.rod(v(x,1.66,z),v(x,1.66,z+d),r,c,r,32)
  tube(1.224,.055,.176,rubber)
  tube(1.279,.029,.161,zinc)
  b.finish=5
  tube(1.308,.012,.142,cream)
  b.finish=0
  for(let j=-5;j<=5;j++){
    const a=j*.453
    const at=(r:number)=>v(x+sin(a)*r,1.66+cos(a)*r,1.326)
    b.rod(at(j%5===0?.097:.112),at(.13),.006,rubber,.006,4)
  }
  b.box(x,1.412,1.249,.265,.071,.047,rubber)
  b.finish=3
  for(let i=-1;i<=1;i++)b.box(x+i*.071,1.412,1.275,.044,.027,.009,cream)
  b.finish=0
}

function plumbing(b:Metal,side:number){
  const x=4.64*side,z=-.32
  b.box(x,.107,z,.709,.2,2.06,navy)
  const at=(y:number,q:number)=>v(x,y,q)
  // Feed, paired isolation flanges, elbow and drain nozzle.
  b.rod(at(.15,z),at(2.45,z),.155,steel,.155,16)
  for(const y of [.265,.9,1.23,2.11]){
    b.rod(at(y,z),at(y+.068,z),.224,yellow,.224,16)
    b.rod(at(y+.068,z),at(y+.085,z),.19,rubber,.19,12)
    b.rod(at(y+.085,z),at(y+.147,z),.219,steel,.219,16)
    for(let i=0;i<8;i++)b.stud(x+.19*sin(i*PI/4),y+.145,z+.19*cos(i*PI/4),.024)
  }
  for(const y of [.644,2.44]){
    b.rod(at(y,z),v(4.045*side,y,z),.121,navy,.121,12)
    b.rod(v(4.285*side,y,z),v(4.086*side,y,z),.174,yellow,.174,12)
    // The penetration flange sits flush against the omitted glass.
    b.rod(v(4.068*side,y,z),v(4.003*side,y,z),.198,steel,.198,16)
    b.rod(v(4.006*side,y,z),v(4.002*side,y,z),.092,rubber,.092,16)
  }
  b.rod(at(.624,z),at(.624,.6),.165,navy,.165,14)
  b.rod(at(.624,.6),at(.624,.851),.083,steel,.067,10)
  const wheel=(i:number,r:number)=>v(x+r*sin(i*tau/24),.624+r*cos(i*tau/24),.845)
  for(let i=0;i<24;i++){
    b.rod(wheel(i,.302),wheel(i+1,.302),.032,orange,.032,6)
    if(i%6===0)b.rod(wheel(i,0),wheel(i,.302),.019,orange,.018,5)
  }
  for(const u of [-1,1])b.rod(v(x+.145*u,.19,.55),v(x+.145*u,1.612,1.049),.024,zinc)
  instrument(b,x)
}

function frame(b:Metal){
  b.box(0,.345,0,8.55,.218,2.587,navy)
  b.box(0,.462,0,8.46,.039,2.47,steel)
  for(let i=-4;i<=4;i++){
    b.box(i,.127,0,.173,.246,2.472,steel)
    b.box(i,.032,0,.381,.047,2.69,navy)
    for(const s of [-1,1])for(const t of [-1,1])b.stud(i+s*.143,.054,t*1.265)
  }
  for(const s of [-1,1]){
    // Low-profile upper cap and a sealed strip under the lip at each end.
    b.box(0,3.572,s*1.194,8.47,.139,.176,navy)
    b.box(0,3.659,s*1.194,8.51,.035,.201,zinc)
    b.box(0,.489,s*1.179,8.48,.089,.139,rubber)
    b.box(0,.451,s*1.298,8.53,.062,.033,yellow)
    b.box(s*4.141,.475,0,.24,.086,2.42,rubber)
    b.box(s*4.146,3.57,0,.207,.118,2.35,navy)
    for(let i=-3;i<=3;i++){
      b.box(i,3.578,s*1.289,.091,.13,.022,steel)
      if(i===0)continue
      b.finish=2
      b.box(i,3.523,s*1.101,.853,.039,.036,cream)
      if(abs(i)===3)b.box(i,3.552,s*1.292,.649,.04,.022,cream)
      b.finish=0
    }
    for(let j=0;j<36;j++){
      const x=-4.14+.23*j
      const q=(u:number,t:number)=>v(x+.114*u+.079*t,.27+.124*t,s*1.296)
      b.quad(q(0,0),q(1,0),q(1,1),q(0,1),yellow)
    }
    for(const t of [-1,1]){
      const x=t*4.153,z=s*1.194
      b.box(x,1.99,z,.253,3.11,.182,navy)
      b.box(x,1.99,1.289*s,.244,3.12,.012,rubber)
      b.box(x,1.99,1.093*s,.254,3.1,.024,yellow)
      b.box(x,3.58,z,.295,.191,.265,yellow)
      b.box(x,.179,z,.53,.352,.492,navy)
      rule(b,x,s)
      for(const u of [-1,1])b.stud(x+u*.171,.352,z)
      b.finish=3
      b.box(t*4.016,2.05,s*1.19,.021,2.79,.044,cream)
      b.finish=0
    }
    plumbing(b,s)
  }
}

function weatherDeck(b:Metal){
  const beam=(z:number)=>8.4-.026*Math.max(0,-z-6)**2
  const edge=(s:number,y:number,z:number)=>v(s*beam(z),y,z)
  const point=(s:number,t:number,y:number,z:number)=>v(s*(beam(z)-t),y,z)
  b.finish=1
  for(let i=-23;i<24;i++){
    b.quad(edge(-1,0,i),edge(1,0,i),edge(1,0,i+1),edge(-1,0,i+1),deck)
    for(const s of [-1,1])b.quad(edge(s,0,i),edge(s,-5,i),edge(s,-5,i+1),edge(s,0,i+1),navy)
  }
  b.finish=0
  for(const s of [-1,1]){
    for(let i=-22;i<=22;i+=2){
      b.rod(point(s,.21,.01,i),point(s,.21,1.02,i),.034,steel,.027,6)
      b.rod(point(s,.21,0,i),point(s,.21,.11,i),.082,navy,.056,6)
      for(const y of [.15,.558,1.02]){
        b.rod(point(s,.21,y,i),point(s,.21,y,i+2),y>1?.036:.018,y>1?cream:steel,.023,6)
      }
    }
    // Recessed hatches, mooring bitts and hatch coamings.
    for(const z of [-9.8,8.2]){
      const x=5.67*s
      b.box(x,.056,z,2.27,.107,1.26,navy)
      b.box(x,.13,z,2.15,.044,1.17,steel)
      for(const t of [-1,1]){
        const a=x+t*.54
        b.rod(v(a,.141,z),v(a,.658,z),.198,navy,.18,16)
        b.rod(v(a,.658,z),v(a,.734,z),.235,yellow,.235,16)
        b.rod(v(a,.62,z),v(a,.644,z),.19,cream,.19,16)
      }
    }
    // Yellow safe-walk lanes and drains lead the eye toward the bow.
    b.tile(s*5.41,.008,0,.084,15.2,yellow)
    for(const z of [-2.06,2.06])b.tile(s*2.79,.008,z,4.91,.07,yellow)
    b.box(s*6.58,.019,-.53,.295,.035,12.9,navy)
    for(let i=-53;i<=43;i++)b.box(s*6.58,.047,i*.129,.288,.032,.047,steel)
    b.box(s*2.26,.123,-13.4,2.15,.24,3.56,navy)
    b.box(s*2.26,.284,-13.4,2.26,.082,3.7,zinc)
    for(let i=-3;i<=3;i++)b.box(s*2.26,.337,-13.4+i*.46,2.1,.046,.054,steel)
  }
  b.box(0,-2.48,-23,1.772,4.96,.04,navy)
  b.box(0,-2.48,24,16.8,4.96,.04,navy)
}

export function deckGeometry(){
  const b=new Metal(16000)
  weatherDeck(b)
  frame(b)
  return b.build()
}
