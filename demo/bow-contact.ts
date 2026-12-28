import type { Node } from 'three/webgpu'
import { cameraPosition, texture, vec2, vec3, wgslFn } from 'three/tsl'
import type { InteractionField } from '../src/interaction'
import type { createWaveBands } from '../src/spectral/bands'
import { createLocalSampler } from '../src/spectral/local'

type Bands = ReturnType<typeof createWaveBands>

// The offshore lattice is anchored at multiples of 1/8 m. Each quad
// shares the (1,0) to (0,1) diagonal. Interpolate full displaced vertices:
// when chop folds over, there may be several heights at the same XZ.
const triangle=wgslFn(`fn bowTriangle(f:vec2f,a:vec3f,b:vec3f,c:vec3f)->vec3f{
  let farCorner=max(0.,f.x+f.y-1.);
  return a*abs(1.-f.x-f.y)+b*(f.x-farCorner)+c*(f.y-farCorner);
}`)

/** Pin the foam ribbon to the same triangles as the near spectral grid.
 * Outside the dense camera patch this is an approximation to the smooth
 * wave surface. The interaction field remains in displaced world space. */
export function bowContact(patch:Node<'vec2'>,bands:Bands,pool?:InteractionField){
  const local=pool?createLocalSampler(pool):null
  function vertex(p:Node<'vec2'>){
    const distance=p.sub(cameraPosition.xz).length()
    const [a,b,c]=bands.bands.map(({shape,length,size})=>{
      const lod=distance.div(length*.35).max(1).log2()
      return texture(shape,p.div(length).add(.5/size)).level(lod).xyz
    })
    const base=vec3(p.x,0,p.y).add(a).add(b).add(c)
    if(!local)return base
    const wake=local(base.xz)
    return base.add(vec3(0,wake.x,0))
  }
  const grid=patch.mul(8)
  const cell=grid.floor().div(8)
  const f=grid.fract()
  const corner=f.x.add(f.y).greaterThan(1).select(.125,0)
  return triangle({f,a:vertex(cell.add(corner)),b:vertex(cell.add(vec2(.125,0))),
    c:vertex(cell.add(vec2(0,.125)))}) as Node<'vec3'>
}
