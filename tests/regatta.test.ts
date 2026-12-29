import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu'
import { createRegatta, lap, raceFleet } from '../demo/regatta'
import { gateMarks } from '../demo/regatta-course'

test('regatta velocity follows the closed course and each follower cuts across fresh wakes',()=>{
  const crossings=[0,0]
  const previous=[0,0]
  for(let i=0;i<=1024;i++){
    const t=i*lap/1024
    const fleet=raceFleet(t),next=raceFleet(t+1e-5),last=raceFleet(t-1e-5)
    const prior=raceFleet(t-.42/.57)
    assert.equal(fleet.length,3)
    for(let j=0;j<3;j++){
      const {x,z,vx,vz}=fleet[j]
      const speed=Math.hypot(vx,vz)
      assert.ok(speed>7&&speed<12)
      assert.ok(Math.abs((next[j].x-last[j].x)/2e-5-vx)<1e-6)
      assert.ok(Math.abs((next[j].z-last[j].z)/2e-5-vz)<1e-6)
      const again=raceFleet(t+lap)[j]
      assert.ok(Math.hypot(again.x-x,again.z-z,again.vx-vx,again.vz-vz)<1e-10)
      if(j>0){
        // Compare radii at equal angle. A sign change means the second
        // boat has crossed the first boat's path less than a second later.
        const lead=prior[j-1]
        assert.ok(Math.abs(x*lead.z-z*lead.x)<1e-10)
        const d=Math.hypot(x,z)-Math.hypot(lead.x,lead.z)
        if(d*previous[j-1]<0)crossings[j-1]++
        previous[j-1]=d
      }
    }
  }
  assert.deepEqual(crossings,[4,4])
})

test('racing lines keep hulls and gate hardware separate through the entire lap',()=>{
  const scene=new Scene(),game=createRegatta(scene)
  const boats=scene.children.filter(m=>m.name.startsWith('Sprint ')) as Mesh[]
  assert.equal(boats.length,3)
  const v=new Vector3()
  // Full 3D radii include trim, banking and a rolling sea. Angular offset
  // and a lower bound for r give a continuous bound, even between frames.
  const radii=boats.map(m=>{
    const p=m.geometry.getAttribute('position')
    let r=0
    for(let i=0;i<p.count;i++)r=Math.max(r,v.fromBufferAttribute(p,i).length())
    return r
  })
  const radius=Math.max(...radii)
  assert.ok(2*radius<2*13.45*Math.sin(.42/2))
  assert.ok(radius+17.95<24)
  for(const mark of gateMarks){
    const distance=Math.abs(Math.hypot(mark.x,mark.z)-15.7)-2.25
    // Include horizontal reach of the chequered pennant and buoy roll.
    assert.ok(distance>radius+1.14)
  }
  game.dispose()
})

test('regatta poses seek independently, follow the water, and release shared materials once',()=>{
  const scene=new Scene(),game=createRegatta(scene)
  const meshes=scene.children as Mesh[]
  const hulls=meshes.filter(m=>m.name.startsWith('Sprint '))
  const datum=(x:number,z:number)=>.1*Math.sin(x)+.06*Math.cos(z)
  function snapshot(t:number){
    game.update(t,datum)
    scene.updateMatrixWorld()
    return meshes.map(m=>m.matrixWorld.toArray())
  }
  const reference=snapshot(.465)
  snapshot(17.7)
  assert.deepEqual(snapshot(.465),reference)
  game.update(.465,(x,z)=>datum(x,z)+.62)
  for(const [i,hull] of hulls.entries()){
    const {x,z,vx,vz}=game.boats(.465)[i]
    assert.equal(hull.position.x,x)
    assert.equal(hull.position.z,z)
    assert.ok(Math.abs(hull.position.y-reference[i][13]-.62)<1e-10)
    assert.equal(hull.rotation.y,Math.atan2(vx,vz))
    assert.ok(game.cameraFloor(x,z)>1.4)
  }
  const materials=new Set(meshes.map(m=>m.material))
  let draws=0,triangles=0,releases=0
  assert.equal(materials.size,2)
  for(const material of materials){
    assert.ok(!Array.isArray(material))
    material.addEventListener('dispose',()=>releases++)
  }
  for(const mesh of meshes){
    const g=mesh.geometry
    for(const key of ['position','color'])assert.ok(g.getAttribute(key).array.every(Number.isFinite))
    triangles+=g.getAttribute('position').count/3
    g.addEventListener('dispose',()=>draws++)
  }
  assert.ok(triangles<24000&&meshes.length<=10)
  const resources=meshes.length
  game.dispose()
  game.dispose()
  assert.equal(releases,materials.size)
  assert.equal(draws,resources)
  assert.equal(scene.children.length,0)
  assert.throws(()=>game.update(0,datum),/disposed/)
})

test('orbiting sunset camera frames all three race centers throughout the lap',()=>{
  const camera=new PerspectiveCamera(46,960/576,.1,1100)
  const scene=new Scene(),game=createRegatta(scene)
  for(let i=0;i<128;i++){
    const t=lap*i/128,a=-.57*t,c=Math.cos(a),s=Math.sin(a)
    game.update(t,()=>0)
    const turn=(x:number,y:number,z:number)=>new Vector3(c*x-s*z,y,s*x+c*z)
    camera.position.copy(turn(22,3.6,18))
    camera.lookAt(turn(11,.52,7.6))
    camera.updateMatrixWorld()
    const {x,y,z}=camera.position
    assert.ok(game.cameraFloor(x,z)<y)
    for(const item of game.boats(t)){
      const p=new Vector3(item.x,0,item.z).project(camera)
      assert.ok(Math.abs(p.x)<.9&&Math.abs(p.y)<.8&&Math.abs(p.z)<1)
    }
  }
  game.dispose()
})

test('low chase view clears the gates and drivers brace around a fixed steering pivot',()=>{
  const camera=new PerspectiveCamera(46,960/576,.1,1100)
  const game=createRegatta(new Scene(),false,undefined,true)
  const pivot=new Vector3(0,.76,0)
  const drivers=game.racers.map(h=>h.getObjectByName('Driver') as Mesh)
  let releases=0
  for(const driver of drivers)driver.geometry.addEventListener('dispose',()=>releases++)
  const angles=new Set<number>()
  for(let i=0;i<256;i++){
    const t=lap*i/256,a=-.57*t,c=Math.cos(a),s=Math.sin(a)
    game.update(t,()=>0)
    const turn=(x:number,y:number,z:number)=>new Vector3(c*x-s*z,y,s*x+c*z)
    camera.position.copy(turn(5.3,1.69,18.94))
    camera.lookAt(turn(10.8,.57,11.3))
    camera.updateMatrixWorld()
    const {x,y,z}=camera.position
    assert.ok(game.cameraFloor(x,z)<y)
    for(const [j,hull] of game.racers.entries()){
      const p=hull.position.clone().project(camera)
      assert.ok(Math.abs(p.x)<.9&&Math.abs(p.y)<.8&&Math.abs(p.z)<1)
      const driver=drivers[j]
      driver.updateMatrix()
      assert.ok(pivot.clone().applyMatrix4(driver.matrix).distanceTo(pivot)<1e-8)
      angles.add(Math.round(driver.rotation.z*100))
    }
  }
  assert.ok(angles.size>5)
  game.dispose();game.dispose()
  assert.equal(releases,3)
})
