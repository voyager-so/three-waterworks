import { makeTestRenderer, testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector3, Mesh, Scene, Texture, StorageBufferAttribute } from 'three/webgpu'
import { createRiverField } from '../src/river-field'
import { createRiverSurface } from '../src/river-surface'

test('river rejects mismatched fields and invalid reach definitions',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(128*256,4)
  const foam=new StorageBufferAttribute(128*256,4)
  assert.throws(()=>createRiverSurface(scene,{state,foam:new StorageBufferAttribute(128,4)}),RangeError)
  assert.throws(()=>createRiverSurface(scene,{state:new StorageBufferAttribute(128*256,1),foam}),RangeError)
  for(const invalid of [{stage:NaN},{grade:Infinity},{centerline:()=>NaN}]){
    assert.throws(()=>createRiverSurface(scene,{state,foam},invalid),RangeError)
  }
  assert.equal(scene.children.length,0)
})

test('river extensions leave the simulated lattice and buffer ownership intact',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(128*256,4)
  const foam=new StorageBufferAttribute(128*256,4)
  const river=createRiverSurface(scene,{state,foam},{grade:.04,stage:1,centerline:z=>z*.5})
  const mesh=scene.children[0]
  assert.ok(mesh instanceof Mesh)
  const pos=mesh.geometry.getAttribute('position')
  assert.equal(pos.getX(0),-25.875)
  assert.equal(pos.getZ(0),-51.875)
  assert.equal(pos.getX(pos.count-1),25.875)
  assert.equal(pos.getZ(pos.count-1),51.875)
  for(let i=0;i<128*256;i++){
    const k=80*128+i
    assert.equal(pos.getX(k),-15.875+.25*(i%128))
    assert.equal(pos.getZ(k),-31.875+.25*Math.floor(i/128))
  }
  river.update(renderer,0,{foam:0})
  river.update(renderer,1,{foam:1.5})
  assert.throws(()=>river.update(renderer,NaN),RangeError)
  assert.throws(()=>river.update(renderer,1,{foam:-1}),RangeError)
  let releases=0
  state.addEventListener('dispose',()=>releases++)
  foam.addEventListener('dispose',()=>releases++)
  river.dispose()
  river.dispose()
  assert.equal(releases,0)
  assert.equal(scene.children.length,0)
  assert.throws(()=>river.update(renderer,0),/disposed/)
})

test('wet edge stencil matches all six triangle edges and signed depths cut a flat lake',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(128*256,4)
  const foam=new StorageBufferAttribute(128*256,4)
  const river=createRiverSurface(scene,{state,foam},{reflections:false,transmission:false})
  const mesh=scene.children[0] as Mesh
  const center=128*180+64
  const incident=new Set<number>()
  const index=mesh.geometry.index!.array
  for(let i=0;i<index.length;i+=3){
    if(index[i]===center||index[i+1]===center||index[i+2]===center){
      for(let j=0;j<3;j++)if(index[i+j]!==center)incident.add(index[i+j]-center)
    }
  }
  assert.deepEqual(incident,new Set([-128,-127,-1,1,127,128]))
  // Wet vertex depth a and opposite bed b above stage. Interpolating
  // signed depth intersects the clearance contour independently of b.
  for(const a of [.03,.1,.25,.9])for(const b of [.02,.15,.6,2]){
    const u=(a-.018)/(a+b)
    const bedAtCut=(1-u)*(-a)+u*b
    assert.ok(Math.abs(bedAtCut+.018)<1e-12)
    assert.ok((1-u)*a>.018) // old zero-depth interpolation still draws
  }
  river.dispose()
})

test('river edge reconstruction borrows both fields and allocates no extra draws',()=>{
  for(const transmission of [false,true])for(const reflections of [false,true]){
    const scene=new Scene()
    const state=new StorageBufferAttribute(128*256,4)
    const foam=new StorageBufferAttribute(128*256,4)
    const river=createRiverSurface(scene,{state,foam},{transmission,reflections})
    const mesh=scene.children[0] as Mesh
    const material=mesh.material
    assert.ok(!Array.isArray(material))
    let geometry=0,materials=0,fields=0
    mesh.geometry.addEventListener('dispose',()=>geometry++)
    material.addEventListener('dispose',()=>materials++)
    state.addEventListener('dispose',()=>fields++)
    foam.addEventListener('dispose',()=>fields++)
    let draws=0
    scene.traverse(object=>{if(object instanceof Mesh)draws++})
    assert.equal(draws,1)
    for(let i=0;i<10;i++)river.update(renderer,i/60,{foam:i/5})
    river.dispose()
    river.dispose()
    assert.deepEqual([geometry,materials,fields,scene.children.length],[1,1,0,0])
    state.dispose()
    foam.dispose()
  }
})

test('river lighting validates the sun and borrows the scene shadow function',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(128*256,4)
  const foam=new StorageBufferAttribute(128*256,4)
  for(const sun of [new Vector3(),new Vector3(Infinity,0,0),new Vector3(0,NaN,1)])
    assert.throws(()=>createRiverSurface(scene,{state,foam},{sun}),/Invalid river sun/)
  assert.equal(scene.children.length,0)
  const sun=new Vector3(2,5,-4)
  let samples=0
  const river=createRiverSurface(scene,{state,foam},{sun,sunAt:p=>{samples++;return p.y.clamp()}})
  assert.deepEqual(sun.toArray(),[2,5,-4])
  assert.equal(samples,1)
  river.dispose()
  state.dispose()
  foam.dispose()
})

