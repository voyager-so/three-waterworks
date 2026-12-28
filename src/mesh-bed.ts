import { Matrix4, Vector3, type InstancedMesh, type Mesh, type Object3D } from 'three/webgpu'

export interface MeshBedOptions {
  width:number
  height:number
  /** Square cell size in metres. The grid is centred on world XZ = (0,0). */
  dx:number
  /** World elevation in metres for uncovered cells only. */
  fallback:number
  /** Ignore geometry strictly above this world Y, including overpasses. */
  ceiling?:number
  /** Highest elevation touching the closed cell square, including vertical walls. */
  conservative?:boolean
}

// Clip a convex polygon against a single axis plane. Five clips of a
// triangle need at most eight vertices. Scratch arrays are reused per bake.
function clip(src:Vector3[],n:number,dst:Vector3[],axis:'x'|'y'|'z',plane:number,sign:number){
  let count=0
  if(!n)return count
  let a=src[n-1],d=sign*(a[axis]-plane)
  for(let i=0;i<n;i++){
    const b=src[i],e=sign*(b[axis]-plane)
    if((d<0&&e>0)||(d>0&&e<0)){
      const p=dst[count++].lerpVectors(a,b,d/(d-e))
      p[axis]=plane
    }
    if(e>=0)dst[count++].copy(b)
    a=b;d=e
  }
  return count
}

/** Bake static triangle meshes into a RiverField bathymetry. X increases
 * across rows and +Z runs downstream. Heights are measured in metres.
 * The input may be an attached subtree. Refreshes its world matrices. */
