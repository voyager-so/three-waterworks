import {noiseVolume} from '../noise-volume.js'
import {
  InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, Vector4,
  type Node, type Scene, type Texture, type WebGPURenderer,
} from 'three/webgpu'
import {
  If, cameraPosition, cameraWorldMatrix, float, positionWorld, positionGeometry, texture, texture3D, uniform, uv,
  varying, vec3, wgslFn,
} from 'three/tsl'
import { createDriftList, dropSide, mistSide } from './drift-list.js'
import type { createWaveBands } from './bands.js'
import type { createOceanSky } from './sky.js'

type Waves = ReturnType<typeof createWaveBands>
type Light = Pick<ReturnType<typeof createOceanSky>, 'sun' | 'sunColor'>

// A toroidal emitter lattice follows the eye. Only the outermost row wraps
// when the camera moves by one cell. All visible sites stay in world space.
const site = wgslFn(`fn driftSite(id:u32,eye:vec3f,grid:vec4f)->vec4f{
  let n=u32(grid.x);
  var h=vec4u(id)*vec4u(747796405u,2246822519u,1274126177u,3266489917u)+2891336453u;
  h=(h^(h>>vec4u(16u)))*2246822519u;
  let random=vec4f(h^(h>>vec4u(13u)))*(1./4294967296.);
  let cell=vec2f(f32(id%n),f32(id/n))+random.xy;
  let wrapped=cell+grid.x*floor((eye.xz/grid.y-cell)/grid.x+.5);
  return vec4f(wrapped*grid.y,random.zw);
}`)

// Use the instantaneous height and horizontal compression, not accumulated
// whitecap history. Scrubbing time therefore recovers the exact same spray.
const strength = wgslFn(`fn driftStrength(q:vec4f,a:vec4f,b:vec4f,grid:vec4f,wind:vec3f,eye:vec3f)->f32{
  let distance=length(q.xy-eye.xz);
  let reach=.49*grid.x*grid.y;
  let fade=(1.-smoothstep(.68*reach,reach,distance))*smoothstep(.65,2.8,distance);
  let compression=1.-a.w*b.w;
  let crest=smoothstep(.04,.37,(a.y+b.y)/max(.1,grid.w));
  return smoothstep(.17,.57,compression)*crest*fade*smoothstep(3.,13.,wind.z);
}`)

const drift = wgslFn(`fn windLift(p:vec3f,q:vec4f,a:vec4f,b:vec4f,c:vec4f,
  activation:f32,t:f32,grid:vec4f,wind:vec3f,eye:vec3f,cam:mat4x4f,young:f32)->vec4f{
  let mist=grid.z>.5;
  if(activation<.005){return vec4f(0.);}
  let seed=fract(q.z*13.17+q.w*37.9);
  let life=select(.32+.48*q.z,.73+1.15*q.z,mist);
  let phase=fract(q.w+t/life);
  let age=life*phase;
  let air=1.-exp(-2.1*age);
  let gust=sin(t*2.7+dot(q.xy,vec2f(.74,.41))+2.*seed);
  let lateral=vec2f(-wind.y,wind.x);
  let launch=vec3f(q.x,0.,q.y)+a.xyz+b.xyz+c.xyz;
  let base=wind.xy*wind.z;
  var offset=vec3f(0.);
  var motion=vec3f(0.);
  var scale=0.;
  var alpha=activation*smoothstep(0.,.1,phase)*(1.-smoothstep(.5,1.,phase));
  if(mist){
    // Gradual entrainment lets small droplets gather into long veils.
    let downwind=base*(age*.44-air*.12)+lateral*(gust*.63+(seed-.5)*1.3)*air;
    let height=(.13+.96*q.z+.22*gust)*air+.26*age;
    offset=vec3f(downwind.x,height,downwind.y);
    motion=vec3f(base.x,.91+gust,base.y);
    scale=(.69+seed*1.06)*(.45+age*.86);
    alpha*=mix(.073,.017,young);
  }else{
    let gale=young*smoothstep(10.,19.,wind.z);
    let kick=base*(.15+.19*q.w+.14*air*gale)+lateral*(seed-.5)*2.37;
    let lift=life*4.905;
    offset=vec3f(kick.x*age,age*(lift-4.905*age),kick.y*age);
    motion=vec3f(kick.x,lift-9.81*age,kick.y);
    scale=min(.014+.042*seed*seed,.0045*length(launch+offset-eye));
    // Coherent gusts release clusters of drops. Most of the water
    // carried downwind by a gale is below the pixel scale.
    let burst=smoothstep(-.25,.75,gust);
    alpha*=mix(1.38,.32*burst,gale);
    scale*=1.-.46*gale;
  }
  let velocity=vec2f(dot(cam[0].xyz,motion),dot(cam[1].xyz,motion));
  let dir=velocity/max(length(velocity),.001);
  let stretch=min(2.3,length(velocity)*select(.22,.073,mist));
  let xy=p.xy+dir*dot(p.xy,dir)*stretch;
  let billboard=(cam[0].xyz*xy.x+cam[1].xyz*xy.y)*scale;
  let centre=launch+offset;
  alpha*=smoothstep(.5,2.4,length(centre-eye));
  return vec4f(centre+billboard,alpha);
}`)

