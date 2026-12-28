import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { createScenery, route } from '../demo/scenery'
import { coast } from '../demo/assets-coast'
import { clearanceMap } from '../demo/assets-camera'
import { seabedGeometry } from '../demo/assets-seabed'

test('reef bed remains below swell troughs and reaches into deeper water', () => {
  const bed=seabedGeometry()
  bed.computeBoundingBox()
  assert.ok(bed.boundingBox!.max.y<-.7)
  assert.ok(bed.boundingBox!.min.y<-12)
  bed.dispose()
})

test('orbital camera floor covers static land vertices with near-plane room', () => {
  const {geometry}=coast('reef')
  const floor=clearanceMap(geometry)
  const points=geometry.getAttribute('position')
  let margin=Infinity
  for(let i=0;i<points.count;i++) {
    const x=points.getX(i), z=points.getZ(i)
    if(Math.hypot(x,z)>45) continue
    margin=Math.min(margin,floor(x,z)-points.getY(i))
  }
  assert.ok(margin>.49)
  assert.equal(floor(0,0),0)
  geometry.dispose()
})

test('launch stays clear of the shore over a complete loop and scenery detaches', () => {
  const scene=new Scene()
  for(const style of ['reef','sunset','storm'] as const) {
    const view=createScenery(scene,style,{seabed:false})
    let margin=Infinity
    for(let j=0;j<240;j++) {
      const t=j*Math.PI*2/(.72*240)
      const {x,z,vx,vz}=view.update(t)
      const speed=Math.hypot(vx,vz)
      const next=route(t+.00001)
      assert.ok(Math.abs((next.x-x)*1e5-vx)<.0001)
      assert.ok(Math.abs((next.z-z)*1e5-vz)<.0001)
      for(const p of view.rocks) {
        const along=Math.max(-2.45,Math.min(2.32,((p.x-x)*vx+(p.z-z)*vz)/speed))
        const separation=Math.hypot(x+vx*along/speed-p.x,z+vz*along/speed-p.z)
        margin=Math.min(margin,separation-p.radius-.76)
      }
    }
    assert.ok(margin>.5)
    view.dispose()
    assert.equal(scene.children.length,0)
  }
})
