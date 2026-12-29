import {BufferAttribute,BufferGeometry,Vector3 as V} from 'three/webgpu'
import {Colonies} from './dive-colonies'
import {reefChannel} from './shoal'
import {radii} from './dive-rock'

const {sin,cos,PI,abs,min,max}=Math,tau=2*PI

// Sand bars across a deeper swim lane.
export function bed(x:number,z:number){
  const d=abs(x-.54*sin(z*.52))
  const ridge=.66+.33*sin(.86*z+.23*x)+.3*cos(.58*x-.31*z)
  const sand=.19*sin(x*.93+z*.39)+.16*cos(.89*z-.31*x)+.058*sin(x*3.51+z*.74)
  const wall=max(0,min(1,(d-2.8)/3.7))
  return -7.42+sand+wall*wall*(3-2*wall)*(1.19+ridge)
}

// Rasterize conservative top heights into 10 cm cells. Include the actual
// overhangs of both the coral and its supporting rock in the orbit limit.
function clearance(...geometries:BufferGeometry[]){
  const n=480,grid=new Float32Array(n*n).fill(-10)
  const cell=(x:number)=>Math.floor(x*10)+n/2
  for(const g of geometries){
    const a=g.attributes.position.array
    for(let i=0;i<a.length;i+=9){
      const y=max(a[i+1],a[i+4],a[i+7])
      const l=max(0,cell(min(a[i],a[i+3],a[i+6]))),r=min(n-1,cell(max(a[i],a[i+3],a[i+6])))
      const top=max(0,cell(min(a[i+2],a[i+5],a[i+8]))),end=min(n-1,cell(max(a[i+2],a[i+5],a[i+8])))
      for(let j=top;j<=end;j++)for(let k=l;k<=r;k++)grid[j*n+k]=max(y,grid[j*n+k])
    }
  }
  return (x:number,z:number)=>{
    let h=bed(x,z)+.54
    const u=cell(x),v=cell(z)
    for(let j=max(0,v-3);j<=min(n-1,v+3);j++)
      for(let k=max(0,u-3);k<=min(n-1,u+3);k++)h=max(h,grid[j*n+k]+.36)
    return h
  }
}

