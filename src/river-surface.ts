import {rollerSpray} from './river-spray.js'
import {boilLift,boilLight,rapidAxis,riverRollers,rollerCurve} from './river-whitewater.js'
import {rapidLift,rapidWaves,rapidLight} from './river-rapids.js'
import {swashFront,swashLift} from './coast/swash.js'
import {carriedWGSL,createCarriedFoam,swashPoresWGSL} from './carried-foam.js'
import {windBands} from './wind-ripples.js'
import {riverClock} from './river-field.js'
import {foamLightWGSL,frothTexture} from './spectral/froth.js'
import {bindLighting,environment,type WaterLightingOptions} from './lighting.js'
import { planarFilter } from './planar-filter.js'
import { backwashLace } from './backwash.js'
import { type WebGPURenderer, type Camera, type NodeFrame, Matrix4, Vector2,
  Vector3, BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial, NoBlending, type Node, type Scene, type StorageBufferAttribute,
} from 'three/webgpu'
import {
  attribute, cameraPosition, reflect, cameraProjectionMatrix, cameraViewMatrix, positionGeometry, positionWorld, reflector,
  screenSize, screenUV, storage, texture, mix, float, uint, vertexIndex, uniform, varying, vec2, vec3, vec4, wgsl, wgslFn,
} from 'three/tsl'
import { createTransmission } from './transmission.js'

import { riverEnd, riverLayout, type RiverLayout, type RiverSource } from './river-layout.js'

// Water level, slopes and wetness. A dry neighbour's bed is not a wave.
// Carry the boundary section along the channel for another twenty metres.
// Internal shader source shared with the analytical GPU stencil test.
export const riverLevelWGSL=`fn riverLevel(
  p:vec2f,grade:f32,grid:vec4f,c:vec4f,w:vec4f,e:vec4f,n:vec4f,s:vec4f,ne:vec4f,sw:vec4f
)->vec4f{
  let h=c.x+c.w;
  let neighbour=vec4f(w.x,e.x,n.x,s.x);
  // The solver stores zero depth on dry rock. Using h directly there
  // stretches the last wet triangle up the rock, even with an alpha test.
  // Extend wet stage over all six neighbours connected by PlaneGeometry
  // edges, including its NE/SW diagonal. Depth is signed across that edge.
  let levels=vec4f(w.w,e.w,n.w,s.w)+neighbour;
  let adjacent=smoothstep(vec4f(0.),vec4f(.036),neighbour);
  let diagonal=smoothstep(vec2f(0.),vec2f(.036),vec2f(ne.x,sw.x))*.70710678;
  let weight=dot(adjacent,vec4f(1.))+dot(diagonal,vec2f(1.));
  let total=dot(levels,adjacent)+dot(vec2f(ne.w+ne.x,sw.w+sw.x),diagonal);
  let edge=min(h,(total+h*max(0.,.35-weight))/max(.35,weight));
  let stage=mix(edge,h,smoothstep(0.,.018,c.x));
  let surface=mix(vec4f(stage),levels,smoothstep(vec4f(.018),vec4f(.065),neighbour));
  let slope=(.5/grid.z)*vec2f(surface.y-surface.x,surface.w-surface.z);
  let edgeZ=.5*(grid.y-1.)*grid.z;
  let dz=p.y-clamp(p.y,-edgeZ,edgeZ);
  return vec4f(stage-dz*grade,slope,c.x+(stage-h));
}`
const level=wgslFn(riverLevelWGSL)
const surfaceStage=wgslFn('fn surfaceStage(q:mat3x3f)->vec3f{return q[0];}')
const rollerHeight=wgslFn('fn rollerHeight(q:mat3x3f)->vec3f{return q[1];}')

