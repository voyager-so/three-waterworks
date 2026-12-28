import {bindLighting,environment,type WaterLightingOptions} from '../lighting.js'
import {
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Node, type StorageBufferAttribute,
} from 'three/webgpu'
import {
  cameraPosition, cameraViewMatrix, float, positionGeometry, positionWorld, reflect, reflector,
  screenUV, storage, uniform, varying, vec2, vec3, vertexIndex, wgslFn,
} from 'three/tsl'

export interface BasinOptics {
  /** Shared sun and water properties. Environment replaces the fallback mirror color. */
  lighting?:WaterLightingOptions
  /** Water depth below mean surface in metres. */
  bedDepth:number
  /** Return the opaque, lit boundary radiance before water attenuation.
   * Geometry is a rectangular box. The face normal points into the water. */
  receiver:(point:Node<'vec3'>,normal:Node<'vec3'>)=>Node<'vec3'>
  ripples?:(xz:Node<'vec2'>)=>Node<'vec3'>
  sunlight?:(point:Node<'vec3'>)=>Node<'float'>
  sun?:readonly [number,number,number]
  reflections?:boolean
}

interface Grid {
  width:number
  depth:number
  columns:number
  rows:number
  field:StorageBufferAttribute
}

// The ray always starts within the horizontal bounds. The first positive
// exit can only be one of five faces. Avoid division by zero at normal
// incidence and preserve subpixel continuity across a shared tile edge.
const intersect=wgslFn(`fn poolExit(
  p:vec3f,eye:vec3f,n:vec3f,halfSize:vec2f,bed:f32
)->vec4f{
  let dir=refract(normalize(p-eye),n,1./1.333);
  let delta=halfSize-select(-p.xz,p.xz,dir.xz>=vec2f(0.));
  let sides=select(vec2f(1e6),max(delta,vec2f(0.))/max(abs(dir.xz),vec2f(.000001)),abs(dir.xz)>vec2f(.000001));
  let floorT=max(0.,bed+p.y)/max(.0001,-dir.y);
  let t=min(floorT,min(sides.x,sides.y));
  let surface=select(select(2.,1.,sides.x<=sides.y),0.,floorT<=t);
  return vec4f(p+dir*t,surface);
}`)
const face=wgslFn(`fn poolNormal(hit:vec4f)->vec3f{
  let wall=select(vec3f(0.,0.,-sign(hit.z)),vec3f(-sign(hit.x),0.,0.),hit.w<1.5);
  return select(wall,vec3f(0.,1.,0.),hit.w<.5);
}`)

// Distort the planar capture in view coordinates. Reduce the offset near
// the viewport boundary to avoid clamped ribbons as the camera orbits.
const reflectionUV=wgslFn(`fn bathReflection(st:vec2f,n:vec3f,v:mat4x4f)->vec2f{
  let shift=(v*vec4f(n.x,0.,n.z,0.)).xy*vec2f(.22,-.27);
  let margin=min(st,1.-st);
  return st+shift*smoothstep(vec2f(0.),vec2f(.085),margin)/(1.+length(shift)*7.);
}`)

const composite=wgslFn(`fn bathComposite(
  p:vec3f,eye:vec3f,n:vec3f,hit:vec4f,lit:vec3f,mirror:vec3f,sun:vec3f,
  visibility:f32,froth:f32,amount:f32,key:vec3f,deep:vec3f,extinction:vec3f,widthExtra:f32
)->vec3f{
  let view=normalize(eye-p);
  let mu=saturate(dot(n,view));
  let path=distance(p,hit.xyz);
  let transmission=exp(-extinction*path);
  let scatter=deep*(.57+.43*visibility);
  let body=lit*transmission*exp(-extinction*max(0.,-hit.y)*.76)+scatter*(1.-transmission);
  let ratio=1./1.333;
  let muT=sqrt(1.-ratio*ratio*(1.-mu*mu));
  let rs=(ratio*mu-muT)/(ratio*mu+muT);
  let rp=(mu-ratio*muT)/(mu+ratio*muT);
  let fresnel=.5*(rs*rs+rp*rp);
  let h=normalize(view+sun);
  let variance=widthExtra*widthExtra+clamp(.000065+.24*dot(fwidth(n),fwidth(n)),.000065,.015);
  let d=saturate(dot(h,n));
  let lobe=variance/pow(1.-(1.-variance)*d*d,2.);
  let sparkle=key*min(19.,.0029*lobe)*visibility;
  let color=mix(body,mirror,fresnel)+sparkle;
  return mix(color,vec3f(.64,.86,.9)*(.74+.47*visibility),saturate(froth*amount));
}`)

