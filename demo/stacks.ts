import {addRanges} from './ranges'
import { Color, Mesh, Vector3, type Scene } from 'three/webgpu'
import { Batch } from './assets-geometry'
import { clearanceMap } from './assets-camera'
import { stacks, tidalBed } from './tidal-bed'
import { loadShore } from './materials/bay-maps'
import {bakeTown,townVisibility} from './town-light'
import { scannedStacks,stackSun } from './stacks-scans'
import { basaltMaterial } from './stacks-rock'

const {abs,cos,sin,max,min,hypot,PI}=Math
const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const center=(x:number)=>-4+.21*sin(x*.79)+.066*cos(2.04*x)
const opening=(x:number)=>1.34+3.61*max(0,1-((x+.5)/5.55)**2)**.78+.14*sin(x*1.9)+.09*cos(x*3.8)
const ridge=(x:number)=>6.04+.16*sin(2*x)+.28*cos(.86*x)+.55*min(1,abs(x+.5)/4)

function outcrops(){
  const rock=new Batch(44000)
  let seed=62518
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  const vary=()=>rand()-.5
  const stone=(t:number)=>new Color(.11*t,.132*t,.157*t)
  // Jointed columns. Tilt in groups, vary their cross sections and break
  // each end along an oblique fracture. Only nearby ends need bevels.
  function column(x:number,z:number,y:number,top:number,r:number,lean:number,detail:boolean){
    const count=rand()<.31?5:6
    const a=.47+vary()*.35,ratio=.93+vary()*.35
    const leanZ=.24*r*vary(),lip=.31*r*vary()
    const tint=.82+.58*vary(),cap=stone(tint*1.13)
    const ring=(level:number,width:number)=>{
      const points:Vector3[]=[]
      const h=y+level*(top-y)
      for(let j=0;j<count;j++){
        const angle=a+j*PI*2/count
        const radius=r*width*(1+.094*vary())
        const u=cos(angle)*radius,w=sin(angle)*radius*ratio
        points.push(v(x+u+lean*level,h+u*.19-w*.13+lip*cos(angle*3)+.085*r*vary(),z+w+leanZ*level))
      }
      return points
    }
    const bevel=min(.13,r*.16/(top-y))
    const rows=detail?[ring(0,.87),ring(bevel,1.08),ring(.47+.16*vary(),1.01),
      ring(1-bevel,1.),ring(1,.76)]:[ring(0,1.16),ring(.63,1.02),ring(1,.77)]
    const end=rows.length-1
    for(let j=0;j<count;j++){
      const k=(j+1)%count
      for(let l=0;l<end;l++){
        const p=rows[l],q=rows[l+1]
        rock.quad(p[j],p[k],q[k],q[j],stone(tint*(1+.33*vary())*(l===0?.87:1)))
      }
      rock.tri(rows[end][j],rows[end][k],v(x+lean,top+.05*r,z+leanZ),cap)
      if(detail)rock.tri(rows[0][k],rows[0][j],v(x,y-.05*r,z),stone(.61*tint))
    }
  }

  // Solid keystone behind the splintered ends of the basalt fan. Its
  // silhouette recedes from the hanging columns to preserve small notches.
  const cross=(x:number)=>{
    const z=center(x),y=opening(x)+.24,h=ridge(x)-.17
    return [v(x,y,z-.47),v(x,h,z-.52),v(x,h,z+.46),v(x,y,z+.47)]
  }
  let prev=cross(-6.4)
  for(let i=1;i<=48;i++){
    const next=cross(-6.4+i*11.8/48)
    for(let k=0;k<4;k++)rock.quad(prev[k],next[k],next[(k+1)%4],prev[(k+1)%4],stone(.61))
    prev=next
  }
  for(let row=-2;row<=2;row++)for(let i=0;i<24;i++){
    const x=-6.12+.48*i+.17*(row%2)+.12*vary()
    const z=center(x)+row*(.346+.058*sin(x*1.66))+.12*vary()
    const bottom=opening(x)+.42*vary()+.18*abs(row)
    const top=max(bottom+.35,ridge(x)+.67*vary()-.145*abs(row))
    column(x,z,bottom,top,.34+.13*rand(),-.061*(x+.5)+.14*vary(),true)
  }

  // Place the feet on the solver's rock lobes. A lower tapered collar
  // follows the dry core rather than extending across the active channel.
  for(const [x,z,rx,rz,rise] of stacks){
    const main=rise>2,leg=rise>1.4
    const r=leg?.358:.17
    const layers=leg?3:2
    for(let i=-layers;i<=layers;i++)for(let j=-layers;j<=layers;j++){
      const u=(i+(j%2)*.42)*r*1.35,w=j*r*1.24
      const dist=hypot(u/rx,w/rz)
      if(dist>(leg?.93:.77))continue
      const px=x+u,pz=z+w,bed=tidalBed(px,pz)
      const base=max(-.42,bed-.69)
      const h=main?7.87+1.02*sin(px*1.35)-dist*2.58+.82*vary()
        :leg?4.72-dist*2.36+.54*vary():bed+.12+.38*rand()*(1-dist)
      const width=r*(1.11+.25*rand())
      const lean=leg?-.14*(px+.5)+.29*vary():.058*vary()
      if(h-base>3.1){
        const t=.43+.3*vary()
        const middle=base+(h-base)*t
        const tilt=t*lean+.13*vary()
        column(px,pz,base,middle+.08,width*1.05,tilt,true)
        column(px+tilt,pz+.18*vary(),middle-.23,h,width*(.89+.27*rand()),lean-tilt,true)
      }else column(px,pz,base,max(base+.26,h),width,lean,true)
    }
  }

  // Exfoliated sheets and short splinters follow the thrust of the arch.
  // The lowest talus stays entirely on the solver's original base.
  for(const [x,z,rx,rz] of stacks.slice(0,2)){
    const inward=-Math.sign(x)
    for(let i=0;i<32;i++){
      const a=2*PI*i/32
      const px=x+.8*rx*cos(a),pz=z+.8*rz*sin(a)
      const bottom=tidalBed(px,pz)-.36
      const h=bottom+.3+rand()**2*1.86
      column(px,pz,bottom,h,.22+.16*rand(),inward*.13,true)
    }
    for(let i=0;i<12;i++){
      const px=x+inward*(.25+1.52*rand())
      const base=opening(px)+.22*rand()
      column(px,z+vary()*1.62,base,base+1.04+.7*rand(),.31+.23*rand(),inward*.76,true)
    }
  }
  // Side cliffs turn out toward the sea. The inner columns vary in height
  // independently of the higher broken crest behind them.
  for(const side of [-1,1]){
    for(let j=0;j<3;j++)for(let i=0;i<44;i++){
      const z=13.8-i*1.56+vary()*.7
      const shoulder=max(0,-z-13)
      const x=side*(15.82+1.98*j+shoulder*.231+1.17*sin(.314*z+side)+.29*vary())
      const height=(7.3+2.14*j+2.8*sin(.24*z+side)+3.1*vary())*max(.035,1-shoulder/41)
      column(x,z,-2.1,height,1.23+rand()*.55,.3*side+.45*vary(),false)
    }
  }
  for(const [x,z,r,h] of [[-15,-66,6.3,7.1],[9,-71,3.7,6.7],[14,-76,2.4,4.1],[-39,-98,12,10.8],
    [45,-118,24,27],[-5,-152,6.2,6.3],[-69,-175,42,32],[77,-205,43,33]]){
    for(let i=0;i<21;i++){
      const q=(i-10)/10
      const height=h*(.94-.65*abs(q)+.19*sin(7*q+.85)+.36*vary())
      column(x+r*q,z+vary()*.72*r,-3,height,.18*r+.06*r*rand(),-.13*q*r,false)
    }
  }
  // Pull back overhanging skirts at the mean waterline. Only the solver
  // bed diverts flow, so a projecting corner would hide moving water.
  const geometry=rock.geometry(false)
  const p=geometry.attributes.position
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    if(y>1.56||abs(x)>10||z < -7||z>0||tidalBed(x,z)>=.1)continue
    let closest=Infinity,dx=0,dz=0
    for(const [px,pz,rx,rz] of stacks){
      const d=hypot((x-px)/rx,(z-pz)/rz)
      if(d<closest){closest=d;dx=px-x;dz=pz-z}
    }
    let k=0
    while(k<1&&tidalBed(x+dx*k,z+dz*k)<.1)k+=1/32
    k*=min(1,(1.56-y)/.7)
    p.setXYZ(i,x+dx*k,y,z+dz*k)
  }
  return geometry
}

export function createStacks(scene:Scene,high=true){
  const geometry=outcrops()
  let cameraFloor=clearanceMap(geometry,1.46)
  const rock=new Mesh(geometry,basaltMaterial())
  rock.name='Basalt arch'
  scene.add(rock)
  const sunDepth=high?bakeTown(geometry,stackSun):undefined
  const scans=loadShore((source,maps)=>{
    const arch=scannedStacks(source,maps,high,sunDepth)
    const ranges=addRanges(scene,'tide',false,high)
    cameraFloor=arch.cameraFloor
    rock.removeFromParent()
    scene.add(...arch.meshes)
    return ()=>{
      ranges()
      for(const m of arch.meshes){m.removeFromParent();m.geometry.dispose();m.material.dispose()}
    }
  })
  let disposed=false
  return {
    ready:scans.ready,
    sunDepth,sunAt:sunDepth?townVisibility(sunDepth,stackSun,true):undefined,
    cameraFloor:(x:number,z:number)=>cameraFloor(x,z),
    dispose(){
      if(disposed)return
      disposed=true
      scans.dispose()
      sunDepth?.dispose()
      rock.removeFromParent()
      geometry.dispose()
      rock.material.dispose()
    },
  }
}
