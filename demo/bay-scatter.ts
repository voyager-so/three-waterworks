import type {Plant} from './plants'
import {Color,DoubleSide,Mesh,MeshBasicMaterial,Vector3 as V} from 'three/webgpu'
import {Batch} from './assets-geometry'

const {sin,cos,min,max,abs}=Math

// Draw the next point in two receding planes. Cut terraces in the exposed
// face, with a gentler turf slope up to the skyline.
function headland(batch:Batch,sun:V,x:number,z:number,width:number,h:number,phase:number){
  const haze=new Color(.5,.675,.86)
  const normal=new V(),edge=new V()
  let last:V[]=[]
  for(let i=0;i<=312;i++){
    const t=i/312
    const rough=.08*sin(43*t)+.048*cos(78*t+phase)+.025*sin(193*t)+.015*cos(447*t)+.009*sin(813*t)
    const height=h*(.78+.23*cos(9*t+phase)+.11*sin(24*t)+rough)*min(1,t*6,(1-t)*5)**.71
    const face=z+17*cos(6*t+phase)+22*rough
    const row:V[]=[]
    for(const [f,depth] of [[0,0],[.21,1],[.34,4],[.67,3],[.78,6],[1,13],[.8,22]]){
      const p=new V(x+width*t-f*3,f===0?-4:height*f+.23*sin(i*3+f*4),face-depth+sin(i+f))
      const j=row.length
      if(i&&j){
        normal.subVectors(p,row[j-1]).cross(edge.subVectors(last[j],p)).normalize()
        const tint=new Color(j>=5?0x79743c:0x584d45).multiplyScalar(.54+max(0,normal.dot(sun)))
        const fog=1-Math.exp(-.006*p.length()-.38*(1-f))
        batch.quad(last[j-1],row[j-1],p,last[j],tint.lerp(haze,fog))
      }
      row.push(p)
    }
    last=row
  }
}

// Small visual inclusions are embedded in the heightfield, which owns
// collision and the larger submerged spurs.
export function bayScatter(bed:(x:number,z:number)=>number,sun:V,mask:Float32Array,size:number){
  let seed=10919
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const batch=new Batch(60000)
  headland(batch,sun,-365,-173,303,13,.7)
  headland(batch,sun,-231,-96,166,8,2.4)

  // Feather contact and a short shadow into the baked sun visibility.
  function shade(x:number,z:number,r:number){
    const u=x*7+(size-1)/2,v=z*7+(size-1)/2
    const extent=r*10
    for(let j=Math.ceil(v-extent);j<=v+extent;j++)for(let i=Math.ceil(u-extent);i<=u+extent;i++){
      const k=2*(j*size+i)+1
      const dx=i-u+r*3*sun.x,dz=j-v+r*3*sun.z
      mask[k]=min(mask[k],(dx*dx+dz*dz)/(r*r*52))
    }
  }

  // Let grass fill the gaps in low drifts of salt-tolerant scrub.
  const plants:Plant[]=[]
  const root=new V(),side=new V(),tip=new V(),bud=new V(),tint=new Color()
  for(let i=0;i<9100;i++){
    const x=random()*50-25,z=random()*33-10
    const y=bed(x,z)
    const cover=.44*sin(1.3*x+.5*z)+.35*cos(.9*z-.7*x)
    if(y<2.93+cover+random()*1.35&&!(z>16&&y>1.78+cover*.53+random()*.63))continue
    const dx=bed(x+.14,z)-y,dz=bed(x,z+.14)-y
    if(abs(dx)+abs(dz)>.16+random()*.12)continue
    const patch=.53*sin(1.16*x+.39*z)+.41*cos(.93*z-.76*x)+.23*cos(2.3*z+x)
    if(patch+.68*random()<.31){
      const h=.07+.12*random()
      for(let j=0;j<10;j++){
        const u=x+.15*(random()-.5),v=z+.15*(random()-.5)
        root.set(u,y-.042+(dx*(u-x)+dz*(v-z))/.14,v)
        side.copy(root)
        side.x+=.026
        side.z+=.023
        tip.set(u+h*(.25+.6*random()),root.y+h*(.58+.71*random()),v+h*(random()-.5))
        tint.set(0x92955c).multiplyScalar(.44+.62*random())
        batch.vertex(tip,tint)
        batch.vertex(root,tint.multiplyScalar(.28))
        batch.vertex(side,tint)
      }
      continue
    }
    const exposed=abs(x)>16&&z<15
    const radius=(.24+.41*random())*(.92+.39*patch)
    const height=radius*(.49+.82*random())*(exposed?1.17:.81)
    const kind=random()<.67?'scrub':'sumac'
    const shadeTint=kind==='scrub'?new Color(.89,1.08,.68):new Color(.69,.91,.66)
    shade(x,z,radius)
    plants.push({kind,root:new V(x,y-.13*height,z),height,width:1.46,tint:shadeTint,
      distance:Math.hypot(x,z-6)})
  }

  seed=3003255221
  // Follow the last high tide with discontinuous runs of wrack.
  for(let i=0;i<140;i++){
    const x=random()*20-10,z=12.6-.009*x*x-.72*sin(.38*x)+(random()-.5)*random()*4
    const y=bed(x,z)
    if(abs(x)>8.2||y>.94||y<.18||random()>.56+.29*sin(2*x)+.21*cos(4*z))continue
    for(let j=0;j<5;j++){
      const a=j*2.4+random(),l=.08+.15*random(),dx=cos(a)*l,dz=sin(a)*l
      root.set(x,y+.002,z)
      side.copy(root)
      const color=new Color(0x473123).multiplyScalar(.41+.97*random())
      for(let k=1;k<=12;k++){
        const t=k/12,bend=.12*sin(j+5*t)
        const u=x+t*dx-bend*dz,v=z+t*dz+bend*dx
        const width=.061*sin(3*t)*(.87+.13*cos(2*j+k))
        bud.set(u,bed(u,v)+.003+.007*sin(3*t)*random(),v)
        tip.set(u-width*dz,bud.y+.006*cos(k+j),v+width*dx)
        batch.quad(root,bud,tip,side,tint.copy(color).multiplyScalar(.5+.76*random()))
        root.copy(bud)
        side.copy(tip)
      }
      shade(x,z,l*.7)
    }
  }
  const material=new MeshBasicMaterial({vertexColors:true,side:DoubleSide})
  const geometry=batch.geometry(false)
  const mesh=new Mesh(geometry,material)
  return {mesh,plants,dispose(){
    mesh.removeFromParent();geometry.dispose();material.dispose()
  }}
}
