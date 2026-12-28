import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene, PerspectiveCamera, Vector3, StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { makeEllipsoids } from '../src/particles/ellipsoids'
import type { createParticleRenderer } from '../src/particles/renderer'
import { createParticleView } from '../demo/particle-view'

test('manual spherical redraw borrows the frozen field and camera and reuses its own targets',()=>{
  const scene=new Scene(),camera=new PerspectiveCamera(),sun=new Vector3(-1,1,0)
  const renderer={} as WebGPURenderer
  const initial=new Float32Array([1,2,3,1])
  const positions=new StorageBufferAttribute(initial,4)
  const aeration=new StorageBufferAttribute(new Float32Array([.2]),1)
  const ellipsoids=makeEllipsoids(initial)
  let allocations=0,releases=0
  const draws:number[]=[]
  const make:typeof createParticleRenderer=(buffer,options)=>{
    const id=++allocations
    assert.equal(buffer,positions)
    assert.equal(options?.aeration,aeration)
    assert.equal(options?.sun,sun)
    assert.equal(options?.spacing,.11)
    assert.equal(options?.tracedRefraction,true)
    assert.equal(options?.microbubbles,true)
    assert.equal(options?.ellipsoids,id===1?ellipsoids:undefined)
    return {
      setSun(){},
      render(r,s,c){
        assert.equal(r,renderer)
        assert.equal(s,scene)
        assert.equal(c,camera)
        draws.push(id)
      },
      dispose(){releases++},
    }
  }
  const field={positions,aeration,spacing:.11,ellipsoids:undefined}
  const view=createParticleView(scene,{...field,ellipsoids},sun,make)
  view.render(renderer,scene,camera)
  assert.equal(allocations,1)
  assert.ok(view.renderSpheres)
  view.renderSpheres(renderer,camera)
  view.render(renderer,scene,camera)
  view.renderSpheres(renderer,camera)
  assert.deepEqual(draws,[1,2,1,2])
  view.dispose()
  view.dispose()
  assert.equal(releases,2)
  assert.throws(()=>view.renderSpheres!(renderer,camera),/disposed/)
  const ordinary=createParticleView(scene,field,sun,make)
  assert.equal(ordinary.renderSpheres,undefined)
  ordinary.dispose()
  assert.equal(allocations,3)
  assert.equal(releases,3)
})
