import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Mesh,PerspectiveCamera,Scene,Vector3,WebGPURenderer,WGSLNodeBuilder} from 'three/webgpu'
import {createFlumeLab,flumeLayouts,flumePlan,flumeSun} from '../demo/flume-lab.js'
import {flumeExperiment} from '../demo/flume.js'
import {specimens} from '../demo/flume-geometry.js'
import {createParticleCaustics} from '../src/particles/caustics.js'
import {createGridField} from '../src/particles/flip.js'
import {createParticleField} from '../src/particles/field.js'
import {localSolids,solidDistance} from '../src/particles/solids.js'

test('every flume has the same unobstructed incoming column at preview and production spacing',()=>{
  assert.equal(flumeLayouts.length,3)
  assert.throws(()=>flumePlan('sill',NaN),RangeError)
  assert.throws(()=>flumePlan('missing' as 'sill'),RangeError)
  for(const {id} of flumeLayouts){
    for(const [h,count] of [[.1,34680],[.11,25110],[.12,20300],[.21,3584]]){
      const plan=flumePlan(id,h)
      const field=createParticleField(plan)
      assert.equal(field.count,count)
      assert.ok(field.aeration)
      const data=field.positions.array
      for(let i=0;i<data.length;i+=4){
        assert.ok(data[i]<-.99&&data[i+1]>0&&data[i+1]<3.43&&Math.abs(data[i+2])<1.7)
      }
      field.dispose()
    }
  }
})

test('the display flume refines the charge without raising the glass',()=>{
  const {field,plan}=flumeExperiment()
  try{
    assert.equal(field.count,256476)
    assert.equal(plan.domain.max[1],4)
    assert.ok(Math.abs(field.count*field.spacing**3-3.01*3.43*3.4)<.1)
  }finally{field.dispose()}
})

test('display seeds vary within strata and reproduce the same level free face',()=>{
  const a=createGridField({spacing:.05,domain:{min:[-1,0,-1],max:[1,2,1]}})
  const b=createGridField({spacing:.05,domain:{min:[-1,0,-1],max:[1,2,1]}})
  try{
    assert.deepEqual(a.positions.array,b.positions.array)
    let top=0,displaced=0
    for(let i=0;i<a.count;i++){
      const x=a.positions.getX(i),y=a.positions.getY(i)
      const shift=Math.abs(x/.05-Math.floor(x/.05)-.5)
      assert.ok(shift<.211)
      if(shift>.1)displaced++
      top=Math.max(top,y)
    }
    assert.ok(displaced>a.count*.3)
    assert.ok(Math.abs(top-.975)<1e-6)
  }finally{a.dispose();b.dispose()}
})

test('the dense flume preserves its charge, pump direction and fixed step',()=>{
  const options={...flumePlan(),spacing:3.4/58}
  const field=createGridField(options)
  const {velocities,positions,ellipsoids,count,spacing}=field
  assert.equal(count,174522)
  assert.ok(Math.abs(count*spacing**3-3.01*3.43*3.4)<.1)
  assert.equal(ellipsoids?.centers,positions)
  assert.equal(velocities.getX(count-1),2.25)
  let steps=0,releases=0
  const renderer={hasInitialized:()=>true,compute(){steps++}} as unknown as WebGPURenderer
  field.step(renderer,1/240)
  assert.equal(steps,0)
  field.step(renderer,3/240)
  assert.equal(steps,2)
  assert.equal(field.time,1/60)
  assert.throws(()=>field.step(renderer,Infinity),RangeError)
  assert.throws(()=>field.setGravity(0,NaN,0),RangeError)
  positions.addEventListener('dispose',()=>releases++)
  field.dispose()
  field.dispose()
  assert.equal(releases,1)
  assert.throws(()=>field.step(renderer,0),/disposed/)
})

test('every specimen vertex lies on its analytic collision surface',()=>{
  for(const {id} of flumeLayouts){
    const plan=flumePlan(id)
    const collision=localSolids(plan.solids,plan.domain,[0,0,0],plan.spacing)
    const display=specimens(plan)
    assert.equal(display.length,collision.length)
    for(let j=0;j<display.length;j++){
      const g=display[j].g,p=g.attributes.position
      for(let i=0;i<p.count;i++){
        const error=solidDistance(collision[j],p.getX(i),p.getY(i),p.getZ(i))
        assert.ok(Math.abs(error)<2e-6)
      }
      g.dispose()
    }
  }
})

test('orbit and aerial cameras contain the initial column and downstream bed',()=>{
  const camera=new PerspectiveCamera(46,16/9,.1,100)
  assert.ok(Math.abs(flumeSun.lengthSq()-1)<1e-6)
  for(const {id} of flumeLayouts){
    const {cameras}=flumePlan(id)
    for(const pose of [cameras.orbit,cameras.aerial]){
      camera.position.set(...pose.eye)
      camera.lookAt(...pose.target)
      camera.updateMatrixWorld()
      for(const x of [-4,4])for(const y of [0,3.43])for(const z of [-1.7,1.7]){
        const p=new Vector3(x,y,z).project(camera)
        assert.ok(Math.abs(p.x)<.99&&Math.abs(p.y)<.99&&Math.abs(p.z)<1)
      }
    }
  }
})

test('lab shaders compose with projected caustics and own only the scenery',()=>{
  const scene=new Scene()
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  for(const {id} of flumeLayouts){
    const plan=flumePlan(id,.21)
    const field=createParticleField(plan)
    const caustics=createParticleCaustics(field.positions,{...plan.domain,spacing:field.spacing})
    const lab=createFlumeLab(scene,plan,caustics.sample)
    const count=scene.children.length
    assert.equal(count,2+plan.solids.length)
    let freed=0,borrowed=0
    field.positions.addEventListener('dispose',()=>borrowed++)
    for(const mesh of scene.children){
      if(!(mesh instanceof Mesh))throw Error('Expected lab geometry')
      mesh.geometry.addEventListener('dispose',()=>freed++)
      mesh.material.addEventListener('dispose',()=>freed++)
      const builder=new WGSLNodeBuilder(mesh,renderer) as WGSLNodeBuilder&{build():void;fragmentShader:string}
      builder.scene=scene;builder.camera=new PerspectiveCamera()
      builder.build()
      const shader=builder.fragmentShader
      assert.ok(shader.includes('fn labAir'))
      if(mesh.name==='Survey bed'){
        assert.ok(shader.includes('fn flumeRuler'))
        assert.equal((shader.match(/silhouette(Block|Round)\(p,/g)??[]).length,plan.solids.length)
      }
    }
    lab.dispose()
    lab.dispose()
    assert.equal(freed,2*count)
    assert.equal(borrowed,0)
    assert.equal(scene.children.length,0)
    caustics.dispose();field.dispose()
  }
})
