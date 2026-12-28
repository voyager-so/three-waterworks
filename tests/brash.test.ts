import {test} from 'node:test'
import assert from 'node:assert/strict'
import {InstancedMesh,Scene} from 'three/webgpu'
import {createFloes} from '../demo/floes'

function trial(rate:number){
  const scene=new Scene(),field=createFloes(scene)
  const groups=scene.children.filter(o=>o instanceof InstancedMesh)
  assert.equal(groups.length,2)
  const count=()=>groups.reduce((n,m)=>n+m.count,0)
  const initial=count()
  assert.ok(initial>300&&initial<1024)
  const heights=()=>groups.flatMap(m=>Array.from({length:m.count},(_,i)=>m.instanceMatrix.array[i*16+13]))
  const sea=()=>.23
  let released=0
  for(const m of groups)m.addEventListener('dispose',()=>released++)
  try{
    field.step(0,sea,()=>{})
    assert.ok(heights().every(y=>Math.abs(y-.23)<1e-6))
    field.impact(-1,.7,1.3)
    for(let i=1;i<=2*rate;i++){
      field.step(1/rate,sea,()=>{})
      if(i===rate/2)assert.ok(count()<initial+24)
      if(i===rate*4/5){
        assert.ok(count()>=initial+32)
        assert.ok(heights().filter(y=>y>.48).length>=15)
      }
    }
    assert.ok(heights().filter(y=>y>.48).length<10)
    assert.ok(count()<=1024)
    return groups.map(m=>m.instanceMatrix.array.slice(0,16*m.count))
  }finally{
    field.dispose();field.dispose()
    assert.equal(released,2)
  }
}

test('brash follows swell, ejects along the split, resettles and replays at the fixed tick',()=>{
  assert.deepEqual(trial(30),trial(120))
})
