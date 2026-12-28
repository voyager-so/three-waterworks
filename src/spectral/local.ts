import type { Node } from 'three/webgpu'
import {patchFadeWGSL} from "../shoreline.js"
import { wgsl, floor, fract, storage, uint, wgslFn } from 'three/tsl'
import type { InteractionField } from '../interaction.js'

/** Bilinear local field at the displaced world position, evaluated per vertex. */
export function createLocalSampler(pool:InteractionField){
  const {size,field}=pool
  const sample=wgslFn(`fn offshoreState(
    p:vec2f,f:vec2f,a:vec4f,b:vec4f,c:vec4f,d:vec4f
  )->vec4f{
    let mixCell=mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
    let grad=vec2f(mix(b.x-a.x,d.x-c.x,f.y),mix(c.x-a.x,d.x-b.x,f.x));
    let fade=patchFade(p,${pool.moving?"23.,28.":"28.,32."});
    return vec4f(mixCell.x,grad*f32(${(size-1)/64}),mixCell.w)*fade.x+vec4f(0.,mixCell.x*fade.yz,0.);
  }`,[wgsl(patchFadeWGSL)])
  const cells=storage(field,'vec4').toReadOnly()
  return (point:Node<'vec2'>)=>{
    const local=pool.moving?point.sub(pool.origin):point
    const grid=local.add(32).mul((size-1)/64).clamp(0,size-1.0001)
    const ij=floor(grid)
    const i=uint(ij.y.mul(size).add(ij.x))
    const relative=pool.focus?point.sub(pool.focus):point
    return sample(relative,fract(grid),cells.element(i),cells.element(i.add(uint(1))),
      cells.element(i.add(uint(size))),cells.element(i.add(uint(size+1)))) as Node<'vec4'>
  }
}

export function localDisturbance(pool:InteractionField,point:Node<'vec2'>){
  return createLocalSampler(pool)(point)
}
