/** Lengths in meters, times in seconds, +Y up. Angles start at +X and rotate toward +Z. */
import type { SurfaceSample } from './water-sample.js'

export type WaterStyle = 'reef' | 'storm' | 'sunset'

export const SUN: Record<WaterStyle, readonly [number, number, number]> = {
  reef: [-0.60, 0.64, -0.48],
  storm: [-0.26, 0.37, -0.90],
  sunset: [-0.66, 0.104, -0.745],
}

type Component = {
  kx: number
  kz: number
  omega: number
  amplitude: number
  phase: number
}

// Keep the phases deterministic between CPU probes and shader vertices. Two
// opposing trains prevent parallel crests. Use deep-water dispersion, ω²=gk.
export const spectrum: Component[] = [
  [17.1, 0.210, 62, 1.30],
  [11.8, 0.132, 27, 3.35],
  [ 7.7, 0.098, 83, 0.77],
  [ 5.9, 0.067, 145, 4.85],
  [ 4.3, 0.050, 32, 4.00],
  [ 3.2, 0.036, 96, 0.25],
  [ 2.5, 0.026, -7, 2.16],
  [ 1.8, 0.021, 54, 3.65],
  [ 1.4, 0.015, 104, 2.72],
  [ 1.1, 0.012, 160, 1.88],
].map(([length, amplitude, angle, phase]) => {
  const k = 2 * Math.PI / length
  const radians = angle * Math.PI / 180
  return { kx: k * Math.cos(radians), kz: k * Math.sin(radians),
    omega: Math.sqrt(9.81 * k), amplitude, phase }
})

export const gain: Record<WaterStyle, number> = { reef: 0.67, storm: 1.84, sunset: 0.88 }
export const sharpness = 0.14

/**
 * Background swell at (x,z), without the interaction grid or subpixel ripples.
 * A small phase-locked second harmonic sharpens peaks without horizontally
 * displacing vertices, so gameplay queries need no iterative inversion.
 */
export function sampleWaves(x: number, z: number, time: number, style: WaterStyle): number {
  let h = 0
  for (const { kx, kz, omega, amplitude, phase } of spectrum) {
    const s = Math.sin(kx * x + kz * z - omega * time + phase)
    h += amplitude * (s + sharpness * (2 * s * s - 1))
  }
  return h * gain[style]
}

/** Generates the matching analytic height and horizontal derivatives for the vertex stage. */
export function swellWGSL(style: WaterStyle): string {
  return spectrum.map(({kx, kz, omega, amplitude, phase}) => `{
    let k = vec2f(${kx}, ${kz});
    let a = dot(p, k) - t * ${omega} + ${phase};
    let s = sin(a);
    let h = s + ${sharpness} * (2.0 * s * s - 1.0);
    let slope = k * cos(a) * (1.0 + ${4 * sharpness} * s);
    swell += ${amplitude * gain[style]} * vec3f(h, slope);
  }`).join('\n')
}

/**
 * Horizontal orbital velocity at mean sea level from the three dominant
 * deep-water waves, v = A ω sin(k·p - ωt + φ) k̂. Reuse the surface phases
 * so a crest at the rocks coincides with the local impact and foam source.
 * Short waves and nonlinear harmonics are omitted in the interaction pass.
 */
export function orbitalWGSL(style: WaterStyle): string {
  return spectrum.slice(0,3).map(({kx,kz,omega,amplitude,phase}) => {
    const speed = omega * amplitude * gain[style] / Math.hypot(kx,kz)
    return `orbital += vec2f(${kx*speed},${kz*speed}) *
      sin(dot(p,vec2f(${kx},${kz})) - t * ${omega} + ${phase});`
  }).join('\n')
}

/** Surface motion at a fixed world coordinate. Horizontal flow is the
 * linear orbital estimate at mean sea level. Vertical velocity is the
 * exact time derivative of the sharpened graph, not a parcel trajectory. */
export function sampleWavesAt(x:number,z:number,time:number,style:WaterStyle,
  scale=1,scaleGradientZ=0,scaleGradientX=0):SurfaceSample{
  if(![x,z,time,scale,scaleGradientZ,scaleGradientX].every(Number.isFinite)||!Object.hasOwn(gain,style))
    throw RangeError('Invalid wave sample')
  let h=0,hx=0,hz=0,vx=0,vy=0,vz=0
  for(const {kx,kz,omega,amplitude,phase} of spectrum){
    const a=kx*x+kz*z-omega*time+phase
    const s=Math.sin(a)
    const slope=amplitude*Math.cos(a)*(1+4*sharpness*s)
    h+=amplitude*(s+sharpness*(2*s*s-1))
    hx+=slope*kx
    hz+=slope*kz
    vy-=slope*omega
    const flow=amplitude*s*omega/Math.hypot(kx,kz)
    vx+=flow*kx
    vz+=flow*kz
  }
  const g=gain[style]*scale
  const dx=hx*g+h*gain[style]*scaleGradientX,dz=hz*g+h*gain[style]*scaleGradientZ
  const ny=1/Math.hypot(dx,1,dz)
  return {
    height:h*gain[style]*scale,
    velocity:{x:vx*g,y:vy*g,z:vz*g},
    normal:{x:-dx*ny,y:ny,z:-dz*ny},
  }
}