const optics=wgsl(`
fn streamHash(p:vec2f)->f32{
  var a=fract(p.xyx*vec3f(.1031,.11369,.13787));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
// Smooth value noise with analytic first derivatives.
fn streamGrad(p:vec2f)->vec3f{
  let i=floor(p);
  let f=fract(p);
  let u=f*f*(3.-2.*f);
  let a=streamHash(i);
  let b=streamHash(i+vec2f(1.,0.));
  let c=streamHash(i+vec2f(0.,1.));
  let d=streamHash(i+vec2f(1.,1.));
  let k=a-b-c+d;
  return vec3f(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,6.*f*(1.-f)*(vec2f(b-a,c-a)+u.yx*k));
}
`)

// Independent travelling wave bands survive in clear water. Shorter
// turbulence attached to the current comes from the material patches.
const waves=wgslFn(`fn riverWaves(
  p:vec3f,s:vec4f,momentum:vec2f,trail:vec4f,t:f32,grid:vec4f
)->vec4f{
  let wet=smoothstep(.02,.25,s.w);
  let v=clamp(momentum/max(.08,s.w),vec2f(-6.),vec2f(6.));
  let speed=length(v);
  let end=riverEndFade(p.z,grid,2.,0.);
  let energy=saturate(trail.w*.8+trail.x*.35+length(s.yz)*.85);
  let q=p.xz+.14*(1.-end)*(trail.yz-p.xz);
  let dx=dpdx(q);
  let dy=dpdy(q);
  var chop=vec2f(0.);
  var light=.5;
  ${windBands.map(({kx,kz,omega,phase,slope},index)=>`{
    let k=vec2f(${kx},${kz});
    let footprint=vec2f(dot(k,dx),dot(k,dy));
    let crest=cos(dot(k,q)-t*${omega}+${phase})*exp(-.13*dot(footprint,footprint));
    chop+=normalize(k)*(${slope}*crest);
    ${index<6?'light+=.086*crest;':''}
  }`).join('\n  ')}
  // Short wind ripples break up the reflection between whitecaps.
  let ripple=streamGrad(14.*q+vec2f(1.61,-4.39)*t);
  chop+=.096*ripple.yz*(1.-smoothstep(.021,.091,length(fwidth(q))));
  return vec4f(light,s.yz+wet*(.81+.13*speed+.59*energy)*chop,energy);
}`,[optics,riverEnd])

const project=wgslFn(`fn riverMirror(uv:vec2f,grade:f32,view:mat4x4f,s:vec4f,p:vec3f,eye:vec3f,size:vec2f,width:f32)->vec4f{
  let v=normalize(eye-p);
  let right=vec2f(view[0].x,view[2].x);
  let slope=s.yz+vec2f(0.,grade);
  let offset=vec2f(.046*dot(slope,right),.075*dot(slope,v.xz));
  return planarTap(uv,offset,size,.033+.045*s.w+width,1.-smoothstep(.48,.91,length(slope)));
}`,[planarFilter])

// Unfold the reflected ray into the original camera. The mean plane
// satisfies y + grade*z = stage. Keep the signed displacement of the
// actual surface, since a fast front can sit metres above the mirror.
const elevated=wgslFn(`fn riverProjected(
  grade:f32,stage:f32,height:f32,view:mat4x4f,proj:mat4x4f,s:vec4f,p:vec3f,eye:vec3f
)->vec3f{
  let normal=normalize(vec3f(0.,1.,grade));
  let h=dot(p,normal)-normal.y*stage;
  let n=normalize(vec3f(-s.y,1.,-s.z));
  let ray=reflect(normalize(p-eye),n);
  let up=dot(ray,normal);
  let reach=clamp((height-h)/max(.22,up),.35,12.);
  let receiver=p-2.*h*normal+reach*reflect(ray,normal);
  let clip=proj*view*vec4f(receiver-eye,0.);
  let q=.5-.5*clip.xy/max(.001,clip.w);
  let edge=min(min(q.x,q.y),min(1.-q.x,1.-q.y));
  let valid=smoothstep(.0,.086,edge)*smoothstep(.0,.3,clip.w);
  return vec3f(clamp(q,vec2f(0.),vec2f(1.)),valid*smoothstep(-.06,.08,up));
}`)

