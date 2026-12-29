import {BufferAttribute,BufferGeometry,Color,Mesh,Vector3 as V,type Scene} from 'three/webgpu'
import {ridgeDrift} from './fjord-drift'
import {Batch} from './assets-geometry'
import {clearanceMap} from './assets-camera'
import {bakeAlpenglow,fjordMaterial} from './fjord-light'

const {cos,sin,PI,abs,exp}=Math
const tau=2*PI
const sat=(x:number)=>Math.max(0,Math.min(1,x))
const ridge=(x:number)=>1-4*abs(x-Math.floor(x)-.5)
const frost=(v:number)=>new Color(v,v,v)

// Split the longest edges first so the neighbouring face inserts the
// same midpoint even along a sharp crease. The displacement depends
// only on that point and span, keeping the skyline and ice watertight.
function erode(batch:Batch,ice:boolean,a:V,b:V,c:V,u:Color,v:Color,w:Color):void{
  const ab=a.distanceToSquared(b),bc=b.distanceToSquared(c),ca=c.distanceToSquared(a)
  if(bc>ab&&bc>=ca)return erode(batch,ice,b,c,a,v,w,u)
  if(ca>ab)return erode(batch,ice,c,a,b,w,u,v)
  const span=Math.sqrt(ab)
  const scale=ice?1.12:Math.max(2.6,.024*Math.hypot((a.x+b.x)/2,(a.z+b.z)/2))
  if(span<scale){
    batch.vertex(a,u);batch.vertex(b,v);batch.vertex(c,w)
    return
  }
  const m=new V().addVectors(a,b).multiplyScalar(.5)
  const hue=u.clone().lerp(v,.5)
  // Exposed ridgelines fracture across the slope. Glacial rifts
  // run vertically, with smaller chips at the edge of the crown.
  const crack=sin(m.x*4.32+m.z*6.1+.31*m.y)*cos(m.z*1.7-.16*m.y)
  const flake=sin(m.y*7.3+m.x*4.5-m.z*6.3)
  const r=span*(ice?.091:.144)*sat((m.y+1)*.54)
  m.y+=r*(ice?.64*flake:crack+.33*flake)
  m.z+=r*(ice?crack+.24*flake:.34*flake)
  m.x+=r*.51*crack
  erode(batch,ice,a,m,c,u,hue,w)
  erode(batch,ice,m,b,c,hue,v,w)
}

/** Three arcs of serrated ridgelines and a hanging tidewater glacier.
 * Distances in metres. The interaction domain stays open for drifting ice. */
