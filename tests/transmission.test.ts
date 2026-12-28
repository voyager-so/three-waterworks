import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  Mesh, MeshBasicNodeMaterial, NodeFrame, PerspectiveCamera, PlaneGeometry, Scene,
  Matrix3, Vector2, Vector3, WebGPURenderer, WGSLNodeBuilder, type Node, type Texture,
} from 'three/webgpu'
import { vec4 } from 'three/tsl'
import { createTransmission } from '../src/transmission.js'

const width=960,height=576
function cameraFor(roll:number){
  const camera=new PerspectiveCamera(51,width/height,.05,850)
  camera.position.set(4,5,12)
  camera.lookAt(0,0,0)
  camera.rotateZ(roll)
  camera.filmOffset=3
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

// Independent ray/plane construction. Compare full unprojection to the
// reduced expression in oceanFootprint, including view roll and lens shift.
function footprint(camera:PerspectiveCamera,point:Vector3,slope:Vector2,offset:Vector2){
  const view=camera.matrixWorldInverse
  const projection=camera.projectionMatrix.elements
  const ray=point.clone().sub(camera.position)
  const pixel=point.clone().project(camera)
  const u=(.5+.5*pixel.x)*width,v=(.5-.5*pixel.y)*height
  const originX=Math.floor(u+offset.x-.5)+.5,originY=Math.floor(v+offset.y-.5)+.5
  const z=-point.clone().applyMatrix4(view).z
  const scale=new Vector2(2/(width*projection[0]),-2/(height*projection[5]))
  const normal=new Vector3(slope.x,0,slope.y)
  const tilt=normal.clone().applyMatrix3(new Matrix3().setFromMatrix4(view))
  return (corner:number,gap:number)=>{
    const x=originX+(corner%2),y=originY+Math.floor(corner/2)
    const dir=new Vector3(2*x/width-1,1-2*y/height,.7).unproject(camera).sub(camera.position)
    const behind=dir.multiplyScalar((z+gap)/(-dir.clone().applyMatrix3(new Matrix3().setFromMatrix4(view)).z))
    const delta=behind.sub(ray)
    const dx=(x-u)*scale.x*(z+gap),dy=(y-v)*scale.y*(z+gap)
    const below=-ray.y/z*gap-view.elements[4]*dx-view.elements[5]*dy
    const plane=ray.dot(normal)/z*gap+tilt.x*dx+tilt.y*dy
    assert.ok(Math.abs(below+delta.y)<1e-9)
    assert.ok(Math.abs(plane-delta.dot(normal))<1e-9)
    return below+Math.max(-.11,Math.min(.11,plane))
  }
}

function smooth(a:number,b:number,x:number){
  const f=Math.min(1,Math.max(0,(x-a)/(b-a)))
  return f*f*(3-2*f)
}

function confidence(check:ReturnType<typeof footprint>,gap:number,depths:number[]){
  const clearance=Math.min(...depths.map((d,i)=>check(i,d)))
  const far=Math.max(...depths),near=Math.min(...depths)
  const agreement=1-smooth(.12+.06*gap,.4+.18*gap,far-near)
  const bounded=1-smooth(1.38*gap+.12,1.7*gap+.25,far)
  return smooth(.003,.06,clearance)*agreement*bounded
}

test('transmission admits a coherent submerged bed and rejects any foreground corner',()=>{
  for(const roll of [0,-.55,.9]){
    const check=footprint(cameraFor(roll),new Vector3(.3,.2,-.4),new Vector2(.07,.1),new Vector2(3,12))
    const bed=[3,3.02,3.04,3.06]
    assert.equal(confidence(check,4,bed),1)
    for(let index=0;index<4;index++){
      const hull=bed.slice()
      hull[index]=-1
      assert.equal(confidence(check,4,hull),0)
      const shelf=bed.slice()
      shelf[index]=21
      assert.equal(confidence(check,4,shelf),0)
    }
  }
})

test('the shifted waterline distinguishes near underwater contacts from exposed points',()=>{
  const camera=cameraFor(0)
  const origin=new Vector3(),slope=new Vector2()
  const above=footprint(camera,origin,slope,new Vector2(0,-9))
  const below=footprint(camera,origin,slope,new Vector2(0,9))
  assert.equal(confidence(above,1,[.1,.1,.1,.1]),0)
  assert.equal(confidence(below,1,[-.1,-.1,-.1,-.1]),1)
  const grazing=footprint(camera,origin,slope,new Vector2(0,0))
  const fade=confidence(grazing,.25,[.08,.08,.08,.08])
  assert.ok(fade>0&&fade<1)
})

// CPU-only r188 node assembly. Stand in for backend initialization and
// count copy requests on a real NodeFrame, without requesting a device.
test('depth footprint and fallback share one color and one depth copy',()=>{
  const canvas={width,height,style:{},addEventListener(){},removeEventListener(){}} as unknown as HTMLCanvasElement
  const renderer=new WebGPURenderer({canvas})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const transmission=createTransmission(vec4(0))
  const mat=new MeshBasicNodeMaterial()
  mat.colorNode=transmission.sample.xyz
  const mesh=new Mesh(new PlaneGeometry(),mat)
  const builder=new WGSLNodeBuilder(mesh,renderer) as WGSLNodeBuilder & {
    build():void;fragmentShader:string;updateBeforeNodes:Node[]
  }
  builder.scene=new Scene()
  builder.camera=cameraFor(0)
  builder.build()
  const shader=builder.fragmentShader
  assert.ok(shader.includes("fn oceanFootprint"))
  assert.equal(shader.match(/textureLoad\(/g)?.length,5)
  assert.equal(shader.match(/textureSample\(/g)?.length,2)
  const copies:Texture[]=[]
  renderer.copyFramebufferToTexture=t=>{copies.push(t)}
  const frame=new NodeFrame()
  frame.renderer=renderer
  frame.renderId=1
  for(const n of builder.updateBeforeNodes)frame.updateBeforeNode(n)
  assert.equal(copies.length,2)
  assert.equal(copies.filter(t=>'isDepthTexture' in t).length,1)
  let releases=0
  for(const t of copies)t.addEventListener('dispose',()=>releases++)
  transmission.dispose()
  assert.equal(releases,2)
  mesh.geometry.dispose()
  mat.dispose()
})

test('a red hull texel cannot contaminate a bilinear lookup across a moving silhouette',()=>{
  // Slide the projected UV in subpixel increments between a dark bed on
  // the left and an emergent red hull on the right. The original screen
  // pixel is clear of the hull. Bilinear red leakage is the horizontal
  // fraction when the lookup is accepted, zero on fallback.
  const camera=cameraFor(0)
  const check=footprint(camera,new Vector3(),new Vector2(),new Vector2(4,16))
  const gaps=[3,-.75,3,-.75]
  const steps=64
  let legacy=0,current=0
  for(let i=0;i<steps;i++){
    const f=(i+.5)/steps
    const nearest=gaps[Number(f>=.5)]
    legacy+=f*Number(nearest>0&&nearest<4*1.7+.25)
    current+=f*confidence(check,4,gaps)
  }
  assert.equal(legacy/steps,.125)
  assert.equal(current,0)
})
