import {BufferAttribute,BufferGeometry,Color,Vector3 as V} from 'three/webgpu'

const {sin,cos,PI,max,min}=Math,tau=PI*2
const ivory=new Color(0xffefd5)
type Random=()=>number

// Join growth rings, sharing normals around the seam and closing each pole
// with a fan. Keep the resulting mesh indexed for all render passes.
export class Colonies{
  private positions:number[]=[]
  private colors:number[]=[]
  private indices:number[]=[]

  private skin(n:number,m:number,sample:(u:number,a:number)=>[V,Color],cap=false){
    let prev:number[]=[]
    for(let j=0;j<=m;j++){
      const count=j===m||(!j&&cap)?1:n
      const row=Array.from({length:count},(_,i)=>{
        const [p,c]=sample(j/m,tau*i/count)
        this.colors.push(c.r,c.g,c.b)
        return this.positions.push(p.x,p.y,p.z)/3-1
      })
      if(j)for(let i=0;i<n;i++){
        const k=(i+1)%n
        const p=prev[i]??prev[0],q=row[k]??row[0]
        if(row.length>1)this.indices.push(p,row[i],q)
        if(prev.length>1)this.indices.push(p,q,prev[k])
      }
      prev=row
    }
  }

  build(){
    const g=new BufferGeometry()
    g.setAttribute('position',new BufferAttribute(new Float32Array(this.positions),3))
    g.setAttribute('color',new BufferAttribute(new Float32Array(this.colors),3))
    g.setIndex(this.indices)
    g.computeVertexNormals()
    return g
  }

  // Project the maze along meridians rather than stretching its furrows
  // vertically at the equator. Lobes compete for space on the massive form.
  dome(root:V,r:number,tint:number,phase:number,detail:boolean,brain=false){
    const n=brain?detail?132:68:detail?44:16
    const tone=new Color(tint)
    this.skin(n,Math.round(n*.38),(u,a)=>{
      const v=(1-u)*2.28,h=cos(v),x=sin(v)*cos(a),z=sin(v)*sin(a)
      const k=detail?30+2*sin(phase):15
      const fold=brain?maze(k*v*cos(a)+phase,k*v*sin(a)+phase*3):
        .5+.23*sin(9*x+3*h+phase)*cos(8*z-4*h)+.24*sin(6*z+7*h+phase)
      const swell=.92+.065*sin(4*x+phase+z)+.062*cos(5*z+2*h)+.047*sin(7*h+4*x)
      const d=r*(swell+(brain?.065:.26)*fold)
      const p=new V(root.x+d*x,root.y+d*h*.93+.29*r,root.z+d*z*.94)
      const ao=max(.09,.58+.46*h)*(.19+.85*fold)
      return [p,tone.clone().lerp(ivory,.18*fold**3).multiplyScalar(ao)]
    })
  }

  // Lateral buds spread outwards from a shaded common skeleton. Successive
  // whorls turn upwards and crowd one another, reducing their final radius.
  plates(root:V,r:number,tint:number,phase:number,detail:boolean){
    const count=detail?8:5
    this.skin(10,5,(u,a)=>{
      const d=r*(.19-.1*u)
      return [new V(root.x+d*cos(a),root.y+r*(.83*u-.13),root.z+d*sin(a)),new Color(tint).multiplyScalar(.22)]
    })
    for(let i=0;i<count;i++){
      const t=i/count,a=phase+2.4*i
      const w=r*(.68-.32*t+.08*cos(4*a)),tone=new Color(tint)
      this.skin(detail?60:16,detail?10:6,(u,b)=>{
        const f=min(1,u*2,(1-u)*2)
        const lobes=.11*sin(5*b+a)+.05*cos(9*b-2*a)+.027*sin(15*b+a)
        const wave=.16*sin(b-a)+.1*cos(4*b+a)+.055*cos(7*b-a)+.026*sin(14*b+f)
        const d=w*f*(1+lobes*f+.45*cos(b-a))
        const y=w*(f*(.23+wave*f)+.24*f*f*(t+.35))
        const p=new V(root.x+d*cos(b),root.y+y+r*(.72*t-.08)+w*(u<.5?-.12*(1-f)-.042:0),root.z+d*sin(b))
        const c=tone.clone().lerp(ivory,.58*f**15).multiplyScalar((u<.5?.28:1)*(.27+.83*f)*(.65+.61*t))
        return [p,c]
      },true)
    }
  }

