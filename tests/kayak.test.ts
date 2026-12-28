import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  Box3,Mesh,PerspectiveCamera,Scene,Vector3,WebGPURenderer,WGSLNodeBuilder,
  type BufferGeometry,type Material,
} from 'three/webgpu'
import {createKayak,strokePeriod} from '../demo/kayak.js'
import {bladeCentre,grip} from '../demo/kayak-geometry.js'

test('sea kayak is centred at the waterline, has a forward light and full-length paddle',()=>{
  const scene=new Scene(),boat=createKayak(scene)
  const hull=boat.root.getObjectByName('Sea kayak')!
  const bounds=new Box3().setFromObject(hull)
  const extent=bounds.getSize(new Vector3())
  assert.ok(Math.abs(extent.z-5.24)<.001)
  assert.ok(extent.x>.60&&extent.x<.68)
  assert.ok(bounds.min.y<-.14&&bounds.min.y>-.16)
  assert.ok(boat.lamp.position.z>1.5&&boat.lamp.position.y>.36)
  boat.root.rotation.y=.61
  boat.root.position.set(10,.1,-5)
  boat.update(.61,1)
  const [a,b]=boat.blades.map(x=>x.getWorldPosition(new Vector3()))
  assert.ok(Math.abs(a.distanceTo(b)-2*bladeCentre)<1e-6)
  const p=boat.lamp.getWorldPosition(new Vector3())
  assert.ok(p.x>10&&p.z>-5)
  boat.dispose()
})

test('alternating power strokes pull aft, clear the hull and keep both arms connected',()=>{
  const scene=new Scene(),boat=createKayak(scene)
  const paddle=boat.root.getObjectByName('Paddle')!
  const joints=boat.blades.map((_,i)=>({
    upper:boat.root.getObjectByName('Upper arm '+i)!,
    lower:boat.root.getObjectByName('Forearm '+i)!,
  }))
  for(const rate of [0,.5,1]){
    const cycles=[0,0],depth=[0,0],contacts=[0,0]
    let prev=[new Vector3(),new Vector3()],wet=[false,false]
    for(let i=0;i<=320;i++){
      boat.update((i/320+.25)*strokePeriod,rate)
      const current=boat.blades.map(b=>b.getWorldPosition(new Vector3()))
      assert.ok(current.some(p=>p.y>.2))
      current.forEach((p,k)=>{
        if(p.y<0){
          if(!wet[k])cycles[k]++
          else assert.ok(p.z<prev[k].z)
          contacts[k]++
          assert.ok(p.x*(k*2-1)>.61)
          depth[k]=Math.max(depth[k],-p.y)
        }
        wet[k]=p.y<0
        if(rate===0)assert.ok(p.y>.39&&(!i||p.distanceTo(prev[k])<1e-6))
        const {upper,lower}=joints[k]
        const hand=paddle.localToWorld(new Vector3((k*2-1)*grip,0,0))
        assert.ok(Math.abs(upper.position.distanceTo(lower.position)-.319)<1e-6)
        assert.ok(Math.abs(hand.distanceTo(lower.position)-.348)<1e-6)
        assert.ok(upper.quaternion.toArray().every(Number.isFinite)&&lower.quaternion.toArray().every(Number.isFinite))
      })
      prev=current
    }
    if(rate===1){
      assert.deepEqual(cycles,[1,1])
      for(const count of contacts)assert.ok(count>55&&count<95)
      for(const d of depth)assert.ok(d>.16&&d<.21)
    }
  }
  assert.throws(()=>boat.update(NaN,1),RangeError)
  boat.dispose()
})

test('shared mesh resources release exactly once, including additive lantern',()=>{
  const scene=new Scene(),boat=createKayak(scene)
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const owned=new Set<BufferGeometry|Material>()
  boat.root.traverse(o=>{
    if(!(o instanceof Mesh))return
    owned.add(o.geometry)
    if(!owned.has(o.material)){
      const builder=new WGSLNodeBuilder(o,renderer) as WGSLNodeBuilder&{build():void;fragmentShader:string}
      builder.scene=scene;builder.camera=new PerspectiveCamera()
      builder.build()
      assert.ok(builder.fragmentShader.includes(o.name==='Lantern bloom'?'fn lanternGlass':'fn runningLight'))
      owned.add(o.material)
    }
  })
  let releases=0
  for(const resource of owned)resource.addEventListener('dispose',()=>releases++)
  boat.dispose();boat.dispose()
  assert.equal(releases,owned.size)
  assert.equal(scene.children.length,0)
})
