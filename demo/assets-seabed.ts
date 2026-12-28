import { Color, Vector3 as V } from 'three/webgpu'
import { antler, brain, plates, sponges } from './assets-coral'
import { Batch } from './assets-geometry'

const tau=2*Math.PI

function depth(x:number,z:number) {
  const r=Math.hypot(x,z)
  // Pale sandbars separated by deeper channels, then a steep continental shelf.
  const u=x*.74-z*.35
  const bar=Math.sin(u+.92*Math.sin(.39*z))*.45+.34*Math.cos(.47*z-.05*x)
  const ripple=.06*Math.sin(3.4*u+.6*Math.cos(z))
  return 2.12+bar+ripple+Math.max(0,r-11)**2*.035
}

/** Follow the same mean slopes as reefFooting. Exclude decorative
 * coral and small rim furrows when fitting bathymetry for longer waves. */
export function reefDepth(rocks:readonly {x:number,z:number,radius:number}[]){
  return (x:number,z:number)=>{
    const sand=depth(x,z)
    let h=sand
    for(const rock of rocks){
      const radius=rock.radius/.86
      const edge=Math.hypot(x-rock.x,z-rock.z)-radius
      if(edge<=0)return 0
      const t=edge/Math.min(4,.28+radius*1.2)
      if(t<1)h=Math.min(h,.11+(sand+.23)*t**1.25)
    }
    return h
  }
}

