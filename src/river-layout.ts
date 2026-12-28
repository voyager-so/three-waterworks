import { Vector4, type StorageBufferAttribute } from 'three/webgpu'
import { wgsl } from 'three/tsl'
import { RIVER_DEFAULTS, type RiverOptions } from './river-solver.js'

/** Cell counts and spacing must match RiverField. Extensions are purely
 * visual distances in metres beyond the first and last cell centres. */
export interface RiverLayout extends Partial<Pick<RiverOptions,'width'|'height'|'dx'>> {
  /** Defaults to 20 m. Use zero at a closed upstream end. */
  upstreamExtension?:number
  /** Defaults to 20 m. Use zero at a closed downstream end. */
  downstreamExtension?:number
}

/** Borrowed buffers, with optional grid metadata for raw attributes. */
export interface RiverSource {
  readonly state:StorageBufferAttribute
  readonly foam:StorageBufferAttribute
  readonly width?:number
  readonly height?:number
  readonly dx?:number
}

export function riverLayout(source:RiverSource,options:RiverLayout){
  const {state,foam}=source
  const {width=source.width??RIVER_DEFAULTS.width,height=source.height??RIVER_DEFAULTS.height,dx=source.dx??RIVER_DEFAULTS.dx,
    upstreamExtension:up=20,downstreamExtension:down=20}=options
  const cells=width*height
  if(!Number.isInteger(width)||width<2||!Number.isInteger(height)||height<2||cells>2048*2048||
    [state,foam].some(b=>b.itemSize!==4||b.count!==cells||!(b.array instanceof Float32Array))){
    throw new RangeError('Expected two float32 vec4 fields matching a river grid of at least 2 × 2')
  }
  // Round off a spurious last row when a decimal distance is an integer
  // multiple of dx, but division lands one ulp above that integer.
  const extra=(m:number)=>m===0?0:Math.max(1,Math.ceil(m/dx*(1-Number.EPSILON)))
  const before=extra(up),after=extra(down)
  const rows=before+height+after
  if(![dx,up,down].every(Number.isFinite)||up<0||down<0||Math.fround(dx)<=0||
      !Number.isFinite(Math.fround(Math.max(width,height)*dx+up+down))||width*rows>8388608){
    throw new RangeError('Invalid river spacing or visual extension')
  }
  const grid=new Vector4(width,height,dx,Number(up>0)+2*Number(down>0))
  return {width,height,dx,up,down,before,rows,cells,grid}
}

// Fade towards world-space detail only across extended boundaries.
// Short reaches may be smaller than the usual 2–3 metre transition.
export const riverEnd=wgsl(`
fn riverEndFade(z:f32,grid:vec4f,span:f32,margin:f32)->f32{
  let halfZ=.5*grid.y*grid.z;
  let enabled=select(grid.w==1. || grid.w==3.,grid.w>=2.,z>0.);
  let fade=smoothstep(halfZ-min(span,halfZ),halfZ-min(margin,.25*halfZ),abs(z));
  return select(0.,fade,enabled);
}`)
