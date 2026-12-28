// Tiny flat-shaded triangle batcher for the original procedural demo assets.
// Build one mesh per independently moving part, not one draw per detail.
import { BufferGeometry, BufferAttribute, Color, Vector3 as V } from 'three/webgpu'

export type Tint = number | Color
export class Batch {
  private positions: Float32Array
  private colors: Float32Array
  private cursor = 0
  constructor(triangles=2048) {
    this.positions = new Float32Array(triangles*9)
    this.colors = new Float32Array(triangles*9)
  }
  get vertexCount(){return this.cursor/3}
  private color = new Color()
  private fog = new Color()
  private mix = 0
  setHaze(tint: Color, strength: number) {
    this.fog.copy(tint)
    this.mix = strength
  }
  vertex(p: V, tint: Tint) {
    const c = this.color.set(tint)
    if (this.mix) c.lerp(this.fog,this.mix)
    const i=this.cursor
    if(i===this.positions.length) {
      const positions = new Float32Array(i*2), colors = new Float32Array(i*2)
      positions.set(this.positions)
      colors.set(this.colors)
      this.positions=positions
      this.colors=colors
    }
    this.positions[i]=p.x
    this.positions[i+1]=p.y
    this.positions[i+2]=p.z
    this.colors[i]=c.r
    this.colors[i+1]=c.g
    this.colors[i+2]=c.b
    this.cursor+=3
  }
  tri(a: V, b: V, c: V, tint: Tint) {
    this.vertex(a, tint)
    this.vertex(b, tint)
    this.vertex(c, tint)
  }
  quad(a: V, b: V, c: V, d: V, tint: Tint) {
    this.tri(a,b,c,tint)
    this.tri(c,d,a,tint)
  }
  // Tapered revolved profile between arbitrary points, including end caps.
  rod(a: V, b: V, r: number, tint: Tint, end = r, n = 8) {
    const axis = b.clone().sub(a).normalize()
    const side = new V(0,1,0)
    if (Math.abs(axis.y) > 0.95) side.set(1,0,0)
    side.cross(axis).normalize()
    const up = axis.clone().cross(side)
    const at = (i: number) => {
      const t = i * 2 * Math.PI / n
      return side.clone().multiplyScalar(Math.cos(t)).addScaledVector(up, Math.sin(t))
    }
    for (let i = 0; i < n; i++) {
      const u = at(i), v = at(i + 1)
      const p = a.clone().addScaledVector(u,r), q = a.clone().addScaledVector(v,r)
      const s = b.clone().addScaledVector(u,end), t = b.clone().addScaledVector(v,end)
      this.quad(p,q,t,s,tint)
      this.tri(a,q,p,tint)
      this.tri(b,s,t,tint)
    }
  }
  geometry(lit=true) {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(this.positions.subarray(0,this.cursor),3))
    geo.setAttribute('color', new BufferAttribute(this.colors.subarray(0,this.cursor),3))
    if(lit) geo.computeVertexNormals()
    return geo
  }
}

// Preserve creases on fittings. Only vertices explicitly placed on a
// continuous shell share the supplied normals across triangle boundaries.
export class ShellBatch extends Batch {
  private normals=new Map<number,V>()
  smooth(p:V,tint:Tint,n:V){
    this.normals.set(this.vertexCount,n)
    this.vertex(p,tint)
  }
  build(){
    const g=this.geometry()
    for(const [i,n] of this.normals)g.attributes.normal.setXYZ(i,n.x,n.y,n.z)
    return g
  }
}
