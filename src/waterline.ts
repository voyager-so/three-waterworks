import { Matrix4, Vector3, type InstancedMesh, type Mesh, type Object3D } from 'three/webgpu'

// Lower envelope of parabolas on an integer line. Each seed i contributes
// f[i] + (x-i)^2. Intersect with the last visible seed, removing it if
// its entire interval becomes hidden. Two axis passes give squared 2D distance.
function distanceTransform(mask:Uint8Array,n:number,seed:number,out:Float32Array){
  const temp=new Float32Array(n*n)
  const sites=new Int32Array(n)
  const starts=new Float64Array(n)
  const f=new Float64Array(n)
  const inf=4*n*n
  function line(target:Float32Array,offset:number,stride:number){
    let top=0
    starts[0]=-Infinity
    sites[0]=0
    for(let i=1;i<n;i++){
      let x=0
      for(;;){
        const j=sites[top]
        x=.5*(i+j+(f[i]-f[j])/(i-j))
        if(x>starts[top])break
        top--
      }
      sites[++top]=i
      starts[top]=x
    }
    let k=0
    for(let i=0;i<n;i++){
      while(k<top&&starts[k+1]<=i)k++
      const j=sites[k]
      target[offset+stride*i]=f[j]+(i-j)**2
    }
  }
  for(let j=0;j<n;j++){
    for(let i=0;i<n;i++)f[i]=mask[j*n+i]===seed?0:inf
    line(temp,j*n,1)
  }
  for(let i=0;i<n;i++){
    for(let j=0;j<n;j++)f[j]=temp[j*n+i]
    line(out,i,n)
  }
}

/** Bake static triangle meshes into the interaction field's 64 m square.
 * Intersect at world Y=level. Each mesh instance needs closed contours in
 * that plane. Combine contours by parity per instance and union across
 * instances. The cell sign is sampled at the node, never supersampled. */
export function bakeWaterline(roots:readonly Object3D[],size=257,level=0):Float32Array{
  if(!Number.isInteger(size)||size<32||size>1024||!Number.isFinite(level))
    throw RangeError('Expected a 32–1024 grid and finite water level')
  const mask=new Uint8Array(size*size)
  const spacing=64/(size-1)
  const rows=new Map<number,number[]>()
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  const instance=new Matrix4()
  function raster(mesh:Mesh,world:Matrix4){
    const {index,attributes}=mesh.geometry
    const count=index?.count??attributes.position?.count??0
    if(count%3)throw RangeError('Expected a triangle mesh')
    function vertex(i:number,out:Vector3){
      const id=index?index.getX(i):i
      out.fromBufferAttribute(attributes.position,id).applyMatrix4(world)
      if(Math.abs(out.y-level)<1e-9)out.y=level
      if(!Number.isFinite(out.x+out.y+out.z))throw RangeError('Invalid waterline vertex')
    }
    function edge(u:Vector3,v:Vector3){
      // Always intersect from the lower endpoint. Opposite triangle
      // windings must produce identical segment ends on a grid row.
      if(u.y<v.y)u.lerp(v,(level-u.y)/(v.y-u.y))
      else{
        const t=(level-v.y)/(u.y-v.y)
        u.set(v.x+t*(u.x-v.x),level,v.z+t*(u.z-v.z))
      }
    }
    // Suppress floating-point seams along duplicated vertices at 2π.
    const gridIndex=(x:number)=>Math.ceil((x+32)/spacing-1e-9)
    function cut(s:Vector3,p:Vector3,q:Vector3){
      edge(p,s)
      edge(q,s)
      const lo=p.z<q.z?p:q,hi=p.z<q.z?q:p
      if(hi.z===lo.z)return
      // Half-open intervals keep a shared vertex on exactly one segment.
      const first=Math.max(0,gridIndex(lo.z))
      const end=Math.min(size,gridIndex(hi.z))
      for(let j=first;j<end;j++){
        const t=(j*spacing-32-lo.z)/(hi.z-lo.z)
        const x=lo.x+t*(hi.x-lo.x)
        let row=rows.get(j)
        if(!row)rows.set(j,row=[])
        row.push(x)
      }
    }
    for(let i=0;i<count;i+=3){
      vertex(i,a);vertex(i+1,b);vertex(i+2,c)
      const A=a.y>level,B=b.y>level,C=c.y>level
      if(A===B&&B===C)continue
      if(B===C)cut(a,b,c)
      else if(A===C)cut(b,a,c)
      else cut(c,a,b)
    }
    for(const [j,row] of rows){
      if(row.length%2)throw RangeError('Open waterline on '+(mesh.name||mesh.type)+' at row '+j)
      row.sort((a,b)=>a-b)
      for(let i=0;i<row.length;i+=2){
        const left=Math.max(0,gridIndex(row[i]))
        const right=Math.min(size,gridIndex(row[i+1]))
        if(left<right)mask.fill(1,j*size+left,j*size+right)
      }
    }
    rows.clear()
  }
  for(const root of roots){
    root.updateWorldMatrix(true,true)
    root.traverse(object=>{
      const mesh=object as Mesh
      if(!mesh.isMesh)return
      const special=mesh as Mesh&{isSkinnedMesh?:boolean;isBatchedMesh?:boolean}
      if(special.isBatchedMesh)throw Error('Supply static collision meshes instead of a BatchedMesh')
      if(special.isSkinnedMesh||(mesh as InstancedMesh).morphTexture||mesh.morphTargetInfluences?.some(v=>v!==0))
        throw Error('Bake static collision meshes only')
      const batch=mesh as InstancedMesh
      if(batch.isInstancedMesh){
        for(let i=0;i<batch.count;i++){
          batch.getMatrixAt(i,instance)
          raster(mesh,instance.premultiply(mesh.matrixWorld))
        }
      }else raster(mesh,mesh.matrixWorld)
    })
  }
  return distanceFromMask(mask,size)
}

// Shared by horizontal slices of closed solids and open terrain height maps.
export function distanceFromMask(mask:Uint8Array,size:number):Float32Array{
  const spacing=64/(size-1)
  const solid=new Float32Array(mask.length),water=new Float32Array(mask.length)
  distanceTransform(mask,size,1,solid)
  distanceTransform(mask,size,0,water)
  for(let i=0;i<solid.length;i++){
    const distance=Math.min(2.5,spacing*(Math.sqrt(mask[i]?water[i]:solid[i])-.5))
    solid[i]=mask[i]?-distance:distance
  }
  return solid
}
