import {
  BoxGeometry,CapsuleGeometry,Float32BufferAttribute,SphereGeometry,Vector3 as V,
} from 'three/webgpu'
import {Batch,type Tint} from './assets-geometry'
import type {FlumePlan} from './flume-plan'

const {PI}=Math
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const dark=0x12232f,navy=0x23485c,alloy=0x829eae,white=0xfaf4d9,
  amber=0xffac19,vermilion=0xf44712,blue=0x0086ba,teal=0x28bab0

// Finish 0 masonry, 1 brushed steel, 2 paint, 3 light, 4 glass edge.
class Workshop extends Batch {
  private kinds:number[]=[]
  finish=1
  override vertex(p:V,tint:Tint){
    super.vertex(p,tint)
    this.kinds.push(this.finish)
  }
  build(){
    const g=this.geometry(false)
    g.setAttribute('finish',new Float32BufferAttribute(this.kinds,1))
    return g
  }
  block(x:number,y:number,z:number,w:number,h:number,d:number,c:Tint){
    const point=(i:number)=>v(x+(i&1?.5:-.5)*w,y+(i&2?.5:-.5)*h,z+(i&4?.5:-.5)*d)
    const corners=Array.from({length:8},(_,i)=>point(i))
    for(const [a,b,c1,d] of [[0,1,3,2],[4,5,7,6],[0,4,6,2],[1,5,7,3],[2,3,7,6],[0,1,5,4]])
      this.quad(corners[a],corners[b],corners[c1],corners[d],c)
  }
  digit(n:number,x:number,y:number,z:number,r:number,color:Tint){
    for(const code of ['012456','25','02346','02356','1235','01356','013456','025','0123456','012356'][n]){
      const j=+code,u=j%3===2?.49:0,t=j%3===0?.89-.445*(j/3):j<3?.45:0
      const w=j%3===0?.6:.11,h=j%3===0?.11:.52
      const p=(s:number,k:number)=>v(x+r*s,y+r*k,z)
      this.quad(p(u,t),p(u+w,t),p(u+w,t+h),p(u,t+h),color)
    }
  }
}

function apparatus(b:Workshop,plan:FlumePlan){
  b.finish=0
  b.block(0,-.68,0,8.43,.94,3.91,0x526773)
  b.finish=1
  b.block(0,-.169,0,8.58,.14,4.03,navy)
  b.block(0,-.067,0,8.34,.104,3.81,alloy)
  b.block(0,-.31,0,8.475,.061,3.96,amber)
  for(const s of [-1,1]){
    b.block(0,.011,s*1.808,8.51,.076,.208,dark)
    b.block(s*4.108,.011,0,.208,.076,3.43,dark)
    b.block(0,.046,s*1.734,8.24,.029,.058,alloy)
    b.finish=4
    b.block(0,.074,s*1.717,8.01,.037,.027,teal)
    b.block(s*4.017,.074,0,.027,.037,3.44,teal)
    b.finish=1
    for(let j=-15;j<=15;j++){
      b.rod(v(j*.25,.047,s*1.84),v(j*.25,.071,s*1.84),.024,alloy,.024,6)
      if(Math.abs(j)<7)b.rod(v(s*4.14,.047,j*.25),v(s*4.14,.071,j*.25),.024,alloy,.024,6)
    }
    for(const x of [-4.11,4.11]){
      b.block(x,.036,s*1.81,.31,.127,.31,navy)
      const h=s===1?.48:4.08
      b.rod(v(x,.085,s*1.82),v(x,h,s*1.82),.081,alloy,.081,14)
      for(const y of [.106,h-.079])b.rod(v(x,y,s*1.82),v(x,y+.079,s*1.82),.106,navy,.106,14)
      b.finish=2
      b.block(x,.19,s*1.82,.182,.028,.182,amber)
      b.finish=1
    }
    for(let k=-7;k<=7;k++)b.block(k*.53,-.64,s*1.965,.47,.43,.01,0x354d59)
  }

  // Metre staff and alternating decimetre blocks against the back wall.
  b.block(0,4.04,-1.84,8.61,.12,.19,navy)
  b.block(0,3.969,-1.76,8.35,.025,.052,alloy)
  for(const x of [-3.96,-2,0,2,3.96]){
    b.finish=2
    b.block(x,2,-1.795,.183,4,.092,dark)
    for(let i=1;i<=40;i++){
      const w=i%10===0?.176:i%5===0?.12:.064
      const tint=i%5===0?amber:white
      b.block(x-.09+w*.5,i*.1,-1.743,w,i%5===0?.033:.014,.011,tint)
      if(i%10===0)b.digit(i/10,x-.013,i*.1-.17,-1.738,.126,white)
    }
  }
  b.finish=2
  for(let j=0;j<8;j++){
    b.block(j-3.5,-.152,2.023,.987,.099,.021,navy)
    b.digit(j+1,j-3.522,-.187,2.036,.071,white)
  }
  // Slender load-cell wires suspend the curved specimens above the bed.
  // These instrumentation details are below the hydraulic resolution.
  b.finish=1
  for(const shape of plan.solids){
    if(shape.type==='box')continue
    const [x,y,z]=shape.type==='sphere'?shape.center:shape.b
    const bar=shape.type==='capsule'&&shape.a[2]!==shape.b[2]
    for(const u of bar?[-.83,.83]:[z]){
      const top=y+shape.radius
      b.rod(v(x,top-.012,u),v(x,4.57,u),.011,alloy,.011,6)
      b.rod(v(x,4.38,u),v(x,4.67,u),.031,navy,.031,8)
      b.rod(v(x,top-.003,u),v(x,top+.051,u),.033,navy,.031,10)
    }
    b.block(x,4.64,0,.128,.106,4.22,alloy)
  }
  for(const s of [-1,1])b.block(0,4.65,s*2.02,8.86,.16,.12,navy)
}

