import {createRanges} from './ranges'
import { BufferAttribute, Color, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, Vector3 as V, type Scene } from 'three/webgpu'
import { Batch } from './assets-geometry'

const {cos,sin,PI}=Math
const sun=new V(-.6,.32,-.73).normalize()
const tau=2*PI
// U follows the coast across the strait, D points away from the skerry.
const coast=(u:number,y:number,d:number)=>new V(-2-.5547*u-.83205*d,y,-.83205*u+.5547*d)
const sat=(x:number)=>Math.max(0,Math.min(1,x))
const ramp=(x:number)=>sat(x)**2*(3-2*sat(x))

function capes(storm:boolean){
  const b=new Batch(13800)
  let seed=4417
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  const slate=new Color(0x393336),turf=new Color(0x6b6841),haze=storm?new Color(.148,.205,.252):new Color(.407,.552,.65)
  const n=new V(),edge=new V(),center=new V(),c=new Color()
  function rock(a:V,p:V,q:V,heath=false){
    center.copy(a).add(p).add(q).multiplyScalar(1/3)
    n.subVectors(p,a).cross(edge.subVectors(q,a)).normalize()
    if(n.dot(center)>0)n.negate()
    const distance=center.length()
    const lit=Math.max(0,n.dot(sun))
    const daylight=.57+.42*n.y+.24*random()
    c.copy(slate).lerp(turf,heath?.54+.46*random():.08)
    c.multiplyScalar(daylight)
    c.r+=lit*.195
    c.g+=lit*.152
    c.b+=lit*.097
    if(storm)c.multiplyScalar(.29)
    const spray=.17*Math.exp(-Math.max(0,center.y)*.42)
    c.lerp(haze,sat(1.-Math.exp(-(storm?.012:.0066)*Math.max(0,distance-47))+spray))
    b.tri(a,p,q,c)
  }
  // A broken escarpment climbing inland in broad steps, with undercut
  // seams, a sloping grass cap and fins trailing off into deep water.
  function cape(a:number,z:number,span:number,depth:number,high:number,phase:number){
    const rows:V[][]=[]
    const count=116
    for(let i=0;i<=count;i++){
      const t=i/count
      const erosion=.33*sin(t*27+phase)+.19*sin(t*72)+.34*cos(t*12)+.28*random()
      const profile=ramp(t*6)*ramp((1-t)*2.9)
      const h=high*profile*(.84+.23*erosion+.18*cos(8*t+phase))
      const face=z+depth*(.19*cos(t*9)+.129*erosion+.45*(1-t))
      const row:V[]=[]
      for(const [f,run] of [[-.16,.01],[.04,0],[.17,.19],[.25,.14],[.42,.19],[.46,.26],[.69,.22],[.84,.32],[.91,.38],[1,.68],[.64,.97]]){
        const u=a+span*t+Math.sign(span)*f*(1.34*erosion+1.96*sin(11*t))
        const y=f<0||i===0||i===count?-4:h*f-.3+.049*h*(random()-.5)
        row.push(coast(u,y,face+run*depth+random()*.72))
      }
      rows.push(row)
    }
    for(let i=1;i<rows.length;i++){
      const a=rows[i-1],next=rows[i]
      for(let j=1;j<a.length;j++){
        rock(a[j-1],a[j],next[j],j>=9)
        rock(a[j-1],next[j],next[j-1],j>=9)
      }
    }
  }
  cape(-153,138,105,33,23.2,1.7)
  cape(-121,98,74,27,18,2.4)
  cape(-81,62,39,14,10.3,1.1)
  cape(181,133,-59,26,14.1,-.4)

  function stack(x:number,z:number,radius:number,h:number){
    const n=10
    let last:V[]=[]
    const flank=Array.from({length:n},()=>.69+.54*random())
    for(const [k,r] of [[-.21,1.19],[.11,1.12],[.32,.85],[.72,.78],[.94,.56],[1,.3]]){
      const ring=flank.map((rough,i)=>{
        const a=tau*i/n
        const reach=r*radius*(rough+.18*(random()-.5))
        return coast(x+reach*cos(a)-radius*.26*k,k<0?-3:h*k*(1+.088*sin(a))+.16*random(),z+reach*1.21*sin(a))
      })
      if(last.length)for(let i=0;i<n;i++){
        const j=(i+1)%n
        rock(last[i],last[j],ring[i])
        rock(last[j],ring[i],ring[j])
      }
      last=ring
    }
    for(let i=1;i<n-1;i++)rock(last[0],last[i],last[i+1],true)
  }
  for(const [u,d,r,h] of [[47,78,2.37,5.8],[52,79,3.72,9.33],[56,78,2.07,4.23],
    [69,85,1.74,4.62],[74,95,4.71,6.83],[-41,71,3.35,6.62],[-37,73,1.51,3.83]]){
    stack(u,d,r,h)
    for(let i=0;i<4;i++)stack(u+(random()-.5)*r*4,d-r-random()*3,.61+1.06*random(),.72+random()*1.92)
  }
  return b.geometry(false)
}

