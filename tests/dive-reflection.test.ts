import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NodeFrame, PerspectiveCamera, Scene, Vector3, Vector4, WebGPURenderer, WGSLNodeBuilder,
  type Node, type RenderTarget,
} from 'three/webgpu'
import { createOcean } from '../src/index.js'

// Let Three assemble the actual r188 reflection node, compute the mirrored
// camera and clip plane, but replace the draw calls. No device is requested.
function fixture(internalReflections:boolean,reflections=false){
  const canvas={width:960,height:576,style:{},addEventListener(){},removeEventListener(){}} as unknown as HTMLCanvasElement
  const renderer=new WebGPURenderer({canvas})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const scene=new Scene(),camera=new PerspectiveCamera(54,960/576,.05,850)
  camera.coordinateSystem=renderer.coordinateSystem
  const ocean=createOcean(scene,{underwater:true,internalReflections,reflections,size:129})
  const mesh=ocean.mesh
  scene.updateMatrixWorld()
  const builder=new WGSLNodeBuilder(mesh,renderer) as WGSLNodeBuilder & {
    build():void;fragmentShader:string;updateBeforeNodes:Node[]
  }
  builder.scene=scene
  builder.camera=camera
  builder.build()
  const mirrors=builder.updateBeforeNodes.filter(n=>'virtualCameras' in n)
  const frame=new NodeFrame()
  Object.assign(frame,{scene,camera,renderer,material:mesh.material})
  const captures:PerspectiveCamera[]=[]
  const targets=new Set<RenderTarget>()
  let clears=0
  renderer.render=(_scene,reflected)=>{
    assert.equal(mesh.material.visible,false)
    captures.push(reflected as PerspectiveCamera)
    targets.add(renderer.getRenderTarget()!)
  }
  renderer.clear=()=>{clears++}
  function draw(){
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    frame.frameId++
    for(const mirror of mirrors)frame.updateBeforeNode(mirror)
    assert.equal(mesh.material.visible,true)
  }
  return {camera,ocean,shader:builder.fragmentShader,draw,captures,targets,mirrors,get clears(){return clears}}
}

test('the underside can reflect independently of the surface, clearing stale targets at emergence',()=>{
  const fallback=fixture(false)
  assert.equal(fallback.mirrors.length,0)
  assert.ok(!fallback.shader.includes('reefMirrorRay'))
  fallback.ocean.dispose()
  const both=fixture(true,true)
  assert.equal(both.mirrors.length,2)
  // The surface selects a footprint mip. The underside still uses
  // implicit derivatives and a separate depth lookup.
  assert.equal(both.shader.match(/textureSample\(/g)?.length,1)
  assert.equal(both.shader.match(/textureSampleLevel\(/g)?.length,1)
  assert.ok(both.shader.includes('fn planarTap'))
  assert.equal(both.shader.match(/textureLoad\(/g)?.length,1)
  const {camera,ocean}=both
  for(const height of [-3,-1,.1,.5,-.4]){
    camera.position.set(2,height,2)
    camera.lookAt(0,0,0)
    both.draw()
  }
  assert.equal(both.captures.length,5)
  assert.equal(both.targets.size,2)
  assert.equal(both.clears,2)
  let released=0
  for(const target of both.targets){
    assert.equal(target.width,480)
    assert.equal(target.height,288)
    target.addEventListener('dispose',()=>released++)
  }
  ocean.dispose()
  ocean.dispose()
  assert.equal(released,2)
})

test('reflected ray projection and path length match Three oblique depth for rolled and shifted lenses',()=>{
  const f=fixture(true)
  const {camera}=f
  assert.ok(f.shader.includes('fn reefMirrorRay'))
  let count=0
  for(const y of [-.12,-1.6,-4])for(const roll of [-.35,0,.5]){
    camera.position.set(.2,y,4)
    camera.lookAt(-1,1,-4)
    camera.rotateZ(roll)
    camera.filmOffset=2
    f.draw()
    const virtual=f.captures.at(-1)!
    const v=camera.matrixWorldInverse,p=camera.projectionMatrix,e=p.elements
    const up=new Vector3().setFromMatrixColumn(v,1)
    const scale=up.x*(Math.sign(up.x)+e[8])/e[0]+up.y*(Math.sign(up.y)+e[9])/e[5]-up.z+y*(1+e[10])/e[14]
    for(const depth of [.3,3,7])for(const x of [-3,0,2]){
      const object=new Vector3(x,-depth,-5)
      const measured=object.clone().project(virtual)
      if(Math.max(Math.abs(measured.x),Math.abs(measured.y))>1||measured.z<0||measured.z>=1)continue
      const flipped=object.clone().setY(depth).sub(camera.position)
      const r=flipped.clone().normalize()
      const clip=new Vector4(r.x,r.y,r.z,0).applyMatrix4(v).applyMatrix4(p)
      assert.ok(Math.abs(measured.x+clip.x/clip.w)<1e-9)
      assert.ok(Math.abs(measured.y-clip.y/clip.w)<1e-9)
      const distance=-y/(r.y-measured.z*scale*clip.w)
      assert.ok(Math.abs(distance-flipped.length())<1e-8)
      count++
    }
  }
  assert.ok(count>42)
  f.ocean.dispose()
})
