import { StorageBufferAttribute, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, If, Loop, atomicAdd, atomicExchange, float, instanceIndex, mix, storage, uint, uniform, vec2, vec4, wgslFn } from 'three/tsl'
import { impactZ, type CascadeSettings } from './cascade-config.js'
import { bins, hz, launchRow, type LaunchStream } from './cascade-launch.js'
import type { InteractionField } from './interaction.js'

const columns=128,rows=64,cells=columns*rows
export const history=192
// Keep sub-millilitre deposits in integer accumulators.
const units=16777216

// A quadratic B-spline has a partition of unity on the three nearest
// cells. The weights also preserve the centroid of an off-grid strike.
const footprint=wgslFn(`fn footprint(p:vec2f,j:u32)->vec3f{
  let d=vec2f(f32(j%3u),f32(j/3u))-1.;
  let r=abs(p-round(p)-d);
  let w=select(.5*(1.5-r)*(1.5-r),.75-r*r,r<vec2f(.5));
  return vec3f(round(p)+d,w.x*w.y);
}`)

const advect=wgslFn(`fn boilFlow(p:vec2f,cell:vec4f,t:f32)->vec2f{
  let v=vec2f(.34*sin(2.4*p.y+1.7*t)+.063*p.x,1.24+.28*cos(1.93*p.x-1.6*t));
  return v+.58*cell.yz;
}`)

function sample(field:ReturnType<typeof storage<'vec4'>>,q:Node<'vec2'>,width:number,height:number){
  const p=q.clamp(0,vec2(width-1.001,height-1.001))
  const i=uint(p.x.floor().add(p.y.floor().mul(width)))
  const tap=(offset:number)=>field.element(i.add(uint(offset)))
  return mix(mix(tap(0),tap(1),p.x.fract()),mix(tap(width),tap(width+1),p.x.fract()),p.y.fract())
}

