import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Mesh,Scene} from 'three/webgpu'
import {createFjord} from '../demo/fjord'

test('snow and crevasse bakes stay bounded and summit plumes can be toggled',()=>{
  const scene=new Scene(),fjord=createFjord(scene,true)
  for(const name of ['Calving face','Fjord skyline']){
    const mesh=scene.getObjectByName(name)
    assert.ok(mesh instanceof Mesh)
    const {position,relief}=mesh.geometry.attributes
    assert.equal(relief.count,position.count)
    assert.ok(relief.array.every((x:number)=>x>=0&&x<=1))
    let min=1,max=0
    for(let i=0;i<relief.count;i++){
      min=Math.min(min,relief.getX(i))
      max=Math.max(max,relief.getX(i))
    }
    assert.ok(max-min>.65)
  }
  const drift=scene.getObjectByName('Ridge spindrift')
  assert.ok(drift instanceof Mesh&&!Array.isArray(drift.material))
  const p=drift.geometry.attributes.summit
  assert.ok(p.count>0&&p.count<1024)
  for(let i=0;i<p.count;i++)assert.ok(p.getY(i)>21&&Math.hypot(p.getX(i),p.getZ(i))>150)
  let releases=0
  drift.geometry.addEventListener('dispose',()=>releases++)
  drift.material.addEventListener('dispose',()=>releases++)
  fjord.update(4,false)
  assert.equal(drift.visible,false)
  fjord.update(1)
  assert.equal(drift.visible,true)
  fjord.dispose()
  fjord.dispose()
  assert.equal(releases,2)
  assert.equal(scene.children.length,0)
})
