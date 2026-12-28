import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,PerspectiveCamera,Scene,StorageBufferAttribute,WebGPURenderer,WGSLNodeBuilder} from 'three/webgpu'
import {fordBed,fordGrid} from '../demo/ford-bed.js'
import {valleyApron,streamEnds,createValley} from '../demo/valley.js'
import {createRiverSurface} from '../src/river-surface.js'

const {width,height,dx}=fordGrid
const X=(width-1)*dx*.5,Z=(height-1)*dx*.5
test('valley terrain shares every boundary point and leaves the entire road and river to the simulation',()=>{
  const g=valleyApron()
  const {position:p}=g.attributes
  const boundary=new Set<string>()
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    assert.ok(Math.abs(x)>=X||Math.abs(z)>=Z)
    if(Math.abs(x)<=X&&Math.abs(z)<=Z){
      assert.ok(Math.abs(fordBed(x,z)-y)<1e-6)
      boundary.add([x,z].join(','))
    }
  }
  assert.equal(boundary.size,2*(width+height-2))
  const ids=g.index!.array
  for(let i=0;i<ids.length;i+=3){
    const [a,b,c]=[ids[i],ids[i+1],ids[i+2]]
    const x=(p.getX(a)+p.getX(b)+p.getX(c))/3,z=(p.getZ(a)+p.getZ(b)+p.getZ(c))/3
    assert.ok(a!==b&&b!==c&&a!==c&&Math.max(a,b,c)<p.count)
    assert.ok(Math.abs(x)>=X||Math.abs(z)>=Z)
  }
  g.dispose()
})

test('the apron sources visible water from both end rows of matching grid cells',()=>{
  const g=streamEnds()
  const {position:p,bankIndex:cell}=g.attributes
  let count=0
  for(let i=0;i<p.count;i++){
    const z=p.getZ(i)
    const k=cell.getX(i)
    assert.ok(Math.abs(z)>=Z)
    assert.equal(Math.floor(k/width),z<0?0:height-1)
    if(Math.abs(z)===Z){
      assert.equal(p.getX(i),((k%width)+.5-width*.5)*dx)
      count++
    }
  }
  assert.equal(count,288)
  g.dispose()
})

test('alpine shader composition, object clearance and borrowed buffer disposal',()=>{
  const scene=new Scene()
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const state=new StorageBufferAttribute(width*height,4)
  const foam=new StorageBufferAttribute(width*height,4)
  let freed=0,borrowed=0
  state.addEventListener('dispose',()=>borrowed++)
  assert.throws(()=>createValley(scene,new StorageBufferAttribute(7,4)),RangeError)
  const valley=createValley(scene,state)
  const number=scene.children.length
  const river=createRiverSurface(scene,{state,foam},{...fordGrid,shade:valley.shade,sunAt:valley.sunAt})
  valley.update(2)
  for(const child of scene.children){
    if(!(child instanceof Mesh))throw Error('Expected a mesh')
    if(child.name==='Timberline'||child.name==='Talus'){
      const p=child.geometry.attributes.position
      for(let i=0;i<p.count;i++)assert.ok(Math.abs(p.getX(i))>=X||Math.abs(p.getZ(i))>=Z)
    }
    const builder=new WGSLNodeBuilder(child,renderer) as WGSLNodeBuilder&{
      build():void;fragmentShader:string;vertexShader:string
    }
    builder.scene=scene;builder.camera=new PerspectiveCamera()
    builder.build()
    assert.ok(builder.fragmentShader.includes('fn larchAir'))
    assert.equal(builder.vertexShader.includes('fn riverLevel'),['Distant current','River rapids'].includes(child.name))
    child.geometry.addEventListener('dispose',()=>freed++)
    child.material.addEventListener('dispose',()=>freed++)
  }
  river.dispose()
  valley.dispose()
  valley.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(freed,2*(number+1))
  assert.equal(borrowed,0)
  state.dispose();foam.dispose()
})
