import {StorageBufferAttribute,type Node,type Scene,type WebGPURenderer} from 'three/webgpu'
import {Fn,cameraPosition,float,instanceIndex,mix,positionWorld,storage,uint,uniform,varying,vec3,wgslFn} from 'three/tsl'
import {flight,sprayParticles} from '../src/spray-cloud'
import type {createImpactPlumes} from '../src/impact-plumes'
import {loadShore} from './materials/bay-maps'
import {rockBatch,shape} from './materials/bay-rock'
import {headland,platformRadius,skerryRock,towerX} from './beacon-bed'

// Remember the elevation reached by the bore, not the depth above
// the bed. The visible scan can stand well above its solver cell.
const wash=wgslFn(`fn skerryWash(cell:vec4f,old:vec2f,dt:f32)->vec2f{
  let level=select(-4.,cell.w+cell.x,cell.x>.012);
  let head=min(.58,.024*dot(cell.yz,cell.yz)/max(.003,cell.x*cell.x));
  let reached=level+head;
  return max(vec2f(reached),select(vec2f(-4.),old-dt*vec2f(.16,.62),dt>0.));
}`)

// Fold the shore scan over the solver's rock shoulders. Keep the crevices
// and exposed strata, burying the edges just beneath the physical bed.
export function skerryLedge(scene:Scene,state:StorageBufferAttribute){
  const {width,dx}=headland
  const t=uniform(0),dt=uniform(0)
  const history=new StorageBufferAttribute(width*width,2)
  const water=storage(state,'vec4').toReadOnly(),film=storage(history,'vec2')
  const pass=Fn(()=>{
    const mark=film.element(instanceIndex)
    mark.assign(wash(water.element(instanceIndex),mark,dt))
  })().compute(history.count).setName('Skerry drainage')
  const shore=loadShore((meshes,maps)=>{
    const parts:ReturnType<typeof shape>[]=[]
    function outcrop(x:number,z:number,angle:number,w:number,d:number,h:number){
      const c=Math.cos(angle),s=Math.sin(angle)
      parts.push(shape(meshes.rock,p=>{
        const u=p.x*w,v=p.z*d
        const X=x+c*u-s*v,Z=z+s*u+c*v
        const shelf=.25*(skerryRock(X-.41,Z)+skerryRock(X+.41,Z)+skerryRock(X,Z-.41)+skerryRock(X,Z+.41))
        const height=.31*skerryRock(X,Z)+.69*shelf+h*(p.y-.15)
        p.set(X,Math.min(2.38,height),Z)
      }))
    }
    for(let i=0;i<9;i++){
      const a=i*2*Math.PI/9
      outcrop(towerX+6.63*Math.cos(a),6.63*Math.sin(a),a+.35*Math.sin(i*5),
        1.29+.21*Math.sin(i*2),1.64,1.02+.37*Math.cos(i*4))
    }
    outcrop(-11.4,-2.7,.49,1.4,2.2,1.18)
    outcrop(8.65,2.4,.08,1.1,2.29,1.42)
    outcrop(12.4,4.3,-.31,.93,1.64,.92)
    outcrop(-7.54,9.2,1.64,1.14,1.69,.91)
    // Reuse the coastal scan in the same draw. Keep the rock spurs
    // across the channel above the outer swell and below the main ridge.
    for(const [u,d,w,h,a] of [[-48,75,1.93,9,.62],[-39,74,1.49,5,2.7],
      [49,79,2.86,9,.18],[55,78,2.36,5.1,-1.4],[62,84,1.84,6,2.4],[73,96,2,9,.37]]){
      const c=Math.cos(a),s=Math.sin(a)
      parts.push(shape(meshes.farRock,p=>{
        const x=u+w*(c*p.x+s*p.z-.74*p.y),z=d+w*(c*p.z-s*p.x)
        p.set(towerX-.5547*x-.83205*z,h*p.y-1.2,-.83205*x+.5547*z)
      }))
    }
    const cells=storage(history,'vec2').toReadOnly()
    const grid=positionWorld.xz.div(dx).add((width-1)*.5).clamp(0,width-1.001)
    const at=grid.floor(),f=grid.fract(),i=uint(at.y.mul(width).add(at.x))
    const row=(k:number)=>mix(cells.element(i.add(uint(k))),cells.element(i.add(uint(k+1))),f.x)
    const mark=varying(mix(row(0),row(width),f.y))
    // Match the river grid diagonal per fragment. The bed at a dry
    // corner bounds the extended stage from above, keeping submerged
    // faces dark even when a long scan triangle crosses a breaking bore.
    const stage=(k:number)=>{
      const cell=water.element(i.add(uint(k)))
      return cell.w.add(cell.x)
    }
    const far=f.x.add(f.y).sub(1).max(0)
    const level=stage(0).mul(f.x.add(f.y).sub(1).abs()).add(stage(width+1).mul(far),
      stage(1).mul(f.x.sub(far)),stage(width).mul(f.y.sub(far)))
    const stones=rockBatch(parts,maps,2,{mark,t,level})
    stones.name='Scanned skerry'
    const rock=stones.material.colorNode as Node<'vec3'>
    const veil=positionWorld.distance(cameraPosition).smoothstep(53,148)
    stones.material.colorNode=mix(rock.mul(vec3(.53,.78,.94)),vec3(.127,.166,.21),veil)
    scene.add(stones)
    for(const part of [...parts,...Object.values(meshes)])part?.dispose()
    return ()=>{
      stones.removeFromParent()
      stones.geometry.dispose()
      stones.material.dispose()
    }
  })
  return {
    ready:shore.ready,
    step(renderer:WebGPURenderer,tick:number){
      t.value=tick/60
      dt.value=tick>1?1/60:0
      renderer.compute(pass)
    },
    dispose(){shore.dispose();pass.dispose();history.dispose()},
  }
}

