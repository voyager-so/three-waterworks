import {
  HalfFloatType, LinearFilter, LinearMipmapLinearFilter, StorageBufferAttribute,
  StorageTexture, Vector3, type Node, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, atomicAdd, atomicExchange, float, floor, fract, instanceIndex, storage,
  texture, textureStore, uint, uniform, uvec2, vec2, vec4, wgslFn,
} from 'three/tsl'
import type { InteractionField } from './interaction.js'
import {bindLighting,type WaterLightingOptions} from './lighting.js'
import { SUN, swellWGSL } from './waves.js'

// Four horizontal receivers in one RGBA map, sampled in coordinates sheared
// along the refracted solar direction. A point on a flat-water ray has the
// same UV at every depth, so interpolating depths preserves the projection.
const size = 384
const photons = size * 2
export const reefSpan = 42
const fixed = 1024
const depths = [1.5, 4.25, 7, 9.75]
const indexRatio = 1 / 1.333
const sun = new Vector3(...SUN.reef).normalize()
const vertical = Math.sqrt(1 - (1 - sun.y * sun.y) * indexRatio ** 2)
const reefDown = vec2(-sun.x * indexRatio / vertical, -sun.z * indexRatio / vertical)
export const reefPivot = 5.5

export const reefIrradianceWGSL: string = `fn reefIrradiance(p:vec3f,flux:vec4f)->f32{
  let depth=-p.y;
  let u=clamp((depth-1.5)/2.75,0.,3.);
  let value=mix(mix(flux.x,flux.y,min(u,1.)),mix(flux.z,flux.w,max(u-2.,0.)),saturate(u-1.));
  let edge=1.-smoothstep(14.,16.,max(abs(p.x),abs(p.z)));
  let fade=smoothstep(.0,1.5,depth)*(1.-smoothstep(9.75,12.,depth));
  return mix(1.,min(value,7.),edge*fade);
}`
const irradiance = wgslFn(reefIrradianceWGSL)

/** Refracted sunlight for the analytic reef swell and a live interaction
 * field. Update after stepping the water. Light returns a relative direct
 * irradiance multiplier near one. It excludes absorption and occlusion. */
export function createCaustics(interaction: InteractionField, options:{lighting?:WaterLightingOptions}={}) {
  const source=bindLighting(options.lighting)?.sun
  const down=source?source.xz.mul(-indexRatio).div(source.y.pow(2).sub(1).mul(indexRatio**2).add(1).sqrt()):reefDown
  const centre=down.mul(-reefPivot)
  const time = uniform(0)
  const bins = new StorageBufferAttribute(new Uint32Array(size * size * 4), 1)
  const energy = storage(bins, 'uint').toAtomic()
  const water = storage(interaction.field, 'vec4').toReadOnly()
  const map = new StorageTexture(size, size)
  map.type = HalfFloatType
  map.magFilter = LinearFilter
  map.minFilter = LinearMipmapLinearFilter
  map.generateMipmaps = true
  const grid = (interaction.size - 1) / 64
  const trace = wgslFn(`fn reefPhoton(p:vec2f,t:f32,f:vec2f,a:vec4f,b:vec4f,c:vec4f,d:vec4f${source?",sun:vec3f":""})->vec4f{
    var swell=vec3f(0.);
    ${swellWGSL('reef')}
    let cell=mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
    let grad=vec2f(mix(b.x-a.x,d.x-c.x,f.y),mix(c.x-a.x,d.x-b.x,f.x));
    let slope=swell.yz+grad*${grid};
    let normal=normalize(vec3f(-slope.x,1.,-slope.y));
    ${source?'':`let sun=normalize(vec3f(${SUN.reef.join(',')}));`}
    let ray=refract(-sun,normal,${indexRatio});
    // Projected area of the sloping water facet, including reduced
    // transmission at grazing angles and attenuation under surface foam.
    let cosine=saturate(dot(sun,normal));
    let area=cosine/(normal.y*max(.05,sun.y))*smoothstep(0.,.05,sun.y);
    let power=area*(1.-pow(1.-cosine,5.))*(1.-.82*cell.w);
    return vec4f(ray.xz/max(.15,-ray.y),swell.x+cell.x,power);
  }`)
  const cast = Fn(() => {
    const i = instanceIndex
    const tile = vec2(float(i.mod(uint(photons))), float(i.div(uint(photons))))
    const p = tile.add(.5).div(photons).sub(.5).mul(reefSpan).add(centre).toVar()
    const location = p.add(32).mul(grid)
    const ij = floor(location)
    const j = uint(ij.y.mul(interaction.size).add(ij.x))
    const cell = (offset: number) => water.element(j.add(uint(offset)))
    const ray = (trace({ ...(source?{sun:source}:{}),p, t: time, f: fract(location), a: cell(0), b: cell(1),
      c: cell(interaction.size), d: cell(interaction.size + 1) }) as Node<'vec4'>).toVar()
    const base = p.sub(centre).add(ray.xy.mul(ray.z)).toVar()
    const delta = ray.xy.sub(down).toVar()
    // Bilinear splats accumulate both branches at a fold. Unsigned fixed
    // point avoids float atomic extensions. Four incident rays per texel.
    for (let layer = 0; layer < 4; layer++) {
      const hit = base.add(delta.mul(depths[layer])).mul(size / reefSpan).add(size * .5 - .5)
        .clamp(0, size - 1.001).toVar()
      const pixel = floor(hit)
      const k = uint(pixel.y.mul(size).add(pixel.x).add(layer * size * size))
      const f = fract(hit)
      const add = (offset: number, weight: Node<'float'>) => {
        atomicAdd(energy.element(k.add(uint(offset))), uint(weight.mul(ray.w).mul(fixed).add(.5)))
      }
      add(0, f.x.oneMinus().mul(f.y.oneMinus()))
      add(1, f.x.mul(f.y.oneMinus()))
      add(size, f.x.oneMinus().mul(f.y))
      add(size + 1, f.x.mul(f.y))
    }
  })().compute(photons * photons).setName('Refract sunlight into the reef')
  const resolve = Fn(() => {
    const i = instanceIndex
    const read = (layer: number) =>
      float(atomicExchange(energy.element(i.add(uint(layer * size * size))), uint(0)))
    const flux = vec4(read(0), read(1), read(2), read(3)).div(4 * fixed)
    textureStore(map, uvec2(i.mod(uint(size)), i.div(uint(size))), flux).toWriteOnly()
  })().compute(size * size).setName('Resolve caustics and clear photon bins')
  const passes = [cast, resolve]
  let disposed = false
  return {
    /** Borrowed RGBA depth layers, in sun-sheared coordinates. */
    get irradianceMap() { return map },
    get time(){return time.value},
    sample(p: Node<'vec3'>) {
      const uv = p.xz.add(down.mul(p.y)).sub(centre).div(reefSpan).add(.5)
      return irradiance({ p, flux: texture(map, uv) }) as Node<'float'>
    },
    update(renderer: WebGPURenderer, t: number) {
      if (disposed) throw Error('Caustics have been disposed')
      if (!Number.isFinite(t)) throw RangeError('Invalid caustic time')
      time.value = t
      renderer.compute(passes)
    },
    dispose() {
      if (disposed) return
      disposed = true
      cast.dispose()
      resolve.dispose()
      bins.dispose()
      map.dispose()
    },
  }
}
