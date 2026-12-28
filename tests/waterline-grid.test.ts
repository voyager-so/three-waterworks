import test from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3} from 'three/webgpu'
import {bakeWaterline} from '../src/waterline.js'
import {createInteractionField} from '../src/interaction.js'
import {contactSites} from '../src/contact.js'

const sizes=[256,257]
for(const n of sizes){
  const dx=64/(n-1)
  const pos=(i:number)=>dx*i-32
  test('closed diagonal exactly on row 10, n='+n,()=>{
    const [h,d,y,z]=n===257?[6,8,1,-30.833333333333332]:[8,6,.6,-29.940196078431374]
    const b=new Mesh(new BoxGeometry(10,h,d))
    b.position.set(0,y,z)
    const data=bakeWaterline([b],n)
    assert.ok(data[n*10+128]<0)
    for(let row=0;row<n;row++)for(let col=0;col<n;col++){
      const expected=pos(row)>=z-d/2&&pos(row)<z+d/2&&pos(col)>=-5&&pos(col)<5
      if((data[n*row+col]<0)!==expected)assert.fail('Incorrect half-open coverage at '+[col,row])
    }
  })

  test('EDT skips arbitrarily many invisible sites between samples, n='+n,()=>{
    // Central probe (128,129) crosses two breakpoints at 128.5 and 128.75.
    const points=[[131,128],[131,129],[130,131],[7,11],[1,12],[2,13],[0,8],[8,0],[n-1,n-1],[n-9,n-5]]
    const boxes=points.map(([i,j])=>{
      const m=new Mesh(new BoxGeometry(dx*.5,1,dx*.5))
      m.position.set(pos(i),0,pos(j))
      return m
    })
    const map=bakeWaterline(boxes,n)
    assert.equal(map[129*n+128],Math.fround(dx*(Math.sqrt(8)-.5)))
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      let best=Infinity
      for(const [x,z] of points)best=Math.min(best,(i-x)**2+(j-z)**2)
      const want=Math.fround(Math.min(2.5,dx*(Math.sqrt(best)-.5)))
      if(map[n*j+i]!==want)assert.fail('Unexpected distance at '+[i,j])
    }
  })

  test('nested nonuniform transforms, mixed winding, independent inverse test, n='+n,()=>{
    const root=new Group()
    root.position.set(3.76,.812,-2.37)
    root.rotation.set(.247,.761,-.034)
    root.scale.set(-1.13,1.42,.73)
    const box=new BoxGeometry(6,5,4)
    const m=new InstancedMesh(box,new MeshBasicMaterial(),4)
    m.rotation.set(-.162,.27,.17)
    root.add(m)
    const transforms:Matrix4[]=[]
    for(let i=0;i<4;i++){
      m.setMatrixAt(i,new Matrix4().makeRotationY(i*.48).setPosition(i*3.4-4,.1-i*.04,i*2-2))
      const local=new Matrix4()
      m.getMatrixAt(i,local)
      transforms.push(local)
    }
    const y=.741
    const map=bakeWaterline([m],n,y)
    const inv=transforms.map(t=>t.premultiply(m.matrixWorld).invert())
    const p=new Vector3()
    let hits=0
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const inside=inv.some(mat=>{
        p.set(pos(i),y,pos(j)).applyMatrix4(mat)
        return Math.abs(p.x)<3&&Math.abs(p.y)<2.5&&Math.abs(p.z)<2
      })
      if(inside)hits++
      if((map[n*j+i]<0)!==inside)assert.fail('Sign mismatch at '+[i,j])
    }
    assert.ok(hits>500)
    const idx=box.index!.array
    for(let i=0;i<idx.length;i+=6)[idx[i],idx[i+1]]=[idx[i+1],idx[i]]
    assert.deepEqual(bakeWaterline([m],n,y),map)
    m.geometry=box.toNonIndexed() as BoxGeometry
    assert.deepEqual(bakeWaterline([root],n,y),map)
  })

  test('clipped obstacles, rocks and contacts agree cell for cell, n='+n,()=>{
    const b=new Mesh(new BoxGeometry(3.6,2.3,5.2))
    b.position.set(-30.8,0,5.23)
    const map=bakeWaterline([b],n)
    const f=createInteractionField({size:n})
    try{
      const rock={x:6.23,z:-11.31,radius:1.8}
      f.setRocks([rock],{waterline:map})
      assert.ok(f.distance.array[149*n]<0)
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const k=j*n+i
        const expected=Math.fround(Math.min(map[k],Math.hypot(pos(i)-rock.x,pos(j)-rock.z)-rock.radius))
        if(f.distance.array[k]!==expected)assert.fail('Union mismatch at '+[i,j])
      }
      const contacts=contactSites(f.distance.array,n)
      assert.ok(contacts.some(s=>s.x<0)&&contacts.some(s=>s.x>0))
      for(const s of contacts){
        assert.ok(Math.abs(Math.hypot(s.nx,s.nz)-1)<1e-6)
        if(s.x>0)assert.ok((s.x-rock.x)*s.nx+(s.z-rock.z)*s.nz>0)
      }
      const full=bakeWaterline([new Mesh(new BoxGeometry(70,1,70))],n)
      assert.ok(full.every(v=>v===-2.5))
      assert.ok(bakeWaterline([],n).every(v=>v===2.5))
    }finally{f.dispose()}
  })
}

test('a vertical unpaired face raises an explicit open waterline error',()=>{
  const g=new BufferGeometry().setAttribute('position',new Float32BufferAttribute([0,-1,-3,0,1,0,0,-1,3],3))
  const pier=new Mesh(g)
  pier.name='pier'
  assert.throws(()=>bakeWaterline([pier]),/Open waterline.*pier.*row/)
})