export function landingMap(config:CascadeSettings){
  const {height,speed,width,lipZ}=config,z0=impactZ(config)
  const flight=Math.sqrt(2*height/9.81),delay=Math.round(flight*hz)
  const dx=Math.max(.125,(width+8)/columns),dz=Math.max(.15625,flight*speed*.84/rows)
  const air=new StorageBufferAttribute(cells,4)
  const hits=new StorageBufferAttribute(history*bins*2,4)
  const read=storage(air,'vec4').toReadOnly()
  const coord=(p:Node<'vec2'>)=>p.div(vec2(dx,dz)).add(vec2(columns/2,rows*.375))
  function at(p:Node<'vec2'>){return sample(read,coord(p),columns,rows)}

  // Prime the recent arrivals on a flat pool for a cold start or a seek.
  // Pre-roll never deposits water into the interaction field.
  function prime(t:number,flow:number){
    const row=new Float32Array(bins*8)
    const data=hits.array as Float32Array
    const foam=air.array as Float32Array
    foam.fill(0)
    data.fill(0)
    for(let k=3;k<data.length;k+=8)data[k]=-1e8
    const end=Math.floor(t*hz)+16
    for(let j=0;j<history;j++){
      const nominal=end-history+1+j,birth=nominal-delay
      launchRow(row,0,birth,config,flow)
      for(let i=0;i<bins;i++){
        const k=i*8,out=((nominal%history+history)%history)*bins*8+k
        const down=Math.sqrt(row[k+1]**2+19.62*(height+row[k+4]))
        const age=(row[k+1]+down)/9.81,time=birth/hz+age
        if(time>t)continue
        const x=width*(i/(bins-1)-.5)+age*row[k]
        const z=lipZ+age*row[k+2]-z0
        data[out]=x
        data[out+2]=z
        data[out+3]=time
        data[out+4]=row[k]
        data[out+5]=down
        data[out+6]=row[k+2]
        data[out+7]=row[k+3]
        const elapsed=t-time
        const u=Math.round(x/dx+columns/2),v=Math.round((z+1.38*elapsed)/dz+rows*.375)
        if(u<1||u>=columns-1||v<1||v>=rows-1)continue
        const flux=row[k+3]*width/(bins*hz*dx*dz)
        for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
          const idx=4*(u+a+(v+b)*columns),w=(2-Math.abs(a))*(2-Math.abs(b))/16
          foam[idx]+=w*flux*Math.exp(-8*elapsed)*8
          foam[idx+1]+=w*flux*Math.exp(-.66*elapsed)*1.5
        }
      }
    }
    air.needsUpdate=hits.needsUpdate=true
  }

  function connect(stream:LaunchStream,pool?:InteractionField){
    const n=pool?.size??0,scale=(n-1)/64
    const water=pool&&storage(pool.field,'vec4')
    // Crop the forcing buffer to the part of the solver the jet can reach.
    const radius=(width/2+.55*(flight+.5)+1)
    const reach=speed*(.4*flight+.45)+1
    const bound=(x:number)=>Math.min(n-2,Math.max(1,Math.round((32+x)*scale)))
    const left=bound(-radius)-1,top=bound(z0-reach)-1
    const nx=bound(radius)-left+2,nz=bound(z0+reach)-top+2
    const impulses=new StorageBufferAttribute(new Uint32Array(cells+4*nx*nz),1)
    const sums=storage(impulses,'uint').toAtomic()
    const records=storage(hits,'vec4')
    const surface=storage(air,'vec4')
    const scratch=new StorageBufferAttribute(cells,4),next=storage(scratch,'vec4')
    const tick=uniform(0)
    // Search only the ticks bracketing the descending root. The pool
    // clamps its height to ±0.95 m. Include launch height and lift.
    const margin=Math.ceil(hz*(.08+Math.sqrt(2*(height+1.8)/9.81)-flight))+2
    const scatter=Fn(()=>{
      const i=instanceIndex,bin=float(i.mod(uint(bins)))
      const nominal=tick.add(float(i.div(uint(bins)))).sub(margin).toVar()
      const birth=nominal.sub(delay)
      const {velocity:v,surface:lip}=stream.sample(birth,bin)
      const slot=uint(nominal.div(history).fract().mul(history).round().mod(history).mul(bins).add(bin)).mul(uint(2))
      const old=records.element(slot)
      const origin=vec2(bin.div(bins-1).sub(.5).mul(width),lipZ-z0)
      const y=lip.x.add(height)
      const root=(h:Node<'float'>)=>v.y.add(v.y.mul(v.y).add(y.sub(h).max(0).mul(19.62)).sqrt()).div(9.81)
      const grid=(p:Node<'vec2'>)=>p.add(vec2(32,32+z0)).mul(scale)
      // Latch the first crossing by birth ID. A wave retreating next tick
      // cannot undo a hit or cause the same packet to land twice.
      If(old.w.mul(hz).lessThan(nominal.sub(history/2)).and(birth.lessThanEqual(tick)),()=>{
        const flat=origin.add(v.xz.mul(root(float(0))))
        const h=water?sample(water,grid(flat),n,n).x:float(0)
        const age=root(h).toVar()
        const time=birth.div(hz).add(age).toVar()
        If(time.mul(hz).lessThanEqual(tick),()=>{
          const p=origin.add(v.xz.mul(age)).toVar()
          const down=age.mul(9.81).sub(v.y)
          records.element(slot).assign(vec4(p.x,h,p.y,time))
          records.element(slot.add(uint(1))).assign(vec4(v.x,down,v.z,v.w))
          const flux=v.w.mul(width/(bins*hz))
          const aeration=flux.mul(down.div(13.65)).mul(lip.y.mul(.6).add(.74))
          const patch=grid(p).sub(vec2(left,top))
          Loop({type:'uint',start:0,end:9},({i:j})=>{
            const add=(k:Node<'uint'>,value:Node<'float'>)=>{
              atomicAdd(sums.element(k),uint(value.mul(units).round()))
            }
            const a=(footprint(coord(p),j) as Node<'vec3'>).toVar()
            If(a.xy.greaterThanEqual(0).all().and(a.xy.lessThan(vec2(columns,rows)).all()),()=>{
              add(uint(a.x.add(a.y.mul(columns))),aeration.mul(a.z))
            })
            if(water){
              const b=(footprint(patch,j) as Node<'vec3'>).toVar()
              If(b.xy.greaterThanEqual(0).all().and(b.xy.lessThan(vec2(nx,nz)).all()),()=>{
                const k=uint(b.x.add(b.y.mul(nx))).mul(uint(4)).add(uint(cells))
                const mass=b.z.mul(flux)
                add(k,mass)
                // Bias lateral momentum for the unsigned accumulator.
                add(k.add(uint(1)),mass.mul(v.x.add(1)))
                add(k.add(uint(2)),mass.mul(v.z))
                add(k.add(uint(3)),aeration.mul(b.z))
              })
            }
          })
        })
      })
    })().compute((2*margin+1)*bins).setName('Land cascade packets')

    const take=(j:Node<'uint'>)=>float(atomicExchange(sums.element(j),uint(0))).div(units)
    const feed=Fn(()=>{
      if(!water)return
      const i=instanceIndex,k=i.mul(uint(4)).add(uint(cells))
      const id=i.mod(uint(nx)).add(i.div(uint(nx)).mul(uint(n))).add(uint(top*n+left))
      const input=vec4(take(k),take(k.add(uint(1))),take(k.add(uint(2))),take(k.add(uint(3)))).toVar()
      const source=input.mul(.18*Math.max(.65,speed)*scale*scale)
      const cell=water.element(id)
      const dv=vec2(source.y.sub(source.x),source.z).div(.9)
      cell.assign(cell.add(vec4(source.x,dv,source.w.mul(7.5))))
    })().compute(nx*nz).setName('Deposit cascade volume and momentum')

    const carry=Fn(()=>{
      const i=instanceIndex
      const q=vec2(i.mod(uint(columns)),i.div(uint(columns)))
      const p=q.sub(vec2(columns/2,rows*.375)).mul(vec2(dx,dz))
      const cell=water?sample(water,p.add(vec2(32,32+z0)).mul(scale),n,n):vec4(0)
      const drift=advect(p,cell,tick.div(hz)) as Node<'vec2'>
      const back=sample(surface,q.sub(drift.div(vec2(hz*dx,hz*dz))),columns,rows)
      const dose=take(i).div(dx*dz).toVar()
      const fresh=back.x.mul(.876).add(dose.mul(8))
      const foam=back.y.mul(.989).add(dose.mul(1.5))
      next.element(i).assign(vec4(fresh,foam,cell.x,dose))
    })().compute(cells).setName('Carry aerated water from the plunge')
    // Diffuse the entrained air across neighbours before lifting the
    // roller. Narrow impacts otherwise turn into isolated mesh spikes.
    const save=Fn(()=>{
      const i=instanceIndex,c=next.element(i)
      const x=float(i.mod(uint(columns))),y=float(i.div(uint(columns)))
      const tap=(u:Node<'float'>,v:Node<'float'>)=>next.element(uint(v.mul(columns).add(u)))
      const sum=tap(x.sub(1).max(0),y).add(tap(x.add(1).min(columns-1),y))
        .add(tap(x,y.sub(1).max(0))).add(tap(x,y.add(1).min(rows-1)))
      surface.element(i).assign(mix(c,sum.mul(.25),vec4(.63,.14,.39,0)))
    })().compute(cells)
      .setName('Store cascade air')
    const passes=water?[scatter,feed,carry,save]:[scatter,carry,save]
    return {
      step(renderer:WebGPURenderer,j:number){
        tick.value=j
        renderer.compute(passes)
      },
      dispose(){
        for(const pass of [scatter,feed,carry,save])pass.dispose()
        impulses.dispose()
        scratch.dispose()
      },
    }
  }
  return {at,hits,air,prime,connect,dispose(){hits.dispose();air.dispose()}}
}
export type LandingMap=ReturnType<typeof landingMap>
