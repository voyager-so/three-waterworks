import { Box3, Matrix4, Vector3, type Mesh, type Object3D } from 'three/webgpu'

// Use the largest mesh crossing the local origin's height. A cabin, keel
// or raised deck should not enlarge the hole in the water.
export function floatMask(object:Object3D){
  const inverse=object.matrixWorld.clone().invert(),transform=new Matrix4()
  const bounds=new Box3()
  let hull:Mesh|undefined,area=0
  object.traverse(child=>{
    const mesh=child as Mesh
    if(!mesh.isMesh||!mesh.geometry.boundingBox)return
    const box=mesh.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse,mesh.matrixWorld))
    const score=(box.max.x-box.min.x)*(box.max.z-box.min.z)
    if(box.min.y<=0&&box.max.y>=0&&box.max.y>box.min.y&&score>area){
      hull=mesh
      bounds.copy(box)
      transform.multiplyMatrices(inverse,mesh.matrixWorld)
      area=score
    }
  })
  if(!hull)return
  const geometry=(hull as Mesh).geometry
  const position=geometry.getAttribute('position'),index=geometry.index
  const a=new Vector3(),b=new Vector3(),point=new Vector3()
  const vertex=(out:Vector3,i:number)=>out.fromBufferAttribute(position,index?index.getX(i):i).applyMatrix4(transform)
  // Keep at most sixteen extreme points of each section. Joining points
  // on the hull cuts corners inward, unlike a bounding box.
  function section(y:number){
    const directions=Array.from({length:16},(_,i)=>{
      const angle=(i+.5)*Math.PI/8
      return {x:Math.cos(angle),z:Math.sin(angle),best:-Infinity,hit:new Vector3()}
    })
    for(let i=0;i+2<(index?.count??position.count);i+=3){
      vertex(a,i+2)
      for(let j=i;j<i+3;j++){
        vertex(b,j)
        if((a.y<y)!==(b.y<y)){
          point.lerpVectors(a,b,(y-a.y)/(b.y-a.y))
          for(const d of directions){
            const score=d.x*point.x+d.z*point.z
            if(score>d.best){d.best=score;d.hit.copy(point)}
          }
        }
        a.copy(b)
      }
    }
    return directions.filter(d=>Number.isFinite(d.best)).map(d=>d.hit)
  }
  const height=bounds.max.y-bounds.min.y
  const low=bounds.min.y+.05*height,high=bounds.max.y-.05*height
  const bottom=section(low),top=section(high)
  if(!bottom.length||!top.length)return
  // Interpolate support distances along the side walls. Each section
  // contributes its edge normals, so a flared bow narrows below the deck.
  const planes:{x:number;z:number;offset:number;slope:number}[]=[]
  for(const ring of [bottom,top]){
    const support=(points:Vector3[],x:number,z:number)=>Math.max(...points.map(p=>p.x*x+p.z*z))
    for(let i=0;i<ring.length;i++){
      const p=ring[i],q=ring[(i+1)%ring.length]
      const dx=q.x-p.x,dz=q.z-p.z,length=Math.hypot(dx,dz)
      if(length<1e-6)continue
      const x=dz/length,z=-dx/length
      if(planes.some(n=>Math.hypot(n.x-x,n.z-z)<1e-5))continue
      const start=support(bottom,x,z),slope=(support(top,x,z)-start)/(high-low)
      planes.push({x,z,slope,offset:start-slope*low-.001})
    }
  }
  if(planes.length>=3)return {planes,low,high}
}
