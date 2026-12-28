import { Box3, Matrix4, Quaternion, Vector3, type BufferGeometry, type Mesh, type Node, type Object3D } from 'three/webgpu'
import { bool, uniform, vec4 } from 'three/tsl'
import { accumulateBuoyancy, sphereBuoyancy, type BuoyancySample, type BuoyancyVector, type BuoyancyWater } from './buoyancy.js'
import { floatMask } from './float-mask.js'
import { createHydrostatics } from './hydrostatics.js'

export interface FloatPontoon {
  /** Relative to the supplied object. Radius is in world metres. */
  center:BuoyancyVector
  radius:number
}

export interface FloatMotion {
  /** World-space motion at the object's origin, which is the center of mass. */
  velocity:BuoyancyVector
  angularVelocity?:BuoyancyVector
}

export interface FloatOptions {
  pontoons?:readonly FloatPontoon[]
  /** Closed, outward-facing displacement proxy in object-local coordinates. */
  hull?:BufferGeometry
  /** Linear drag rates in s⁻¹ for a submerged mesh hull. */
  hullDamping?:{linear?:number;angular?:number}
  mass?:number
  density?:number
  gravity?:number
  dragCoefficient?:number
  /** Body-local principal moments in kg m², in XYZ order. Defaults to a box estimate. */
  inertia?:BuoyancyVector
  /** Clip water inside a convex object-local XZ outline. True fits a convex mesh spanning local Y=0. */
  mask?:boolean|readonly (readonly [number,number])[]
}

type SampleWater=(x:number,z:number,pontoon:number)=>BuoyancyWater

function localBounds(object:Object3D){
  object.updateWorldMatrix(true,true)
  const inverse=object.matrixWorld.clone().invert(),transform=new Matrix4()
  const bounds=new Box3(),part=new Box3()
  object.traverse(child=>{
    const {geometry}=child as Mesh
    if(!geometry)return
    if(!geometry.boundingBox)geometry.computeBoundingBox()
    if(geometry.boundingBox?.isEmpty()!==false)return
    transform.multiplyMatrices(inverse,child.matrixWorld)
    bounds.union(part.copy(geometry.boundingBox).applyMatrix4(transform))
  })
  return bounds
}

function makeMask(
  outline:readonly (readonly [number,number])[],bounds:Box3,inverse:Matrix4,
):(position:Node<'vec3'>)=>Node<'bool'>{
  if(outline.length<3||outline.length>16||!outline.every(p=>p.every(Number.isFinite)))
    throw RangeError(`mask=[${outline}] must be convex with 3 to 16 finite XZ vertices`)
  const area=outline.reduce((sum,[x,z],i)=>{
    const [a,b]=outline[(i+1)%outline.length]
    return sum+x*b-a*z
  },0)
  const sign=Math.sign(area)
  const edges=outline.map(([x,z],i)=>{
    const [a,b]=outline[(i+1)%outline.length]
    const dx=a-x,dz=b-z
    if(!sign||!Math.hypot(dx,dz)||outline.some(([u,v])=>sign*(dx*(v-z)-dz*(u-x))< -1e-8))
      throw RangeError(`mask=[${outline}] must be convex without repeated vertices`)
    return {x,z,dx:dx*sign,dz:dz*sign}
  })
  const transform=uniform(inverse)
  return world=>{
    const p=transform.mul(vec4(world,1))
    // Geometry bounds limit the cut to the hull's vertical span.
    const inside=edges.reduce<Node<"bool">>((test,{x,z,dx,dz})=>
      test.and(p.z.sub(z).mul(dx).sub(p.x.sub(x).mul(dz)).greaterThanEqual(0)),bool(true))
    return (bounds.isEmpty()?inside:inside.and(p.y.greaterThanEqual(bounds.min.y)).and(p.y.lessThanEqual(bounds.max.y))).not()
  }
}

function fittedMask(fit:NonNullable<ReturnType<typeof floatMask>>,inverse:Matrix4){
  const transform=uniform(inverse)
  return (world:Node<'vec3'>)=>{
    const p=transform.mul(vec4(world,1))
    const inside=p.y.greaterThanEqual(fit.low).and(p.y.lessThanEqual(fit.high))
    return fit.planes.reduce<Node<'bool'>>((test,{x,z,slope,offset})=>
      test.and(p.x.mul(x).add(p.z.mul(z)).lessThanEqual(p.y.mul(slope).add(offset))),inside).not()
  }
}

function positive(name:string,value:number,allowZero=false){
  if(!Number.isFinite(value)||(allowZero?value<0:value<=0))
    throw RangeError(`Float ${name}=${value} must be finite and ${allowZero?'>=':'>'} 0`)
}

