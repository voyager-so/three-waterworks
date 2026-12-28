import { Mesh, type Scene } from 'three/webgpu'
import { TownBatch, Wall, iron, ledge, lime, night, plaster, roof, stone, v } from './town-masonry'
import { townFootprints } from './town-layout'
import { bakeTown, townMaterial, townVisibility } from './town-light'
import { house } from './town-shops'
export { townSun } from './town-light'
export { townFootprints } from './town-layout'

function pavement(b:TownBatch){
  for(const s of [-1,1])for(const [x,z0,z1] of [[5.3,-17.95,-11],[5.3,-7,2.5],[5.3,7.5,9],[8.5,9,17],[5.3,17,24]]){
    const p=(u:number,z:number,y=.22)=>v(u*s,-.04*z+y,z)
    b.kind=2
    b.quad(p(x,z0),p(16,z0),p(16,z1),p(x,z1),0xc5af92)
    for(const z of [z0,z1])b.quad(p(x,z),p(16,z),p(16,z,-.06),p(x,z,-.06),stone)
    b.kind=0
    const count=Math.ceil((z1-z0)/.87)
    for(let j=0;j<count;j++){
      const u=z0+(z1-z0)*j/count,w=z0+(z1-z0)*(j+1)/count
      const c=b.pick([stone,ledge,0xc1ac95,0x907d68])
      b.quad(p(x,u),p(x,w),p(x,w,-.085),p(x,u,-.085),c)
      b.quad(p(x,u,.225),p(x,w,.225),p(x+.32,w,.225),p(x+.32,u,.225),c)
    }
  }
}

function gatehouse(b:TownBatch){
  for(const s of [-1,1]){
    // Gate leaves pass into the centre slot in each bastion.
    for(const k of [-1,1]){
      const z=-19+k*.754
      b.box(v(s*10.65,3.79,z),10.7,6.62,.592,stone,2)
      b.box(v(s*10.65,6.99,z),10.86,.28,.72,ledge)
    }
    b.box(v(s*10.65,5.411,-19),10.69,3.65,.942,stone,2)
    const x=s*6.74
    b.box(v(x,7.512,-19),2.87,3.43,2.49,0xbe9e7e,2)
    b.box(v(x,9.163,-19),3.09,.247,2.73,lime)
    b.box(v(x,9.35,-19),3.28,.229,2.87,roof,3)
    for(const k of [-1,1]){
      const w=new Wall(b,v(x,0,-19+k*1.245),0,k)
      for(const u of [-.52,.52]){
        w.panel(u,7.853,.015,.441,1.076,night)
        w.arch(u,8.391,.094,.225,.24,.119,7,true)
      }
    }
    for(let i=0;i<6;i++)b.box(v(s*(8.99+i*1.21),7.361,-19),.62,.51,1.74,stone,2)
    b.lamp(v(s*5.77,3.193,-17.682))
    b.wire(v(s*5.77,3.42,-17.682),v(s*5.77,3.42,-18),.046)
  }
  const n=25
  const p=(i:number,k:number,top=false)=>v(5.3*Math.cos(Math.PI*i/n),top?7.17:3.5+3.1*Math.sin(Math.PI*i/n),-19+1.05*k)
  b.kind=2
  for(let i=0;i<n;i++){
    for(const k of [-1,1])b.quad(p(i,k),p(i+1,k),p(i+1,k,true),p(i,k,true),stone)
    b.quad(p(i,1),p(i,-1),p(i+1,-1),p(i+1,1),0x967865)
  }
  b.kind=0
  for(const k of [-1,1]){
    const w=new Wall(b,v(0,0,-19+1.05*k),0,k)
    w.arch(0,3.5,.081,5.3,3.1,.451,n,false)
  }
  b.box(v(0,7.243,-19),10.93,.223,2.32,ledge)
  b.box(v(0,7.472,-19),10.92,.271,2.18,stone,2)
  b.box(v(0,7.632,-19),11.09,.106,2.29,roof)
}

