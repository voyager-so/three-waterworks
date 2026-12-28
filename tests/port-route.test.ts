import { testCamera as camera, makeTestRenderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Mesh, Scene, Vector3 } from 'three/webgpu'
import { createPort } from '../demo/port'
import { PORT_PERIOD, portRoute } from '../demo/port-route'

test('harbor transit is periodic, seekable and tangent to the stated velocity through both turns',()=>{
  assert.ok(Number.isFinite(PORT_PERIOD) && PORT_PERIOD>0)
  const dt=1/60,epsilon=1e-5
  let min=Infinity,max=0,distance=0,turn=0
  let previous=portRoute(-dt)
  for(let i=0;i<PORT_PERIOD*60;i++){
    const t=i*dt
    const {x,z,vx,vz}=portRoute(t)
    for(const offset of [-2,1]){
      const p=portRoute(t+offset*PORT_PERIOD)
      assert.ok(Math.hypot(p.x-x,p.z-z,p.vx-vx,p.vz-vz)<1e-9)
    }
    const before=portRoute(t-epsilon),after=portRoute(t+epsilon)
    const dx=(after.x-before.x)/(2*epsilon),dz=(after.z-before.z)/(2*epsilon)
    assert.ok(Math.hypot(dx-vx,dz-vz)<1e-5,'inconsistent tangent at '+t)
    const speed=Math.hypot(vx,vz)
    assert.ok(speed>.7 && speed<3.4)
    min=Math.min(min,speed)
    max=Math.max(max,speed)
    distance+=speed*dt
    // Wrapped heading differences avoid the atan2 discontinuity at -Z.
    const yaw=Math.atan2(previous.vz*vx-previous.vx*vz,previous.vx*vx+previous.vz*vz)
    assert.ok(Math.abs(yaw)<.5*dt,'excessive yaw at '+t)
    assert.ok(Math.hypot(vx-previous.vx,vz-previous.vz)<.6*dt,'velocity jump at '+t)
    turn+=yaw
    previous={x,z,vx,vz}
  }
  assert.ok(min<1 && max>3)
  assert.ok(distance>65 && distance<72)
  assert.ok(Math.abs(Math.abs(turn)-2*Math.PI)<1e-8)
})

// A conservative convex enclosure of the actual model. A rectangular bow
// would sweep phantom corners across the piles on entering the fairway.
const beam=(along:number)=>1.08-.55*Math.max(0,along-1.77)

test('the posed trawler clears the baked port over a full circuit, even with wakes disabled',()=>{
  const scene=new Scene()
  const port=createPort(scene,false)
  const renderer=makeTestRenderer()
  try{
    const hull=scene.getObjectByName('Trawler hull and gear')
    assert.ok(hull instanceof Mesh && hull.parent)
    const root=hull.parent
    const vertices=hull.geometry.attributes.position
    for(let i=0;i<vertices.count;i++){
      const z=vertices.getZ(i)
      assert.ok(Math.abs(z)<=3.1 && Math.abs(vertices.getX(i))<=beam(z))
    }
    // Use the actual distance field installed by createPort after baking the
    // pile and wall meshes. Ensure an accidentally empty map cannot pass.
    const ocean=port.ocean!
    const {size,distance}=ocean.simulation
    assert.equal(size,385)
    const density=(size-1)/64
    const waterline=(x:number,z:number)=>distance.array[
      Math.round((x+32)*density)+size*Math.round((z+32)*density)]
    assert.ok(waterline(5.77,4.73)<0 && waterline(-12.31,-19.83)<0)
    const forward=new Vector3()
    let closest=Infinity,heave=0,pitch=0,roll=0
    // Sweep the filled footprint at <=10 cm spacing. The model moves less
    // than one grid cell per frame on the straight, and slows in the turns.
    for(let i=0;i<=PORT_PERIOD*20;i++){
      if(i)port.step(renderer,.05,false,1,camera)
      port.update(renderer,0,false,1,1)
      const t=i/20
      const {x,z,vx,vz}=portRoute(t)
      const speed=Math.hypot(vx,vz)
      const {position,rotation}=root
      assert.ok(Math.abs(port.time-t)<1e-9)
      assert.ok(Math.hypot(position.x-x,position.z-z)<1e-8)
      forward.set(0,0,1).applyQuaternion(root.quaternion)
      assert.ok((forward.x*vx+forward.z*vz)/speed>.995)
      const mask=ocean.hulls[0].value
      assert.ok(Math.hypot(mask.x-x,mask.y-z,mask.z-vx,mask.w-vz)<1e-8)
      assert.ok(port.cameraFloor(x,z)>position.y+3.68)
      heave=Math.max(heave,Math.abs(position.y))
      pitch=Math.max(pitch,Math.abs(rotation.x))
      roll=Math.max(roll,Math.abs(rotation.z))
      const m=root.matrixWorld.elements
      for(let j=-31;j<=31;j++){
        const along=j/10,half=beam(along)
        for(let k=-11;k<=11;k++){
          const cross=k*half/11
          const d=waterline(m[12]+m[0]*cross+m[8]*along,m[14]+m[2]*cross+m[10]*along)
          closest=Math.min(closest,d)
        }
      }
    }
    assert.ok(closest>1/density,'minimum grid clearance '+closest+' m')
    assert.ok(heave>.01 && heave<.2)
    assert.ok(pitch>.002 && pitch<.08)
    assert.ok(roll>.002 && roll<.1)
  }finally{
    port.dispose()
    assert.equal(scene.children.length,0)
  }
})