// Record discharge in the last wet cell of each arc. Once a film has
// cleared the coping its motion no longer follows the changing water level.
const supply=wgslFn(`fn rimSupply(cell:vec4f,wet:f32,a:f32,t:f32)->vec2f{
  let n=vec2f(cos(a),sin(a));
  let v=dot(cell.yz,n)/max(.04,cell.x);
  let dry=12.*(1.-sqrt(saturate(wet)));
  let flood=smoothstep(.006,.14,cell.x)*smoothstep(-.26,.48,v);
  let tail=smoothstep(.0,.08,dry)*(1.-smoothstep(.1,.83,dry));
  let lane=a+.08*sin(3.*a+t*1.4)+.027*sin(12.*a-1.5*t);
  let head=.6+.32*cos(9.*lane+.74*t)+.21*sin(17.*lane+sin(t*3.))+.16*cos(37.*a-3.*t);
  let water=max(flood,.47*tail)*smoothstep(.17,.86,head);
  return vec2f(water,.12+.39*water+.15*clamp(v,0.,2.));
}`)

const arcs=224,history=48,group=3
const fall=wgslFn(`fn rimFlight(id:u32,at:u32,t:f32,h:vec2f)->mat3x3f{
  if(h.x<=.001){return mat3x3f();}
  let tick=floor(t*60.+.5);
  let ageSteps=(u32(tick)+${history}u-at/${arcs}u)%${history}u;
  let birth=tick-f32(ageSteps);
  let r=spraySeed(id+u32(max(0.,birth))*9931u);
  let age=(f32(ageSteps)+r.y)/60.;
  let a=(f32(at%${arcs}u)+r.x)*6.283185/${arcs}.;
  let n=vec2f(cos(a),sin(a));
  let side=vec2f(-n.y,n.x);
  let peel=smoothstep(.077,.57,age);
  let flow=sin(11.*a+birth*.053);
  let drift=n*(h.y+.21*(r.z-.5))+side*(.31*flow+.34*(r.w-.5));
  let p=vec2f(-2.,0.)+5.104*n;
  let sheet=id%${group}u==0u;
  let radius=select(.004+.019*r.w*r.w,(.081+.043*h.x)*(1.-.92*peel),sheet);
  let mass=h.x*(1.-smoothstep(.61,.78,age))*select(2.1,.62,sheet);
  return sprayFlight(vec3f(p.x,2.598,p.y),vec3f(drift.x,-.21-.23*r.z,drift.y),age,
    .26+.49*r.x,vec3f(.84,0.,.51),radius,mass);
}`,[flight])

export function copingWater(plumes:ReturnType<typeof createImpactPlumes>,state:StorageBufferAttribute,
    wet:StorageBufferAttribute,focus:Node<'vec3'>){
  const {width,height,dx}=headland
  const cells=new StorageBufferAttribute(new Uint32Array(arcs),1)
  for(let i=0;i<arcs;i++){
    const a=(i+.5)*2*Math.PI/arcs,x=towerX+(platformRadius-.24)*Math.cos(a),z=(platformRadius-.24)*Math.sin(a)
    cells.setX(i,Math.floor(z/dx+height/2)*width+Math.floor(x/dx+width/2))
  }
  const t=uniform(0),slot=uniform(0,'uint')
  const ring=new StorageBufferAttribute(arcs*history,2)
  const water=storage(state,'vec4').toReadOnly(),film=storage(wet,'float').toReadOnly()
  const index=storage(cells,'uint').toReadOnly(),write=storage(ring,'vec2')
  const pass=Fn(()=>{
    const i=index.element(instanceIndex)
    const a=float(instanceIndex).add(.5).mul(2*Math.PI/arcs)
    write.element(slot.add(instanceIndex)).assign(supply(water.element(i),film.element(i),a,t))
  })().compute(arcs).setName('Record coping discharge')
  const at=instanceIndex.div(uint(group))
  const h=storage(ring,'vec2').toReadOnly().element(at)
  const sample=fall({id:instanceIndex,at,t,h}) as Node<'mat3'>
  const drops=sprayParticles(arcs*history*group,sample,plumes.volume,focus)
  drops.name='Gallery runoff'
  plumes.particles.parent!.add(drops)
  return {
    step(renderer:WebGPURenderer,tick:number){
      t.value=tick/60
      slot.value=tick%history*arcs
      renderer.compute(pass)
    },
    dispose(){
      drops.removeFromParent()
      drops.geometry.dispose()
      drops.material.dispose()
      pass.dispose()
      cells.dispose()
      ring.dispose()
    },
  }
}
