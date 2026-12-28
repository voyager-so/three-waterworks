import {BufferGeometry,BufferAttribute,Vector3 as V} from 'three/webgpu'

const {PI,cos,sin,abs,pow,max,min,sqrt,exp}=Math
const tau=2*PI
export const span=2.24
const bell=(x:number)=>exp(-x*x)
function smooth(x:number){
  const s=min(1,max(0,x))
  return s*s*(3-2*s)
}

// Chord stations measured outward from the head. A terminal mouth is
// built into the two wing skins, with the lip and velum sharing its rim.
function chord(x:number){
  const r=abs(x),u=r/span
  const front=.804-.409*r-.117*u**7+.067*sin(u*PI)-.06*bell((r-.69)/.45)+.091*bell((r-.312)/.181)
  const aft=-1.057+.541*u+.314*u**7-.082*bell(r/.24)
  return {front,aft}
}
function body(x:number,t:number,d:number){
  const r=abs(x),u=r/span
  const {front,aft}=chord(x)
  const z=aft+(front-aft)*t
  const heart=bell(x/.469),rim=1-smooth((u-.93)/.07)
  const lip=.088*bell((1-t)/.069)*sqrt(max(0,1-(x/.341)**4))
  const foil=(.113*(1-u)**.72+.121*heart)*pow(max(0,sin(PI*t**1.43)),.69)
  const shell=(.012+.022*heart)*bell((1-t)/.061)
  const h=.076*heart*bell((t-.67)/.36)+.039*sin(PI*t)-.041*r/span
  return [x,h+d*(lip+(foil+shell)*rim),z]
}

