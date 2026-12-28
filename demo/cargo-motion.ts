import { Vector3, type Object3D } from 'three/webgpu'
import type { createFloat, HullContactShape } from '../src'

const v=(x=0,y=0,z=0)=>new Vector3(x,y,z)
type Float=ReturnType<typeof createFloat>

export function cargoCollider(root:Object3D,half:Vector3,body?:Float,shape?:HullContactShape){
  const ring=shape?.kind==='ring'?shape:undefined
  const axis=shape?.kind==='hull'?'y':half.x>half.z?'x':'z'
  const width=axis==='x'?half.z:half.x
  const radius=ring?.tube??Math.max(.09,Math.min(width,half.y*1.55))
  const span=Math.max(0,half[axis]-radius)
  const count=ring?16:Math.min(7,Math.max(span>0?2:1,Math.ceil(2*span/(radius*1.45))))
  const spheres=Array.from({length:count},(_,i)=>{
    const point=v()
    if(ring){
      const angle=2*Math.PI*i/count
      point.set(ring.radius*Math.cos(angle),0,ring.radius*Math.sin(angle))
    }else point[axis]=count===1?0:span*(2*i/(count-1)-1)
    return {point,world:v()}
  })
  const velocity=body?.velocity??v(),spin=body?.angularVelocity??v()
  let left=0,right=0
  return {
    root,body,spheres,radius,velocity,spin,
    get left(){return left},
    get right(){return right},
    update(){
      left=Infinity
      right=-Infinity
      for(const {point,world} of spheres){
        world.copy(point).applyQuaternion(root.quaternion).add(root.position)
        left=Math.min(left,world.x-radius)
        right=Math.max(right,world.x+radius)
      }
    },
  }
}

type Collider=ReturnType<typeof cargoCollider>
export function cargoCollisions(){
  const normal=v(),point=v(),arm=v(),va=v(),vb=v(),impulse=v(),tangent=v()
  return function resolve(colliders:Collider[],hit?:(x:number,z:number,energy:number)=>void){
    for(const body of colliders)body.update()
    colliders.sort((a,b)=>a.left-b.left)
    for(let i=0;i<colliders.length;i++){
      const a=colliders[i]
      for(let j=i+1;j<colliders.length&&colliders[j].left<a.right;j++){
        const b=colliders[j],r=a.radius+b.radius
        if(Math.abs(a.root.position.z-b.root.position.z)>r+3.5)continue
        let best=r*r
        for(const x of a.spheres)for(const y of b.spheres){
          const d=x.world.distanceToSquared(y.world)
          if(d>=best||d<1e-8)continue
          best=d
          point.copy(x.world)
          normal.subVectors(y.world,x.world)
        }
        if(best>=r*r)continue
        const dist=Math.sqrt(best),depth=r-dist
        normal.multiplyScalar(1/dist)
        // Use the deepest pair, including its offset from the body centre.
        point.addScaledVector(normal,a.radius-depth*.5)
        const wa=a.body?1/a.body.mass:0,wb=b.body?1/b.body.mass:0
        va.crossVectors(a.spin,arm.subVectors(point,a.root.position)).add(a.velocity)
        vb.crossVectors(b.spin,arm.subVectors(point,b.root.position)).add(b.velocity).sub(va)
        const closing=vb.dot(normal)
        const speed=Math.max(0,-closing)
        const strength=Math.min(2.1,speed*.64+Math.max(0,depth-.015)*3)/(wa+wb)
        tangent.copy(vb).addScaledVector(normal,-closing)
        impulse.copy(normal).multiplyScalar(strength).addScaledVector(tangent,-strength*.24/Math.max(1,tangent.length()))
        b.body?.applyImpulse(point,impulse)
        a.body?.applyImpulse(point,impulse.negate())
        const correction=Math.min(.09,.35*Math.max(0,depth-.018))/(wa+wb)
        a.root.position.addScaledVector(normal,-correction*wa)
        b.root.position.addScaledVector(normal,correction*wb)
        if(speed>1.3)hit?.(point.x,point.z,speed)
      }
    }
  }
}
