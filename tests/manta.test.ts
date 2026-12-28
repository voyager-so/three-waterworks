import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,PerspectiveCamera,Scene,Vector3 as V,WebGPURenderer,WGSLNodeBuilder} from 'three/webgpu'
import {float,positionWorld} from 'three/tsl'
import {createManta,mantaCamera,mantaPeriod,mantaPoint,mantaPose,mantaShadow} from '../demo/manta.js'
import {chords,halfRows} from '../demo/manta-geometry.js'

test('reef manta tracks a periodic, banked route clear of cameras and above the sand',()=>{
  const scene=new Scene(),ray=createManta(scene,()=>float(1))
  const mesh=scene.children[0] as Mesh
  const p=mesh.geometry.attributes.position
  const camera=new PerspectiveCamera(46,16/9,.05,1100)
  const target=new V(),q=new V(),eye=new V(),origin=ray.center.clone()
  let nearest=100,wide=0
  for(let j=0;j<144;j++){
    const t=j*mantaPeriod/144
    ray.update(t)
    mesh.updateMatrixWorld()
    const pose=mantaPose(t)
    assert.ok(Math.abs(ray.forward.length()-1)<1e-6)
    mantaCamera(t,camera.position,target)
    camera.lookAt(target);camera.updateMatrixWorld()
    const a=t*.26
    eye.set(1.54*Math.sin(a),-1.3+3.65*Math.cos(a),10*Math.cos(a*.5))
    for(let k=0;k<p.count;k+=17){
      mantaPoint(q.fromBufferAttribute(p,k),t,pose.roll).applyMatrix4(mesh.matrixWorld)
      assert.ok(q.y> -5.52&&q.y< -1.48)
      nearest=Math.min(nearest,q.distanceToSquared(eye))
      eye.z=-eye.z
      nearest=Math.min(nearest,q.distanceToSquared(eye))
      eye.z=-eye.z
      q.project(camera)
      assert.ok(Math.abs(q.x)<.99&&Math.abs(q.y)<.99&&Math.abs(q.z)<1)
      wide=Math.max(wide,Math.abs(q.x))
    }
  }
  assert.ok(wide>.71&&nearest>.45**2)
  ray.update(mantaPeriod)
  assert.ok(origin.distanceTo(ray.center)<1e-8)
  assert.throws(()=>ray.update(NaN),RangeError)
  ray.dispose()
})

test('wing tips oscillate while the cephalic fins remain distinct and the shadow follows the disc',()=>{
  const scene=new Scene(),m=createManta(scene,()=>float(1)),mesh=scene.children[0] as Mesh
  const g=mesh.geometry,p=g.attributes.position,kind=g.attributes.skin
  const tip=halfRows*2+(2*halfRows+1)*Math.floor(chords/2)
  const shadow=mantaShadow(mesh)
  const shapes=new Set<number>()
  for(let i=0;i<p.count;i++){
    assert.ok(Number.isFinite(p.getX(i)+p.getY(i)+p.getZ(i)))
    shapes.add(kind.getX(i))
    if(kind.getX(i)===7&&p.getZ(i)>.97)assert.ok(Math.abs(p.getX(i))>.31)
  }
  assert.equal(shapes.size,14)
  const mask=shadow.map.image.data as Uint8Array
  const q=new V()
  let min=1,max=-1
  const areas=[]
  for(let i=0;i<36;i++){
    const t=i/12
    m.update(t)
    mantaPoint(q.fromBufferAttribute(p,tip),t,mesh.rotation.z)
    min=Math.min(min,q.y);max=Math.max(max,q.y)
    shadow.update(t,mesh.rotation.z)
    areas.push(mask.reduce((a,b)=>a+b,0)/255)
    assert.ok(mask[48*96+48]>235)
    assert.equal(mask[0]+mask[mask.length-1],0)
  }
  assert.ok(max-min>1.6)
  assert.ok(Math.max(...areas)-Math.min(...areas)>90)
  shadow.map.dispose()
  m.dispose()
})

test('deforms positions and normals in one draw, samples caustics and releases owned geometry',()=>{
  const scene=new Scene(),m=createManta(scene,()=>float(1))
  const mesh=scene.children[0] as Mesh
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const builder=new WGSLNodeBuilder(mesh,renderer) as WGSLNodeBuilder&{
    build():void;fragmentShader:string;vertexShader:string
  }
  builder.scene=scene;builder.camera=new PerspectiveCamera()
  builder.build()
  assert.equal(builder.vertexShader.match(/fn swimDisc/g)?.length,1)
  assert.ok(builder.vertexShader.includes('fn flexNormal'))
  assert.ok(builder.fragmentShader.includes('fn mantaSkin'))
  assert.ok(m.light(positionWorld).isNode)
  let released=0
  mesh.geometry.addEventListener('dispose',()=>released++)
  assert.ok(!Array.isArray(mesh.material))
  mesh.material.addEventListener('dispose',()=>released++)
  m.dispose();m.dispose()
  assert.equal(released,2)
  assert.equal(scene.children.length,0)
  assert.throws(()=>m.update(0),/disposed/)
})
