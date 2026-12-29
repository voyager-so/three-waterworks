import type {Node} from 'three/webgpu'
import type {GPUImpactorOptions} from './gpu-body.js'
import { localSolids, solidDistance, validTriple } from './solids.js'

// Only the dense display fields pack surface support in the fourth
// component. Public position buffers retain their density convention.
export const gridPositions=new WeakSet<object>()

export { validTriple }
export type Triple = readonly [number,number,number]
export interface TankBox { min:Triple, max:Triple }
export interface FillBox extends TankBox { velocity?:Triple }

export type ParticleSolid =
  | ({type:'box'} & TankBox)
  | {type:'sphere';center:Triple;radius:number}
  | {type:'capsule';a:Triple;b:Triple;radius:number}

export interface ParticleOptions {
  /** Static obstacles in world metres. Incompatible with a moving impactor. */
  solids?: readonly ParticleSolid[]
  /** Rest spacing in metres, from 0.09 to 0.4. */
  spacing?: number
  /** Pressure projections per 1/120 second step. */
  iterations?: number
  /** Closed world-space bounds. A custom tank starts half full by default. */
  domain?: TankBox
  /** Half-open world-space volumes. First box wins at shared sites. */
  fill?: readonly FillBox[]
  /** Acceleration in m/s². Defaults to [0,-9.81,0]. */
  gravity?: Triple
  /** Additional TSL acceleration (m/s²) at world position (m), velocity
   * (m/s) and simulation time (s). Evaluated before pressure projection. */
  acceleration?:(position:Node<'vec3'>,velocity:Node<'vec3'>,time:Node<'float'>)=>Node<'vec3'>
  /** Defaults to true only for the built-in dam break. */
  impactor?: boolean
  /** Accumulate impulses on the moving sphere until explicitly sampled. */
  reaction?: boolean
  /** Dynamic sphere advanced and corrected every solver tick without CPU mapping.
   * Mutually exclusive with reaction, static solids and a scripted impactor. */
  gpuBody?:GPUImpactorOptions
  /** Reaction mass calibration in kg/m³. Default fresh water, 1000. */
  fluidDensity?: number
  /** Track surface entrainment as a passive scalar per particle. */
  aeration?: boolean
  /** Optional display-only covariance fit. Call updateEllipsoids after stepping. */
  anisotropy?: boolean
}

export interface Impactor { x:number, y:number, z:number, radius:number }

export const stepSeconds=1/120
export const strikerRadius=.62

export function prescribed(t:number):Impactor{
  return {x:.82+.73*Math.cos(.9*t),y:2.05+1.12*Math.cos(3.5*t),
    z:.62*Math.sin(1.1*t),radius:strikerRadius}
}

export function advanceBall(p:Impactor,target:Impactor):Impactor{
  const dx=target.x-p.x,dy=target.y-p.y,dz=target.z-p.z
  const f=Math.min(1,5*stepSeconds/Math.max(1e-9,Math.hypot(dx,dy,dz)))
  return {x:p.x+f*dx,y:p.y+f*dy,z:p.z+f*dz,radius:strikerRadius}
}

/** Discrete rest calibration of the compact C2 Wendland kernel. Lengths
 * in the density and constraint kernels are measured in lattice spacings. */
export function shape(r:number){
  return Math.max(0,1-.5*r)**4*(1+2*r)
}
export const selfWeight=1/(1+6*shape(1)+12*shape(Math.SQRT2)+8*shape(Math.sqrt(3)))

export function makeTank(spacing:number){
  if(!Number.isFinite(spacing)||spacing<.09||spacing>.4)throw RangeError('Invalid tank spacing')
  const nx=Math.floor(6/spacing),nz=Math.floor(4/spacing)
  const dam=Math.round(2.64/spacing)
  const high=Math.round(3.08/spacing),low=Math.round(.44/spacing)
  const count=(dam*high+(nx-dam)*low)*nz
  const initial=new Float32Array(4*count)
  let j=0
  for(let z=0;z<nz;z++)for(let y=0;y<high;y++)for(let x=0;x<(y<low?nx:dam);x++){
    initial[j++]=-3+(x+.5)*spacing
    initial[j++]=(y+.5)*spacing
    initial[j++]=(z+.5-nz/2)*spacing
    initial[j++]=1
  }
  // One empty cell on every side. The 27-cell stencil then has no
  // out-of-range loads, even after projection onto a corner.
  const width=Math.ceil(6/(2*spacing))+2, height=Math.ceil(4/(2*spacing))+2
  return {initial,count,width,height,cells:width*height*height}
}