const stream=(rapids:boolean,silt:boolean,carried:boolean)=>wgslFn(`fn streamColor(
  p:vec3f,eye:vec3f,s:vec4f,depth:f32,trail:vec4f,bed:vec4f,reflection:vec3f,confidence:f32,amount:f32,grid:vec4f,sun:vec3f,exposure:f32,
  sunTint:vec3f,skyLight:vec3f,deep:vec3f,extinction:vec3f,widthExtra:f32
)->vec3f{
  let n=normalize(vec3f(-s.y,1.,-s.z));
  let view=normalize(eye-p);
  let ray=reflect(-view,n);

  let light=saturate(dot(ray,sun));
  let sky=select(mix(vec3f(1.33,.835,.48),vec3f(.115,.322,.58),smoothstep(.015,.76,ray.y))
       +sunTint*pow(light,16.),skyLight,skyLight.x>=0.);
  let reflected=mix(sky,reflection,confidence);
  let fresnel=.021+.965*pow(1.-saturate(dot(view,n)),5.);
  let sharpness=1./(1.+64.*widthExtra*widthExtra);
  let sparkling=sharpness*(${rapids?'pow(light,1680.*sharpness)*13.+pow(light,143.*sharpness)*.29':
    'pow(light,470.*sharpness)*16.+pow(light,63.*sharpness)*.48'});
  let path=mix(max(0.,depth)/max(.19,view.y),bed.a,select(0.,1.,bed.a>=0.));
  let filterRGB=exp(-extinction*path);
  let under=select(vec3f(.19,.18,.14),bed.rgb,bed.a>=0.);
  let scatter=deep*(.71+.54*s.x+.33*s.w);
  let water=mix(scatter,under,filterRGB);
  let direct=saturate(exposure);
  let tint=mix(vec3f(.38,.53,.69),vec3f(1.),direct);
  ${silt?`
  // An unresolved distribution of small facets reflects a wider piece
  // of sky even when the mean slope points toward a dark wall.
  let vault=mix(vec3f(.56,.61,.66),vec3f(.18,.29,.46),smoothstep(.04,.86,ray.y));
  let rough=mix(reflected,vault,.22+.15*s.w);
  let sheen=pow(1.-saturate(dot(n,view)),2.);
  let lobe=.042*pow(light,26.)+.36*pow(light,312.);
  let thin=exp(-3.6*max(0.,depth))*pow(saturate(dot(-view,sun)),3.);
  let backlight=vec3f(.35,.32,.19)*thin*direct;
  let gloss=mix(water*tint+backlight,rough,.037+.68*fresnel+.123*sheen)
    +sunTint*(.78*sparkling+lobe)*direct;
  `:`let gloss=mix(water*tint,reflected,fresnel)+sunTint*sparkling*direct;`}
  ${carried?'return gloss;':`
  // Cellular spacing in the solver's material coordinates. A small Eulerian
  // component preserves fine detail where vortices compress the labels.
  let labels=mix(trail.yz,p.xz,riverEndFade(p.z,grid,3.,0.));
  // At a stagnation line a single cell can span metres of labels.
  // Limit that stretch so the same filament cannot span the whole rock.
  let drift=labels-p.xz;
  let uv=p.xz+drift*(.58/(1.+.61*length(drift)));
  let eddy=streamGrad(uv*vec2f(2.6,1.5));
  let folds=streamGrad(uv*vec2f(8.,5.)+.39*eddy.yz);
  let footprint=length(fwidth(uv));
  var fine=.5;
  if(footprint<.085){
    fine=mix(streamGrad(uv*24.+.56*folds.yz).x,.5,smoothstep(.022,.085,footprint));
  }
  let lace=1.-smoothstep(.09,.32,abs(folds.x+.28*eddy.x-.63));
  let bubbles=.23*eddy.x+.22*folds.x+.18*fine+.17*lace+.2*s.x;
  let shore=1.-smoothstep(.015,.22,depth);
  // Reserve room for holes even in saturated hydraulic jumps. Short
  // crests whiten first, then longer strands spread in the tracer wake.
  let air=.34*sqrt(saturate(trail.x))+.112*trail.w+.096*s.w+.038*shore;
  let cells=smoothstep(.682,1.05,bubbles+amount*air);
  let gaps=smoothstep(.14,.42,.54*folds.x+.26*eddy.x+.2*s.x);
  let foam=saturate(amount)*smoothstep(.025,.11,depth)*cells*mix(.14,.91,gaps);
  if(foam<=0.){return gloss;}
  let shade=.24+.73*dot(sun,n)+.28*s.x;
  let cap=foamLight(vec3f(.47,.55,.61)*tint,sunTint*direct,water,foam,.61+.81*fine,shade,saturate(dot(-view,sun)));
  return mix(gloss,cap,foam);`}
}`,carried?[]:[optics,riverEnd,wgsl(foamLightWGSL)])

