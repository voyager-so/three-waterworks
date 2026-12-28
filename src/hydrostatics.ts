import { Vector3, type BufferGeometry, type Matrix4 } from 'three/webgpu'

export interface HydrostaticOptions {
  /** kg/m³, defaults to fresh water. */
  density?:number
  /** Downward acceleration in m/s². */
  gravity?:number
}

export interface HydrostaticResult {
  /** World-space pressure force (N) and moment about the given centre (N·m). */
  force:Vector3
  torque:Vector3
  /** Signed displacement from the vertical pressure integral, in m³. */
  volume:number
  wetArea:number
  /** Area-weighted world centroid, or the supplied centre of mass when dry. */
  wetCentroid:Vector3
}

const defaults:HydrostaticOptions={}

function next(i:number){return i%3===2?i-2:i+1}

// Exact welding keeps split normals and UV seams from multiplying wave
// samples. Never merge nearly coincident surfaces with an arbitrary epsilon.
function readHull(geometry:BufferGeometry){
  const p=geometry.getAttribute('position'),index=geometry.getIndex()
  const count=index?.count??p?.count
  if(!p||p.itemSize!==3||index&&index.itemSize!==1||!Number.isSafeInteger(count)||count<12||count%3)
    throw RangeError('Expected a triangle hull')
  const vertices:Vector3[]=[],weld=new Map<string,number>()
  const ids=new Uint32Array(count)
  for(let i=0;i<count;i++){
    const j=index?index.getX(i):i
    if(!Number.isInteger(j)||j<0||j>=p.count)throw RangeError('Invalid hull index')
    const x=p.getX(j),y=p.getY(j),z=p.getZ(j)
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw RangeError('Invalid hull vertex')
    const key=x+','+y+','+z
    let id=weld.get(key)
    if(id===undefined){
      id=vertices.length
      vertices.push(new Vector3(x,y,z))
      weld.set(key,id)
    }
    ids[i]=id
  }
  // Pair opposite directed edges. A second forward half-edge means
  // inconsistent winding or more than two faces sharing an edge.
  const edges=new Map<number,number>(),twin=new Int32Array(count)
  const n=vertices.length
  for(let i=0;i<count;i++){
    const a=ids[i],b=ids[next(i)]
    if(a===b||edges.has(a*n+b))throw RangeError('Degenerate or inconsistent hull edges')
    edges.set(a*n+b,i)
  }
  for(let i=0;i<count;i++){
    const reverse=edges.get(ids[next(i)]*n+ids[i])
    if(reverse===undefined)throw RangeError('Open hull edge')
    twin[i]=reverse
  }
  const visited=new Uint8Array(count),seen=new Uint8Array(n)
  for(let i=0;i<count;i++)if(!visited[i]){
    if(seen[ids[i]])throw RangeError('Non-manifold hull vertex')
    seen[ids[i]]=1
    let j=i
    do{visited[j]=1;j=next(twin[j])}while(j!==i)
  }
  // Test each closed shell independently. Shift to a nearby origin before
  // taking triple products, including for meshes authored off centre.
  visited.fill(0)
  const normal=new Vector3(),edge=new Vector3()
  let localVolume=0
  for(let i=0;i<count;i+=3)if(!visited[i]){
    const origin=vertices[ids[i]],stack=[i]
    let six=0
    while(stack.length){
      const k=stack.pop()!
      if(visited[k])continue
      visited[k]=1
      const a=vertices[ids[k]],b=vertices[ids[k+1]],c=vertices[ids[k+2]]
      normal.subVectors(b,a).cross(edge.subVectors(c,a))
      if(!(normal.lengthSq()>0))throw RangeError('Degenerate hull triangle')
      six+=normal.dot(edge.subVectors(a,origin))
      for(let j=k;j<k+3;j++)stack.push(twin[j]-twin[j]%3)
    }
    if(!(six>0&&Number.isFinite(six)))throw RangeError('Hull shells must face outward')
    localVolume+=six/6
  }
  return {vertices,ids,localVolume}
}

/** Snapshot all triangles of a closed outward proxy. The returned evaluator
 * borrows no geometry or GPU resources. Its result is overwritten in place. */
