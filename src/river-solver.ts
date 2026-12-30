/**
 * Reference depth-averaged Saint-Venant solver in SI units. One texel per
 * cell, packed as (depth h, discharge h*u, discharge h*v, bed elevation).
 * X increases across a row, +Z downstream. Cell centres on the default grid
 * are (-16 + (i + .5) dx, -32 + (j + .5) dx).
 */
export interface RiverOptions {
  width: number
  height: number
  dx: number
  /** Manning roughness coefficient. Zero disables bed friction. */
  manning: number
  /** Prescribed free surface elevation. Omit to reflect at the upstream end. */
  inletStage?: number
  inletSpeed: number
  /** Omit for transmissive (zero-gradient) outflow. */
  outletStage?: number
  outletClosed: boolean
  /** Transverse barrier. Row is the first downstream row (zero-based).
   * The open interval [left,right] uses metres from the grid centre.
   * Equal endpoints form a watertight wall. */
  sluice?: {row:number; left:number; right:number}
}

export const RIVER_DEFAULTS: Readonly<RiverOptions> = Object.freeze({
  width: 128, height: 256, dx: .25, manning: .035,
  inletSpeed: 2.5, outletClosed: false,
})

/** Convert gate edges to cell units once for both solvers. */
export function aperture(width:number,height:number,dx:number,gate:NonNullable<RiverOptions['sluice']>){
  const limit=width*dx*.5
  if(!gate||!Number.isInteger(gate.row)||gate.row<1||gate.row>=height||
     !Number.isFinite(gate.left)||!Number.isFinite(gate.right)||gate.left>gate.right||
     gate.left < -limit||gate.right>limit)throw RangeError('Invalid sluice row or opening')
  return {row:gate.row,left:width*.5+gate.left/dx,right:width*.5+gate.right/dx}
}

const G = 9.81
const DRY = .0001

/** Row-major cells packed as depth, X/Z discharge and bed elevation. */
export type RiverState=Float32Array
export interface RiverStateOptions {velocityZ?:number}

export function createRiverState(bed:Float32Array,surface:number|Float32Array,{velocityZ=0}:RiverStateOptions={}){
  if (typeof surface !== 'number' && surface.length !== bed.length) {
    throw new RangeError('Expected one surface elevation per bed cell')
  }
  const state = new Float32Array(4 * bed.length)
  for (let i = 0; i < bed.length; i++) {
    const stage = typeof surface === 'number' ? surface : surface[i]
    const h = Math.max(0, stage - bed[i])
    if (!Number.isFinite(h + bed[i] + stage + velocityZ)) throw new RangeError('Invalid river state')
    state[i * 4] = h
    state[i * 4 + 2] = h > DRY ? h * velocityZ : 0
    state[i * 4 + 3] = bed[i]
  }
  return state
}

/** Conservative positivity bound for the explicit unsplit update on a
 * square grid. Include ghost wave speeds for prescribed boundary stages.
 * A safety factor < 1 leaves margin for acceleration and rounding. */
export function riverTimeStep(src: Float32Array, options: Partial<RiverOptions> = {}) {
  const { width, dx, inletStage, inletSpeed, outletStage, outletClosed } = { ...RIVER_DEFAULTS, ...options }
  let sx = 0, sz = 0
  for (let i = 0; i < src.length; i += 4) {
    const h = src[i]
    const c = Math.sqrt(G * h)
    const u = Math.abs(src[i + 1]) / Math.max(h, DRY)
    const v = Math.abs(src[i + 2]) / Math.max(h, DRY)
    sx = Math.max(sx, u + c)
    sz = Math.max(sz, v + c)
    if (i < 4 * width && inletStage !== undefined) {
      sx = Math.max(sx, Math.sqrt(G * Math.max(0, inletStage - src[i + 3])))
      sz = Math.max(sz, Math.abs(inletSpeed) + Math.sqrt(G * Math.max(0, inletStage - src[i + 3])))
    }
    if (i >= src.length - 4 * width && !outletClosed && outletStage !== undefined) {
      sx = Math.max(sx, u + Math.sqrt(G * Math.max(0, outletStage - src[i + 3])))
      sz = Math.max(sz, v + Math.sqrt(G * Math.max(0, outletStage - src[i + 3])))
    }
  }
  // A grid with no water carries no wave speed, so the bound is unbounded.
  // Fall back to the solver's own dry depth to keep the step finite.
  return dx / Math.max(sx + sz, Math.sqrt(G * DRY))
}

/**
 * Advance one first-order finite-volume step. Use a distinct output buffer
 * and dt <= riverTimeStep(). Side walls reflect normal momentum. A prescribed
 * stage supplies a ghost state, so actual discharge follows the numerical flux.
 */
