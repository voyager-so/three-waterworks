import { Box3, Matrix4, Quaternion, Vector3, type Mesh, type Node, type Object3D } from 'three/webgpu'
import { bool, uniform, vec4 } from 'three/tsl'
import { accumulateBuoyancy, sphereBuoyancy, type BuoyancySample, type BuoyancyVector, type BuoyancyWater } from './buoyancy.js'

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
  mass?:number
  density?:number
  gravity?:number
  dragCoefficient?:number
  /** Body-local principal moments in kg m², in XYZ order. Defaults to a box estimate. */
  inertia?:BuoyancyVector
  /** Clip water inside a convex object-local XZ outline. True uses the mesh bounds. */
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
    throw RangeError('Expected a convex hull mask with 3 to 16 finite XZ vertices')
  const area=outline.reduce((sum,[x,z],i)=>{
    const [a,b]=outline[(i+1)%outline.length]
    return sum+x*b-a*z
  },0)
  const sign=Math.sign(area)
  const edges=outline.map(([x,z],i)=>{
    const [a,b]=outline[(i+1)%outline.length]
    const dx=a-x,dz=b-z
    if(!sign||!Math.hypot(dx,dz)||outline.some(([u,v])=>sign*(dx*(v-z)-dz*(u-x))< -1e-8))
      throw RangeError('Expected a convex hull mask outline without repeated vertices')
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

/** Float an object or GLTF scene using a fixed-step body, or consume its point forces in a physics engine. */
export function createFloat(object:Object3D,options:FloatOptions={}){
  const bounds=localBounds(object)
  const size=bounds.isEmpty()?new Vector3(1,1,1):bounds.getSize(new Vector3())
  const center=bounds.getCenter(new Vector3())
  const scale=new Vector3().setFromMatrixScale(object.matrixWorld)
  if(![scale.x,scale.y,scale.z].every(s=>Number.isFinite(s)&&s>0))
    throw RangeError('Expected a nonsingular float object transform')
  if(!options.pontoons&&bounds.isEmpty())
    throw RangeError('Float object has no mesh bounds. Supply pontoon centers and radii explicitly.')
  const radius=Math.max(.05,Math.min(size.x*scale.x*.34,size.z*scale.z*.29))
  const pontoons=(options.pontoons??[-1,1].flatMap(x=>[-1,1].map(z=>({
    center:new Vector3(center.x+x*size.x*.28,bounds.min.y+radius*.65/scale.y,center.z+z*size.z*.28),
    radius,
  })))).map(p=>({center:new Vector3().copy(p.center),radius:p.radius}))
  const {density=1000,gravity=9.81,dragCoefficient=.95}=options
  const volume=pontoons.reduce((sum,p)=>sum+4*Math.PI/3*p.radius**3,0)
  const mass=options.mass??volume*density*.44
  size.multiply(scale)
  const inertia=new Vector3(
    mass*(size.y**2+size.z**2)/12,
    mass*(size.x**2+size.z**2)/12,
    mass*(size.x**2+size.y**2)/12,
  ).max(new Vector3(.001,.001,.001))
  if(options.inertia)inertia.copy(options.inertia)
  if(!pontoons.length||!pontoons.every(p=>p.radius>0&&[p.radius,...p.center].every(Number.isFinite))
    ||![mass,density,gravity,dragCoefficient,...inertia].every(Number.isFinite)
    ||mass<=0||density<=0||gravity<0||dragCoefficient<0||Math.min(...inertia)<=0)
    throw RangeError('Invalid pontoon, mass, inertia or fluid settings')

  const inverse=new Matrix4()
  const {min,max}=bounds
  if(options.mask===true&&bounds.isEmpty())throw RangeError('Supply a hull mask outline when there are no mesh bounds')
  const outline=options.mask===true?[[min.x,min.z],[max.x,min.z],[max.x,max.z],[min.x,max.z]] as const:options.mask
  const mask=outline?makeMask(outline,bounds,inverse):undefined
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
  let remainder=0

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

  sync()
  return {
    mass,velocity,angularVelocity,mask,sync,worldPontoons,loads,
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
        const forces=loads(sample,bodyMotion,tick)
        remainder-=tick
        sum.force.set(0,-mass*gravity,0)
        sum.torque.set(0,0,0)
        for(const force of forces)accumulateBuoyancy(sum,force,position)
        object.getWorldQuaternion(orientation)
        velocity.addScaledVector(sum.force,tick/mass)
        axis.copy(sum.torque).applyQuaternion(deltaRotation.copy(orientation).invert())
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