class Surface{
  p:number[]=[]
  tags:number[]=[]
  index:number[]=[]
  grid(n:number,m:number,kind:number,sample:(u:number,t:number)=>number[],closed=false){
    const begin=this.p.length/3,row=closed?n:n+1
    for(let j=0;j<=m;j++)for(let i=0;i<row;i++){
      this.p.push(...sample(i/n,j/m))
      this.tags.push(kind)
      if(!j||(!closed&&i===n))continue
      const a=begin+j*row+i,b=begin+j*row+(i+1)%row
      this.index.push(a-row,a,b,b,b-row,a-row)
    }
    return begin
  }
  bead(kind:number,x:number,y:number,z:number,w:number,h:number,d:number){
    this.grid(24,12,kind,(u,t)=>{
      const a=tau*u,b=PI*(t-.5)
      return [x+w*cos(a)*cos(b),y+h*sin(b),z+d*sin(a)*cos(b)]
    },true)
  }
  tube(kind:number,pts:(t:number)=>number[],r:(t:number)=>number,n=16,m=16){
    const axis=new V(),side=new V(),up=new V()
    this.grid(n,m,kind,(u,t)=>{
      if(u===0){
        axis.fromArray(pts(min(1,t+.002))).sub(side.fromArray(pts(max(0,t-.002)))).normalize()
        side.set(0,1,0).cross(axis).normalize();up.crossVectors(axis,side)
      }
      const p=pts(t),a=r(t)*cos(u*tau),b=r(t)*sin(u*tau)
      return [p[0]+a*side.x+b*up.x,p[1]+a*side.y+b*up.y,p[2]+a*side.z+b*up.z]
    },true)
  }
  build(){
    const g=new BufferGeometry()
    const rest=new Float32Array(this.p)
    g.setAttribute('position',new BufferAttribute(rest,3))
    g.setAttribute('anatomy',new BufferAttribute(rest,3))
    g.setAttribute('skin',new BufferAttribute(new Float32Array(this.tags),1))
    g.setIndex(this.index)
    g.computeVertexNormals()
    return g
  }
}
export const halfRows=58,chords=35
export function mantaGeometry(){
  const g=new Surface()
  const station=(u:number)=>span*(2*u-1)*(.63+.37*abs(2*u-1))
  for(const d of [1,-1]){
    g.grid(2*halfRows,chords,d>0?0:1,(u,t)=>body(station(u),t,d))
  }
  // A recessed funnel curves away from the viewer, rather than a dark
  // stripe painted over a solid face.
  g.grid(56,12,2,(u,t)=>{
    const x=(2*u-1)*.352
    const [,,z]=body(x,1,1)
    const a=body(x,1,-1),b=body(x,1,1)
    return [x,a[1]+t*(b[1]-a[1]),z-.168*sin(PI*t)]
  })
  // Seal the curved leading edge outside the gape.
  for(const s of [-1,1]){
    g.grid(8,12,2,(u,t)=>{
      const x=s*.341
      const a=body(x,1,-1),b=body(x,1,1)
      return [x,a[1]+t*(b[1]-a[1]),a[2]-.168*sin(PI*t)*u]
    })
    g.grid(58,4,3,(u,t)=>{
      const x=s*(.341+u*(span-.341)),a=body(x,1,-1),b=body(x,1,1)
      return [x,a[1]+t*(b[1]-a[1]),a[2]+.018*sin(t*PI)*(1-u)]
    })
    g.tube(3,t=>{
      const p=body((t-.5)*.682,1,s)
      return [p[0],p[1],p[2]+.003]
    },t=>.009+.007*sin(PI*t),10,34)
    // The eye points forward and outboard. The iris, horizontal pupil
    // and glint follow one local optical axis instead of floating on top.
    g.bead(3,s*.407,.058,.624,.127,.106,.151)
    g.bead(4,s*.502,.099,.688,.054,.044,.056)
    const lens=(kind:number,offset:number,wide:number,high:number,rise=0,lateral=0)=>{
      g.grid(20,5,kind,(u,t)=>{
        const normal=offset-.007*t*t
        const across=lateral+t*wide*cos(u*tau)
        const up=rise+t*high*sin(u*tau)
        return [s*(.502+.63*normal+.78*across-.18*up),.099+.34*normal+.94*up,
          .688+.70*normal-.62*across-.228*up]
      },true)
    }
    lens(5,.054,.032,.028)
    lens(4,.056,.026,.014)
    lens(6,.057,.006,.005,.008,-.012)
    // A curved crescent immediately behind the eye vents the gill chamber.
    const surface=(x:number,z:number,d:number)=>{
      const {front,aft}=chord(x)
      return body(x,(z-aft)/(front-aft),d)[1]
    }
    g.grid(18,5,9,(u,t)=>{
      const z=.431+.119*u
      const x=.484-.041*sin(u*PI)+.024*t*sin(u*PI)
      return [x*s,surface(x,z,1)+.002+.003*t,z]
    })
    // A flared, rolled sheet. The two faces wrap around a dark channel,
    // joined by two thin margins and an oblique terminal lip.
    const lobe=(u:number,t:number,side:number)=>{
      const a=2.43-.53*t,opening=1.04-.59*t
      const angle=a+opening+u*(tau-2*opening)
      const radius=(.132-.054*t)*(1-.25*t**3)*(.86+.14*side)
      const x=.368+.093*sin(t*PI*.83)+.036*t+radius*cos(angle)
      const y=.037+.037*sin(t*PI)-.13*t*t+.89*radius*sin(angle)
      const z=.553+.691*t+.067*cos(angle)*t**2+.038*sin(angle)*t
      return [x*s,y,z]
    }
    for(const side of [0,1]){
      g.grid(23,22,side?7:8,(u,t)=>lobe(u,t,side))
      g.grid(4,22,13,(v,t)=>lobe(side,t,v))
    }
    g.grid(23,3,13,(u,v)=>lobe(u,1,v))
    // Five paired branchial apertures sit underneath the pectoral roots.
    // Each aperture has an overlapping curved lip and a narrow dark fold.
    for(let j=0;j<5;j++){
      const lip=(u:number,t:number)=>{
        const x=.111+(.266+j*.018)*u
        const z=.449-j*.101-.081*u+.036*sin(u*PI)+.033*(t-.5)*sin(u*PI)
        return [x*s,surface(x,z,-1)-.003-.012*sin(t*PI)*sin(u*PI),z]
      }
      g.grid(21,4,11,(u,t)=>lip(u,t*.58))
      g.grid(21,3,12,(u,t)=>lip(u,.58+t*.42))
    }
    // Paired pelvic fins and paired, tapered claspers.
    g.bead(3,.179*s,-.027,-.985,.117,.039,.271)
    g.tube(10,t=>[s*(.121-.039*t),-.068-.061*t,-.953-.441*t],t=>.036*(1-.76*t**4))
  }
  // Dorsal fin, scythe-shaped and swept toward the tail.
  g.grid(22,12,3,(u,t)=>[
    .052*(1-t)*sin(u*tau),.023+.264*t,
    -.924-.199*t+.196*cos(tau*u)*(1-t)**1.46,
  ],true)
  g.tube(3,t=>[0,-.004-.094*t,-1.012-1.756*t],t=>.066*(1-t)**3+.008*(1-.72*t),12,62)
  return g.build()
}