// Each bird is one short articulated strip per wing. Reuse the same buffer
// and seek the entire flock from absolute time without simulation history.
function fulmars(){
  const b=new Batch(144)
  const count=8
  for(let i=0;i<count;i++){
    const o=new V()
    for(const c of [0x485055,0x6c7577,0x222c37,0x646c70,0x485055,0x6c7577,0x222c37,0x646c70]){
      b.tri(o,o,o,c)
      b.tri(o,o,o,c)
    }
  }
  const geometry=b.geometry(false)
  const p=geometry.attributes.position as BufferAttribute
  p.setUsage(DynamicDrawUsage)
  function update(time:number){
    let cursor=0
    for(let i=0;i<count;i++){
      const a=.237-.155*time+.058*i
      const u=71*sin(a)+1.4*sin(i*2.8)
      const d=96-37*cos(a)+1.33*i+.81*cos(i)
      const y=13.6+1.28*sin(a*4+i*.49)+.74*cos(i*13.7)+.43*sin(time*1.46+i)
      const speed=Math.hypot(71*cos(a),37*sin(a))
      const x=-71*cos(a)/speed,z=-37*sin(a)/speed
      const beat=ramp(1.9*cos(time*1.51+i*1.62))*.47*sin(time*17.91+.52*i)
      const bank=.22*sin(time*.76+i*.69)
      const emit=(along:number,across:number,lift:number)=>{
        const h=y+lift+across*bank
        const a=u+along*x-across*z,b=d+along*z+across*x
        p.setXYZ(cursor++,-2-.5547*a-.83205*b,h,-.83205*a+.5547*b)
      }
      for(const side of [-1,1]){
        const tip=side*.951,elbow=side*.416
        const raised=.125+.43*beat
        emit(.39,0,.04);emit(-.41,0,-.036);emit(.0,.11*side,.018)
        emit(.39,0,.04);emit(-.41,0,-.036);emit(.0,.028*side,-.136)
        emit(.19,0,0);emit(-.19,0,0);emit(.129,elbow,raised)
        emit(-.19,0,0);emit(-.137,elbow,raised);emit(.129,elbow,raised)
        emit(-.137,elbow,raised);emit(.129,elbow,raised);emit(-.291,tip,beat)
        emit(-.137,elbow,raised);emit(-.211,.72*side,beat*.76+.042);emit(-.291,tip,beat)
        emit(-.22,0,-.031);emit(-.46,.124*side,-.009);emit(-.39,0,-.041)
        emit(-.17,0,-.079);emit(.27,0,.032);emit(-.062,.141*side,.049)
      }
    }
    p.needsUpdate=true
  }
  update(0)
  return {geometry,update}
}

export function createHeadlands(scene:Scene,storm=false){
  const flock=fulmars()
  const material=new MeshBasicMaterial({vertexColors:true,side:DoubleSide,fog:false})
  const rock=storm?createRanges('beacon'):new Mesh(capes(false),material)
  const birds=new Mesh(flock.geometry,material)
  rock.name='Storm capes'
  birds.name='Gale riders'
  birds.frustumCulled=false
  scene.add(rock,birds)
  let disposed=false
  return {
    update(t:number){
      if(disposed)throw Error('Headlands disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid flock clock')
      flock.update(t)
    },
    dispose(){
      if(disposed)return
      disposed=true
      rock.removeFromParent()
      birds.removeFromParent()
      if(storm)rock.material.dispose()
      rock.geometry.dispose()
      birds.geometry.dispose()
      material.dispose()
    },
  }
}
