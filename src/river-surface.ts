import {foamLightWGSL} from './spectral/froth.js'
import {bindLighting,environment,type WaterLightingOptions} from './lighting.js'
import { planarFilter } from './planar-filter.js'
import { backwashLace } from './backwash.js'
import { type WebGPURenderer,
  Vector3, BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial, NoBlending, type Node, type Scene, type StorageBufferAttribute,
} from 'three/webgpu'
import {
  cameraPosition, reflect, cameraProjectionMatrix, cameraViewMatrix, positionGeometry, positionWorld, reflector,
  screenSize, screenUV, storage, mix, float, uint, vertexIndex, uniform, varying, vec3, vec4, wgsl, wgslFn,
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

// Local velocity flow mapping, cross-faded before shear would stretch the
// texture. The solver's advected labels bend these ripples around obstacles.
const waves=wgslFn(`fn riverWaves(
  p:vec3f,s:vec4f,momentum:vec2f,trail:vec4f,t:f32,grid:vec4f
)->vec4f{
  let wet=smoothstep(.02,.25,s.w);
  let v=clamp(momentum/max(.08,s.w),vec2f(-6.),vec2f(6.));
  let speed=length(v);
  let end=riverEndFade(p.z,grid,2.,0.);
  let energy=saturate(trail.w*.8+trail.x*.35+length(s.yz)*.85);
  let q=p.xz+.14*(1.-end)*(trail.yz-p.xz);
  // Each phase is fully invisible at its reset. Offset successive cycles
  // irrationally and stagger the resets along the reach to avoid pulsing.
  let phase=t*.93+.11*p.z+vec2f(0.,.5);
  let age=fract(phase)-.5;
  let a=q-v*age.x/.93+fract(floor(phase.x)*vec2f(.618,.382))*7.;
  let b=q-v*age.y/.93+vec2f(1.1,7.2)+fract(floor(phase.y)*vec2f(.414,.732))*7.;
  let blend=abs(age.x)*2.;
  let large=mix(streamGrad(a*vec2f(2.2,3.8)),streamGrad(b*vec2f(2.2,3.8)),blend);
  let small=mix(streamGrad(11.*a+large.x),streamGrad(11.*b+large.x),blend);
  let pixel=length(fwidth(p.xz));
  let chop=large.yz*(.085+.018*speed+.084*energy)
     +small.yz*(.068+.082*energy)*(1.-smoothstep(.02,.12,pixel));
  return vec4f(large.x,s.yz+wet*chop,energy);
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

const stream=wgslFn(`fn streamColor(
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
  let sparkling=sharpness*(pow(light,470.*sharpness)*16.+pow(light,63.*sharpness)*.48);
  let path=mix(max(0.,depth)/max(.19,view.y),bed.a,select(0.,1.,bed.a>=0.));
  let filterRGB=exp(-extinction*path);
  let under=select(vec3f(.19,.18,.14),bed.rgb,bed.a>=0.);
  let scatter=deep*(.71+.54*s.x+.33*s.w);
  let water=mix(scatter,under,filterRGB);
  let direct=saturate(exposure);
  let tint=mix(vec3f(.38,.53,.69),vec3f(1.),direct);
  let gloss=mix(water*tint,reflected,fresnel)+sunTint*sparkling*direct;
  // Cellular spacing in the solver's material coordinates. A small Eulerian
  // component preserves fine detail where vortices compress the labels.
  let labels=mix(trail.yz,p.xz,riverEndFade(p.z,grid,3.,0.));
  // The wave signal s.x already crossfades velocity-mapped samples.
  // Fixed downstream scrolling would slide uphill through return eddies.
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
  return mix(gloss,cap,foam);
}`,[optics,riverEnd,wgsl(foamLightWGSL)])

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
  // Direct typed arrays avoid large intermediate JS arrays for dense grids.
  const p=new Float32Array(3*nx*rows)
  const indices=nx*rows<=65535?Uint16Array:Uint32Array
  const triangles=new indices(6*(nx-1)*(rows-1))
  const edge=(nz-1)*dx/2
  let cursor=0
  for(let row=0;row<rows;row++){
    const j=row-before
    const z=Math.max(-edge-up,Math.min(edge+down,(j+.5-nz/2)*dx))
    const shift=j<0||j>=nz?centerline(z)-centerline(Math.sign(z)*edge):0
    if(!Number.isFinite(Math.fround(Math.abs(shift)+nx*dx)))throw new RangeError('Invalid river centerline')
    for(let col=0;col<nx;col++){
      const i=row*nx+col
      p[3*i]=(col+.5-nx/2)*dx+shift
      p[3*i+2]=z
      if(col===nx-1||row===rows-1)continue
      triangles[cursor++]=i;triangles[cursor++]=i+nx;triangles[cursor++]=i+1
      triangles[cursor++]=i+nx;triangles[cursor++]=i+nx+1;triangles[cursor++]=i+1
    }
  }
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(p,3))
  geometry.setIndex(new BufferAttribute(triangles,1))
  const slope=uniform(grade)
  const live=bindLighting(options.lighting),sky=environment(options.lighting)
  const localFoam=uniform(1)
  const amount=live?localFoam.mul(live.foam):localFoam
  const field=storage(state,'vec4').toReadOnly()
  const labels=storage(foam,'vec4').toReadOnly()
  // Exact integer row/column before clamping the repeated end sections.
  const x=float(vertexIndex.mod(uint(nx)))
  const z=float(vertexIndex.div(uint(nx))).sub(before).clamp(0,nz-1)
  const at=(dx:number,dz:number)=>field.element(uint(
    z.add(dz).clamp(0,nz-1).mul(nx).add(x.add(dx).clamp(0,nx-1))))
  const i=uint(z.mul(nx).add(x))
  const cell=field.element(i)
  const trail=varying(labels.element(i))
  const sample=level({p:positionGeometry.xz,grade:slope,grid,c:cell,
    w:at(-1,0),e:at(1,0),n:at(0,-1),s:at(0,1),ne:at(1,-1),sw:at(-1,1),
  }) as Node<'vec4'>
  const stateHere=varying(sample)
  const t=uniform(0)
  const wave=waves({p:positionWorld,s:stateHere,momentum:varying(cell.yz),trail,t,grid}) as Node<'vec4'>
  const mirror=reflections?reflector({resolutionScale:.56,bounces:false,generateMipmaps:true}):null
  const planar=height===undefined?project({uv:screenUV.flipX(),grade:slope,view:cameraViewMatrix,
    s:wave,p:positionWorld,eye:cameraPosition,size:screenSize.mul(.56),width:live?.roughness??float(0)}) as Node<'vec4'>:null
  const coords=planar??elevated({grade:slope,stage:uniform(stage),height:uniform(height!),view:cameraViewMatrix,
    proj:cameraProjectionMatrix,s:wave,p:positionWorld,eye:cameraPosition}) as Node<'vec3'>
  if(mirror){
    mirror.target.rotation.x=-Math.PI/2+Math.atan(grade)
    mirror.target.position.y=stage
    mirror.uvNode=coords.xy
    if(planar)mirror.levelNode=planar.w
  }
  const refraction=transmission?createTransmission(wave):null
  const material=new MeshBasicNodeMaterial({transparent:transmission,blending:NoBlending,alphaTest:.012})
  material.positionNode=vec3(positionGeometry.x,sample.x,positionGeometry.z)
  const exposure=options.sunAt?.(positionWorld)??float(1)
  const lace=film?backwashLace(positionWorld.xz,varying(storage(film,'vec4').toReadOnly().element(i)),trail.yz):null
  material.opacityNode=stateHere.w.greaterThan(lace?lace.z:float(.018)).select(1,0)
  const ray=reflect(positionWorld.sub(cameraPosition).normalize(),vec3(wave.y.negate(),1,wave.z.negate()).normalize())
  const radiance=stream({p:positionWorld,eye:cameraPosition,s:wave,depth:stateHere.w,trail,
    bed:refraction?.sample??vec4(0,0,0,-1),reflection:mirror?.rgb??vec3(0),confidence:mirror?coords.z:uniform(0),amount,grid,
    sun:live?.sun??uniform(sun.clone().normalize()),exposure,sunTint:live?.key??vec3(1,.65,.27),
    skyLight:sky?sky(ray):vec3(-1),deep:live?.scatter??live?.deep??vec3(.012,.144,.132),
    extinction:live?.absorption??vec3(2.86,1.32,1.04),widthExtra:live?.roughness??float(0)}) as Node<'vec3'>
  material.colorNode=options.shade?.(positionWorld,radiance)??radiance
  if(lace){
    const shade=mix(vec3(.34,.50,.58),vec3(1.27,1.21,1.08),exposure.saturate()).mul(lace.y)
    material.colorNode=mix(material.colorNode as Node<'vec3'>,shade,lace.x.mul(amount).saturate())
  }
  const mesh=new Mesh(geometry,material)
  mesh.name='River rapids'
  mesh.frustumCulled=false
  if(transmission)mesh.renderOrder=-1000
  if(mirror)mesh.add(mirror.target)
  scene.add(mesh)
  let disposed=false
  return {
    mesh,foam:localFoam,
    get time(){return t.value},
    update(_renderer:WebGPURenderer,time:number,{foam=1}:{foam?:number}={}){
      if(disposed)throw new Error('River surface has been disposed')
      if(!Number.isFinite(time))throw new RangeError('Invalid river time')
      if(!Number.isFinite(foam)||foam<0)throw new RangeError('Invalid foam amount')
      localFoam.value=foam
      t.value=time
    },
    dispose(){
      if(disposed)return
      mirror?.dispose()
      refraction?.dispose()
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      disposed=true
    }
  }
}