export function createFjord(scene:Scene,spindrift=false,calve=false){
  const summits:V[]=[]
  const mountain=new Batch(62000),glacier=new Batch(35000)
  let seed=9506
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296

  // Angles from -Z toward -X. The notch at .807 radians follows the sun.
  // Outlying spurs reach the water before the sharply eroded high cirques.
  function range(layer:number,columns:number,rows:number){
    const radius=[319,124,59][layer],run=[157,127,61][layer]
    const previous:V[]=[],seam:V[]=[]
    let prevSnow:Color[]=[]
    const first=layer===2?1.118:-.69
    const arc=layer===2?4.61:tau
    for(let i=0;i<=columns;i++){
      const a=layer<2&&i===columns?first:first+arc*i/columns
      const peak=(center:number,width:number)=>exp(-(abs((a-center)/width)**1.31))
      const notch=1-.84*peak(.817,.212)
      const mass=.53+.18*sin(5*a+layer)+.08*sin(11*a+3*layer)+.16*ridge(a*3.46+layer)
      const height=[
        (55+mass*72+55*peak(.583,.111)+37*peak(1.03,.154))*notch,
        (mass*42+47*peak(.312,.164)+21*peak(.55,.129)+51*peak(1.26,.159))*notch,
        (mass*36+16*peak(1.39,.143))*sat((a-first)*5.2)*sat((first+arc-a)*6),
      ][layer]
      const row:V[]=[],snow:Color[]=[]
      for(let j=0;j<=rows;j++){
        const f=j/rows
        const offset=f+.022*sin(22*a+2*f)+.014*ridge(a*13+layer)
        const u=a+.043*sin(5*a+layer)*(1-f)+.008*sin(f*11+a*23)
        // Drainage channels and buttresses share one warped coordinate.
        // Carry a feature over many elevation bands instead of wrinkling
        // every row independently.
        const basin=u+.014*sin(37*u+layer+f)+.004*sin(91*u+f*2)
        const tor=.106*ridge(basin*4.18+layer)+.047*ridge(basin*10.34+offset*.27)+.028*ridge(u*24.41+.23*f)
        const rift=.068*abs(sin(39*basin+1.74*f)+.5*sin(101*u+f*5))
        const profile=Math.pow(Math.max(0,offset),1.35)
        const h=j===0?-4:height*(profile*(.99+tor)+Math.sqrt(f)*(.83*tor+rift-.044)+(.018+.026*f)*(random()-.5))-1.9
        const dip=.029*ridge(f*3.22-.26*sin(11*a)+.24*tor)
        const ramp=layer===2?.7*f+.16*Math.pow(f,3):f
        const r=radius+run*(ramp+.113*sin(5*a+1.93*layer)+.038*sin(27*a+2*f)+tor*.52+dip)
        row.push(new V(-sin(a)*r,h,-cos(a)*r))
        snow.push(frost(sat(.075+Math.max(0,h)*.0091+rift*1.45+.088*ridge(basin*15+f)+.076*(random()-.5))))
      }
      if(spindrift&&layer===1)summits.push(row[rows])
      if(i===0)seam.push(...row)
      if(layer<2&&i===columns)for(let j=0;j<=rows;j++)row[j]=seam[j]
      if(i>0)for(let j=1;j<=rows;j++){
        const a=previous[j-1],b=row[j-1],c=row[j],d=previous[j]
        const va=prevSnow[j-1],vb=snow[j-1],vc=snow[j],vd=prevSnow[j]
        if(calve){
          erode(mountain,false,a,b,c,va,vb,vc)
          erode(mountain,false,c,d,a,vc,vd,va)
        }else{
          mountain.vertex(a,va);mountain.vertex(b,vb);mountain.vertex(c,vc)
          mountain.vertex(c,vc);mountain.vertex(d,vd);mountain.vertex(a,va)
        }
      }
      for(let j=0;j<=rows;j++)previous[j]=row[j]
      prevSnow=snow
    }
  }
  range(0,384,12)
  range(1,648,28)
  range(2,448,16)

  // Inset the foot of the cliff. The last intact band recedes into the
  // ice field behind a jumble of detached, tilted blocks and blue crevasses.
  const front=(x:number)=>-52+.28*x+3.2*sin(.145*x)-.0094*x*x
  const crest=(x:number)=>6.9+5.3*exp(-((x-1)**2)/62)+1.67*sin(x*.34)+.91*sin(x*1.23)
  const lo=-15,hi=59
  let prev:V[]=[]
  for(let i=0;i<=174;i++){
    const x=lo+(hi-lo)*i/174
    const base=front(x)-2.1
    const h=(crest(x)+.94*ridge(x*.318))*sat((x-lo)*.34)
    const q:V[]=[]
    for(let j=0;j<16;j++){
      const f=j/15
      const y=h*f-3*(1.-f)+.16*random()
      const z=base+1.16*ridge(.323*x)+.48*ridge(.82*x+f*.41)+.19*random()+2.26*f
      q.push(new V(x,y,z))
    }
    for(let j=1;j<=11;j++){
      const y=h+(j*.21+.47*ridge(.2*x+j*.4)+.26*random())*sat((x-lo)*.34)
      q.push(new V(x,y,base-j*1.74))
    }
    q.push(new V(x,-3,base-19.14))
    if(i>0)for(let k=1;k<q.length;k++){
      const v=sat(.15+.42*sat(k/16)+.17*sin(1.31*x)+.24*random()+.28*Number(k>15))
      glacier.quad(prev[k-1],q[k-1],q[k],prev[k],frost(v))
    }
    prev=q
  }
  function serac(x:number,z:number,width:number,depth:number,h:number,lean:number){
    const n=8
    const phase=random()*tau
    const rough=Array.from({length:n},()=>.77+.44*random())
    const rake=random()*1.19-.595
    const crown=.81+.19*random()
    const notch=Array.from({length:n},()=>1.24*random()**3-.56)
    const widthVariation=random()*.146
    const levels=[[.0,.81],[.26,.87],[.38,.94],[.62,1],[.75,1.03],[.948,1.02],[1,.99-widthVariation]]
    let ring:V[]=[],prior=0
    for(const [f,w] of (h>2.21?levels:[levels[0],levels[2],levels[4],levels[6]])){
      const next:V[]=[]
      for(let i=0;i<n;i++){
        const a=i*tau/n+phase+.08*random()
        const r=rough[i]*(w+.13*(random()-.5))
        const y=f*h-2.35*(1-f)+rake*cos(a)*width+.19*random()+notch[i]*f*sat(h*.32)
        const block=(v:number)=>Math.sign(v)*Math.pow(abs(v),.63)
        next.push(new V(x+r*width*block(cos(a))+f*lean,y,z+r*depth*block(sin(a))+f*depth*.66))
      }
      if(f>0)for(let i=0;i<n;i++){
        const k=(i+1)%n
        const shade=.08+.32*sin(i+phase)+.14*rough[i]+.06*random()
        const low=frost(shade+.64*prior),high=frost(shade+.64*f)
        if(calve){
          erode(glacier,true,ring[i],next[i],next[k],low,high,high)
          erode(glacier,true,next[k],ring[k],ring[i],high,low,low)
        }else{
          glacier.vertex(ring[i],low);glacier.vertex(next[i],high);glacier.vertex(next[k],high)
          glacier.vertex(next[k],high);glacier.vertex(ring[k],low);glacier.vertex(ring[i],low)
        }
      }
      prior=f
      ring=next
    }
    const apex=new V(x+lean,h-.082*width,z+.57*depth)
    const cap=frost(crown)
    for(let i=0;i<n;i++){
      const q=ring[(i+1)%n]
      if(calve)erode(glacier,true,apex,q,ring[i],cap,cap,cap)
      else glacier.tri(apex,q,ring[i],cap)
    }
  }
  for(let i=0;i<71;i++){
    const x=lo+70*random(),r=.47+random()*2.17
    const h=crest(x)*(.53+.58*random())*sat((x-lo+.6)*.26)
    serac(x,front(x)+r*random(),r,r*(.74+random()),h,.86-1.79*random())
  }
  serac(-7.8,-51,2.21,3.69,10.16,-1.63)
  serac(-4.9,-50,1.11,2.12,9.31,-.91)
  serac(-1.6,-48,2.59,2.03,13.51,-.96)
  serac(2.8,-46,2.06,1.79,12.16,-1.18)
  // Scales of fresh, paler ice shearing against the scoured wall.
  for(let i=0;i<49;i++){
    const x=-12.8+random()*42
    const r=.28+random()*.91
    serac(x,front(x)+3.04+random()*1.26,r,r*.83,crest(x)*(.28+.49*random()),-.68*r)
  }
  for(let i=0;i<98;i++){
    const x=-19+random()*63,r=.276+1.43*random()**2
    serac(x,Math.min(-35.93,front(x)+4.3+random()*9),r,r*.74,r*(.41+1.1*random()),-.34*r)
  }

  serac(-4.22,-46.8,2.04,1.94,10.37,-3.64)
  serac(-2.62,-45.1,1.73,1.76,6.44,-1.39)
  serac(7.86,-41.5,2.97,3.11,8.14,-2.49)
  serac(11.33,-42.83,2.71,2.39,9.06,-1.09)
  const first=glacier.vertexCount
  serac(5.27,-41.3,3.57,2.39,8.36,-3.07)
  const terrain=mountain.geometry(false),ice=glacier.geometry(false)
  bakeAlpenglow(terrain,ice)
  function detach(){
    const g=new BufferGeometry()
    for(const [id,a] of Object.entries(ice.attributes)){
      g.setAttribute(id,new BufferAttribute(a.array.slice(first*a.itemSize),a.itemSize))
    }
    ice.setDrawRange(0,first)
    const mesh=new Mesh(g,fjordMaterial(true))
    mesh.name='Breaking serac'
    mesh.frustumCulled=false
    scene.add(mesh)
    return mesh
  }
  const block=calve?detach():null
  const granite=new Mesh(terrain,fjordMaterial(false)),tongue=new Mesh(ice,fjordMaterial(true))
  granite.name='Fjord skyline'
  tongue.name='Calving face'
  scene.add(granite,tongue)
  const rockFloor=clearanceMap(terrain,3.4),iceFloor=clearanceMap(ice,3.4)
  const peaks=summits.filter((p,i)=>p.y>21&&[-2,-1,1,2].every(k=>p.y>(summits[i+k]?.y??Infinity)))
  const drift=spindrift?ridgeDrift(scene,peaks):null
  let disposed=false
  return {
    block,
    update(t:number,enabled=true){drift?.update(t,enabled)},
    cameraFloor:(x:number,z:number)=>Math.max(.92,rockFloor(x,z),iceFloor(x,z)),
    dispose(){
      if(disposed)return
      disposed=true
      drift?.dispose()
      for(const m of [granite,tongue,block]){
        if(!m)continue
        m.removeFromParent()
        m.material.dispose()
        m.geometry.dispose()
      }
    },
  }
}
