import type { Node } from 'three/webgpu'

/** Mean sea level intersects a straight beach along the X axis at z = end.
 * Attenuate the bound ocean surface under the independent breaker geometry. */
export interface Shoreline {
  start:number
  end:number
  /** Optional local displacement of the rendered height, slopes and foam. */
  deform?:(xz:Node<'vec2'>,water:Node<'vec4'>)=>Node<'vec4'>
}

export function shorelineScale(z:number, shore?: Shoreline) {
  if (!shore) return 1
  const s=Math.max(0,Math.min(1,(z-shore.start)/(shore.end-shore.start)))
  return 1-s*s*(3-2*s)
}

export function shoreWGSL(shore?: Shoreline){
  if(!shore)return 'return vec4f(wave, foam);'
  const width=shore.end-shore.start
  if(!Number.isFinite(width)||!Number.isFinite(shore.start)||width<.01)throw new RangeError(`Shoreline start=${shore.start}, end=${shore.end} must be finite with end >= start + 0.01`)
  // Derivative of the product gives a continuous gradient at both edges.
  return `
    let u=clamp((p.y - ${shore.start}) / ${width},0.,1.);
    let m=1.-u*u*(3.-2.*u);
    let dz=-6.*u*(1.-u)/${width};
    return vec4f(wave*m + vec3f(0.,0.,wave.x*dz),foam*m);`
}

/** Product of the finite square patch fade and optional straight shoreline.
 * At a diagonal ridge use the symmetric derivative of max(abs(x),abs(z)). */
export function patchFade(x:number,z:number,start:number,end:number,shore?:Shoreline) {
  const ax=Math.abs(x),az=Math.abs(z)
  const u=Math.min(1,Math.max(0,(Math.max(ax,az)-start)/(end-start)))
  const w=1-u*u*(3-2*u)
  const m=shorelineScale(z,shore)
  const d=-6*u*(1-u)*m/(end-start)
  let dz=d*Math.sign(z)*(az>ax?1:az===ax?.5:0)
  if(shore){
    const width=shore.end-shore.start
    const s=Math.min(1,Math.max(0,(z-shore.start)/width))
    dz-=6*s*(1-s)*w/width
  }
  return {scale:w*m,dx:d*Math.sign(x)*(ax>az?1:ax===az?.5:0),dz}
}

export const patchFadeWGSL=`
fn patchFade(p:vec2f,start:f32,end:f32)->vec3f{
  let a=abs(p);
  let u=clamp((max(a.x,a.y)-start)/(end-start),0.,1.);
  let axis=vec2f(.5)+vec2f(.5,-.5)*sign(a.x-a.y);
  return vec3f(1.-u*u*(3.-2.*u),-6.*u*(1.-u)/(end-start)*axis*sign(p));
}`
