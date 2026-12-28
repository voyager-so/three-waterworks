import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Raycaster, Vector3 } from 'three/webgpu'
import { buildHeadlands } from '../demo/regatta-course'
import { SUN } from '../src/waves'

test('the racing basin clears the camera circuit and keeps the setting sun visible',()=>{
  const coast=buildHeadlands()
  const ray=new Raycaster(new Vector3(0,1,0),new Vector3(...SUN.sunset).normalize())
  assert.equal(ray.intersectObject(coast).length,0)
  const p=coast.geometry.attributes.position
  const ab=new Vector3(),ac=new Vector3(),normal=new Vector3(),a=new Vector3()
  const b=new Vector3(),c=new Vector3()
  let shelf=0
  for(let i=0;i<p.count;i+=3){
    a.fromBufferAttribute(p,i);b.fromBufferAttribute(p,i+1);c.fromBufferAttribute(p,i+2)
    const r=Math.hypot(a.x,a.z)
    // All three corners outside one tangent plane also clears the
    // triangle interior. The orbit camera follows a 28.43 m circle.
    normal.set(a.x/r,0,a.z/r)
    assert.ok(Math.min(r,b.dot(normal),c.dot(normal))>30)
    assert.ok(ab.subVectors(b,a).cross(ac.subVectors(c,a)).lengthSq()>1e-14)
    if(Math.min(a.y,b.y,c.y)<0&&Math.max(a.y,b.y,c.y)>.2&&r<60)shelf++
  }
  assert.ok(shelf>160)
  coast.geometry.dispose()
  coast.material.dispose()
})
