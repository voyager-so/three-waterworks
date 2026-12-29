import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  Box3,Mesh,PerspectiveCamera,Scene,Vector3 as V,WebGPURenderer,WGSLNodeBuilder,
  type BufferGeometry,type Material,
} from 'three/webgpu'
import {createSloop,sloopHull} from '../demo/sloop.js'

test('displacement hull is manifold, outward and balanced at the design waterline',()=>{
  const g=sloopHull(),p=g.attributes.position,ids=g.index!.array
  const edges=new Map<number,number>()
  const moment=new V()
  let volume=0,displaced=0
  assert.equal(p.count,110)
  assert.equal(ids.length,648)
  for(let i=0;i<ids.length;i+=3){
    const points=[0,1,2].map(j=>new V().fromBufferAttribute(p,ids[i+j]))
    const [a,b,c]=points
    assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).length()>1e-6)
    volume+=a.dot(b.clone().cross(c))/6
    const wet:V[]=[]
    for(let j=0;j<3;j++){
      const k=(j+1)%3,edge:number=ids[i+j]*p.count+ids[i+k]
      assert.ok(!edges.has(edge))
      edges.set(edge,ids[i+k]*p.count+ids[i+j])
      const u=points[j],v=points[k]
      if(u.y<0)wet.push(u)
      if((u.y<0)!==(v.y<0))wet.push(u.clone().lerp(v,-u.y/(v.y-u.y)))
    }
    // Clip independently and tetrahedralize from the origin on the cutting plane.
    for(let j=2;j<wet.length;j++){
      const x=wet[0],y=wet[j-1],z=wet[j]
      const d=x.dot(y.clone().cross(z))/6
      displaced+=d
      moment.addScaledVector(x.clone().add(y).add(z),d/4)
    }
  }
  for(const reverse of edges.values())assert.ok(edges.has(reverse))
  assert.ok(Math.abs(volume-8.725442)<1e-6)
  assert.ok(Math.abs(displaced*1025-1919.015)<.001)
  assert.ok(moment.divideScalar(displaced).distanceTo(new V(0,-.124336,-.362411))<1e-6)
  g.dispose()
})

test('both tacks mirror the sail plan, pressure bows the cloth and the jib stays on its stay',()=>{
  const scene=new Scene(),boat=createSloop(scene)
  const main=boat.root.getObjectByName('Mainsail') as Mesh
  const jib=boat.root.getObjectByName('Jib') as Mesh
  const at=(mesh:Mesh,u:number,t:number)=>{
    const p=mesh.geometry.attributes.position,st=mesh.geometry.attributes.uv
    let index=0,best=Infinity
    for(let i=0;i<p.count;i++){
      const d=(st.getX(i)-u)**2+(st.getY(i)-t)**2
      if(d<best){best=d;index=i}
    }
    return new V().fromBufferAttribute(p,index)
  }
  const girth=(mesh:Mesh)=>at(mesh,.5,.5).distanceTo(at(mesh,0,.5).lerp(at(mesh,1,.5),.5))
  const box=new Box3().setFromObject(boat.root,true)
  assert.ok(box.min.y< -1.5&&box.max.y>9.5)
  boat.trim(.52,0)
  const tack=at(jib,0,0)
  for(const mesh of [main,jib])assert.ok(girth(mesh)<.00001)
  boat.trim(.52,1)
  for(const mesh of [main,jib])assert.ok(girth(mesh)>.14)
  const a=at(main,1,0),b=at(jib,1,0)
  assert.ok(a.x>1.5&&b.x>.8)
  boat.trim(-.52,1)
  a.x=-a.x;b.x=-b.x
  assert.ok(a.equals(at(main,1,0))&&b.equals(at(jib,1,0)))
  assert.ok(tack.equals(at(jib,0,0)))
  assert.throws(()=>boat.trim(Infinity,1),RangeError)
  boat.dispose()
})

test('sloop materials emit shader code and shared resources release once',()=>{
  const scene=new Scene(),boat=createSloop(scene)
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
      if(o.name)assert.ok(builder.fragmentShader.includes(o.name==='Sloop'?'fn enamel':'fn sailcloth'))
      owned.add(o.material)
    }
  })
  let releases=0
  for(const resource of owned)resource.addEventListener('dispose',()=>releases++)
  boat.dispose();boat.dispose()
  assert.equal(releases,owned.size)
  assert.equal(scene.children.length,0)
})

test('breathing cloth retains its luff, clew and leech ribbons at any sample time',()=>{
  const boat=createSloop(new Scene())
  const cloth=boat.main.attributes.position
  const yarn=boat.telltales.attributes.position
  const at=(i:number)=>new V().fromBufferAttribute(cloth,i)
  const sample=()=>{
    for(const [i,j] of [9,36,61].entries()){
      const root=new V().fromBufferAttribute(yarn,i*22).lerp(new V().fromBufferAttribute(yarn,i*22+1),.5)
      assert.ok(root.distanceTo(at((j+1)*boat.footCount-1))<1e-6)
    }
    return [at(0),at(boat.footCount-1),at(Math.floor(cloth.count/2))]
  }
  boat.trim(.54,.9,7)
  const first=sample()
  boat.trim(.54,.9,13)
  const next=sample()
  assert.deepEqual(first.slice(0,2),next.slice(0,2))
  assert.ok(first[2].distanceTo(next[2])>.001)
  boat.trim(.54,.9,7)
  assert.deepEqual(sample(),first)
  boat.dispose()
})

test('bow sheets follow forward travel and the wake and spray controls independently',async()=>{
  const {createOcean}=await import('../src/index.js')
  const {bowSheet}=await import('../demo/bow-sheet.js')
  const scene=new Scene(),boat=createSloop(scene)
  const ocean=createOcean(scene,{size:65})
  const count=scene.children.length
  const sheet=bowSheet(scene,ocean,boat.root,'sloop','reef')
  const parts=scene.children.slice(count) as Mesh[]
  const travel={x:0,z:0,vx:0,vz:3}
  const visible=()=>parts.filter(o=>o.visible).length
  assert.equal(visible(),0)
  sheet.update(7,travel,true,true)
  assert.equal(visible(),3)
  sheet.update(7,travel,true,false)
  assert.equal(visible(),2)
  sheet.update(7,travel,false,true)
  assert.equal(visible(),0)
  boat.root.rotation.y=Math.PI
  sheet.update(7.5,travel,true,true)
  assert.equal(visible(),0)
  sheet.dispose()
  assert.equal(scene.children.length,count)
  boat.dispose()
  ocean.dispose()
  assert.equal(scene.children.length,0)
})

test('fine shrouds share a coverage mesh with opposing edges and dispose once',()=>{
  const boat=createSloop(new Scene(),true)
  const mesh=boat.root.getObjectByName('Standing rigging and guard wires') as Mesh
  const rods=mesh.geometry.getAttribute('rod')
  assert.ok(rods.count>0&&rods.count%4===0)
  for(let i=0;i<rods.count;i+=2){
    assert.ok(rods.getW(i)<0)
    assert.equal(rods.getW(i),-rods.getW(i+1))
    assert.ok(Math.abs(new V().fromBufferAttribute(rods,i).length()-1)<1e-6)
  }
  let disposed=0
  mesh.geometry.addEventListener('dispose',()=>disposed++)
  boat.dispose();boat.dispose()
  assert.equal(disposed,1)
})
