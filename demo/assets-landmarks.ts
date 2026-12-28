import { BufferAttribute, Color, Vector3 as V } from 'three/webgpu'
import { Batch } from './assets-geometry'

// One scalar tags terrain (0), rigid props (-1) and flexible foliage
// (distance from its attachment). Fill only the non-terrain ranges.
export class IslandBatch extends Batch {
  private spans:{first:number,end:number,origin?:V}[]=[]
  mark(first:number,origin?:V){
    this.spans.push({first,end:this.vertexCount,origin})
  }
  build(){
    const g=this.geometry(false),p=g.attributes.position
    const flex=new Float32Array(p.count)
    const v=new V()
    for(const {first,end,origin} of this.spans){
      for(let i=first;i<end;i++)flex[i]=origin?v.fromBufferAttribute(p,i).distanceTo(origin):-1
    }
    g.setAttribute('flex',new BufferAttribute(flex,1))
    return g
  }
}

// Paired, swept leaflets. Older fronds hang down past the crown.
export function palm(b:IslandBatch,p:V,h:number,seed:number) {
  const {sin,cos}=Math
  const phase=seed+p.z*.71+p.x*.39
  const trunk=(u:number)=>p.clone().add(new V(h*(.18*sin(phase)*u+.15*u*u),u*h,-.19*cos(seed)*u*h))
  const first=b.vertexCount
  for(let i=0;i<7;i++){
    const u=i/7
    b.rod(trunk(u),trunk(u+1/7),h*(.025-.012*u),i%2?0x64462c:0x765237,h*(.026-.012*u),6)
  }
  b.mark(first)
  const top=trunk(1),crown=b.vertexCount
  for(let i=0;i<12;i++){
    const a=phase+2.4*i+.26*sin(i*5+seed),d=new V(cos(a),0,sin(a)),side=new V(-d.z,0,d.x)
    const reach=.34+.23*sin(i*.31)+.081*cos(a*3),lift=.72-.061*i+.093*sin(a)
    const at=(u:number)=>{
      const q=top.clone().addScaledVector(d,h*u*reach).addScaledVector(side,h*.063*sin(a)*u*u)
      q.y+=h*(u*lift-.46*u*u)
      return q
    }
    const tint=new Color(i>8?0x536324:0x81a337).multiplyScalar(.75+.26*cos(a)-.03*i)
    for(let j=0;j<11;j++){
      const u=j/11,q=at(u),end=at((j+1)/11)
      for(const s of [-1,1]){
        const f=sin(j*13.7+s*2.3+a)
        const width=h*(.008+.078*sin(Math.PI*u)**.78)*(.93+.19*f)
        const tip=q.clone().lerp(end,1.17+.24*f).addScaledVector(side,s*width)
        tip.y-=width*(.69+.27*cos(a+s)+.17*f)
        const edge=tip.clone().lerp(end,.21).addScaledVector(d,h*reach*(.072+.022*f))
        const light=tint.clone().multiplyScalar(.47+.62*u+.17*s*sin(a)+.15*f)
        b.vertex(q,tint);b.vertex(end,tint);b.vertex(edge,light)
        b.vertex(q,tint);b.vertex(edge,light);b.vertex(tip,light)
      }
    }
  }
  b.mark(crown,top)
}

export function lighthouse(b:Batch,p:V) {
  const at = (y:number) => new V(p.x,p.y+y,p.z)
  const red=0xa62614, iron=0x252331, white=0xd2d4cb
  const ring = (y:number,top:number,r:number,c:number,r2=r) => b.rod(at(y),at(top),r,c,r2,24)
  ring(-1.92,.32,.92,0x575866,.88)
  ring(.32,1.93,.76,white,.615)
  ring(1.93,2.72,.62,red,.55)
  ring(2.72,3.46,.56,white,.49)
  ring(3.46,3.65,.49,iron,.76)
  ring(3.65,3.73,.76,iron)
  ring(3.73,3.87,.43,red)
  ring(3.87,4.53,.367,0xffd87c)
  ring(4.53,4.62,.495,iron)
  ring(4.62,4.99,.48,red,.035)
  ring(4.99,5.45,.032,iron,.008)
  for(let i=0;i<12;i++) {
    const a=i*Math.PI/6
    const rim = (y:number,r:number,t=a) => at(y).add(new V(r*Math.cos(t),0,r*Math.sin(t)))
    b.rod(rim(3.7,.73),rim(4.11,.73),.019,iron)
    b.rod(rim(4.11,.73),rim(4.11,.73,a+Math.PI/6),.021,iron)
    if(i%2===0) b.rod(rim(3.85,.367),rim(4.56,.367),.024,iron)
    if(i%3===0) for(const h of [1.1,3.1]) {
      const r=.77-.09*h
      b.rod(rim(h-.15,r),rim(h+.15,r-.03),.085,iron)
    }
  }
}

/** Cypress silhouettes on the warm evening headlands. */
export function cypress(b:Batch,p:V,h:number) {
  const center=p.clone().add(new V(0,h*.52,0))
  const tip=p.clone().add(new V(.07*h,h,-.017*h))
  b.rod(p,center,h*.029,0x241723)
  b.rod(p.clone().lerp(center,.63),center,h*.042,0x1b1a25,h*.096)
  b.rod(center,tip,h*.096,0x27232e,h*.009)
}