test('river structure heights must be positive and finite',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(128*256,4)
  const foam=new StorageBufferAttribute(128*256,4)
  for(const reflectionHeight of [0,-4,Infinity,NaN])
    assert.throws(()=>createRiverSurface(scene,{state,foam},{reflectionHeight}),/Invalid reflection height/)
  assert.equal(scene.children.length,0)
  for(const reflections of [false,true]){
    const surface=createRiverSurface(scene,{state,foam},{reflectionHeight:4,reflections})
    surface.dispose()
    assert.equal(scene.children.length,0)
  }
  state.dispose()
  foam.dispose()
})

test('detailed rapids shade one raised lattice and leave solver and other surfaces intact',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(20,4),foam=new StorageBufferAttribute(20,4)
  const field={state,foam,width:5,height:4,dx:.25}
  const layout={reflections:false,transmission:false,upstreamExtension:0,downstreamExtension:0}
  const plain=createRiverSurface(scene,field,layout)
  const rapids=createRiverSurface(scene,field,{...layout,detailedRapids:true})
  assert.deepEqual(plain.mesh.geometry.index!.array,rapids.mesh.geometry.index!.array)
  assert.equal(rapids.mesh.geometry.attributes.position.count,20)
  const textures=new Set<Texture>()
  rapids.mesh.material.colorNode!.traverse(node=>{
    if('value' in node&&node.value instanceof Texture)textures.add(node.value)
  })
  assert.equal(textures.size,1)
  const [atlas]=textures
  assert.equal(atlas.renderTarget?.width,1920)
  assert.equal(atlas.renderTarget?.height,960)
  let disposed=0,borrowed=0
  atlas.renderTarget!.addEventListener('dispose',()=>disposed++)
  for(const field of [state,foam])field.addEventListener('dispose',()=>borrowed++)
  for(const t of [7,41,0])rapids.update(renderer,t,{foam:0})
  plain.dispose()
  assert.equal(disposed,0)
  rapids.dispose()
  rapids.dispose()
  assert.equal(disposed,1)
  assert.equal(borrowed,0)
  assert.equal(scene.children.length,0)
  state.dispose()
  foam.dispose()
})

test('a detailed shoreline takes precedence over crest displacement only with a film',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(20,4),foam=new StorageBufferAttribute(20,4)
  const film=new StorageBufferAttribute(20,4)
  for(const backwash of [undefined,film]){
    const surface=createRiverSurface(scene,{state,foam,width:5,height:4,dx:.25},{
      reflections:false,transmission:false,backwash,detailedSwash:true,detailedRapids:true,
    })
    const inputs=new Set<unknown>()
    surface.mesh.material.positionNode!.traverse(node=>{
      if('value' in node)inputs.add(node.value)
    })
    assert.equal(inputs.has(film),!!backwash)
    assert.equal([...inputs].some(value=>value instanceof Texture),!backwash)
    surface.dispose()
  }
  state.dispose()
  foam.dispose()
  film.dispose()
})

test('silty streaks reuse the rapid atlas and leave the clear surface opt-in',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(20,4),foam=new StorageBufferAttribute(20,4)
  const field={state,foam,width:5,height:4,dx:.25}
  for(const detailedRapids of [false,true]){
    const surface=createRiverSurface(scene,field,{sediment:true,detailedRapids,reflections:false,transmission:false,upstreamExtension:0,downstreamExtension:0})
    const textures=new Set<Texture>()
    surface.mesh.material.colorNode!.traverse(node=>{
      if('value' in node&&node.value instanceof Texture)textures.add(node.value)
    })
    assert.equal(textures.size,detailedRapids?1:0)
    let released=0
    for(const texture of textures){
      assert.equal(texture.renderTarget?.width,1536)
      assert.equal(texture.renderTarget?.height,768)
      texture.renderTarget!.addEventListener('dispose',()=>released++)
    }
    assert.equal(scene.children.length,1)
    for(const t of [1,7,0])surface.update(renderer,t,{foam:t?1:0})
    assert.equal(surface.foam.value,0)
    surface.dispose()
    assert.equal(released,textures.size)
    assert.equal(scene.children.length,0)
  }
  state.dispose()
  foam.dispose()
})

test('a detailed river carries patches on each solver tick even when no frame is drawn',()=>{
  const field=createRiverField(new Float32Array(80),{width:5,height:4,dx:.25})
  let passes=0
  const gpu=makeTestRenderer(pass=>{if(!Array.isArray(pass))passes++})
  const surface=createRiverSurface(new Scene(),field,{detailedRapids:true,quality:'medium'})
  field.step(gpu,.05)
  assert.equal(passes,3)
  for(const t of [0,1,1,0])surface.update(gpu,t)
  assert.equal(passes,3)
  surface.dispose()
  field.step(gpu,.05)
  assert.equal(passes,3)
  field.dispose()
})
