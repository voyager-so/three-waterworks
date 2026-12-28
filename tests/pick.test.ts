import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Ray,Vector3} from 'three/webgpu'
import {pickSurface} from '../demo/pick'
test('tap finds the nearest wave even when the ray misses mean sea level',()=>{
  const hit=new Vector3()
  const ray=new Ray(new Vector3(0,.5,0),new Vector3(1,0,0))
  assert.ok(pickSurface(ray,Math.sin,hit))
  assert.ok(Math.abs(hit.x-Math.PI/6)<.001)
  assert.equal(pickSurface(ray,()=>0,hit),false)
  ray.origin.set(40,3,0)
  ray.direction.set(0,-1,0)
  assert.equal(pickSurface(ray,()=>0,hit),false)
})