// Resolve the capillary band independently of the hydraulic labels.
// The two travelling components cross, rather than translating in lockstep.
const swashRipples=wgslFn(`fn swashRipples(p:vec3f,wave:vec4f,h:f32,t:f32,flow:vec2f,
    tile:texture_2d<f32>,linear:sampler)->vec3f{
  let q=p.xz-.071*flow/(1.+.4*length(flow));
  let a=textureSample(tile,linear,q*.56-vec2f(.072,.174)*t).rg-.5;
  let b=textureSample(tile,linear,q.yx*1.94+.083*a-vec2f(.57,-.21)*t).rg-.5;
  let rough=smoothstep(.013,.073,h)*(.87+.61*wave.w);
  let slope=wave.yz+(.21*a+.14*b)*rough;
  return normalize(vec3f(-slope.x,1.,-slope.y));
}`)

const swashLight=wgslFn(`fn swashLight(p:vec3f,history:vec4f,trail:vec4f,front:vec4f,
    base:vec3f,sun:vec3f,key:vec3f,exposure:f32,amount:f32,
    region:vec4f,field:texture_2d<f32>,linear:sampler,tile:texture_2d<f32>,smp:sampler)->vec3f{
  let h=max(0.,front.w);
  let shallow=1.-smoothstep(.09,.36,h);
  let rim=(1.-smoothstep(.006,.026,h))*smoothstep(.04,.68,history.y);
  let source=shallow*max(.38*history.y,.29*history.z);
  let sheet=washSheet(p.xz,region,max(trail.x,source),trail.w,sun.xz,field,linear);
  let mat=swashPores(sheet,p.xz,trail.yz,tile,smp);
  let cover=saturate(amount*max(mat.x*1.17,.59*rim+.26*source));
  let sunlight=saturate(dot(front.xyz,sun)+mat.y*.88);
  let fill=vec3f(.29,.38,.49)*clamp(.93+mat.y,.44,1.23);
  let white=fill+key*exposure*(.24+.78*sunlight)*clamp(1.+mat.y,.43,1.53);
  let shadow=1.-.33*mat.z*saturate(amount)*shallow;
  return mix(base*shadow,white,cover*(.56+.44*mat.w));
}`,[wgsl(carriedWGSL+swashPoresWGSL)])

// Keep the planar image while the banks and camera are fixed. Surface
// distortion, roughness and refraction still use the current wave field.
function reuseBanks(mirror:ReturnType<typeof reflector>,stable:()=>boolean){
  const base=mirror.reflector, render=base.updateBefore.bind(base)
  const eye=new Matrix4(), projection=new Matrix4(), plane=new Matrix4()
  const size=new Vector2(), current=new Vector2()
  let last:Camera|null=null, owner:NodeFrame['renderer']=null, scene:Scene|null=null
  base.updateBefore=frame=>{
    const {camera,renderer}=frame
    if(camera&&renderer&&stable()){
      renderer.getDrawingBufferSize(current)
      if(last===camera&&owner===renderer&&scene===frame.scene&&base.hasOutput&&!base.forceUpdate
        &&size.equals(current)&&eye.equals(camera.matrixWorld)&&projection.equals(camera.projectionMatrix)
        &&plane.equals(base.target.matrixWorld))return
      size.copy(current)
      eye.copy(camera.matrixWorld)
      projection.copy(camera.projectionMatrix)
      plane.copy(base.target.matrixWorld)
      owner=renderer
      scene=frame.scene
      last=camera
    }else last=null
    const result=render(frame)
    if(result===false)last=null
    return result
  }
}

