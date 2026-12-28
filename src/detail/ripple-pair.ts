import type { Node } from 'three/webgpu'
import { float, texture, vec2, vec3 } from 'three/tsl'
import { rippleSet } from './ripples.js'

/** Incommensurate periods and rotated grids keep the two lattices from
 * locking together. Rotate the sampled slopes back into world space.
 * Derivative-based anisotropic filtering resolves cross-crest ripples
 * even when one pixel spans several wavelengths along the view ray. */
export function createRipplePair(windSpeed:number,direction:number,size:256|512,fetch?:number){
  // Bluewater resolves displacement down to 24 cm. The analytic
  // coastal swell ends at 1.1 m, so extend both tiles to bridge it.
  const layers=fetch!==undefined?[
    {tile:.68,angle:.37,minWavelength:.01,maxWavelength:.065},
    {tile:2.43,angle:-.61,minWavelength:.065,maxWavelength:.24},
  ]:[
    {tile:.63,angle:.37,minWavelength:.005,maxWavelength:.1},
    {tile:6.47,angle:-.61,minWavelength:.1,maxWavelength:1.1},
  ]
  const {maps,update,dispose}=rippleSet(size,layers.map(({angle,...band})=>
    ({...band,windSpeed,direction:direction-angle,fetch:fetch??100000})))
  const [fine,broad]=maps.map((map,i)=>{
    const {angle,tile}=layers[i]
    map.slope.anisotropy=4
    const x=vec2(Math.cos(angle),Math.sin(angle)),z=vec2(-Math.sin(angle),Math.cos(angle))
    function sample(p:Node<'vec2'>,receiver=false){
      const uv=vec2(p.dot(x),p.dot(z)).div(tile).add(.5/size)
      const tap=texture(map.slope,uv)
      const s=receiver?tap.level(float(Math.log2(.045*size/tile))):tap
      return vec3(x.mul(s.x).add(z.mul(s.y)),s.w.sub(s.xy.dot(s.xy)).max(0))
    }
    return {sample}
  })
  return {
    energy:maps[0].energy+maps[1].energy,
    sample(p:Node<'vec2'>,visibility?:Node<'float'>){
      const a=fine.sample(p),b=broad.sample(p)
      // Exposure across moving crests removes some resolved fine slope.
      // Add its missing second moment to the lobe instead.
      const filtered=visibility
        ?vec3(a.xy.mul(visibility),a.z.add(a.xy.dot(a.xy).mul(visibility.mul(visibility).oneMinus())))
        :a
      // Independent phases add in variance, not standard deviation.
      return filtered.add(b)
    },
    // A tiny normal change moves a refracted hit many pixels on the bed.
    // Filter slopes over a 4.5 cm patch, leaving the bed sample itself sharp.
    transmitted(p:Node<'vec2'>){
      return broad.sample(p,true).xy.mul(.86)
    },
    update,dispose,
  }
}