function hall(b:Workshop,serial:number){
  b.finish=0
  b.block(0,-1.36,0,28,.42,19,0x8a969d)
  for(const sign of [-1,1]){
    b.block(sign*13.8,3.2,0,.35,9,19,0x95a3a4)
    b.block(0,3.1,sign*9.28,28,9,.32,0x7a898e)
  }
  // The roof's 1.76 m rhythm is also used in the analytic light integral.
  b.finish=3
  b.block(0,7.42,0,28,.24,19,0xfff2d9)
  b.finish=1
  for(let i=-8;i<=8;i++){
    const x=1.76*i-.82
    b.block(x,7.19,0,.48,.2,18.8,dark)
    b.block(x,7.03,0,.17,.12,18.8,alloy)
  }
  for(let i=-3;i<=3;i++)b.block(0,7.11,i*2.67+.15,28,.25,.13,navy)
  for(let i=-5;i<=5;i++){
    const x=2.34*i
    b.finish=1
    b.block(x,3.02,-8.48,.38,8.3,.55,navy)
    b.block(x,3.02,-8.11,.21,8.3,.22,alloy)
    b.finish=3
    b.block(x+1.17,4.09,-8.92,1.84,4.75,.04,0x89a9bf)
    b.finish=1
    b.block(x+1.17,4.09,-8.85,.041,4.75,.08,dark)
    for(let j=0;j<6;j++)b.block(x+1.17,1.715+.947*j,-8.81,1.86,.059,.13,dark)
    for(const z of [-5.4,5.4]){
      b.block(x,5.4,z,.16,2.95,.16,alloy)
      b.rod(v(x,6.9,z),v(x+2.34,5.18,z),.058,navy,.058,5)
    }
  }
  for(const z of [-5.4,5.4]){
    b.block(0,5.04,z,27,.31,.23,amber)
    b.block(0,5.26,z,27,.113,.28,dark)
  }
  b.block(0,.48,-6.74,27,.21,2.8,navy)
  for(let i=0;i<34;i++){
    const x=.78*i-13
    b.rod(v(x,.56,-5.54),v(x,1.68,-5.54),.022,amber,.022,6)
  }
  for(const y of [1.18,1.68])b.rod(v(-13,y,-5.54),v(13,y,-5.54),.026,amber,.026,8)
  for(let i=0;i<4;i++){
    const y=-.91+.32*i
    b.rod(v(-13,y,-4.61),v(13,y,-4.61),.116,i===1?vermilion:navy,.116,12)
    for(let k=-6;k<=6;k++)b.rod(v(1.8*k,y,-4.61),v(1.8*k+.091,y,-4.61),.14,alloy,.14,12)
  }
  b.block(-4.06,2.3,-7.41,2.31,2.71,.47,dark)
  b.finish=2
  b.digit(0,-4.86,1.62,-7.148,1.37,white)
  b.digit(serial,-3.88,1.62,-7.148,1.37,amber)
  b.finish=3
  for(const s of [-1,1])b.block(s*4.1,3.74,-1.74,.076,.052,.084,0xf98d34)
}

export function flumeGeometry(plan:FlumePlan){
  const b=new Workshop(15000)
  apparatus(b,plan)
  hall(b,plan.layout==='sill'?1:plan.layout==='piles'?2:3)
  return b.build()
}

export function specimens(plan:FlumePlan){
  return plan.solids.map((s,i)=>{
    const tint=[vermilion,blue,amber,teal][i]
    if(s.type==='box'){
      const [x,y,z]=s.min,[u,w,v]=s.max
      const g=new BoxGeometry(u-x,w-y,v-z)
      g.translate((u+x)*.5,(w+y)*.5,(v+z)*.5)
      return {g,tint}
    }
    if(s.type==='sphere'){
      const g=new SphereGeometry(s.radius,56,36)
      g.translate(...s.center)
      return {g,tint}
    }
    const a=v(...s.a),axis=v(...s.b).sub(a)
    const g=new CapsuleGeometry(s.radius,axis.length(),16,56)
    if(axis.z!==0)g.rotateX(PI*.5)
    const c=a.addScaledVector(axis,.5)
    g.translate(c.x,c.y,c.z)
    return {g,tint}
  })
}