/** This is visible geometry for transmission, independent of the wake domain. */
export function seabedGeometry() {
  const batch=new Batch(87000)
  let seed=8342
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296

  // Group coral into patch reefs instead of scattering it uniformly.
  const patches:number[][]=[
    [-5.4,5.7,1.38],[5.7,4.5,1.92],[.2,7.2,.86],[-9.5,.8,2.4],
    [8.5,-6.6,1.22],[.6,-10.6,2.1],[-3.4,-3.8,1],[2.4,-2.8,.72],
    [9.7,.7,1.44],[-8.7,-5.8,2.3],[2.9,10.7,2.6],
  ]
  const sand=new Color(0xc4ad84),silicate=new Color(0xa19a7c)
  const gravel=new Color(0x475043)
  const n=128
  const coord=(i:number)=>{
    const t=2*i/n-1
    return 15*t+24*t**9
  }
  // The grid spreads out at the shelf. Find each footprint in world
  // metres so colonies on the slope still darken the sand under them.
  const coords=Array.from({length:n+1},(_,i)=>coord(i))
  function footprint(x:number,z:number,r:number,stamp:(i:number,j:number,d:number)=>void){
    const first=coords.findIndex(u=>u>=x-r),start=coords.findIndex(v=>v>=z-r)
    for(let i=first;coords[i]<=x+r;i++)for(let j=start;coords[j]<=z+r;j++){
      const d=((coords[i]-x)**2+(coords[j]-z)**2)/(r*r)
      if(d<1)stamp(i,j,d)
    }
  }
  const density=new Float32Array((n+1)**2)
  for(const [x,z,r] of patches)footprint(x,z,1.45*r,(i,j,d)=>{
    const k=i*(n+1)+j
    density[k]=Math.max(density[k],1-Math.sqrt(d))
  })
  const rows=coords.map((x,i)=>coords.map((z,j)=>{
    const tint=sand.clone().lerp(silicate,rand())
      .lerp(gravel,Math.min(1,density[i*(n+1)+j]*1.87))
      .multiplyScalar(.95+.06*Math.sin(9*x-3*z)+.1*rand())
    return {p:new V(x,-depth(x,z),z),tint}
  }))
  const coral=[0xe86236,0xe79b43,0xb53e5e,0xd97883,0x9ea442,0x848c5a]
  for(const [cx,cz,r] of patches) {
    for(let i=0;i<14*r;i++){
      const a=rand()*tau, distance=Math.sqrt(rand())*r
      const x=cx+distance*Math.cos(a),z=cz+distance*Math.sin(a)
      const floor=-depth(x,z)
      const p=new V(x,floor-.18,z)
      if(i%3===0){
        // Sea grass, flat ribbon blades in dark clumps.
        for(let k=0;k<11;k++){
          const d=rand()*tau
          const tip=p.clone().add(new V(.16*Math.cos(d)+.1,.33+.36*rand(),.17*Math.sin(d)))
          const width=new V(.04*Math.sin(d),0,-.04*Math.cos(d))
          batch.tri(p.clone().sub(width),p.clone().add(width),tip,k%2?0x465728:0x313d24)
        }
      }else{
        const size=Math.min(.2+.32*rand(),(-floor-.72)*.66)
        const base=new V(x,floor-.055,z)
        footprint(x+.38*size,z+.31*size,Math.sqrt(3)*size,(u,v,d)=>{
          rows[u][v].tint.multiplyScalar(1-.79*(1-d)**2)
        })
        const tint=new Color(coral[Math.floor(rand()*coral.length)])
        const kind=rand()
        if(kind<.34)plates(batch,base,size,tint,4,a)
        else if(kind<.6)brain(batch,base,size,tint,a)
        else if(kind<.72)sponges(batch,base,size,tint,rand)
        else {
          // Staghorns divide into upturned fingers with pale growth tips.
          for(let j=0;j<8;j++){
            const t=a+2.4*j,l=size*(.43+.47*rand())
            const elbow=base.clone().add(new V(l*Math.cos(t),size*.43,l*Math.sin(t)))
            antler(batch,base,elbow,size*.14,tint)
            for(let k=0;k<3;k++){
              const u=t+k*2.4
              const tip=base.clone().lerp(elbow,.58+.21*k)
              const end=tip.clone().add(new V(.26*Math.cos(u),.31+.42*rand(),.26*Math.sin(u)).multiplyScalar(size))
              antler(batch,tip,end,.098*size,tint,true)
            }
          }
        }
      }
    }
  }
  let prev=rows[0]
  for(let i=1;i<=n;i++) {
    const row=rows[i]
    for(let j=0;j<n;j++){
      const a=prev[j],b=prev[j+1],c=row[j+1],d=row[j]
      batch.vertex(a.p,a.tint); batch.vertex(b.p,b.tint); batch.vertex(c.p,c.tint)
      batch.vertex(c.p,c.tint); batch.vertex(d.p,d.tint); batch.vertex(a.p,a.tint)
    }
    prev=row
  }

  return batch.geometry(false)
}

/** Extend each wet rim into an irregular submarine slope. Ending an island in
 * mid-water leaves a floating vertical cut when seen through a refracted ray. */
export function reefFooting(batch:Batch, rim:V[], x:number, z:number, radius:number, rock:Color) {
  const wet=rock.clone().multiplyScalar(.33)
  const sand=new Color(0x9c917b)
  let prev=rim, previous=wet
  for(const t of [.22,.51,.75,1]) {
    const ring=rim.map((p,i)=>{
      const a=Math.PI*2*i/rim.length
      const furrow=Math.sin(5*a+3*t+x)+.42*Math.cos(9*a+.62*z)
      const spread=Math.min(4,.28+radius*1.2)*t*(1+.22*furrow)
      const u=p.x+spread*Math.cos(a), v=p.z+spread*Math.sin(a)
      const y=depth(u,v)
      return new V(u,-.11-(y+.23)*t**1.25*(1+.13*furrow*(1-t)),v)
    })
    const c=wet.clone().lerp(sand,t*t)
    for(let i=0;i<ring.length;i++) {
      const k=(i+1)%ring.length
      batch.vertex(prev[i],previous);batch.vertex(ring[i],c);batch.vertex(prev[k],previous)
      batch.vertex(ring[i],c);batch.vertex(ring[k],c);batch.vertex(prev[k],previous)
    }
    prev=ring
    previous=c
  }
}