const veil = wgslFn(`fn driftOpacity(q:vec2f,seed:f32,t:f32)->f32{
  let p=q*2.-1.;
  let v=vec2f(11.,8.)*p+vec2f(seed*13.,t*1.7);
  let fibres=sin(v.x+sin(v.y*2.3))*.22+sin(2.7*v.y+.6*sin(3.*v.x))*.13;
  return (1.-smoothstep(.0,.97,length(p)))*(.88+fibres);
}`)

// The dense spray at the foot of the spill has a short ballistic arc.
// Mist entrains into the wind progressively, stretching into veils above
// the lip. The same field drives culling, airborne spray and the foam mat.
const lift=wgslFn(`fn spillLift(p:vec3f,q:vec4f,a:vec4f,b:vec4f,c:vec4f,
  activation:f32,t:f32,grid:vec4f,wind:vec3f,eye:vec3f,cam:mat4x4f)->vec4f{
  if(activation<.005){return vec4f(0.);}
  let mist=grid.z>.5;
  let seed=fract(q.z*13.17+q.w*37.9);
  let drop=!mist&&seed<.57;
  let life=select(.32+.37*q.z,.39+.43*q.z,mist);
  let phase=fract(q.w+t/life);
  let age=life*phase;
  let gust=sin(t*2.7+dot(q.xy,vec2f(.46,.25)));
  let side=vec2f(-wind.y,wind.x);
  let launch=vec3f(q.x,0.,q.y)+a.xyz+b.xyz+c.xyz;
  // Integrate linear drag on the wind axis. The short-lived dense
  // pockets turn down the face while filaments accelerate into the air.
  let air=1.-exp(-3.*age);
  let sail=select(select(.035,.18,drop),.66,mist);
  let start=select(select(.012,.067,drop),.21,mist);
  let flight=wind.z*(sail*age+(start-sail)*air/3.);
  let speed=wind.z*mix(start,sail,air);
  let lateral=(q.z-.5)*3.2+.69*gust;
  let drift=wind.xy*flight+side*lateral*age;
  let weight=select(select(.13,1.19,drop),1.18,mist);
  let height=weight*age*(4.905*life-4.905*age)-select(.036,.0,drop||mist);
  let centre=launch+vec3f(drift.x,height,drift.y);
  let distance=length(centre-eye);
  let v=wind.xy*speed+side*lateral;
  let velocity=vec3f(v.x,weight*(4.905*life-9.81*age),v.y);
  // The column rises, but the entrained sheet is combed along
  // the wind. Only resolve the ballistic direction for heavy drops.
  let path=select(velocity,vec3f(v.x,velocity.y*.14,v.y),mist);
  let flow=vec2f(dot(cam[0].xyz,path),dot(cam[1].xyz,path));
  let axis=flow*inverseSqrt(.001+dot(flow,flow));
  let diameter=select(.17+.32*q.w,min(.008+.014*q.w,.0016*distance),drop);
  let width=select(diameter,.13+.34*seed,mist);
  let extent=(.075+.14*q.w)*(.53+.47*air);
  let trail=select(.009*length(flow),min(.092*distance,extent*length(flow)),mist);
  let streak=vec2f(axis.y,-axis.x)*p.x*width+axis*p.y*(width+trail);
  let xy=select(p.xy*vec2f(1.21,.65)*width,streak,mist||drop);
  let billboard=cam[0].xyz*xy.x+cam[1].xyz*xy.y;
  let fade=smoothstep(0.,.13,phase)*(1.-smoothstep(.45,1.,phase));
  // Close to the water the transported film resolves the dense foot.
  // Blend in volumetric pockets only as the mat becomes subpixel.
  let pocket=.055+.71*smoothstep(12.,32.,distance);
  let opacity=select(select(pocket,1.26,drop),.41,mist);
  let near=smoothstep(1.15,select(3.,5.,mist),distance);
  return vec4f(centre+billboard,activation*fade*opacity*near);
}`)