function checkBox(box:TankBox){
  if(!box||!validTriple(box.min)||!validTriple(box.max)||box.min.some((v,i)=>v>=box.max[i]))
    throw RangeError('Expected finite, ordered tank bounds')
}

function axes(f:(i:number)=>number):Triple{return [f(0),f(1),f(2)]}

export function ballAt(t:number,spacing:number,half?:Triple):Impactor{
  const p=prescribed(t)
  const margin=strikerRadius+spacing
  const clamp=(v:number,r:number)=>Math.max(margin-r,Math.min(r-margin,v))
  if(!half){
    p.y=2+clamp(p.y-2,2)
    return p
  }
  return {x:clamp(p.x,half[0]),y:clamp(p.y-2,half[1]),z:clamp(p.z,half[2]),radius:strikerRadius}
}

/** Custom layouts use a single lattice anchored to the lower wall. The
 * occupancy mask is transient CPU memory, bounded by eight sites per grid
 * cell. Validate the volume before allocating any size-dependent buffers. */
export function makeContainer(spacing:number,domain:TankBox={min:[-3,0,-2],max:[3,4,2]},
    fill:readonly FillBox[]|undefined,impactor:boolean,obstacles:readonly ParticleSolid[]=[],fine=false){
  // The finer lattice is reserved for the internal grid-transfer path.
  if(!Number.isFinite(spacing)||spacing<(fine ? .03 : .09)||spacing>.4)throw RangeError('Invalid tank spacing')
  checkBox(domain)
  const {min,max}=domain
  // Subtracting translated bounds can shift a tangent sphere or lattice
  // site by a few ulps. Use the same tolerance as the lattice indexer in
  // world units. Snap a limiting half-extent so clamp never sees min>max.
  const eps=spacing*1e-9
  const extent=axes(i=>(max[i]-min[i])/2)
  const center=axes(i=>min[i]+extent[i])
  if(extent.some(h=>2*h<spacing-eps))throw RangeError('Tank is thinner than particle spacing')
  const minimum=impactor?strikerRadius+spacing:.5*spacing
  if(impactor&&extent.some(h=>h<minimum-eps))throw RangeError('Tank cannot contain impactor')
  const half=axes(i=>Math.max(minimum,extent[i]))
  if(center.some(c=>Math.abs(c)>spacing*2**20))throw RangeError('Rebase the tank closer to the origin')
  const [width,height,depth]=half.map(h=>Math.ceil(h/spacing-1e-9)+2)
  const cells=width*height*depth
  if(cells>2**21)throw RangeError('Tank exceeds grid capacity')
  const [nx,ny,nz]=half.map(h=>Math.floor(2*h/spacing+1e-9))
  const boxes:readonly FillBox[]=fill===undefined?[{min,max:[max[0],ny===1?max[1]:center[1],max[2]]}]:fill
  if(!Array.isArray(boxes)||boxes.length<1||boxes.length>64)throw RangeError('Expected 1 to 64 fill boxes')
  const solids=localSolids(obstacles,domain,center,spacing)
  if(solids.length&&impactor)throw RangeError('Cannot combine tank solids and moving impactor')
  const occupied=new Uint8Array(nx*ny*nz)
  const ball=ballAt(0,spacing,half)
  let count=0
  const at=(i:number,axis:number)=>(i+.5)*spacing-half[axis]
  const blocked=(x:number,y:number,z:number)=>{
    for(const solid of solids)if(solidDistance(solid,x,y,z)<.5*spacing-eps)return true
    return false
  }
  const index=(v:number,i:number)=>Math.max(0,Math.ceil((v-min[i])/spacing-.5-1e-9))
  for(let id=0;id<boxes.length;id++){
    const box:FillBox=boxes[id]
    checkBox(box)
    if(box.min.some((v,i)=>v<min[i]-eps||box.max[i]>max[i]+eps))throw RangeError('Fill extends outside tank')
    if(box.velocity!==undefined&&(!validTriple(box.velocity)||Math.hypot(...box.velocity)>Math.min(12,.87*spacing/stepSeconds)))
      throw RangeError('Invalid fill velocity')
    const [x0,y0,z0]=box.min.map(index),[x1,y1,z1]=box.max.map(index)
    for(let z=z0;z<Math.min(nz,z1);z++)for(let y=y0;y<Math.min(ny,y1);y++)for(let x=x0;x<Math.min(nx,x1);x++){
      const key=x+nx*(y+ny*z)
      if(occupied[key])continue
      if(impactor&&Math.hypot(at(x,0)-ball.x,at(y,1)-ball.y,at(z,2)-ball.z)<ball.radius+.5*spacing-eps)continue
      if(solids.length&&blocked(at(x,0),at(y,1),at(z,2))){
        // Reserve the site once, even when many fill regions overlap.
        occupied[key]=255
        continue
      }
      if(++count>(fine?700000:2**18))throw RangeError('Tank exceeds particle capacity')
      occupied[key]=id+1
    }
  }
  if(!count)throw RangeError('No particle centres inside fill')
  const initial=new Float32Array(count*4),local=new Float32Array(count*4),speed=new Float32Array(count*4)
  // Stratify the display field, rejecting close pairs in neighbouring
  // strata. Tangential jitter leaves level faces and solid clearances intact.
  let seed=0x12f5341
  const jitter=()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return (seed/4294967296-.5)*.42
  }
  const prior=fine?new Int32Array(occupied.length):null
  let out=0
  for(let key=0;key<occupied.length;key++){
    if(!occupied[key]||occupied[key]===255)continue
    const v=boxes[occupied[key]-1].velocity
    const x=key%nx,y=Math.floor(key/nx)%ny,z=Math.floor(key/(nx*ny))
    const a=at(x,0),b=at(y,1),c=at(z,2)
    let dx=0,dy=0,dz=0
    if(prior){
      const filled=(j:number)=>!!occupied[j]&&occupied[j]!==255
      const freeX=x>0&&x+1<nx&&filled(key-1)&&filled(key+1)
      const freeY=y>0&&y+1<ny&&filled(key-nx)&&filled(key+nx)
      const freeZ=z>0&&z+1<nz&&filled(key-nx*ny)&&filled(key+nx*ny)
      const close=(key:number,x:number,y:number,z:number)=>{
        const j=prior[key]-1
        return j>=0&&(local[j]-x)**2+(local[j+1]-y)**2+(local[j+2]-z)**2<.54*spacing**2
      }
      for(let attempt=0;attempt<6;attempt++){
        const u=freeX?spacing*jitter():0,v=freeY?spacing*jitter():0,w=freeZ?spacing*jitter():0
        if(close(key-1,a+u,b+v,c+w)||close(key-nx,a+u,b+v,c+w)||close(key-nx*ny,a+u,b+v,c+w))continue
        if(solids.length&&blocked(a+u,b+v,c+w))continue
        if(impactor&&Math.hypot(a+u-ball.x,b+v-ball.y,c+w-ball.z)<ball.radius+.5*spacing)continue
        dx=u;dy=v;dz=w
        break
      }
      prior[key]=out+1
    }
    for(let axis=0;axis<3;axis++){
      const p=axis===0?a+dx:axis===1?b+dy:c+dz
      local[out]=p
      initial[out]=p+center[axis]
      speed[out++]=v?.[axis]??0
    }
    initial[out]=local[out]=1
    out++
  }
  return {initial,local,speed,count,width,height,cells,center,half,solids}
}