export function createHydrostatics(geometry:BufferGeometry){
  const {vertices,ids,localVolume}=readHull(geometry)
  const world=vertices.map(()=>new Vector3()),depth=new Float64Array(vertices.length)
  const poly=Array.from({length:4},()=>new Vector3()),d=new Float64Array(4)
  const area=new Vector3(),edge=new Vector3(),sum=new Vector3(),first=new Vector3()
  const force=new Vector3(),torque=new Vector3(),wetCentroid=new Vector3()
  const result:HydrostaticResult={force,torque,wetCentroid,volume:0,wetArea:0}
  let orientation=1

  function integrate(a:Vector3,b:Vector3,c:Vector3,ha:number,hb:number,hc:number){
    const h=ha+hb+hc
    area.subVectors(b,a).cross(edge.subVectors(c,a)).multiplyScalar(-.5*orientation)
    const size=area.length()
    result.wetArea+=size
    sum.addVectors(a,b).add(c)
    wetCentroid.addScaledVector(sum,size/3)
    // area points inwards. Integral of barycentric lambda_i is A/3,
    // lambda_i lambda_j gives A/12 (A/6 on the diagonal).
    force.addScaledVector(area,h/3)
    first.copy(sum).multiplyScalar(h).addScaledVector(a,ha).addScaledVector(b,hb).addScaledVector(c,hc)
    torque.addScaledVector(first.cross(area),1/12)
  }

  function evaluate(matrix:Matrix4,centerOfMass:Vector3,height:(x:number,z:number)=>number,
      options:HydrostaticOptions=defaults){
    const m=matrix.elements,{density=1000,gravity=9.81}=options
    const cx=centerOfMass.x,cy=centerOfMass.y,cz=centerOfMass.z
    if(!(density>0&&gravity>=0&&Number.isFinite(density)&&Number.isFinite(density*gravity)))
      throw RangeError('Invalid hydrostatic fluid')
    const scale=Math.hypot(m[0],m[1],m[2])*Math.hypot(m[4],m[5],m[6])*Math.hypot(m[8],m[9],m[10])
    const det=matrix.determinant()
    if(!Number.isFinite(cx)||!Number.isFinite(cy)||!Number.isFinite(cz)||!m.every(Number.isFinite)||
       m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1||!Number.isFinite(det)||!(Math.abs(det)>1e-12*scale))
      throw RangeError('Expected finite centre and invertible affine hull transform')
    orientation=Math.sign(det)
    let minimum=Infinity,reference=0
    // Keep moment arms relative to COM. Subtract world translations before
    // adding local offsets to preserve detail far from the world origin.
    const tx=m[12]-cx,ty=m[13]-cy,tz=m[14]-cz
    for(let i=0;i<vertices.length;i++){
      const {x,y,z}=vertices[i]
      const u=m[0]*x+m[4]*y+m[8]*z,v=m[1]*x+m[5]*y+m[9]*z,w=m[2]*x+m[6]*y+m[10]*z
      world[i].set(tx+u,ty+v,tz+w)
      const surface=height(m[12]+u,m[14]+w)
      if(!i)reference=surface
      const h=(surface-reference)-v
      if(!Number.isFinite(surface)||!Number.isFinite(h))throw RangeError('Invalid water height or transformed hull')
      depth[i]=h
      minimum=Math.min(minimum,h)
    }
    force.setScalar(0)
    torque.setScalar(0)
    wetCentroid.setScalar(0)
    result.wetArea=0
    // Uniform pressure has zero force and moment over a closed shell.
    // Preserve even small depth differences under a large static head.
    const level=reference-m[13],full=level+minimum>0
    for(let i=0;i<vertices.length;i++)depth[i]+=full?-minimum:level
    for(let i=0;i<ids.length;i+=3){
      // Only waterline triangles need edge clipping. Keep the original
      // winding and integration order for every fully submerged face.
      const a=ids[i],b=ids[i+1],c=ids[i+2]
      const ha=depth[a],hb=depth[b],hc=depth[c]
      if(full||ha>0&&hb>0&&hc>0){
        integrate(world[a],world[b],world[c],ha,hb,hc)
        continue
      }
      if(ha<=0&&hb<=0&&hc<=0)continue
      let n=0
      for(let j=i;j<i+3;j++){
        const a=ids[j],b=ids[next(j)],ha=depth[a],hb=depth[b]
        if(ha>0){
          poly[n].copy(world[a])
          d[n++]=ha
        }
        if((ha>0)!==(hb>0)){
          poly[n].lerpVectors(world[a],world[b],ha/(ha-hb))
          d[n++]=0
        }
      }
      for(let j=1;j<n-1;j++)integrate(poly[0],poly[j],poly[j+1],d[0],d[j],d[j+1])
    }
    if(result.wetArea>0)wetCentroid.multiplyScalar(1/result.wetArea)
    wetCentroid.x+=cx
    wetCentroid.y+=cy
    wetCentroid.z+=cz
    result.volume=force.y
    force.multiplyScalar(density*gravity)
    torque.multiplyScalar(density*gravity)
    if(!Number.isFinite(result.wetArea)||!Number.isFinite(result.volume)||
       !Number.isFinite(force.lengthSq())||!Number.isFinite(torque.lengthSq())||
       !Number.isFinite(wetCentroid.lengthSq()))throw RangeError('Hydrostatic integration overflow')
    return result
  }

  return {evaluate,vertexCount:vertices.length,triangleCount:ids.length/3,localVolume}
}