/** Above-water surface. The supplied field is row-major in +X then +Z
 * and stores height, X slope, Z slope and foam at every grid point. */
export function createBasinSurface(grid:Grid,options:BasinOptics){
  const {width,depth,columns,rows,field}=grid
  const {bedDepth,sun=[0,1,0],reflections=true}=options
  if(![width,depth,bedDepth].every(d=>Number.isFinite(d)&&d>0)
    ||![columns,rows].every(n=>Number.isSafeInteger(n)&&n>1)
    ||field.count!==columns*rows||field.itemSize!==4||!(field.array instanceof Float32Array))
    throw RangeError('Invalid rectangular water grid')
  if(!sun.every(Number.isFinite)||sun[1]<=0)throw RangeError('Expected sun above the horizon')
  const geometry=new PlaneGeometry(width,depth,columns-1,rows-1).rotateX(-Math.PI/2)
  const material=new MeshBasicNodeMaterial()
  const cell=storage(field,'vec4').toReadOnly().element(vertexIndex)
  material.positionNode=vec3(positionGeometry.x,cell.x,positionGeometry.z)
  const state=varying(cell)
  // Keep the short-wave geometry and normal in the same phase as the
  // receiver light map. Mesh density limits true vertex displacement.
  const detail=options.ripples?.(positionGeometry.xz)
  if(detail)material.positionNode=vec3(positionGeometry.x,cell.x.add(detail.x),positionGeometry.z)
  const ripple=options.ripples?.(positionWorld.xz)??vec3(0)
  const slope=state.yz.add(ripple.yz)
  const normal=vec3(slope.x.negate(),1,slope.y.negate()).normalize().toVar()
  const hit=(intersect(positionWorld,cameraPosition,normal,vec2(width/2,depth/2),float(bedDepth)) as Node<'vec4'>).toVar()
  const boundary=face(hit) as Node<'vec3'>
  const receiver=options.receiver(hit.xyz,boundary)
  const mirror=reflections?reflector({resolutionScale:.8,bounces:false}):null
  const mesh=new Mesh(geometry,material)
  mesh.name='Basin water'
  if(mirror){
    mirror.target.rotation.x=-Math.PI/2
    mirror.uvNode=reflectionUV(screenUV.flipX(),normal,cameraViewMatrix) as Node<'vec2'>
    mesh.add(mirror.target)
  }
  const live=bindLighting(options.lighting),sky=environment(options.lighting)
  const ray=reflect(positionWorld.sub(cameraPosition).normalize(),normal)
  const foam=uniform(1)
  material.colorNode=composite({
    p:positionWorld,eye:cameraPosition,n:normal,hit,lit:receiver,
    mirror:mirror?.rgb??sky?.(ray)??vec3(.33,.54,.66),sun:live?.sun??vec3(...sun).normalize(),
    key:live?.key??vec3(1,.84,.62),deep:live?.scatter??live?.deep??vec3(.012,.225,.217),
    extinction:live?.absorption??vec3(.49,.142,.103),widthExtra:live?.roughness??float(0),
    visibility:options.sunlight?.(positionWorld)??float(1),froth:state.w,amount:live?foam.mul(live.foam):foam,
  }) as Node<'vec3'>
  let disposed=false
  return {mesh,foam,dispose(){
    if(disposed)return
    disposed=true
    mesh.removeFromParent()
    mirror?.dispose()
    geometry.dispose()
    material.dispose()
  }}
}
