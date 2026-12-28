import { Vector4, Vector2, type Node } from 'three/webgpu'
import { floor, fract, mat4, mix, storage, uint, uniform, varying, vec2, vec4, wgsl } from 'three/tsl'
import type { InteractionField } from './interaction.js'

/** Fixed, open-water interaction grid borrowed from createOcean. */
export type DiveField=Pick<InteractionField,'field'|'size'>

// Position in the 4x4 block, not a texture UV. Match the anti-diagonal
// split of PlaneGeometry's two indexed triangles in each ocean quad.
export const cutWGSL=wgsl(`
fn diveCut(p:vec2f,origin:vec2f,h:mat4x4f,tangent:f32)->f32{
  let grid=(p+32.)*4.-origin;
  let cell=vec2i(clamp(floor(grid),vec2f(0.),vec2f(2.)));
  let q=clamp(grid-vec2f(cell),vec2f(0.),vec2f(1.));
  let a=h[cell.y][cell.x];
  let b=h[cell.y][cell.x+1];
  let c=h[cell.y+1][cell.x];
  let d=h[cell.y+1][cell.x+1];
  let level=a+dot(vec2f(b-a,c-a),q)+max(0.,q.x+q.y-1.)*(a-b-c+d);
  return select(tangent,level,all(grid>=vec2f(0.))&&all(grid<=vec2f(3.)));
}`)

/** Gather in the fullscreen vertex shader. Every vertex fetches the same
 * block, so the fragment shader can index it without per-pixel buffer I/O.
 * Heights are laid out as one matrix column per row of the ocean grid. */
export function createDiveStencil({size,field}:DiveField){
  if(!Number.isInteger(size)||size<2||field.itemSize!==4||field.count!==size*size)
    throw RangeError('Expected one vec4 per interaction grid cell')
  const origin=uniform(new Vector2())
  const rows=()=>Array.from({length:4},()=>uniform(new Vector4()))
  const base=rows(),weight=rows()
  const cells=storage(field,'vec4').toReadOnly()
  function tap(x:number,z:number){
    const grid=origin.add(vec2(x,z))
    if(size===257)return cells.element(uint(grid.y.mul(257).add(grid.x))).x
    // At other resolutions the ocean resamples this field at its vertices.
    const ij=grid.mul((size-1)/256).min(size-1.0001)
    const f=fract(ij),a=floor(ij)
    const i=uint(a.y.mul(size).add(a.x))
    return mix(
      mix(cells.element(i).x,cells.element(i.add(uint(1))).x,f.x),
      mix(cells.element(i.add(uint(size))).x,cells.element(i.add(uint(size+1))).x,f.x),f.y)
  }
  const row=(j:number)=>varying(base[j].add(weight[j]
    .mul(vec4(tap(0,j),tap(1,j),tap(2,j),tap(3,j))))) as Node<'vec4'>
  const heights=mat4(row(0),row(1),row(2),row(3))
  const start=(v:number)=>Math.max(0,Math.min(253,Math.floor((v+32)*4)-1))
  return {
    args:{origin,heights},
    update(x:number,z:number,elevation:(x:number,z:number)=>number){
      origin.value.set(start(x),start(z))
      for(let j=0;j<4;j++)for(let i=0;i<4;i++){
        const px=(origin.value.x+i)*.25-32,pz=(origin.value.y+j)*.25-32
        const u=Math.max(0,(Math.max(Math.abs(px),Math.abs(pz))-28)*.25)
        base[j].value.setComponent(i,elevation(px,pz))
        weight[j].value.setComponent(i,1-u*u*(3-2*u))
      }
    },
  }
}
