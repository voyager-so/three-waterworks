import { Vector3, Vector4, type Matrix4, type Vector2 } from 'three/webgpu'
import { uniform, wgsl } from 'three/tsl'

/** Closed transverse perimeters in local metres, ordered stern to bow (+Z). */
export type HullSections=readonly (readonly {x:number;y:number;z:number}[])[]

const calm=()=>0

// Stamp the clipped area of each transverse section as a smooth elliptical
// pressure head. The compact kernel integrates to pi*width*length/3. The
// two face differences redistribute water via continuity, including when
// the hull heels at anchor. They do not add a height source or prop wash.
export const hullKernel=wgsl(`fn hullKernel(
    p:vec2f, dx:f32, axis:vec2f, station:vec4f, along:f32)->vec3f{
  let r=p-station.xy;
  let side=vec2f(axis.y,-axis.x);
  let s=(vec3f(dot(r,side))+dx*vec3f(0.,side))*station.z;
  let t=(vec3f(dot(r,axis))+dx*vec3f(0.,axis))*along;
  let shape=max(vec3f(0.),vec3f(1.)-s*s-t*t);
  return station.w*shape*shape;
}`)

function prepare(lines:HullSections,dx:number){
  if(!Array.isArray(lines)||lines.length<2||lines.length>16)throw RangeError(`pressureHull.length=${lines?.length} must be in [2,16]`)
  const rings=lines.map((line,i)=>{
    if(!Array.isArray(line)||line.length<3||line.length>128)throw RangeError(`pressureHull[${i}].length=${line?.length} must be in [3,128]`)
    const z=line[0].z
    if(i&&z<=lines[i-1][0].z)throw RangeError(`pressureHull[${i}] z=${z} must be > ${lines[i-1][0].z} (stern to bow)`)
    return line.map(({x,y,z:w})=>{
      if(!(Math.max(Math.abs(x),Math.abs(y),Math.abs(w))<=16)||w!==z)
        throw RangeError(`pressureHull[${i}] point=[${x},${y},${w}] must have coordinates in [-16,16] and z=${z}`)
      return new Vector3(x,y,w)
    })
  })
  return rings.map((points,i)=>{
    const z=points[0].z
    const weight=((rings[i+1]?.[0].z??z)-(rings[i-1]?.[0].z??z))*.5
    const length=Math.max(1.95*weight,1.35*dx,.35)
    return {points,weight,length,staged:new Vector4(0,0,0,0),next:new Vector4(0,0,0,0),prev:new Vector4(0,0,0,0),cell:uniform(new Vector4(0,0,0,0))}
  })
}

export class HullPressure{
  private readonly rings
  private readonly points:Vector3[]
  private readonly depth:Float64Array
  private readonly clipped:Vector3[]
  private readonly next=new Vector4(0,0,0,0)
  private readonly prev=new Vector4(0,0,0,0)
  private readonly pose=uniform(new Vector4(0,0,0,0))
  readonly uniforms
  readonly parameters
  readonly forcing
  get contact():Readonly<Vector4>{return this.next}

  constructor(lines:HullSections,private readonly dx:number){
    this.rings=prepare(lines,dx)
    const n=Math.max(...this.rings.map(r=>r.points.length))
    this.points=Array.from({length:n},()=>new Vector3())
    this.depth=new Float64Array(n)
    this.clipped=Array.from({length:2*n},()=>new Vector3())
    this.uniforms=[this.pose,...this.rings.map(r=>r.cell)]
    this.parameters=',pressurePose:vec4f'+this.rings.map((_,i)=>',section'+i+':vec4f').join('')
    const taps=this.rings.map((r,i)=>`head+=hullKernel(p,grid.x,pressurePose.zw,section${i},${1/r.length});`).join('\n    ')
    const support=dx+Math.max(...this.rings.flatMap(r=>r.points.map(p=>p.length()+Math.max(r.length,1.35*dx,1.3*Math.hypot(p.x,p.y)))))
    this.forcing=`
  if(dot(pressurePose.zw,pressurePose.zw)>.5 && all(abs(p-pressurePose.xy)<vec2f(${support}))){
    var head=vec3f(0.);
    ${taps}
    let push=9.81*(head.xx-head.yz)/grid.x;
    v+=dt*push;
    // Aerate the advancing shoulders, even under lateral drift.
    foam+=dt*2.4*smoothstep(.65,5.5,dot(push,boat0.zw));
  }`
  }