export function garden(detail:boolean,bake?:(g:BufferGeometry)=>void){
  // Keep rock positions stable when quality changes the bud count.
  let seed=1981,buds=362
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const bud=()=> (buds=Math.imul(buds,1664525)+1013904223>>>0)/4294967296
  const b=new Colonies()
  const positions:number[]=[],surface:number[]=[],index:number[]=[]
  // Rotate, squash and overlap copies of the scan. Sink the foot below
  // the seabed, even on the steep part of the channel wall.
  function ledge(x:number,z:number,r:number,y:number,angle:number,cluster=false){
    const scale=.76+.36*rand()
    const floor=bed(x,z)
    const drop=r*(.84+.27*rand())
    let top=y
    for(let layer=0;;layer++){
      const last=top-.86*drop<floor
      const step=detail&&r>.53&&abs(z)<5&&!layer?1:r>.42&&layer<2&&abs(z)<10?2:4
      const c=cos(angle),s=sin(angle)
      const radius=r*(1+.09*sin(layer*2.84))
      // Overlap the undercut with the next course. Reflect a strip of
      // the scan around the lower rim, closing the underside in shade.
      for(let j=-8;j<=8;j+=step){
        const v=(4+abs(j))/12
        for(let i=0;i<=32;i+=step){
          const a=tau*i/32,d=radii[4+abs(j)][i%32]/100
          const h=top-drop*.76+drop*(.76*sin(j*PI/16)*d/.89+.12*cos(a*4+angle)*cos(j*PI/16))
          const u=cos(v*PI/2)*d*radius
          const dx=u*cos(a)*.78,dz=u*sin(a)*1.07*scale
          const k=positions.length/3
          positions.push(x+dx*c-dz*s,h,z+dx*s+dz*c)
          surface.push(i/32,j/8,angle)
          // Daughter colonies share vertices with the exposed lip.
          if(cluster&&!layer&&j===2&&i<32&&i%2===0&&Math.sign(x)*cos(angle+a)<-.8)
            b.dome(new V().fromArray(positions,3*k),r*(.18+.07*sin(4*a)),0xcf9359,a,false)
          if(i&&j> -8){
            const p=k-1-32/step
            index.push(p-1,k-1,k,p-1,k,p)
          }
        }
      }
      if(last)break
      top-=drop*1.03
      angle+=1.97
    }
    return new V(x,y-.085*r,z)
  }
  // Stagger the heads on both sides of the ray's turn. The highest stacks
  // break the skyline of the reef as seen from the trawler waterline.
  for(const [x,z,r,y,a,kind,h] of [
    [3.45,1.56,.77,-4.43,.31,0,.63],[3.41,.66,.62,-4.62,1.2,1,.78],
    [3.06,.03,.54,-5.52,2.95,0,.56],[2.97,-1.12,.53,-5.64,.42,1,.55],
    [3.49,-1.24,.57,-5.43,.43,3,.45],[3.93,-3.07,.88,-3.93,.35,2,1.16],
    [3.83,-4.37,.68,-4.16,3.32,1,.84],[3.39,-5.35,.76,-4.82,.21,3,.64],
    [4.22,.83,.93,-4.11,2.7,2,.81],[4.03,-.74,.71,-4.33,5,0,.57],
    [4.56,1.73,1.1,-3.69,.6,3,.68],[5.18,.09,1.18,-3.33,4.1,0,.74],
    [5.17,-1.46,1.35,-3.28,1.6,1,.89],[4.81,-2.06,.88,-3.82,.5,3,.64],
    [5.04,1.28,1.16,-2.17,.24,2,.93],[4.29,.72,.72,-2.28,2.61,1,.67],
    [-4.32,.42,1.06,-4.52,.33,0,.79],[-3.96,-.52,.58,-4.66,.2,1,.66],
    [-3.2,-.23,.71,-5.74,3.06,2,.84],[-3.24,-1.49,.62,-5.73,.5,3,.51],
    [-3.48,-3.52,.73,-5.69,.62,0,.66],[-4.33,-5.92,.83,-4.52,.53,2,1.05],
    [-5.25,-.7,1.29,-3.89,1,2,.98],[-5.27,.81,1.14,-3.34,3.7,3,.83],
    [-4.82,-2.09,.89,-4.53,5.72,1,.71],[-5.85,-2.74,1.46,-3.63,.75,0,.92],
    [-5.04,-3.98,1.12,-4.15,3.9,3,.77],[-5.36,-1.57,.94,-2.46,4.6,2,.97],
    [-5.58,1.42,1.31,-2.17,.54,0,.86],[-4.93,1.29,.86,-2.42,.11,2,.84],
  ]){
    const p=ledge(x,z,r,y,a,kind===2||kind===1)
    if(kind===0)b.dome(p,h,a>1?0xd8b668:0xbeca41,a,detail,true)
    if(kind===1)b.plates(p,h,0xdf7950,a,detail)
    if(kind===2)b.staghorn(p,h,x<0?0xaf80ae:0xb387b7,bud,detail&&abs(x)<5.4)
    if(kind===3)b.dome(p,h,0x839945,a,detail)
  }

  if(detail){
    for(const [x,y,z,r,a,c] of [
      [3.03,-5.58,.27,.97,.94,0xff4931],[3.26,-4.55,1.52,1.03,1.13,0xf67920],
      [-3.93,-4.73,.43,1.28,-.63,0xfc381d],[-3.38,-5.84,-1.6,.89,-.71,0xff8e29],
      [4.13,-2.36,.88,.8,.84,0xfb6039],[-4.89,-2.56,1.25,1.02,-.6,0xff862b],
    ])b.fan(new V(x,y,z),r,c,a,bud)
    for(const [x,y,z,r] of [[3.09,-5.64,-1.04,.36],[3.2,-4.82,1.1,.35],[-3.38,-5.82,-.18,.54],
      [-3.9,-4.79,-.34,.39],[3.49,-4.61,.64,.46],[-4.61,-2.61,1.24,.43]])
      b.anemone(new V(x,y,z),r,0xff592c,bud)
  }

  for(const side of [-1,1]){
    // Leave blue gaps between the more distant spurs. Use coarser rings
    // and fewer buds away from the principal camera positions.
    for(const [cx,cz] of [[7.7,-.3],[6.2,-6.6],[8.6,-14],[6,8.5],[8,15],[11,-21]]){
      for(let i=0;i<8;i++){
        const a=rand()*tau,d=.43*i
        const x=side*max(5.53,cx+d*cos(a)),z=cz+sin(a)*d
        const r=.81+rand()*.93,y=max(bed(x,z)+.37,-3.61-.19*i+1.51*rand())
        const p=ledge(x,z,r,y,rand()*tau)
        if(i%3===0)b.dome(p,r*.56,0xa79164,a,false)
        else if(i%3===1)b.plates(p,r*.67,0xb46955,a,false)
        else if(i===2)b.staghorn(p,r*.61,0xa38669,bud,false)
      }
    }
    for(let i=0;i<180;i++){
      const z=rand()*31-16,r=.04+.49*rand()**4
      const x=side*(1.6+rand()**.69*4.2+r)
      ledge(x,z,r,bed(x,z)+r*(.27+.63*rand()),rand()*tau)
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array(positions),3))
  g.setAttribute('surface',new BufferAttribute(new Float32Array(surface),3))
  g.setIndex(index)
  // Only the CPU triangle walks need expanded positions. Neither normals
  // nor the UVs are expanded, and the scratch buffers can die after setup.
  function triangles(mesh:BufferGeometry){
    const shape=new BufferGeometry().setAttribute('position',mesh.attributes.position).setIndex(mesh.index)
    const flat=shape.toNonIndexed()
    bake?.(flat)
    return flat
  }
  const coral=b.build(),heads=triangles(coral),stone=triangles(g)
  return {stone:g,coral,cameraFloor:clearance(stone,heads),channel:reefChannel(heads,stone)}
}