/** Float an object or GLTF scene using a fixed-step body, or consume its point forces in a physics engine. */
export function createFloat(object:Object3D,options:FloatOptions={}){
  const hull=options.hull&&createHydrostatics(options.hull)
  const bounds=localBounds(object)
  if(options.hull&&bounds.isEmpty()){
    if(!options.hull.boundingBox)options.hull.computeBoundingBox()
    bounds.copy(options.hull.boundingBox!)
  }
  const size=bounds.isEmpty()?new Vector3(1,1,1):bounds.getSize(new Vector3())
  const center=bounds.getCenter(new Vector3())
  const scale=new Vector3().setFromMatrixScale(object.matrixWorld)
  if(![scale.x,scale.y,scale.z].every(s=>Number.isFinite(s)&&s>0))
    throw RangeError('Expected a nonsingular float object transform')
  if(!options.pontoons&&!hull&&bounds.isEmpty())
    throw RangeError('Float object has no mesh bounds. Supply pontoon centers and radii explicitly.')
  const radius=Math.max(.05,Math.min(size.x*scale.x*.34,size.z*scale.z*.29))
  const pontoons=(options.pontoons??(hull?[]:[-1,1].flatMap(x=>[-1,1].map(z=>({
    center:new Vector3(center.x+x*size.x*.28,bounds.min.y+radius*.65/scale.y,center.z+z*size.z*.28),
    radius,
  }))))).map(p=>({center:new Vector3().copy(p.center),radius:p.radius}))
  const {density=1000,gravity=9.81,dragCoefficient=.95}=options
  const volume=hull?hull.localVolume*Math.abs(object.matrixWorld.determinant()):
    pontoons.reduce((sum,p)=>sum+4*Math.PI/3*p.radius**3,0)
  const mass=options.mass??volume*density*.44
  const {linear=.22,angular=.85}=options.hullDamping??{}
  size.multiply(scale)
  const inertia=new Vector3(
    mass*(size.y**2+size.z**2)/12,
    mass*(size.x**2+size.z**2)/12,
    mass*(size.x**2+size.y**2)/12,
  ).max(new Vector3(.001,.001,.001))
  if(options.inertia)inertia.copy(options.inertia)
  if(!hull&&!pontoons.length)throw RangeError('pontoons=[] needs at least one pontoon without a hull')
  for(const [i,p] of pontoons.entries()){
    if(![...p.center].every(Number.isFinite))
      throw RangeError(`pontoons[${i}].center=[${p.center.toArray()}] must contain three finite coordinates`)
    positive(`pontoons[${i}].radius`,p.radius)
  }
  positive('density',density)
  positive('mass',mass)
  positive('gravity',gravity,true)
  positive('dragCoefficient',dragCoefficient,true)
  for(const axis of ['x','y','z'] as const)positive('inertia.'+axis,inertia[axis])
  if(hull){
    positive('hullDamping.linear',linear,true)
    positive('hullDamping.angular',angular,true)
  }

  const inverse=new Matrix4()
  const {min,max}=bounds
  const fit=options.mask===true?floatMask(object):undefined
  if(options.mask===true&&bounds.isEmpty())throw RangeError('Supply a hull mask outline when there are no mesh bounds')
  const outline=options.mask===true?[[min.x,min.z],[max.x,min.z],[max.x,max.z],[min.x,max.z]] as const:options.mask
  const mask=fit?fittedMask(fit,inverse):outline?makeMask(outline,bounds,inverse):undefined
  const position=new Vector3(),orientation=new Quaternion()
  const parentRotation=new Quaternion(),axis=new Vector3(),deltaRotation=new Quaternion()
  const velocity=new Vector3(),angularVelocity=new Vector3()
  const pointVelocity=new Vector3(),offset=new Vector3(),spin=new Vector3()
  const sum={force:new Vector3(),torque:new Vector3()}
  const settings={density,gravity,dragCoefficient,effectiveMass:mass/pontoons.length,dt:0}
  const points=pontoons.map(()=>new Vector3())
  const samples:BuoyancySample[]=pontoons.map(()=>({
    volume:0,fraction:0,lift:0,point:new Vector3(),force:new Vector3(),drag:new Vector3(),
  }))
  const bodyMotion={velocity,angularVelocity}
  const localSpin=new Vector3(),momentum=new Vector3(),inverseRotation=new Quaternion()
  const impulseVector=new Vector3(),arm=new Vector3()
  let remainder=0,immersion=0

  function sync(){
    object.updateWorldMatrix(true,false)
    position.setFromMatrixPosition(object.matrixWorld)
    if(mask)inverse.copy(object.matrixWorld).invert()
  }
  function worldPontoons():readonly Vector3[]{
    sync()
    for(let i=0;i<pontoons.length;i++)points[i].copy(pontoons[i].center).applyMatrix4(object.matrixWorld)
    return points
  }
  function loads(sample:SampleWater,motion:FloatMotion=bodyMotion,dt=1/120):readonly BuoyancySample[]{
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid float timestep')
    settings.dt=dt
    worldPontoons()
    spin.set(0,0,0)
    if(motion.angularVelocity)spin.copy(motion.angularVelocity)
    for(let i=0;i<pontoons.length;i++){
      const center=points[i]
      pointVelocity.crossVectors(spin,offset.subVectors(center,position)).add(motion.velocity)
      sphereBuoyancy({center,radius:pontoons[i].radius,velocity:pointVelocity,angularVelocity:spin},
        sample(center.x,center.z,i),settings,samples[i])
    }
    return samples
  }
  function pressure(sample:SampleWater){
    sync()
    return hull?.evaluate(object.matrixWorld,position,(x,z)=>sample(x,z,-1).height,settings)
  }
  function applyPressure(sample:SampleWater,dt:number){
    const load=pressure(sample)!
    sum.force.add(load.force)
    sum.torque.add(load.torque)
    immersion=Math.min(1,Math.max(0,load.volume/volume))
    if(immersion===0)return
    const {x,z}=load.wetCentroid
    const flow=sample(x,z,-1).velocity
    offset.subVectors(load.wetCentroid,position)
    pointVelocity.crossVectors(angularVelocity,offset).add(velocity)
    if(flow)pointVelocity.sub(flow)
    const speed=pointVelocity.length()
    const area=load.wetArea*.25
    const rate=mass*linear*immersion+.5*density*dragCoefficient*area*speed
    pointVelocity.multiplyScalar(-rate/(1+dt*rate/mass))
    sum.force.add(pointVelocity)
    sum.torque.add(offset.cross(pointVelocity))
  }

  sync()
  return {
    mass,velocity,angularVelocity,mask,sync,worldPontoons,loads,pressure,
    /** Apply a world-space impulse in N s at a world-space point. */
    applyImpulse(point:BuoyancyVector,impulse:BuoyancyVector){
      if(![point.x,point.y,point.z,impulse.x,impulse.y,impulse.z].every(Number.isFinite))
        throw RangeError('Invalid float impulse')
      sync()
      object.getWorldQuaternion(orientation)
      impulseVector.copy(impulse)
      velocity.addScaledVector(impulseVector,1/mass)
      arm.copy(point).sub(position).cross(impulseVector).applyQuaternion(inverseRotation.copy(orientation).invert())
      angularVelocity.add(arm.divide(inertia).applyQuaternion(orientation))
    },
    /** World-space wake input at the object's origin. */
    wake(motion:FloatMotion=bodyMotion){
      sync()
      return {x:position.x,z:position.z,vx:motion.velocity.x,vz:motion.velocity.z}
    },
    step(dt:number,sample:SampleWater){
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid float timestep')
      const tick=1/120
      remainder+=Math.min(.05,dt)
      while(remainder>=tick){
        remainder-=tick
        sum.force.set(0,-mass*gravity,0)
        sum.torque.set(0,0,0)
        if(hull)applyPressure(sample,tick)
        else for(const force of loads(sample,bodyMotion,tick))accumulateBuoyancy(sum,force,position)
        object.getWorldQuaternion(orientation)
        velocity.addScaledVector(sum.force,tick/mass)
        inverseRotation.copy(orientation).invert()
        axis.copy(sum.torque).applyQuaternion(inverseRotation)
        if(hull){
          localSpin.copy(angularVelocity).applyQuaternion(inverseRotation)
          axis.sub(momentum.copy(localSpin).cross(spin.copy(localSpin).multiply(inertia)))
          angularVelocity.multiplyScalar(Math.exp(-angular*immersion*tick))
        }
        angularVelocity.addScaledVector(axis.divide(inertia).applyQuaternion(orientation),tick)
        const speed=angularVelocity.length()
        if(speed>0)orientation.premultiply(deltaRotation.setFromAxisAngle(axis.copy(angularVelocity).divideScalar(speed),speed*tick))
        position.addScaledVector(velocity,tick)
        if(object.parent){
          object.parent.worldToLocal(position)
          orientation.premultiply(object.parent.getWorldQuaternion(parentRotation).invert())
        }
        object.position.copy(position)
        object.quaternion.copy(orientation)
        object.updateMatrix()
      }
      sync()
    },
  }
}