export function meshBed(root:Object3D,options:MeshBedOptions):Float32Array{
  const {width:w,height:h,dx,fallback,ceiling,conservative=false}=options
  const finite=(x:number)=>Number.isFinite(x)&&Number.isFinite(Math.fround(x))
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<2||h<2||w*h>2048*2048||
      !finite(dx)||!(Math.fround(dx)>0)||!finite(Math.max(w,h)*dx)||!finite(fallback)||
      (ceiling!==undefined&&!finite(ceiling)))throw RangeError('Invalid mesh bed grid or elevation')
  const bed=new Float32Array(w*h).fill(-Infinity)
  const polygon=()=>Array.from({length:8},()=>new Vector3())
  const tri=polygon(),cut=polygon(),row=polygon(),tmp=polygon(),cell=polygon()
  const ab=new Vector3(),ac=new Vector3(),normal=new Vector3()
  const half=conservative ? .5 : 0
  const eps=1e-9
  function raster(){
    const [a,b,c]=tri
    ab.subVectors(b,a);ac.subVectors(c,a)
    normal.crossVectors(ab,ac)
    const span=Math.max(Math.abs(normal.x),Math.abs(normal.y),Math.abs(normal.z))
    if(!span||(!conservative&&Math.abs(normal.y)<=1e-12*span))return
    let p=tri,n=3
    if(ceiling!==undefined&&Math.max(a.y,b.y,c.y)>ceiling){
      n=clip(tri,3,cut,'y',ceiling,-1)
      if(!n)return
      p=cut
    }
    let loX=Infinity,loZ=Infinity,hiX=-Infinity,hiZ=-Infinity
    for(let i=0;i<n;i++){
      const {x,z}=p[i]
      loX=Math.min(loX,x);loZ=Math.min(loZ,z)
      hiX=Math.max(hiX,x);hiZ=Math.max(hiZ,z)
    }
    const x0=Math.max(0,Math.ceil(loX-half-eps)),x1=Math.min(w-1,Math.floor(hiX+half+eps))
    const z0=Math.max(0,Math.ceil(loZ-half-eps)),z1=Math.min(h-1,Math.floor(hiZ+half+eps))
    if(x0>x1||z0>z1)return
    if(!conservative){
      // Evaluate the original triangle so that intersections reduced to
      // a point or a line by the ceiling remain valid centre samples.
      const inv=-1/normal.y
      for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
        const u=((x-a.x)*ac.z-(z-a.z)*ac.x)*inv
        const v=((z-a.z)*ab.x-(x-a.x)*ab.z)*inv
        if(u < -eps||v < -eps||u+v>1+eps)continue
        const y=a.y+u*ab.y+v*ac.y,j=z*w+x
        if(y>bed[j]&&(ceiling===undefined||y<=ceiling))bed[j]=y
      }
      return
    }
    // Exact maximum of a linear height over a clipped polygon occurs
    // at a vertex. Clip each strip just once, then visit its span.
    for(let z=z0;z<=z1;z++){
      const m=clip(tmp,clip(p,n,tmp,'z',z-.5-eps,1),row,'z',z+.5+eps,-1)
      if(!m)continue
      let start=x1,end=x0
      for(let i=0;i<m;i++){
        start=Math.min(start,Math.ceil(row[i].x-.5-eps))
        end=Math.max(end,Math.floor(row[i].x+.5+eps))
      }
      for(let x=Math.max(x0,start);x<=Math.min(x1,end);x++){
        const k=clip(tmp,clip(row,m,tmp,'x',x-.5-eps,1),cell,'x',x+.5+eps,-1)
        const j=z*w+x
        for(let i=0;i<k;i++)if(cell[i].y>bed[j])bed[j]=cell[i].y
      }
    }
  }

  const local=new Matrix4(),world=new Matrix4()
  root.updateWorldMatrix(true,true)
  root.traverseVisible(object=>{
    const mesh=object as InstancedMesh
    if(!mesh.isMesh)return
    if((mesh as Mesh & {isSkinnedMesh?:boolean}).isSkinnedMesh||'isBatchedMesh' in mesh||
      mesh.morphTargetInfluences?.some(v=>v!==0)||mesh.morphTexture)
      throw TypeError('Bake mesh deformation or batches into static triangles first')
    const {geometry,material}=mesh
    const pos=geometry.getAttribute('position'),index=geometry.index
    if(!pos)return
    const count=index?.count??pos.count
    if(pos.itemSize<3||!Number.isInteger(pos.count)||index&&index.itemSize!==1)
      throw TypeError('Expected CPU-readable triangle geometry')
    const {start,count:length}=geometry.drawRange
    const range=(a:number,b:number)=>{
      if(!Number.isSafeInteger(a)||a<0||b<0||(!Number.isSafeInteger(b)&&b!==Infinity))
        throw RangeError('Invalid geometry draw range')
    }
    range(start,length)
    function draw(first:number,last:number){
      for(let i=first;i+2<last;i+=3){
        for(let k=0;k<3;k++){
          const j=index?index.getX(i+k):i+k
          if(!Number.isInteger(j)||j<0||j>=pos.count)throw RangeError('Invalid triangle index')
          const p=tri[k].fromBufferAttribute(pos,j).applyMatrix4(world)
          if(!finite(p.x)||!finite(p.y)||!finite(p.z))throw RangeError('Invalid mesh position')
          p.x=p.x/dx+(w-1)*.5
          p.z=p.z/dx+(h-1)*.5
        }
        raster()
      }
    }
    const instances=mesh.isInstancedMesh?mesh.count:1
    if(!Number.isInteger(instances)||instances<0||mesh.isInstancedMesh&&instances>mesh.instanceMatrix.count)
      throw RangeError('Invalid instance count')
    for(let i=0;i<instances;i++){
      if(mesh.isInstancedMesh){
        mesh.getMatrixAt(i,local)
        world.multiplyMatrices(mesh.matrixWorld,local)
      }else world.copy(mesh.matrixWorld)
      if(Array.isArray(material)){
        for(const g of geometry.groups){
          if(!material[g.materialIndex??0]?.visible)continue
          range(g.start,g.count)
          draw(Math.max(start,g.start),Math.min(count,start+length,g.start+g.count))
        }
      }else if(material.visible)draw(start,Math.min(count,start+length))
    }
  })
  for(let i=0;i<bed.length;i++)if(bed[i]===-Infinity)bed[i]=fallback
  return bed
}