export interface RiverOptics extends RiverLayout {
  /** Shared optical controls, including the off-screen reflection. */
  lighting?:WaterLightingOptions
  /** Direction toward the sun. Copied at construction. */
  sun?:Vector3
  /** Adjust the linear water color, for example to join an outer sea. */
  shade?:(position:Node<'vec3'>,color:Node<'vec3'>)=>Node<'vec3'>
  /** Approximate height of reflected structures above the mean plane, in metres. */
  reflectionHeight?:number
  /** Fraction of direct light reaching the displaced surface. */
  sunAt?:(position:Node<'vec3'>)=>Node<'float'>
  /** Optional borrowed field returned by createBackwash. */
  backwash?:StorageBufferAttribute
  /** Patch budget for detailed swash and rapids. Defaults to high. */
  quality?:'medium'|'high'|'ultra'
  /** Raise moving edges and carry bubbles on the backwash film. */
  detailedSwash?:boolean
  /** Add standing rollers, aeration and carried foam. The whitewater
   * mode adds a wave train and spray on steep reaches flowing toward +Z. */
  detailedRapids?:boolean|'whitewater'
  /** Stretch dirty foam along the current when detailed rapids are enabled. */
  sediment?:boolean
  /** Reuse a fixed view of static banks. Return false when reflected content changes. */
  staticBanks?:()=>boolean
  reflections?:boolean
  transmission?:boolean
  /** X in metres at a given Z, used only outside the simulated reach. */
  centerline?:(z:number)=>number
  /** Positive downhill, in metres of drop per metre along +Z. */
  grade?:number
  /** Reflection plane elevation at Z=0. */
  stage?:number
}

/** Cell-centred surface. Only extended rows bend with the centreline.
 * Borrow the solver's vec4 state and tracer buffers for the full lifetime. */
