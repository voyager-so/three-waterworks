import {addRanges} from './ranges'
import { Color, DoubleSide, Mesh, MeshBasicNodeMaterial, Vector3 as V, type Node } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, vec2, wgsl, wgslFn } from 'three/tsl'
import { Batch } from './assets-geometry'
import { SUN } from '../src/waves'

const tau=2*Math.PI
const v=(x:number,y:number,z:number)=>new V(x,y,z)

// Keep the racing lines clear at each gate. Inner drums fly the
// chequered pennant and outer drums carry the high-visibility daymark.
export const gateMarks=[-.41,-2.58,1.76].flatMap(a=>[9.7,21.8].map(r=>({
  x:r*Math.cos(a),z:r*Math.sin(a),flag:r<15,
})))

// Outer pairs leave a 16 m lane. Rock clusters use the same footprints
// for the visible talus and the driver's collision chart.
export const sprintMarks=[...gateMarks,...Array.from({length:7},(_,i)=>{
  const a=i*tau/7+.21
  const centre=61+11*Math.cos(a*3)
  return [centre-8,centre+8].map(r=>({x:r*Math.cos(a),z:r*Math.sin(a),flag:r<centre}))
}).flat()]
export const skerries=[[37,17,5],[-26,-53,4.7],[-49,33,6],[11,83,4]].flatMap(([x,z,r])=>[
  {x,z,radius:r},{x:x+r,z:z-.5*r,radius:.65*r},{x:x-r,z:z+.25*r,radius:.48*r},
])

export function raceBuoy(flag:boolean){
  const b=new Batch(512)
  const band=(y:number,h:number,r:number,end:number,color:number)=>
    b.rod(v(0,y,0),v(0,y+h,0),r,color,end,12)
  const paint=flag?0xff5b07:0xffcf15
  band(-.19,.39,.294,.374,0x19223a)
  band(.2,.31,.374,.323,paint)
  band(.51,.143,.323,.299,0xfffaee)
  band(.653,.29,.299,.246,paint)
  band(.943,.116,.246,.154,0x273343)
  if(flag){
    band(1.059,1.16,.018,.015,0xe9dccb)
    const at=(i:number,j:number)=>v(.163*i,2.18-.134*j-.085*Math.sin(.72*i),
      .077*i+.09*Math.sin(i+.65*j))
    for(let i=0;i<6;i++)for(let j=0;j<4;j++){
      b.quad(at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1),(i+j)%2?0xfffbf0:0x0d1621)
    }
  }else band(1.059,.171,.097,.061,0xff3006)
  return b.geometry()
}

// A pair of tilted projections across the strata keeps cracks aligned over
// triangle edges. Filter the fine fissures before they alias on the horizon.
const shale=wgsl(`
fn raceStoneHash(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.1071,.1137,.0973));
  q+=dot(q,q.yzx+19.81);
  return fract((q.x+q.y)*q.z);
}
fn raceStone(p:vec2f)->f32{
  let cell=floor(p);
  let f=fract(p);
  let w=f*f*(3.-2.*f);
  return mix(mix(raceStoneHash(cell),raceStoneHash(cell+vec2f(1.,0.)),w.x),
             mix(raceStoneHash(cell+vec2f(0.,1.)),raceStoneHash(cell+1.),w.x),w.y)-.5;
}`)
const weather=wgslFn(`fn raceCoast(p:vec3f,c:vec3f,eye:vec2f)->vec3f{
  let pixel=max(length(dpdx(p)),length(dpdy(p)));
  let uv=vec2f(dot(p.xz,vec2f(.55,.84)),p.y+dot(p.xz,vec2f(.098,-.17)));
  let crossDip=vec2f(dot(p.xz,vec2f(.85,-.53))+.32*p.y,p.y-.21*uv.x);
  let mass=raceStone(crossDip*vec2f(.66,.45));
  let joint=raceStone(uv*vec2f(1.5,.36)+.75*mass);
  let beds=raceStone(uv*vec2f(.92,3.3)+vec2f(mass,.48*joint));
  let grit=raceStone(crossDip*vec2f(6.7,14.3)+.32*beds)*(1.-smoothstep(.018,.142,pixel));
  let cleft=1.-smoothstep(.007,.043+.55*pixel,abs(joint+.24*beds));
  let ledge=smoothstep(.17,.33,beds+.39*grit);
  let rough=.54*mass+.34*joint+.65*beds+.72*grit;
  let salt=1.-smoothstep(.016,.081+pixel,abs(p.y-.94-.28*joint-.13*beds));
  let wet=1.-smoothstep(.29,1.2,p.y+.36*joint);
  let stain=1.-smoothstep(28.,108.,length(p.xz-eye));
  let shrubs=smoothstep(-.16,.28,.58*joint+.52*mass+.47*beds+.53*grit)*smoothstep(1.4,5.,p.y);
  let albedo=mix(c,c*vec3f(.21,.33,.38),shrubs);
  let stone=albedo*max(.19,1.+rough-.51*cleft+.28*ledge)*mix(1.,.39,wet);
  let crust=vec3f(.136,.10,.074)*salt*(.32+.62*grit);
  let mist=1.-exp(-.0012*length(p.xz-eye)*(.5+exp(-.41*max(p.y,0.))));
  return mix(mix(c,stone+crust,stain),vec3f(.44,.176,.113),mist);
}`,[shale])