// As on the surf roller, reconstruct a chord from the viewing plane.
// Sample the turbulent skin and the shielding along the sunward path.
const pocket=wgslFn(`fn spillPocket(st:vec2f,random:vec2f,t:f32,cam:mat4x4f,sun:vec3f,
    volume:texture_3d<f32>,smp:sampler)->vec2f{
  let q=2.*st-1.;
  let radius=dot(q,q);
  if(radius>=1.){return vec2f(0.);}
  let seed=fract(random.x*13.17+random.y*37.9);
  if(seed<.57){return vec2f(1.-smoothstep(.07,.96,radius),1.1+1.8*random.x);}
  let h=sqrt(1.-radius);
  let age=fract(random.y+t/(.32+.37*random.x));
  let anchor=vec3f(random,seed)*8.6+age*vec3f(.041,.26,-.17);
  let slice=cam[0].xyz*q.x+cam[1].xyz*q.y+cam[2].xyz*h;
  let uv=anchor+.176*slice;
  let core=textureSampleLevel(volume,smp,uv,0.);
  let warp=uv*3.41+.14*core.rga;
  let skin=textureSampleLevel(volume,smp,warp,0.);
  let grain=textureSampleLevel(volume,smp,4.9*warp+.22*skin.bgr,0.);
  let mass=.49*core.r+.38*skin.g+.21*grain.a+.26*(grain.r-.5);
  let density=smoothstep(.36,.68,mass-.34*radius+.32*(grain.g-.46));
  let shade=textureSampleLevel(volume,smp,uv+.114*sun,0.);
  let rim=textureSampleLevel(volume,smp,warp+.18*sun,0.);
  let layer=saturate(.8*shade.r+.63*rim.g+.48*skin.r-.6);
  let cover=max(0.,.24-.49*slice.y+.77*(shade.g-.5)+.62*(core.r-.5));
  let direct=exp(-2.65*cover-2.36*layer*(1.-dot(slice,sun)));
  let fill=.27+.16*h+.48*skin.r-.21*cover;
  let light=(fill+.53*direct)*(.52+.88*grain.g+.46*(grain.b-.7));
  return vec2f(1.-exp(-4.3*h*density),light);
}`)

const sheet=wgslFn(`fn sprayStream(st:vec2f,random:vec2f,t:f32,clumps:texture_2d<f32>,smp:sampler)->vec2f{
  let q=st*2.-1.;
  let age=fract(random.y+t/(.39+.43*random.x));
  let fan=vec2f(q.x/(1.06-.42*q.y),q.y-.64*age);
  let lobes=textureSample(clumps,smp,random+fan*vec2f(.49,.17)).rg-.5;
  let ribs=textureSample(clumps,smp,random.yx+fan*vec2f(.98,.36)+.096*lobes);
  let spray=textureSample(clumps,smp,random+fan*vec2f(.92,.83)+.064*ribs.rg);
  let body=.42*lobes.x+.38*(ribs.g-.5)+.26*(ribs.r-.5);
  let edge=1.-smoothstep(.4,1.,dot(q,q));
  let tear=smoothstep(-.03,.14,body+.041*q.y+.26*(spray.g-.5));
  return vec2f(edge*(.13+.69*tear)*(.33+.67*spray.a),.53+.51*ribs.g+.79*spray.a);
}`)

/** Two instanced draws driven by live wave maps. This layer borrows the
 * bands and sky. Call after updating those sources for the same time. */