  // The leader forks towards the light. Start each side shoot inside
  // its parent, taper the living ends and let young branchlets calcify.
  staghorn(root:V,r:number,tint:number,rand:Random,detail:boolean){
    const pigment=new Color(tint)
    const grow=(p:V,axis:V,l:number,w:number,age:number)=>{
      const side=new V(axis.y,-axis.x,0).normalize(),across=side.clone().cross(axis)
      const bend=side.clone().multiplyScalar(.26*(rand()-.5)).addScaledVector(across,.31*(rand()-.5))
      bend.y+=.19*(1-axis.y)
      const point=(u:number)=>p.clone().addScaledVector(axis,l*u).addScaledVector(bend,l*u*u)
      const end=age===0
      const tone=pigment.clone().multiplyScalar((end?1:.59)*(.78+.38*rand()))
      this.skin(detail?6:4,4,(u,a)=>{
        const f=min(1,1.32*u)
        const radius=w*(1-.41*f)*(1+.08*sin(3*a+6*f))
        const q=point(f).addScaledVector(side,radius*cos(a)).addScaledVector(across,radius*sin(a))
        if(u===1)q.copy(point(1)).addScaledVector(axis,.51*w)
        const c=tone.clone().lerp(ivory,end?.87*f**5:0).multiplyScalar(.49+.59*f)
        return [q,c]
      })
      if(!age)return
      const angle=rand()*tau
      for(let i=0;i<(detail?4:2);i++){
        const a=angle+2.4*i,f=i===0?.93:.23+.21*i
        const dir=axis.clone().multiplyScalar(i?.72:1).addScaledVector(side,.72*cos(a)).addScaledVector(across,.72*sin(a))
        dir.y+=.29+rand()*.38
        grow(point(f),dir.normalize(),l*(.53+.39*rand()),w*.71,age-1)
      }
    }
    for(let j=0;j<(detail?9:7);j++){
      const a=j*2.4+rand()*.4
      grow(root,new V(cos(a),.25+.09*j,sin(a)).normalize(),r*(.34+.22*rand()),r*.053,2)
    }
  }
}

// Short-range activation, longer-range inhibition. A periodic field lets
// the ridges divide and curl without imposing a seam on each colony.
function labyrinth(){
  const n=128,mask=n-1
  let seed=152
  let cells=Float32Array.from({length:n*n},()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648-1))
  let next=new Float32Array(n*n)
  const at=(x:number,y:number)=>cells[(y&mask)*n+(x&mask)]
  for(let step=0;step<28;step++){
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const near=at(i-1,j)+at(i+1,j)+at(i,j-1)+at(i,j+1)
      const far=at(i+4,j)+at(i-4,j)+at(i,j+4)+at(i,j-4)
        +at(i+3,j+3)+at(i+3,j-3)+at(i-3,j+3)+at(i-3,j-3)
      const a=.43*at(i,j)+.24*near-.087*far
      next[j*n+i]=a/Math.sqrt(.87+a*a)
    }
    const temp=next;next=cells;cells=temp
  }
  return (x:number,y:number)=>{
    const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j
    const a=(1-u)*at(i,j)+u*at(i+1,j),b=(1-u)*at(i,j+1)+u*at(i+1,j+1)
    return min(1,max(0,.5+.64*(a+(b-a)*v)))
  }
}
let pattern:ReturnType<typeof labyrinth>|undefined
function maze(x:number,y:number){
  pattern??=labyrinth()
  return pattern(x,y)
}