  set(matrix:Matrix4|null,height:(x:number,z:number)=>number=calm){
    if(!matrix){this.next.setScalar(0);this.prev.setScalar(0);return}
    const m=matrix.elements,l=Math.hypot(m[8],m[10])
    if(!m.every(Number.isFinite)||m[3]||m[7]||m[11]||m[15]!==1||l<.01||
        Math.abs(matrix.determinant()-1)>1e-5||[0,4,8].some(i=>Math.abs(Math.hypot(m[i],m[i+1],m[i+2])-1)>1e-5))
      throw RangeError('Expected a rigid, roughly upright hull transform')
    const fx=m[8]/l,fz=m[10]/l
    // Keep the last complete set of stamps on a failed height callback.
    const sections=this.rings
    for(const r of sections){
      const count=r.points.length
      for(let i=0;i<count;i++){
        const p=this.points[i].copy(r.points[i]).applyMatrix4(matrix)
        const h=height(p.x,p.z)-p.y
        if(!Number.isFinite(h))throw RangeError('Invalid hull water height')
        this.depth[i]=h
      }
      let n=0
      for(let i=0;i<count;i++){
        const j=(i+1)%count,a=this.depth[i],b=this.depth[j]
        if(a>0)this.clipped[n++].copy(this.points[i])
        if((a>0)!==(b>0))this.clipped[n++].lerpVectors(this.points[i],this.points[j],a/(a-b))
      }
      const o=this.clipped[0]
      let area=0,x=0,z=0,lo=Infinity,hi=-Infinity
      for(let i=0;i<n;i++){
        const a=this.clipped[i],b=this.clipped[(i+1)%n]
        const u=(a.x-o.x)*fz-(a.z-o.z)*fx
        const v=(b.x-o.x)*fz-(b.z-o.z)*fx
        const cross=u*(b.y-o.y)-v*(a.y-o.y)
        area+=cross
        x+=cross*((a.x-o.x)+(b.x-o.x))
        z+=cross*((a.z-o.z)+(b.z-o.z))
        lo=Math.min(lo,u);hi=Math.max(hi,u)
      }
      const width=Math.max(.65*(hi-lo),1.35*this.dx,.28)
      // Projected transverse area already includes the pitch cosine.
      // Soften the head to avoid near-critical forcing in the 0.9 m layer.
      const peak=.56*1.5*Math.abs(area)*r.weight/(Math.PI*r.length*width)
      if(Math.abs(area)>1e-9){
        r.staged.set(o.x+x/(3*area),o.z+z/(3*area),1/width,Math.min(.45,peak))
      }else{
        r.staged.set(m[12]+m[8]*r.points[0].z,m[14]+m[10]*r.points[0].z,1/width,0)
      }
    }
    for(const r of sections)r.next.copy(r.staged)
    this.next.set(m[12],m[14],fx,fz)
  }

  sample(back:number,origin?:Vector2){
    const a=this.prev,b=this.next,v=this.pose.value
    if(!b.z&&!b.w){v.setScalar(0);return}
    if(!(a.z||a.w)||Math.hypot(a.x-b.x,a.y-b.y)>=4||a.z*b.z+a.w*b.w<=0)back=0
    v.copy(b).lerp(a,back)
    const x=origin?.x??0,z=origin?.y??0,l=Math.hypot(v.z,v.w)
    v.set(v.x-x,v.y-z,v.z/l,v.w/l)
    for(const r of this.rings){
      const w=r.cell.value.copy(r.next).lerp(r.prev,back)
      w.x-=x;w.y-=z
    }
  }
  finish(){
    this.prev.copy(this.next)
    for(const r of this.rings)r.prev.copy(r.next)
  }
}