function campanile(b:TownBatch){
  const x=-6.74,z=-19
  const block=(y:number,w:number,h:number,tint:number)=>b.box(v(x,y,z),w,h,w,tint,1)
  block(10.31,2.54,1.93,0xd79b61)
  block(11.23,2.74,.177,ledge)
  const clock=(y:number,d:number)=>v(x,y,z+d)
  b.rod(clock(10.31,1.255),clock(10.31,1.35),.811,stone,.838,24)
  b.rod(clock(10.31,1.351),clock(10.31,1.367),.699,night,.691,24)
  for(let i=0;i<12;i++){
    const tip=(r:number)=>v(x+r*Math.sin(i*Math.PI/6),10.31+r*Math.cos(i*Math.PI/6),z+1.383)
    b.wire(tip(.54),tip(.65),.021,lime)
  }
  b.wire(clock(10.31,1.391),v(x-.33,10.47,z+1.391),.038,lime)
  b.wire(clock(10.31,1.391),v(x+.431,10.77,z+1.391),.026,lime)
  for(const s of [-1,1])for(const t of [-1,1]){
    b.box(v(x+.96*s,12.175,z+.96*t),.56,1.81,.56,stone,2)
    b.box(v(x+.96*s,12.711,z+.96*t),.68,.179,.68,lime)
  }
  b.rod(v(x,11.87,z),v(x,12.71,z),.567,0x654c32,.282,11)
  b.rod(v(x,12.65,z),v(x,13.164,z),.041,iron)
  block(13.121,2.88,.285,lime)
  const copper=0x417169
  b.rod(v(x,13.254,z),v(x,13.68,z),1.532,copper,1.083,8)
  b.rod(v(x,13.673,z),v(x,15.59,z),1.084,copper,.064,8)
  b.wire(v(x,15.38,z),v(x,16.41,z),.042)
}

function lanes(b:TownBatch){
  for(const z of [-14.1,-2.7,10.62,20]){
    const width=z===10.62?9.36:6.16
    const cable=(t:number)=>v(t*width,5.81+.89*t*t-.04*z,z+.41*t)
    for(let i=-10;i<10;i++)b.wire(cable(i/10),cable((i+1)/10),.018,iron)
    for(const t of [-.63,0,.63]){
      const p=cable(t)
      b.wire(p,p.clone().add(v(0,-.31,0)),.014)
      b.lamp(p.add(v(0,-.519,0)))
    }
  }
}

// Beyond the playable tile the side streets climb into a second row
// of stepped houses. The upstream opening remains clear to the sea.
function outskirts(b:TownBatch){
  for(const s of [-1,1]){
    for(let j=0;j<10;j++){
      const x=s*(21.9+b.random()*4),z=j*5.18-16
      const y=6+b.random()*10
      b.box(v(x,y*.5-1,z),6.54,y+2,5.34,b.pick(plaster),1)
      b.box(v(x,y,z),7.2,.46,5.53,roof,3)
      const w=new Wall(b,v(x-3.27*s,0,z),-s,0)
      for(let k=2;k<y-1;k+=2.73)for(const u of [-1,1]){
        w.panel(u,k,.038,1.4,1.5,0x475845,4)
        w.panel(u,k,.052,.729,1.53,night)
      }
    }
    for(let j=0;j<14;j++){
      const x=s*(16.24+b.random()*3),z=-15+j*2.9,h=3.91+b.random()*7
      b.rod(v(x,-.77,z),v(x,1.8,z),.21,0x443429,.13)
      b.rod(v(x,.99,z),v(x,2.63,z),.39,0x343b21,.816,7)
      b.rod(v(x,2.55,z),v(x,h,z),.824,0x424e2b,.052,7)
    }
  }
}

export function createTown(scene:Scene){
  const b=new TownBatch(74000)
  pavement(b)
  gatehouse(b)
  let i=0
  for(const {minX,maxX,minZ,maxZ} of townFootprints){
    const s=Math.sign(minX),x=s>0?minX:-maxX
    if(x===5.3)continue
    const count=maxZ-minZ>8?2:1
    const at=(j:number)=>minZ+(maxZ-minZ)*j/count
    for(let j=0;j<count;j++)house(b,s,at(j),at(j+1),x,j===0&&minZ!==-17.95,j===count-1,i++)
  }
  campanile(b)
  lanes(b)
  outskirts(b)
  const g=b.build()
  const map=bakeTown(g)
  const sunAt=townVisibility(map)
  const mesh=new Mesh(g,townMaterial(sunAt))
  mesh.name='Marina Alta'
  scene.add(mesh)
  return {sunAt,dispose(){
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.material.dispose()
    map.dispose()
  }}
}
