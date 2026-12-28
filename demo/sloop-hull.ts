import { BufferAttribute, BufferGeometry, Vector3 as V } from 'three/webgpu'

// Station, sheer half-breadth, waterline half-breadth, rocker, freeboard.
// The transom and stem rise just clear of the design waterline. Both ends
// retain finite thickness, so neither end cap needs a special welded pole.
const lines=[
  [-3.50,.862,.65,.049,.589],
  [-3.10,.962,.694,-.069,.554],
  [-2.42,1.085,.825,-.212,.534],
  [-1.53,1.173,.923,-.326,.529],
  [-.64,1.20,.95,-.38,.536],
  [.22,1.165,.904,-.367,.555],
  [1.08,1.037,.774,-.299,.583],
  [1.95,.777,.553,-.203,.635],
  [2.69,.47,.319,-.11,.695],
  [3.29,.153,.092,-.021,.762],
  [3.50,.024,.014,.046,.796],
]

// Viewed from the bow, walk counterclockwise from the keel.
export const sloopLines=lines.map(([z,beam,w,keel,top])=>{
  const datum=Math.max(0,keel+.033)
  const side=[
    new V(.52*w,keel+.19*(datum-keel),z),
    new V(.852*w,keel+.574*(datum-keel),z),
    new V(w,datum,z),
    new V(beam,top,z),
  ]
  return [new V(0,keel,z),...side,new V(0,top+.056*beam,z),
    ...side.map(p=>new V(-p.x,p.y,p.z)).reverse()]
})

/** Closed displacement body in metres. Excludes fin, bulb and rudder.
 * The 110 positions are shared by all 216 outward-facing triangles. */
export function sloopHull(){
  const vertices=new Float32Array(sloopLines.length*30),ids:number[]=[]
  for(let i=0;i<sloopLines.length;i++){
    const offset=i*10
    for(let j=0;j<10;j++){
      sloopLines[i][j].toArray(vertices,(offset+j)*3)
      if(!i)continue
      const a=offset+j,b=offset+(j+1)%10
      if(j<5)ids.push(a-10,b-10,b,a-10,b,a)
      else ids.push(a-10,b-10,a,b-10,b,a)
    }
  }
  const bow=(sloopLines.length-1)*10
  for(let i=1;i<9;i++)ids.push(0,i+1,i,bow,bow+i,bow+i+1)
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(vertices,3))
  g.setIndex(ids)
  g.computeVertexNormals()
  return g
}

export function sloopSection(z:number){
  if(!Number.isFinite(z)||z< -3.5||z>3.5)throw RangeError('Invalid sloop station')
  let i=1
  while(z>sloopLines[i][0].z)i++
  const a=sloopLines[i-1],b=sloopLines[i]
  const u=(z-a[0].z)/(b[0].z-a[0].z)
  return a.map((v,j)=>v.clone().lerp(b[j],u))
}