export function createSpindrift(scene: Scene, bands: Waves, direction: number, windSpeed: number, sky?: Light, young=false, spill?:{field:Texture;map:Texture}) {
  if (!Number.isFinite(direction) || !Number.isFinite(windSpeed) || windSpeed < 0) {
    throw RangeError('Invalid spray wind')
  }
  const wind = uniform(new Vector3(Math.cos(direction), Math.sin(direction), windSpeed))
  const time = uniform(0)
  const gridFor = (size:number, spacing:number, mist:boolean) =>
    uniform(new Vector4(size, spacing, Number(mist), bands.significantHeight))
  const volume=spill?noiseVolume():null
  const cloud=volume?texture3D(volume):null
  const coarse = gridFor(mistSide,spill?.57:.79,true)
  const fine = gridFor(dropSide,spill?.24:.24,false)
  function sample(q:Node<'vec4'>,i:number) {
    const {shape,length,size}=bands.bands[i]
    return texture(shape,q.xy.div(length).add(.5 / size)).level(float(0))
  }
  function emission(q:Node<'vec4'>,grid:Node<'vec4'>,eye:Node<'vec3'>){
    if(!spill)return strength({q,a:sample(q,0),b:sample(q,1),grid,wind,eye}) as Node<'float'>
    const wave=texture(spill.field,q.xy.add(.5).div(512)).depth(float(0)).level(float(0))
    const distance=q.xy.sub(eye.xz).length()
    const fade=distance.div(grid.x.mul(grid.y)).smoothstep(.36,.49).oneMinus()
    return wave.z.max(wave.x.mul(.71)).mul(fade).mul(wind.z.smoothstep(4,16))
  }
  const list = createDriftList((id,mist,eye)=>{
    const grid = mist.select(coarse,fine)
    const q = (site({ id,eye,grid }) as Node<'vec4'>).toVar()
    const activation = float(0).toVar()
    If(q.xy.sub(eye.xz).length().lessThan(grid.x.mul(grid.y).mul(.49)),()=>{
      activation.assign(emission(q,grid,eye))
    })
    return activation.greaterThanEqual(.005)
  })
  function layer(mist: boolean) {
    const grid = mist?coarse:fine
    const {command,id} = list.draw(mist)
    const plane = new PlaneGeometry()
    const geometry = new InstancedBufferGeometry()
    geometry.setIndex(plane.index)
    geometry.setAttribute('position', plane.attributes.position)
    geometry.setAttribute('uv', plane.attributes.uv)
    geometry.instanceCount = grid.value.x ** 2
    geometry.setIndirect(command)
    const q = site({ id, eye: cameraPosition, grid }) as Node<'vec4'>
    const a=sample(q,0), b=sample(q,1), c=sample(q,2)
    const activation=emission(q,grid,cameraPosition)
    const args={p:positionGeometry,q,a,b,c,activation,t:time,grid,wind,eye:cameraPosition,cam:cameraWorldMatrix}
    const particle=(spill?lift(args):drift({...args,young:float(Number(young))})) as Node<'vec4'>
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    material.positionNode = particle.xyz
    const clumps=spill?texture(spill.map):null
    const random=varying(q.zw)
    const density=clumps&&cloud?(mist?sheet(uv(),random,time,clumps,clumps)
      :pocket(uv(),random,time,cameraWorldMatrix,sky?.sun??vec3(0,1,0),cloud,cloud)) as Node<'vec2'>:null
    const opacity = density?density.x:mist
      ? veil({ q: uv(), seed: varying(q.z), t: time }) as Node<'float'>
      : uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.3)
    material.opacityNode = varying(particle.w).mul(opacity).min(1)
    const ambient = vec3(.35, .48, .54)
    const key = sky?.sunColor ?? vec3(.52, .53, .54)
    const forward = sky ? positionWorld.sub(cameraPosition).normalize().dot(sky.sun).max(0).pow(4) : float(0)
    const radiance = ambient.add(key.mul(mist ? .59 : 1.35).mul(vec3(1).add(mist?forward.mul(2.1):forward)))
    material.colorNode=density?radiance.mul(density.y):radiance
    const mesh = new Mesh(geometry, material)
    mesh.name = mist ? 'Crest spindrift' : 'Crest droplets'
    mesh.frustumCulled = false
    mesh.renderOrder = mist ? 1 : 2
    scene.add(mesh)
    return mesh
  }
  const mist = layer(true)
  const spray = layer(false)
  let disposed = false
  return {
    update(t: number, enabled = true) {
      if (disposed) throw Error('Spindrift has been disposed')
      if (!Number.isFinite(t)) throw RangeError('Invalid spray time')
      time.value = t
      mist.visible = spray.visible = enabled && windSpeed > 3
    },
    prepare(renderer:WebGPURenderer,eye:Vector3){
      if (disposed) throw Error('Spindrift has been disposed')
      if (![eye.x,eye.y,eye.z].every(Number.isFinite)) throw RangeError('Invalid spray eye')
      if (mist.visible) list.prepare(renderer,eye,time.value)
    },
    dispose() {
      if (disposed) return
      disposed = true
      volume?.dispose()
      list.dispose()
      for (const mesh of [mist, spray]) {
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
