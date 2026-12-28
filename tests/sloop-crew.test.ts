import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  Group,Mesh,PerspectiveCamera,Scene,Vector3 as V,WebGPURenderer,WGSLNodeBuilder,
  type BufferGeometry,type Material,
} from 'three/webgpu'
import {createSloopCrew} from '../demo/sloop-crew.js'

test('helm keeps both grips under changing heel and ducks under crossing boom',()=>{
  const boat=new Group(),crew=createSloopCrew(boat)
  const part=(name:string)=>crew.root.getObjectByName(name) as Mesh
  const visor=part('Visor'),p=visor.geometry.attributes.position
  const v=new V()
  let min=2,max=0
  for(let i=0;i<360;i++){
    const angle=-1.39+2.78*(i%120)/119
    crew.pose(i*.058,angle,Math.floor(i/120)*.28-.28)
    boat.updateMatrixWorld()
    let height=0
    for(let j=0;j<p.count;j++){
      v.fromBufferAttribute(p,j).applyMatrix4(visor.matrixWorld)
      height=Math.max(v.y,height)
      const d=Math.cos(angle)*v.x+(v.z-.63)*Math.sin(angle)
      if(Math.abs(d)<.18)assert.ok(v.y<1.47)
    }
    min=Math.min(min,height);max=Math.max(max,height)
    for(const s of [-1,1]){
      const a=part('Shoulder '+s),b=part('Forearm '+s)
      const hand=part(s<0?'Tiller glove':'Sheet glove')
      assert.ok(Math.abs(a.scale.y-1)<1e-6&&Math.abs(b.scale.y-1)<1e-6)
      assert.ok(v.set(0,.302,0).applyMatrix4(a.matrix).distanceTo(b.position)<1e-6)
      const wrist=new V(0,.025,-.01).applyMatrix4(hand.matrix)
      assert.ok(v.set(0,.309,0).applyMatrix4(b.matrix).distanceTo(wrist)<1e-6)
    }
    const tiller=new V(.436,.823,-1.967).lerp(new V(.54,.842,-1.896),.55)
    assert.ok(part('Tiller glove').position.distanceTo(tiller)<.002)
    assert.ok(v.set(0,1,0).applyMatrix4(part('Mainsheet return').matrix)
      .distanceTo(part('Sheet glove').position)<1e-6)
  }
  assert.ok(max-min>.08)
  assert.throws(()=>crew.pose(0,NaN,0),RangeError)
  crew.dispose()
})

test('crew owns the rigged meshes and seat decals independently of the boat',()=>{
  const boat=new Group(),crew=createSloopCrew(boat),scene=new Scene()
  scene.add(boat)
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const owned=new Set<BufferGeometry|Material>()
  crew.root.traverse(o=>{
    if(!(o instanceof Mesh))return
    owned.add(o.geometry)
    if(!owned.has(o.material)){
      const builder=new WGSLNodeBuilder(o,renderer) as WGSLNodeBuilder&{build():void;fragmentShader:string}
      builder.scene=scene;builder.camera=new PerspectiveCamera()
      builder.build()
      assert.ok(builder.fragmentShader.includes(o.material.transparent?'fn seatContact':'fn sailingSuit'))
      owned.add(o.material)
    }
  })
  let releases=0
  for(const resource of owned)resource.addEventListener('dispose',()=>releases++)
  crew.dispose();crew.dispose()
  assert.equal(releases,owned.size)
  assert.equal(boat.children.length,0)
  assert.equal(scene.children[0],boat)
})
