import test from 'node:test'
import assert from 'node:assert/strict'
import type {ComputeNode,WebGPURenderer} from 'three/webgpu'
import {createParticleField} from '../src/particles/field'
import {stepSeconds} from '../src/particles/model'

function fixture(){
  const batches:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(passes:ComputeNode[]){batches.push(passes)}} as unknown as WebGPURenderer
  return {batches,renderer}
}

test('anisotropy is opt-in with no effect on the solver schedule',()=>{
  for(const anisotropy of [false,true]){
    const field=createParticleField({spacing:.25,anisotropy,aeration:true})
    const {renderer,batches}=fixture()
    const display=field.ellipsoids
    try{
      assert.equal(!!display,anisotropy)
      if(display){
        assert.notEqual(display.centers.array,field.positions.array)
        assert.deepEqual(display.centers.array,field.positions.array)
        assert.ok(display.radii.array.every(x=>x===1))
        assert.ok(display.rotations.array.every((x,i)=>x===Number(i%4===3)))
      }
      field.step(renderer,3*stepSeconds)
      assert.deepEqual(batches.map(b=>b.length),[14,14,14])
      field.updateEllipsoids(renderer)
      field.updateEllipsoids(renderer)
      field.step(renderer,.5*stepSeconds)
      field.updateEllipsoids(renderer)
      assert.equal(batches.length,anisotropy?4:3)
      if(display){
        assert.equal(batches[3][0],batches[0][1])
        assert.deepEqual(batches[3].map(p=>p.name),['Empty tank grid','Index tank particles','Fit tank ellipsoids'])
      }
      field.step(renderer,.5*stepSeconds)
      assert.equal(batches.at(-1),batches[0])
      field.updateEllipsoids(renderer)
      assert.equal(batches.length,anisotropy?6:4)
    }finally{field.dispose()}
  }
})

test('ellipsoid fits can run at tick zero, retry failed submissions and release shared passes once',()=>{
  const field=createParticleField({spacing:.4,anisotropy:true})
  const {renderer,batches}=fixture()
  const submit=renderer.compute
  renderer.compute=()=>{throw Error('unavailable')}
  assert.throws(()=>field.updateEllipsoids({...renderer,hasInitialized:()=>false} as WebGPURenderer),/Initialize/)
  assert.throws(()=>field.updateEllipsoids(renderer),/unavailable/)
  renderer.compute=submit
  field.updateEllipsoids(renderer)
  assert.equal(batches.length,1)
  assert.throws(()=>field.updateEllipsoids(fixture().renderer),/another renderer/)
  assert.throws(()=>field.step(fixture().renderer,stepSeconds),/another renderer/)
  field.step(renderer,stepSeconds)
  field.updateEllipsoids(renderer)
  assert.equal(batches[0],batches[2])
  let buffers=0,passes=0
  for(const attr of Object.values(field.ellipsoids!))attr.addEventListener('dispose',()=>buffers++)
  const nodes=new Set(batches.flat())
  for(const node of nodes)node.addEventListener('dispose',()=>passes++)
  field.dispose()
  field.dispose()
  assert.equal(buffers,3)
  assert.equal(passes,nodes.size)
  assert.throws(()=>field.updateEllipsoids(renderer),/disposed/)
})
