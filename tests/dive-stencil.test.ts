import test from 'node:test'
import assert from 'node:assert/strict'
import { type Node, NodeMaterial, QuadMesh, Scene, StorageBufferAttribute, WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { uv, vec4, wgslFn } from 'three/tsl'
import { createDiveStencil, cutWGSL } from '../src/dive-stencil.js'

test('dive cut reads four rows in the fullscreen vertex stage and never reads back the field',()=>{
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  for(const size of [129,257]){
    const field=new StorageBufferAttribute(size*size,4)
    const stencil=createDiveStencil({field,size})
    assert.throws(()=>createDiveStencil({field,size:size+1}),RangeError)
    for(const x of [-40,-31.75,-.01,0,7,31.99,35]){
      const queries:number[]=[]
      stencil.update(x,2,(px,pz)=>{queries.push(px);assert.ok(pz>=1.75&&pz<=2.5);return 0})
      assert.equal(queries.length,16)
      assert.ok(Math.min(...queries)>=-32&&Math.max(...queries)<=32)
      assert.equal(Math.max(...queries)-Math.min(...queries),.75)
      if(Math.abs(x)<=32)assert.ok(Math.min(...queries)<=x&&Math.max(...queries)>=x)
    }
    const lookup=wgslFn('fn lookup(q:vec2f,origin:vec2f,heights:mat4x4f)->f32{return diveCut(q,origin,heights,0.);}',[cutWGSL])
    const material=new NodeMaterial()
    material.fragmentNode=vec4(lookup({...stencil.args,q:uv()}) as Node<'float'>)
    const mesh=new QuadMesh(material)
    const builder=new WGSLNodeBuilder(mesh,renderer) as WGSLNodeBuilder & {
      build():void;vertexShader:string;fragmentShader:string
    }
    builder.scene=new Scene()
    builder.camera=mesh.camera
    builder.build()
    assert.ok(builder.fragmentShader.includes('fn diveCut'))
    assert.ok(!builder.fragmentShader.includes('var<storage'))
    assert.equal(builder.vertexShader.match(/\.value\[/g)?.length,size===257?16:64)
    field.dispose()
    material.dispose()
  }
})
