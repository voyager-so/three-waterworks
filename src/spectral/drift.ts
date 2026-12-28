import {
  InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, Vector4,
  type Node, type Scene, type WebGPURenderer,
} from 'three/webgpu'
import {
  If, cameraPosition, cameraWorldMatrix, float, positionWorld, positionGeometry, texture, uniform, uv,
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

/** Two instanced draws driven by live wave maps. This layer borrows the
 * bands and sky. Call after updating those sources for the same time. */
export function createSpindrift(scene: Scene, bands: Waves, direction: number, windSpeed: number, sky?: Light, young=false) {
  if (!Number.isFinite(direction) || !Number.isFinite(windSpeed) || windSpeed < 0) {
    throw RangeError('Invalid spray wind')
  }
  const wind = uniform(new Vector3(Math.cos(direction), Math.sin(direction), windSpeed))
  const time = uniform(0)
  const gridFor = (size:number, spacing:number, mist:boolean) =>
    uniform(new Vector4(size, spacing, Number(mist), bands.significantHeight))
  const coarse = gridFor(mistSide,.79,true)
  const fine = gridFor(dropSide,.24,false)
  function sample(q:Node<'vec4'>,i:number) {
    const {shape,length,size}=bands.bands[i]
    return texture(shape,q.xy.div(length).add(.5 / size)).level(float(0))
  }
  const list = createDriftList((id,mist,eye)=>{
    const grid = mist.select(coarse,fine)
    const q = (site({ id,eye,grid }) as Node<'vec4'>).toVar()
    const activation = float(0).toVar()
    If(q.xy.sub(eye.xz).length().lessThan(grid.x.mul(grid.y).mul(.49)),()=>{
      activation.assign(strength({q,a:sample(q,0),b:sample(q,1),grid,wind,eye}) as Node<'float'>)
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
    const activation = strength({ q,a,b,grid,wind,eye:cameraPosition }) as Node<'float'>
    const particle = drift({ p: positionGeometry, q, a, b, c, activation, t: time, grid, wind,
      eye: cameraPosition, cam: cameraWorldMatrix, young:float(Number(young)) }) as Node<'vec4'>
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    material.positionNode = particle.xyz
    const opacity = mist
      ? veil({ q: uv(), seed: varying(q.z), t: time }) as Node<'float'>
      : uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.3)
    material.opacityNode = varying(particle.w).mul(opacity).min(1)
    const ambient = vec3(.35, .48, .54)
    const key = sky?.sunColor ?? vec3(.52, .53, .54)
    const forward = sky ? positionWorld.sub(cameraPosition).normalize().dot(sky.sun).max(0).pow(4) : float(0)
    material.colorNode = ambient.add(key.mul(mist ? .59 : 1.35).mul(vec3(1).add(mist?forward.mul(2.1):forward)))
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
      list.dispose()
      for (const mesh of [mist, spray]) {
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