export function stepRiver(src: Float32Array, dst: Float32Array, dt: number,
  options: Partial<RiverOptions> = {}) {
  const { width, height, dx, manning, inletStage, inletSpeed, outletStage, outletClosed } =
    { ...RIVER_DEFAULTS, ...options }
  const stride = width * 4
  if (src.length !== stride * height || dst.length !== src.length ||
      !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 ||
      (src.buffer === dst.buffer && Math.abs(src.byteOffset - dst.byteOffset) < src.byteLength)) {
    throw new RangeError('Expected distinct RGBA river grids matching width and height')
  }
  if (![dx, manning, dt, inletSpeed, inletStage ?? 0, outletStage ?? 0].every(Number.isFinite) ||
      dx <= 0 || manning < 0 || dt <= 0) throw new RangeError('Invalid river parameters')

  const gate=options.sluice===undefined?null:aperture(width,height,dx,options.sluice)
  const ratio = dt / dx
  const drag = dt * G * manning * manning
  for (let i = 0; i < src.length; i += 4) {
    const h = src[i], bed = src[i + 3]
    const u = src[i + 1] / Math.max(DRY, h)
    const v = src[i + 2] / Math.max(DRY, h)
    let mass = 0, mx = 0, mz = 0
    const x = i % stride
    // Outward normals west, east, upstream, downstream.
    for (let face = 0; face < 4; face++) {
      const nx = face === 0 ? -1 : face === 1 ? 1 : 0
      const nz = face === 2 ? -1 : face === 3 ? 1 : 0
      const j = i + nx * 4 + nz * stride
      let d: number, b: number, a: number, w: number
      if ((nx < 0 && x === 0) || (nx > 0 && x === stride - 4)) {
        d = h; b = bed; a = -u; w = v
      } else if (j < 0) {
        b = bed
        d = inletStage === undefined ? h : Math.max(0, inletStage - bed)
        a = inletStage === undefined ? u : 0
        w = inletStage === undefined ? -v : inletSpeed * d / Math.max(DRY, d)
      } else if (j >= src.length) {
        b = bed
        d = outletClosed || outletStage === undefined ? h : Math.max(0, outletStage - bed)
        const factor = outletClosed || outletStage === undefined ? 1 : d / Math.max(DRY, d)
        a = u * factor; w = outletClosed ? -v : v * factor
      } else {
        d = src[j]; b = src[j + 3]
        a = src[j + 1] / Math.max(DRY, d)
        w = src[j + 2] / Math.max(DRY, d)
      }
      if (h === 0 && d === 0) continue

      // Audusse-style hydrostatic reconstruction over the higher bed.
      // Velocities are unchanged as water columns are truncated.
      const left = Math.max(0, h + Math.min(0, bed - b))
      const right = Math.max(0, d + Math.min(0, b - bed))
      const vn = nx * u + nz * v, wn = nx * a + nz * w
      const speed = Math.max(Math.abs(vn) + Math.sqrt(G * left), Math.abs(wn) + Math.sqrt(G * right))
      const out = .5 * (vn + speed) * left
      const incoming = .5 * (wn - speed) * right
      // Rusanov pressure + reconstruction correction - local hydrostatic
      // pressure. The subtracted constant integrates to zero over four faces.
      const pressure = .25 * G * (right * right - left * left)
      if(gate && nz!==0 && Math.floor(Math.max(i,j)/stride)===gate.row){
        // Both adjacent cells share the same open fraction. The rest is
        // a reflecting face: no mass or tangent flux, local normal reaction.
        const column=x/4
        const open=Math.max(0,Math.min(column+1,gate.right)-Math.max(column,gate.left))
        const reflected=h*v*(vn+Math.abs(v)+Math.sqrt(G*h))
        mass+=open*(out+incoming)
        mx+=open*(out*u+incoming*a)
        mz+=open*(out*v+incoming*w+nz*pressure)+(1-open)*reflected
      }else{
        mass += out + incoming
        mx += out * u + incoming * a + nx * pressure
        mz += out * v + incoming * w + nz * pressure
      }
    }
    const depth = Math.max(0, h - ratio * mass)
    const qx = src[i + 1] - ratio * mx
    const qz = src[i + 2] - ratio * mz
    // Preserve residual depth in nearly dry cells. Only momentum is reset.
    const scale = depth <= DRY ? 0 :
      1 / (1 + drag * Math.sqrt(qx * qx + qz * qz) / depth ** (7 / 3))
    dst[i] = depth
    dst[i + 1] = qx * scale
    dst[i + 2] = qz * scale
    dst[i + 3] = bed
  }
}
