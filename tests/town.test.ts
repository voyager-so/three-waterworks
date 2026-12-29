import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Raycaster, Scene, Vector3 } from 'three/webgpu'
import { createTown, townFootprints, townSun } from '../demo/town'
import { bakeTown } from '../demo/town-light'
import { TownBatch, v } from '../demo/town-masonry'

test('the two alleys and the widened square stay open between mirrored foundations',()=>{
  const wall=(x:number,z:number)=>townFootprints.some(r=>x>=r.minX&&x<=r.maxX&&z>=r.minZ&&z<=r.maxZ)
  for(let z=-24;z<=24;z+=.125){
    assert.ok(!wall(5.29,z)&&!wall(-5.29,z))
    if(Math.abs(z+9)<2||Math.abs(z-5)<2.5){
      for(let x=-16;x<=16;x+=.5)assert.ok(!wall(x,z))
    }
    if(z>=9&&z<=17)assert.ok(!wall(8.5,z)&&wall(9.4,z))
    for(let x=5;x<16;x+=.5)assert.equal(wall(x,z),wall(-x,z))
  }
  assert.ok(wall(5.31,-19)&&wall(-5.31,-19))
})

test('slab travel clears the bastions, arch and the main camera line',()=>{
  const scene=new Scene()
  const town=createTown(scene)
  assert.equal(scene.children.length,1)
  const mesh=scene.children[0]
  assert.ok(mesh instanceof Mesh)
  const p=mesh.geometry.attributes.position
  assert.ok(p.count<3*60000&&p.array.every(Number.isFinite))
  assert.equal(p.count,mesh.geometry.attributes.finish.count)
  assert.equal(p.count,mesh.geometry.attributes.color.count)
  const sight=(eye:Vector3,end:Vector3)=>{
    const ray=new Raycaster(eye,end.clone().sub(eye).normalize(),0,eye.distanceTo(end))
    return ray.intersectObject(mesh).length
  }
  for(const z of [-19.39,-19,-18.61]){
    for(const y of [1,3.44])assert.equal(sight(v(-11,y,z),v(11,y,z)),0)
  }
  for(const x of [-5.27,0,5.27])assert.equal(sight(v(x,3.44,-17),v(x,3.44,-21)),0)
  assert.ok(sight(v(0,6.8,-17),v(0,6.8,-21))>0)
  assert.equal(sight(v(3.5,2.6,14),v(0,1.7,-19)),0)
  let released=0
  mesh.geometry.addEventListener('dispose',()=>released++)
  mesh.material.addEventListener('dispose',()=>released++)
  town.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(released,2)
})

test('sun projection selects the uppermost architecture on a ray, independent of draw order',()=>{
  const b=new TownBatch()
  for(const height of [7,4]){
    const p=townSun.clone().multiplyScalar(height/townSun.y)
    b.quad(p.clone().add(v(-1,0,-1)),p.clone().add(v(1,0,-1)),
      p.clone().add(v(1,0,1)),p.clone().add(v(-1,0,1)),0xffffff)
  }
  const g=b.build(),map=bakeTown(g)
  const {width,data}=map.image
  assert.ok(data)
  const center=width*(26*width/64)+24*width/64
  assert.ok(Math.abs(data[center]*22/255-2-7)<.05)
  assert.equal(data[center+width/16],0)
  g.dispose()
  map.dispose()
})

test('market window coordinates cover the glass and the cart stays on the sloping street',()=>{
  const scene=new Scene()
  const town=createTown(scene,true)
  const mesh=scene.children[0] as Mesh
  const {position,pane,finish}=mesh.geometry.attributes
  assert.equal(pane.count,position.count)
  let glazing=0,canvas=0,iron=0
  for(let i=0;i<position.count;i++){
    const kind=finish.getX(i)
    if(kind===6){
      glazing++
      assert.ok(Math.abs(Math.abs(pane.getX(i))-.5)<1e-5)
      assert.ok(Math.abs(Math.abs(pane.getY(i))-.5)<1e-5)
      assert.ok(pane.getZ(i)>0&&pane.getW(i)>0)
    }else assert.equal(pane.getW(i),0)
    if(kind===9)canvas++
    if(kind===8)iron++
  }
  assert.ok(glazing>0&&canvas>0&&iron>0)
  const down=new Raycaster(v(.38,2,-9.6),v(0,-1,0))
  const deck=down.intersectObject(mesh)[0].point.y-.04*9.6
  assert.ok(deck>.26&&deck<.47)
  town.dispose()
})
