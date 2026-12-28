import { testRenderer as renderer } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Raycaster, Scene, Vector3 } from 'three/webgpu'
import { createScenery } from '../demo/scenery'
import { createHelm } from '../src/helm'
import { resolveChase } from '../demo/chase'

const side=3.3,back=Math.sqrt(45.7-side*side)
const marks=[[-7,4],[6,-10.5],[1,-13]].map(([x,z])=>({x,z,radius:.42}))

test('chase stays on the requested shoulder, with no camera history',()=>{
  const desired=Object.freeze({x:0,y:2.5,z:-6.76}),target=Object.freeze({x:0,y:.65,z:0})
  const ridge=(_x:number,z:number)=>5-Math.abs(z+4.6)
  const a=resolveChase(ridge,desired,target)
  assert.deepEqual(resolveChase(()=>1,desired,target),desired)
  assert.deepEqual(resolveChase(ridge,desired,target),a)
  assert.ok(a.z>desired.z&&a.z<=-3.9&&a.y>5&&a.x===0)
  assert.equal(resolveChase(()=>7,target,target).y,7.15)
})

test('full throttle into hard turns clears cliffs in wide and narrow framing',()=>{
  for(const style of ['reef','storm','sunset'] as const){
    const scene=new Scene()
    const coast=createScenery(scene,style,{seabed:false})
    const chart=[...coast.rocks.map(r=>({...r,radius:r.radius*1.8})),...coast.marks]
    let clips=0
    for(let i=0;i<10;i++){
      const helm=createHelm({x:0,z:0,heading:2*Math.PI*i/10,speed:8},{rocks:chart})
      const shoulder=i%2?side:.4,trail=Math.sqrt(45.7-shoulder*shoulder)
      let last
      for(let frame=0;frame<360;frame++){
        const {x,z,heading}=helm.step(renderer,1/60,{throttle:1,rudder:frame<160?0:frame<260?1:-1})
        coast.update(frame/60,helm.pose())
        const u=Math.sin(heading),v=Math.cos(heading)
        const desired={x:x-trail*u-shoulder*v,y:2.5,z:z+shoulder*u-trail*v}
        if(desired.y<coast.cameraFloor(desired.x,desired.z))clips++
        const eye=resolveChase(coast.cameraFloor,desired,{x,y:.65,z})
        assert.ok(eye.y-coast.cameraFloor(eye.x,eye.z)>.149)
        for(let j=1;j<=12;j++){
          const dx=(eye.x-x)*j/12,dz=(eye.z-z)*j/12
          if(Math.hypot(dx,dz)>3.2)assert.ok(.65+(eye.y-.65)*j/12>coast.cameraFloor(x+dx,z+dz,true))
        }
        if(last){
          assert.ok(Math.abs(last.y-eye.y)<.4)
          assert.ok(Math.hypot(last.x-eye.x,last.z-eye.z)<.49)
        }
        last=eye
      }
    }
    assert.ok(clips>0)
    coast.dispose()
  }
})

test('storm buoy cages never block the aim point when aligned off the stern',()=>{
  const scene=new Scene()
  const coast=createScenery(scene,'storm',{seabed:false})
  const launch=scene.getObjectByName('Coastal launch')!
  const ray=new Raycaster(),target=new Vector3(),dir=new Vector3()
  const buoys=scene.children.filter(m=>m instanceof Mesh&&marks.some(b=>b.x===m.position.x&&b.z===m.position.z))
  assert.equal(buoys.length,3)
  for(let i=0;i<100;i++){
    coast.update(i*.31)
    for(const buoy of buoys){
      buoy.updateMatrixWorld()
      for(const distance of [2.65,2.9,3.2,3.6]){
        const f=distance/Math.sqrt(45.7)
        const x=buoy.position.x+side*f,z=buoy.position.z+back*f
        launch.position.set(x,launch.position.y,z)
        const eye=resolveChase(coast.cameraFloor,{x:x-side,y:2.5,z:z-back},target.set(x,.65,z))
        dir.set(eye.x,eye.y,eye.z).sub(target)
        ray.far=dir.length()
        ray.set(target,dir.normalize())
        assert.equal(ray.intersectObject(buoy).length,0)
      }
    }
  }
  coast.dispose()
})
