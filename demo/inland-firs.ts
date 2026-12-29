import {Vector3} from 'three/webgpu'
import type {Plant} from './plants'
import type {Batch} from './assets-geometry'

// Preserve the planting seeds and the rest of the terrain. Exposed groups
// have narrower crowns and share a lean. A few bare spars break the skyline.
export function weatherFirs(stand:Plant[],wood:Batch){
  let seed=38109
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  for(let i=stand.length-1;i>=0;i--){
    const tree=stand[i]
    if(tree.kind!=='fir')continue
    const {root:p}=tree
    const exposure=.5+.27*Math.sin(p.x*.23+p.z*.16)+.23*Math.cos(.36*p.z-p.x*.28)
    const lean=.18*exposure+.113*(rand()-.69)
    tree.lean=lean
    tree.width=(tree.width??1)*(.68+.55*rand()-.17*exposure)
    tree.height*=.76+.51*rand()
    if(rand()>.065+.147*exposure)continue
    stand.splice(i,1)
    if(rand()<.52||Math.hypot(p.x,p.z)>54)continue
    const h=tree.height*(.62+.4*rand())
    const bend=rand()-.5
    const trunk=(y:number)=>new Vector3(p.x+lean*y*y*h,p.y+y*h,p.z+.13*bend*h*y)
    for(let j=0;j<4;j++)wood.rod(trunk(j/4),trunk((j+1)/4),h*(.016-j*.0035),
      j<2?0x46362a:0x82705a,h*(.0125-j*.0035),6)
    for(let j=0;j<17;j++){
      const y=.21+.77*rand(),angle=j*2.4
      const length=h*(.045+.17*rand())*(1.17-y)
      const start=trunk(y)
      const end=start.clone().addScaledVector(new Vector3(Math.cos(angle),rand()-.34,Math.sin(angle)),length)
      wood.rod(start,end,h*.0037,0x594937,.004,4)
      if(j%3===0)wood.rod(end,end.clone().add(new Vector3(.11,length*.53,-.08)),.023,0x887763,.003,3)
    }
  }
}