export function createRiverSurface(scene:Scene,source:RiverSource,
  options:RiverOptics={}){
  const {reflections=true,transmission=true,centerline=()=>0,grade=0,stage=0}=options
  const {state,foam}=source
  const {width:nx,height:nz,dx,up,down,before,rows,grid:layout}=riverLayout(source,options)
  if(!Number.isFinite(grade)||!Number.isFinite(stage))throw new RangeError('Invalid river plane')
  const height=options.reflectionHeight
  if(height!==undefined&&(!Number.isFinite(height)||height<=0))throw RangeError('Invalid reflection height')
  const sun=options.sun??new Vector3(-.45,.34,-.83)
  if(!Number.isFinite(sun.lengthSq())||sun.lengthSq()<1e-12)throw RangeError('Invalid river sun')
  const film=options.backwash
  if(film&&(film.itemSize!==4||film.count!==nx*nz||!(film.array instanceof Float32Array)))
    throw RangeError('Expected one float32 backwash vec4 per cell')
  const grid=uniform(layout)
  const refined=options.detailedRapids==='whitewater'&&!options.sediment&&!(film&&options.detailedSwash)
  const steps=options.quality==='medium'?2:3
  const cols=refined?rapidAxis(nx,(nx-1)/2,Math.min(24,5.75/dx),steps):null
  const lines=refined?rapidAxis(rows,before+(nz-1)/2,Math.min(32,7.75/dx,(nz-1)/2),steps):null
  const width=cols?.length??nx,length=lines?.length??rows
  const coordinates=refined?new Float32Array(2*width*length):null
  // Direct typed arrays avoid large intermediate JS arrays for dense grids.
  const p=new Float32Array(3*width*length)
  const indices=width*length<=65535?Uint16Array:Uint32Array
  const triangles=new indices(6*(width-1)*(length-1))
  const edge=(nz-1)*dx/2
  let cursor=0
  for(let row=0;row<length;row++){
    const j=(lines?.[row]??row)-before
    const z=Math.max(-edge-up,Math.min(edge+down,(j+.5-nz/2)*dx))
    const shift=j<0||j>=nz?centerline(z)-centerline(Math.sign(z)*edge):0
    if(!Number.isFinite(Math.fround(Math.abs(shift)+nx*dx)))throw new RangeError('Invalid river centerline')
    for(let col=0;col<width;col++){
      const i=row*width+col
      const column=cols?.[col]??col
      if(coordinates){
        coordinates[2*i]=column
        coordinates[2*i+1]=Math.max(0,Math.min(nz-1,j))
      }
      p[3*i]=(column+.5-nx/2)*dx+shift
      p[3*i+2]=z
      if(col===width-1||row===length-1)continue
      triangles[cursor++]=i;triangles[cursor++]=i+width;triangles[cursor++]=i+1
      triangles[cursor++]=i+width;triangles[cursor++]=i+width+1;triangles[cursor++]=i+1
    }
  }
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(p,3))
  geometry.setIndex(new BufferAttribute(triangles,1))
  if(coordinates)geometry.setAttribute('column',new BufferAttribute(coordinates,2))
  const slope=uniform(grade)
  const live=bindLighting(options.lighting),sky=environment(options.lighting)
  const localFoam=uniform(1)
  const amount=live?localFoam.mul(live.foam):localFoam
  const field=storage(state,'vec4').toReadOnly()
  const labels=storage(foam,'vec4').toReadOnly()
  // Anchor the spline on the nearest simulation cell. Interpolate
  // transported quantities separately so they stay bounded at shocks.
  const rollers=refined?riverRollers(source,nx,nz,dx):undefined
  const coord=refined?attribute('column','vec2'):null
  const x=coord?coord.x.round():float(vertexIndex.mod(uint(nx)))
  const z=coord?coord.y.round():float(vertexIndex.div(uint(nx))).sub(before).clamp(0,nz-1)
  const at=(dx:number,dz:number)=>field.element(uint(
    z.add(dz).clamp(0,nz-1).mul(nx).add(x.add(dx).clamp(0,nx-1))))
  const i=uint(z.mul(nx).add(x))
  const f=coord?.sub(vec2(x,z))
  const interpolate=(buffer:typeof field)=>{
    if(!f)return buffer.element(i)
    const u=x.add(f.x.sign()).clamp(0,nx-1),v=z.add(f.y.sign()).clamp(0,nz-1)
    const a=buffer.element(uint(z.mul(nx).add(u)))
    const b=buffer.element(uint(v.mul(nx).add(x)))
    const c=buffer.element(uint(v.mul(nx).add(u)))
    return mix(mix(buffer.element(i),a,f.x.abs()),mix(b,c,f.x.abs()),f.y.abs())
  }
  const cell=interpolate(field)
  const trail=varying(interpolate(labels))
  const tap=(u:number,v:number)=>rollers!.field.element(uint(
    z.add(v).clamp(0,nz-1).mul(nx).add(x.add(u).clamp(0,nx-1))))
  const curve=rollers&&f?rollerCurve({f,grid,p:positionGeometry.xz,grade:slope,
    a:tap(-1,-1),b:tap(0,-1),c:tap(1,-1),d:tap(-1,0),e:tap(0,0),g:tap(1,0),
    h:tap(-1,1),j:tap(0,1),k:tap(1,1)}) as Node<'mat3'>:undefined
  const sample=curve?vec4(surfaceStage(curve) as Node<'vec3'>,cell.x):level({p:positionGeometry.xz,grade:slope,grid,c:cell,
    w:at(-1,0),e:at(1,0),n:at(0,-1),s:at(0,1),ne:at(1,-1),sw:at(-1,1),
  }) as Node<'vec4'>
  const stateHere=varying(sample)
  const t=uniform(0)
  const momentum=varying(cell.yz)
  const chop=waves({p:positionWorld,s:stateHere,momentum,trail,t,grid}) as Node<'vec4'>
  const history=film&&storage(film,'vec4').toReadOnly().element(i)
  const swash=history&&options.detailedSwash
  const rapids=!swash&&options.detailedRapids
  const silt=!!(rapids&&options.sediment)
  const clock=riverClock(foam)
  const grain=swash||rapids?frothTexture():undefined
  const patches=grain?createCarriedFoam(clock?.state??state,foam,{width:nx,height:nz,dx},options.quality??'high',grain,
    silt?'silt':rollers?'whitewater':rapids?'river':'film'):undefined
  const detail=patches&&{region:patches.region,field:patches.map,linear:patches.map}
  const flow=momentum.div(stateHere.w.max(.025))
  const direction=live?.sun??uniform(sun.clone().normalize())
  const lightStep=direction.xz.div(direction.xz.length().max(.1)).mul(2.24).round()
  const toward=(d:number)=>uint(z.add(lightStep.y.mul(d)).clamp(0,nz-1).mul(nx)
    .add(x.add(lightStep.x.mul(d)).clamp(0,nx-1)))
  const air=rollers&&curve&&detail?boilLift({p:positionGeometry.xz,roll:rollerHeight(curve),t,grid,stage:sample.x,
    near:field.element(toward(1)),far:field.element(toward(2)),sun:direction,
    rise:vec2(rollers.field.element(toward(1)).x,rollers.field.element(toward(2)).x),...detail}) as Node<'vec4'>
    :rapids&&detail?rapidLift({p:positionGeometry.xz,s:sample,c:cell,trail:labels.element(i),
    grid,grade:slope,...detail}) as Node<'vec4'>:undefined
  const froth=grain&&texture(grain)
  const original=froth&&swash?swashRipples(positionWorld,chop,stateHere.w,t,flow,froth,froth) as Node<'vec3'>:undefined
  const front=froth&&history&&original?swashFront(positionWorld.xz,stateHere.w,original,flow,varying(history.y),t,
    froth,froth) as Node<'vec4'>:undefined
  const wave=front?vec4(chop.x,front.xz.negate().div(front.y.max(.18)),chop.w)
    :air&&detail?rapidWaves(silt,refined)({p:positionWorld,s:stateHere,wave:chop,air:varying(air),flow,...detail}) as Node<'vec4'>:chop
  // Whitewater breaks up reflected detail below the foam scale.
  const resolutionScale=refined?.42:.56
  const mirror=reflections?reflector({resolutionScale,bounces:false,generateMipmaps:true}):null
  const planar=height===undefined?project({uv:screenUV.flipX(),grade:slope,view:cameraViewMatrix,
    s:wave,p:positionWorld,eye:cameraPosition,size:screenSize.mul(resolutionScale),width:live?.roughness??float(0)}) as Node<'vec4'>:null
  const coords=planar??elevated({grade:slope,stage:uniform(stage),height:uniform(height!),view:cameraViewMatrix,
    proj:cameraProjectionMatrix,s:wave,p:positionWorld,eye:cameraPosition}) as Node<'vec3'>
  if(mirror){
    if(options.staticBanks)reuseBanks(mirror,options.staticBanks)
    mirror.target.rotation.x=-Math.PI/2+Math.atan(grade)
    mirror.target.position.y=stage
    mirror.uvNode=coords.xy
    if(planar)mirror.levelNode=planar.w
  }
  const refraction=transmission?createTransmission(wave):null
  const material=new MeshBasicNodeMaterial({transparent:transmission,blending:NoBlending,alphaTest:.012})
  const lift=swash&&history?swashLift(sample.w,cell,history.y) as Node<'float'>:silt?air?.x.mul(.21):air?.x
  // Lean the roller back into the incoming stream.
  const zLip=rollers&&air?positionGeometry.z.sub(air.x.mul(.34).clamp(-.14*dx,.53*dx))
    :silt&&air?positionGeometry.z.sub(air.x.mul(.56).min(.74*dx)):positionGeometry.z
  material.positionNode=vec3(positionGeometry.x,lift?sample.x.add(lift):sample.x,zLip)
  const exposure=options.sunAt?.(positionWorld)??float(1)
  const lace=history&&!swash?backwashLace(positionWorld.xz,varying(history),trail.yz):null
  material.opacityNode=front?front.w.greaterThan(.002).select(1,0):stateHere.w.greaterThan(lace?lace.z:float(refined?.004:.018)).select(1,0)
  const ray=reflect(positionWorld.sub(cameraPosition).normalize(),vec3(wave.y.negate(),1,wave.z.negate()).normalize())
  const key=live?.key??vec3(1,.65,.27)
  const spray=rollers?rollerSpray(scene,source,layout,rollers.waves,options.quality!=='medium',options.lighting,direction):undefined
  const deep=live?.scatter??live?.deep??vec3(.012,.144,.132)
  const radiance=stream(!!rapids,silt,!!detail)({p:positionWorld,eye:cameraPosition,s:wave,depth:stateHere.w,trail,
    bed:refraction?.sample??vec4(0,0,0,-1),reflection:mirror?.rgb??vec3(0),confidence:mirror?coords.z:uniform(0),amount:detail?float(0):amount,grid,
    sun:direction,exposure,sunTint:key,
    skyLight:sky?sky(ray):vec3(-1),deep,
    extinction:live?.absorption??vec3(2.86,1.32,1.04),widthExtra:live?.roughness??float(0)}) as Node<'vec3'>
  let color=radiance
  if(air&&detail){
    const light={p:positionWorld,h:stateHere.w,flow,trail,air:varying(air),wave,eye:cameraPosition,
      base:radiance,deep,sun:direction,key,exposure,amount,...detail}
    color=(rollers&&froth?boilLight({...light,t,tile:froth,smp:froth}):rapidLight(silt)(light)) as Node<'vec3'>
  }
  material.colorNode=options.shade?.(positionWorld,color)??color
  if(detail&&front&&history&&froth){
    material.colorNode=swashLight({p:positionWorld,history:varying(history),trail,front,
      base:material.colorNode,sun:direction,key,exposure,amount,tile:froth,smp:froth,...detail}) as Node<'vec3'>
  }else if(lace){
    const shade=mix(vec3(.34,.50,.58),vec3(1.27,1.21,1.08),exposure.saturate()).mul(lace.y)
    material.colorNode=mix(material.colorNode as Node<'vec3'>,shade,lace.x.mul(amount).saturate())
  }
  const mesh=new Mesh(geometry,material)
  mesh.name='River rapids'
  mesh.frustumCulled=false
  if(transmission)mesh.renderOrder=-1000
  if(mirror)mesh.add(mirror.target)
  if(patches){
    clock?.listeners.add(patches.step)
    mesh.onBeforeRender=(renderer,_scene,camera)=>patches.resolve(renderer as unknown as WebGPURenderer,camera)
  }
  scene.add(mesh)
  let disposed=false,rawFrame=-1
  return {
    mesh,foam:localFoam,
    get time(){return t.value},
    update(renderer:WebGPURenderer,time:number,{foam=1,spray:show=true}:{foam?:number;spray?:boolean}={}){
      if(disposed)throw new Error('River surface has been disposed')
      if(!Number.isFinite(time))throw new RangeError('Invalid river time')
      if(!Number.isFinite(foam)||foam<0)throw new RangeError('Invalid foam amount')
      // Raw attributes have no solver clock. On a seek, replay at most
      // one maximum lifetime against the caller's current velocity field.
      if(patches&&!clock){
        const frame=Math.min(0xffffffff,Math.max(0,Math.round(time*60)))
        const start=Math.max(frame<rawFrame?0:rawFrame+1,frame-152)
        for(let i=start;i<=frame;i++)patches.step(renderer,i)
        rawFrame=frame
      }
      rollers?.update(renderer,time)
      spray?.update(renderer,time,show)
      localFoam.value=foam
      t.value=time
    },
    dispose(){
      if(disposed)return
      mirror?.dispose()
      if(patches)clock?.listeners.delete(patches.step)
      spray?.dispose();rollers?.dispose();patches?.dispose();grain?.dispose()
      refraction?.dispose()
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      disposed=true
    }
  }
}
