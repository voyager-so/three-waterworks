import test from 'node:test'
import assert from 'node:assert/strict'
import {Color, Scene, Vector3} from 'three/webgpu'
import {createOcean, type WaterLamp} from '../src/index.js'

const fixtures=():WaterLamp[]=>Array.from({length:8},(_,i)=>({
  position:new Vector3(i,3,0),intensity:new Color(5,3,.8),
}))

test('lamp limits and sky constraints leave no orphaned meshes',()=>{
  const scene=new Scene()
  assert.throws(()=>createOcean(scene,{lamps:fixtures().concat(fixtures()[0])}),/eight/)
  assert.throws(()=>createOcean(scene,{lighting:'twilight',volumetricSky:true}),/analytic sky/)
  assert.equal(scene.children.length,0)
})

test('changing lighting leaves the wave model and caller-owned vectors intact',()=>{
  const scene=new Scene(),lamps=fixtures()
  const plain=createOcean(scene,{style:'sunset'})
  const port=createOcean(scene,{style:'sunset',lighting:'twilight',lamps})
  for(let x=-30;x<30;x+=1.25)assert.equal(port.elevation(x,x*.5),plain.elevation(x,x*.5))
  lamps[0].position.set(3,4,5)
  lamps[0].intensity.multiplyScalar(.5)
  plain.dispose()
  port.dispose()
  port.dispose()
  assert.deepEqual(lamps[0].position.toArray(),[3,4,5])
  assert.deepEqual(lamps[0].intensity.toArray(),[2.5,1.5,.4])
  assert.equal(scene.children.length,0)
})
