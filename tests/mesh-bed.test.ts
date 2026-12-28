import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  BoxGeometry,BufferGeometry,DoubleSide,Raycaster,Vector3,Float32BufferAttribute,Group,InstancedMesh,
  Matrix4,Mesh,MeshBasicMaterial,PlaneGeometry,SkinnedMesh,
} from 'three/webgpu'
import {meshBed} from '../src/mesh-bed'
import {createRiverState,stepRiver} from '../src/river-solver'

const grid={width:5,height:3,dx:1,fallback:-5}
const horizontal=(size:number,y:number)=>{
  const m=new Mesh(new PlaneGeometry(size,size))
  m.rotation.x=-Math.PI/2
  m.position.y=y
  return m
}

test('world transforms include ancestors and individual instance matrices, active count and mirrored scales',()=>{
  const root=new Group(),level=new Group(),floor=horizontal(10,-9)
  root.add(level)
  root.position.x=1
  level.scale.x=-1
  const mesh=new InstancedMesh(new BoxGeometry(.75,1,.75),new MeshBasicMaterial(),3)
  mesh.setMatrixAt(0,new Matrix4().makeTranslation(3,1,-1))
  mesh.setMatrixAt(1,new Matrix4().makeTranslation(0,4,1))
  mesh.setMatrixAt(2,new Matrix4().makeTranslation(0,8,1))
  mesh.count=2
  const hidden=new Group()
  hidden.visible=false
  hidden.add(horizontal(10,300))
  level.add(mesh,floor,hidden)
  const bed=meshBed(level,grid)
  assert.deepEqual([...bed],[1.5,-9,-9,-9,-9,-9,-9,-9,-9,-9,-9,-9,-9,4.5,-9])
  assert.deepEqual(meshBed(level,{...grid,ceiling:3}),bed.slice().fill(-9,13,14))
  floor.visible=false
  assert.equal(meshBed(level,grid)[7],-5)
})

test('triangle ranges, material groups, winding and ceiling resolve overlapping floors',()=>{
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute([-3,2,-2,3,2,-2,0,2,2,-3,5,-2,0,5,2,3,5,-2],3))
  for(const geo of [g,g.clone().setIndex([0,1,2,3,4,5])]){
    const mesh=new Mesh(geo)
    assert.equal(meshBed(mesh,grid)[7],5)
    assert.equal(meshBed(mesh,{...grid,ceiling:4})[7],2)
    geo.setDrawRange(0,5)
    assert.equal(meshBed(mesh,grid)[7],2)
    geo.setDrawRange(3,3)
    assert.equal(meshBed(mesh,grid)[7],5)
    const hidden=new MeshBasicMaterial()
    hidden.visible=false
    geo.addGroup(0,3,0)
    geo.addGroup(3,3,1)
    const grouped=new Mesh(geo,[new MeshBasicMaterial(),hidden])
    assert.equal(meshBed(grouped,grid)[7],-5)
    geo.setDrawRange(0,Infinity)
    assert.equal(meshBed(grouped,grid)[7],2)
  }
})

test('clip a sloping ramp at y=0.25 without clamping the bridge deck onto the bed',()=>{
  const ramp=new PlaneGeometry(6,6)
  const pos=ramp.getAttribute('position')
  for(let i=0;i<pos.count;i++)pos.setXYZ(i,pos.getX(i),pos.getX(i),pos.getY(i))
  const group=new Group()
  group.add(horizontal(8,-4),new Mesh(ramp),horizontal(10,8))
  const options={...grid,ceiling:.25}
  assert.deepEqual([...meshBed(group,options)],Array(3).fill([-2,-1,0,-4,-4]).flat())
  assert.deepEqual([...meshBed(group,{...options,conservative:true})],
    Array(3).fill([-1.5,-.5,.25,-4,-4]).flat())
})

test('subcell wall conservatively blocks flux with no pinholes, exactly aligned edges include both rows',()=>{
  const wall=new Mesh(new PlaneGeometry(6,4))
  wall.position.z=.19
  const options={width:12,height:10,dx:.5,fallback:-1,ceiling:1}
  const conservative={...options,conservative:true}
  assert.ok(meshBed(wall,options).every(y=>y===-1))
  const bed=meshBed(wall,conservative)
  assert.ok(bed.every((y,i)=>y===(i>=60&&i<72?1:-1)))
  let src=createRiverState(bed,Float32Array.from(bed,(_,i)=>i<60?0:-1)),dst=src.slice()
  const closed={...options,outletClosed:true}
  for(let i=0;i<80;i++){
    stepRiver(src,dst,1/120,closed)
    ;[src,dst]=[dst,src]
  }
  assert.ok(src.every((v,i)=>i%4!==0||v===(i<240?1:0)))
  wall.position.z=0
  assert.ok(meshBed(wall,conservative).every((y,i)=>y===(i>=48&&i<72?1:-1)))
})

test('malformed geometry, deforming meshes, invalid dimensions and nonfinite values fail explicitly',()=>{
  const floor=horizontal(5,1)
  for(const bad of [{width:1},{height:1.1},{width:4096,height:4096},{dx:0},{dx:NaN},
    {fallback:Infinity},{fallback:1e42},{ceiling:NaN}])
    assert.throws(()=>meshBed(floor,{...grid,...bad}),RangeError)
  assert.throws(()=>meshBed(new SkinnedMesh(),grid),/static/)
  floor.position.y=NaN
  assert.throws(()=>meshBed(floor,grid),/position/)
  floor.position.y=0
  floor.geometry.setIndex([2,3,100])
  assert.throws(()=>meshBed(floor,grid),/index/)
  floor.geometry.setDrawRange(-1,3)
  assert.throws(()=>meshBed(floor,grid),/range/)
})

test('centre samples agree with downward double-sided raycasts on intersecting transformed meshes',()=>{
  const group=new Group()
  const material=new MeshBasicMaterial({side:DoubleSide})
  for(let i=0;i<12;i++){
    const mesh=new Mesh(new BoxGeometry(2.1,.8,1.7),material)
    mesh.position.set(Math.sin(i)*1.8,.37*i,Math.cos(3*i)*1.3)
    mesh.rotation.set(.29*i,1.14*i,.83*i)
    group.add(mesh)
  }
  const options={width:20,height:16,dx:.25,ceiling:2.73,fallback:-6}
  const bed=meshBed(group,options)
  const guard=meshBed(group,{...options,conservative:true})
  const ray=new Raycaster(new Vector3(),new Vector3(0,-1,0))
  for(let i=0;i<bed.length;i++){
    ray.ray.origin.set((i%20-9.5)*.25,options.ceiling,(Math.floor(i/20)-7.5)*.25)
    const ref=ray.intersectObject(group)[0]?.point.y??options.fallback
    assert.ok(Math.abs(ref-bed[i])<1e-6)
    assert.ok(guard[i]>=bed[i])
    assert.ok(guard[i]<=options.ceiling+1e-6)
  }
})
