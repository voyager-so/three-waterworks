import {StorageBufferAttribute,type Node,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,mix,atomicExchange,atomicMax,float,instanceIndex,storage,uint,uniform,vec2,vec3} from 'three/tsl'
import type {TankBox} from './model.js'

// Each pane stores the top of a draining film in 128 vertical strips.
// A second, slower front keeps the glass wet after the sheet has fallen.
export function runoff(points:StorageBufferAttribute,box:TankBox,spacing:number){
  const hits=new StorageBufferAttribute(new Uint32Array(512),1)
  const fronts=new StorageBufferAttribute(512,2)
  const height=box.max[1]-box.min[1],dt=uniform(0)
  const bins=storage(hits,'uint').toAtomic()
  const surface=storage(fronts,'vec2')
  const particles=storage(points,'vec4').toReadOnly()
  const i=instanceIndex
  const deposit=Fn(()=>{
    const p=particles.element(i).xyz.sub(vec3(...box.min)).toVar()
    const h=uint(p.y.add(spacing*.43).div(height).clamp(0,1).mul(65535))
    const w=box.max[0]-box.min[0],d=box.max[2]-box.min[2]
    for(const [j,gap,u] of [[0,p.z,p.x.div(w)],[1,float(d).sub(p.z),p.x.div(w)],
      [2,p.x,p.z.div(d)],[3,float(w).sub(p.x),p.z.div(d)]] as const){
      If(gap.lessThan(spacing*.91),()=>{
        const base=u.mul(128).floor()
        for(const k of [-1,0,1])atomicMax(bins.element(uint(base.add(k).clamp(0,127).add(j*128))),h)
      })
    }
  })().compute(points.count).setName('Deposit wall splash')
  const drain=Fn(()=>{
    const top=float(atomicExchange(bins.element(i),uint(0))).mul(height/65535).toVar()
    const old=surface.element(i).toVar()
    // Neighbouring strips share a draining sheet. Let it shear slowly
    // across the pane without alternating fast and slow strips.
    const x=float(i)
    const speed=x.mul(.28).add(x.mul(.17).sin()).sin().mul(.124)
      .add(x.mul(.79).sin().mul(.037)).add(1)
    surface.element(i).assign(old.sub(vec2(speed.mul(1.67),.34).mul(dt)).max(top))
  })().compute(512).setName('Drain glass')
  let last=-Infinity
  const read=storage(fronts,'vec2').toReadOnly()
  return {
    sample(u:Node<'float'>){
      // Quadratic B-spline, clamped independently to each pane.
      const a=u.add(.5).floor(),t=u.sub(a).add(.5)
      const start=u.div(128).floor().mul(128)
      const left=read.element(uint(a.sub(1).max(start)))
      const mid=read.element(uint(a))
      const right=read.element(uint(a.add(1).min(start.add(127))))
      return mix(mix(left,mid,t.add(1).mul(.5)),mix(mid,right,t.mul(.5)),t)
    },
    update(renderer:WebGPURenderer,time:number){
      if(last===time)return
      dt.value=time>=last&&Number.isFinite(last)?time-last:height*4
      renderer.compute([deposit,drain])
      last=time
    },
    dispose(){deposit.dispose();drain.dispose();hits.dispose();fronts.dispose()},
  }
}