// Bake broad-scale lighting on the inner shelf per vertex,
// leaving short-scale grain and the dark intertidal zone to the shader.
export function buildHeadlands(wide=false,detailed=false){
  const b=new Batch(12800)
  const sun=new V(...SUN.sunset).normalize()
  const haze=new Color(0xed9975)
  let seed=215
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  const normal=new V(),temp=new V(),tint=new Color()
  function granite(p:V,n:V){
    const key=Math.max(0,n.dot(sun))
    const light=(.82+.31*rand())*(.86+.36*n.y)
    tint.setRGB(.027,.044,.082).multiplyScalar(light)
    tint.r+=.44*key*key
    tint.g+=.17*key*key
    tint.b+=.062*key*key
    tint.lerp(haze,.022+.029*Math.max(0,n.y))
    b.vertex(p,tint)
  }
  function rock(a:V,c:V,d:V){
    normal.subVectors(c,a).cross(temp.subVectors(d,a)).normalize()
    if(normal.dot(a)>0)normal.negate()
    for(const p of [a,c,d])granite(p,normal)
  }
  function talus(base:V,r:number){
    const top=base.clone().add(v(.18*r,1.23*r,.13*r))
    const rim=Array.from({length:6},(_,j)=>{
      const a=j*tau/6+.21*rand()
      return base.clone().add(v(Math.cos(a)*r,(.33+rand()*.65)*r,.79*Math.sin(a)*r))
    })
    for(let i=0;i<6;i++){
      const p=rim[i],q=rim[(i+1)%6]
      const low=(p:V)=>v(p.x,-1.55,p.z)
      rock(p,q,top)
      rock(p,low(p),q)
      rock(q,low(p),low(q))
    }
  }
  function fir(base:V,h:number){
    const lean=.049+.126*rand(),slope=.14+.12*rand()
    // A broken skirt of windward boughs and a narrower leader.
    const axis=(u:number)=>base.clone().add(v(h*lean*u,h*u,0))
    const phase=base.x+base.z
    const branches=detailed?28:12
    for(let k=0;k<branches;k++){
      const a=phase+2.4*k,t=k/(branches+1)
      const reach=h*slope*(1-t)**.6*(.91+.37*Math.cos(3*a))
      const tip=axis(t).add(v(Math.cos(a)*reach,-.46*reach,Math.sin(a)*reach))
      b.tri(axis(t-.12),tip,axis(Math.min(1,t+.34)),k%3?0x32242c:0x513637)
    }
  }

  function shelf(){
    const n=detailed?(wide?803:618):(wide?563:296)
    const levels=[-.34,.015,.079,.15,.33,.40,.64,.72,.90,1]
    const rows:V[][]=[]
    for(let i=0;i<n;i++){
      const a=tau*i/n
      const c=Math.cos(a),s=Math.sin(a)
      const facing=c*sun.x+s*sun.z
      const gap=Math.max(0,Math.min(1,(.963-facing)*6))
      const radius=(wide?128:43)+4*Math.sin(6*a)+2.7*Math.sin(13*a)+rand()*.55
      const terrain=.52+.23*Math.cos(5*a)+.107*Math.sin(17*a)+.057*rand()+.052*Math.sin(42*a)+.028*Math.cos(97*a)
      // The chase camera looks past the inside of the turn. Offset the
      // rocky sill from the sun bearing to keep its reflection in view.
      const sill=detailed&&!wide?(1-gap)*Math.max(0,Math.min(1,(.987-Math.cos(a+2.145))*37)):0
      const high=(wide?24:13.7)*terrain*gap-.65+sill*(1.1+2.4*terrain+.28*Math.sin(53*a))
      rows.push(levels.map(y=>{
        const r=radius+Math.max(0,y)*9+rand()*.53+1.32*Math.sin(y*20+2*a)
        return v(c*r,y<0?-4:high*y+(rand()-.18)*.48,s*r)
      }))
    }
    const last=levels.length-1
    const normals=rows.map((row,i)=>row.map((p,j)=>{
      const tangent=rows[(i+1)%n][j].clone().sub(rows[(i+n-1)%n][j])
      const vertical=row[Math.min(last,j+1)].clone().sub(row[Math.max(0,j-1)])
      const nrm=tangent.cross(vertical).normalize()
      return nrm.dot(p)>0?nrm.negate():nrm
    }))
    for(let i=0;i<n;i++){
      const next=(i+1)%n,a=rows[i],c=rows[next]
      const emit=(i:number,j:number)=>granite(rows[i][j],normals[i][j])
      for(let j=1;j<a.length;j++){
        emit(i,j-1);emit(i,j);emit(next,j)
        emit(i,j-1);emit(next,j);emit(next,j-1)
      }
      if(a[last].y<1)continue
      if(rand()<.27){
        const base=a[1].clone().lerp(c[1],rand())
        base.multiplyScalar(.934+.056*rand()).y=-.34
        talus(base,.22+1.32*rand()**1.8)
      }
      if(rand()<.39+.46*Math.sin(i*.152))for(let j=0;j<(detailed?8:4);j++){
        const row=j<3?last-1-j:last
        const base=a[row].clone().lerp(c[row],rand())
        const h=.28+rand()**1.65*1.16
        fir(base.setY(base.y-.11),h)
      }
    }
  }
  shelf()
  if(wide)for(const {x,z,radius} of skerries){
    talus(v(x,-.36,z),radius)
    for(let j=0;j<10;j++){
      const a=j*tau/10
      talus(v(x+.78*radius*Math.cos(a),-.34,z+.7*radius*Math.sin(a)),radius*(.12+.1*rand()))
    }
  }
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=weather({p:positionWorld,c:attribute('color','vec3'),eye:wide?cameraPosition.xz:vec2(0)}) as Node<'vec3'>
  const mesh=new Mesh(b.geometry(false),material)
  material.addEventListener('dispose',addRanges(mesh,'race',wide,detailed))
  mesh.name='Race headlands'
  return mesh
}
