import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AdditiveBlending, Mesh, Scene } from 'three/webgpu'
import { beamSlices, createLighthouseBeam } from '../demo/lighthouse-beam'
import { lighthouseLamp } from '../demo/lighthouse'

test('geometric quadrature produces a continuous shaft without brightness corrugations',()=>{
  const g=beamSlices()
  const halo=g.count-1
  assert.equal(g.getW(halo),1)
  for(let i=0;i<halo;i++){
    assert.ok(g.getX(i)>0&&g.getY(i)>0&&g.getZ(i)>0)
    assert.ok(g.getY(i)*3.24<lighthouseLamp.y)
    if(i>0)assert.ok(g.getX(i)>g.getX(i-1)&&g.getZ(i)<g.getZ(i-1))
  }
  // Project the radial kernels onto a side view and compare to the
  // continuous attenuated line. Exclude the tapered ends.
  for(let x=2;x<=132;x+=.13){
    let total=0
    for(let i=0;i<halo;i++){
      const r=(x-g.getX(i))/g.getY(i)
      const edge=Math.min(1,Math.max(0,(r*r-7)/3.49))
      total+=g.getZ(i)*Math.exp(-.5*r*r)*(1-edge*edge*(3-2*edge))
    }
    const expected=.238/(.238+.0226*x)*Math.exp(-.008*x)
    assert.ok(Math.abs(total/expected-1)<.008)
  }
})

test('beam is depth-tested, adds light without writing depth, and seeks without restaging',()=>{
  const scene=new Scene()
  const beam=createLighthouseBeam(scene)
  assert.equal(scene.children.length,1)
  const mesh=scene.children[0]
  assert.ok(mesh instanceof Mesh&&!Array.isArray(mesh.material))
  const {geometry:g,material:m}=mesh
  assert.ok(m.transparent&&m.depthTest&&!m.depthWrite&&m.blending===AdditiveBlending)
  let released=0
  g.addEventListener('dispose',()=>released++)
  m.addEventListener('dispose',()=>released++)
  for(const t of [0,2.25,4.5,9,-.5,0])beam.update(t)
  assert.equal(g.attributes.beamSlice.version,0)
  assert.throws(()=>beam.update(NaN),RangeError)
  beam.dispose()
  beam.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(released,2)
  assert.throws(()=>beam.update(0),/disposed/)
})
