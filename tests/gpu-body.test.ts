import test from 'node:test'
import assert from 'node:assert/strict'
import {WebGPURenderer,WGSLNodeBuilder,type ComputeNode,type Mesh} from 'three/webgpu'
import {createParticleField} from '../src/particles/field'
import {createImpactorBody} from '../src/particles/impactor-body'
import {stepSeconds as h} from '../src/particles/model'

function fixture(){
  const batches:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(passes:ComputeNode[]){batches.push(passes)},
    getArrayBufferAsync(){throw Error('Unexpected readback')}} as unknown as WebGPURenderer
  return {batches,renderer}
}

test('GPU sphere enforces exclusive control, initial state and local coordinates',async()=>{
  for(const gpuBody of [{mass:-4},{damping:NaN},{maxAcceleration:0},{velocity:[3,4,1] as const},{restitution:1.1}])
    assert.throws(()=>createParticleField({gpuBody}),RangeError)
  assert.throws(()=>createParticleField({gpuBody:{},impactor:false}),RangeError)
  assert.throws(()=>createParticleField({gpuBody:{},reaction:true}),RangeError)
  assert.throws(()=>createParticleField({gpuBody:{},solids:[{type:'sphere',center:[0,1,0],radius:.3}]}))
  const f=createParticleField({domain:{min:[97,30,-22],max:[103,34,-18]},spacing:.25,
    gpuBody:{velocity:[1,2,3]}})
  const {renderer}=fixture()
  const state=f.gpuBody!
  assert.deepEqual(Array.from(state.array),Array.from(new Float32Array([101.55,33.13,-20,.62,1,2,3,0,0,0,0,0])))
  assert.throws(()=>f.impact(),/gpuBody/)
  assert.throws(()=>f.setImpactor(0,0,0),/GPU body/)
  assert.throws(()=>f.releaseImpactor(),/GPU body/)
  assert.throws(()=>createImpactorBody(f))
  assert.throws(()=>f.applyImpactorImpulse(NaN,0,0),RangeError)
  f.step(renderer,h)
  assert.equal(f.reaction,undefined)
  assert.equal(f.flushReaction(renderer),false)
  assert.equal(await f.readReaction(renderer),null)
  f.dispose()
  assert.throws(()=>f.applyImpactorImpulse(0,0,0),/disposed/)
  const kinematic=createParticleField({spacing:.4})
  assert.equal(kinematic.gpuBody,undefined)
  assert.throws(()=>kinematic.applyImpactorImpulse(1,0,0),/gpuBody/)
  kinematic.dispose()
})

test('one advance and one correction per fixed tick without feedback mapping',()=>{
  for(const hz of [15,30,60,120]){
    const {batches,renderer}=fixture()
    const f=createParticleField({spacing:.4,gpuBody:{},aeration:true,anisotropy:true})
    f.applyImpactorImpulse(-25,32,4)
    for(let i=0;i<hz;i++)f.step(renderer,1/hz)
    assert.equal(f.time,1)
    assert.equal(batches.length,120)
    for(const passes of batches){
      assert.equal(passes.length,17)
      assert.equal(passes[0].name,'Advance GPU sphere')
      assert.equal(passes.at(-2)?.name,'Collect sphere contacts')
      assert.equal(passes.at(-1)?.name,'Correct GPU sphere')
    }
    f.updateEllipsoids(renderer)
    const owned=new Set(batches.flat())
    let released=0
    for(const p of owned)p.addEventListener('dispose',()=>released++)
    f.gpuBody!.addEventListener('dispose',()=>released++)
    f.dispose();f.dispose()
    assert.equal(released,owned.size+1)
  }
})

test('all compute passes including air and ellipsoids fit eight storage bindings',()=>{
  const {renderer,batches}=fixture()
  const field=createParticleField({spacing:.4,gpuBody:{},aeration:true,anisotropy:true})
  const backend=new WebGPURenderer({canvas:{width:1,height:1} as HTMLCanvasElement})
  Object.assign(backend.backend,{renderer:backend})
  Object.assign(backend,{hasFeature:()=>false,_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  field.step(renderer,h)
  field.updateEllipsoids(renderer)
  for(const compute of new Set(batches.flat())){
    const builder=new WGSLNodeBuilder(compute as unknown as Mesh,backend) as WGSLNodeBuilder&{
      compute:ComputeNode;build():void;computeShader:string
    }
    builder.compute=compute
    builder.build()
    const bindings=builder.computeShader.match(/var<storage/g)?.length??0
    assert.ok(bindings>0&&bindings<=8,compute.name+' uses '+bindings+' bindings')
  }
  field.dispose()
})
