import {column,ellipsoidFit,makeEllipsoids} from './ellipsoids.js'
export type {ParticleEllipsoids} from './ellipsoids.js'
import {
  StorageBufferAttribute, Vector3, Vector4,
  type ComputeNode, type Node, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, Loop, Break, atomicExchange, atomicStore, float, instanceIndex, storage,
  uint, uniform, vec3, vec4,
} from 'three/tsl'
import { advanceBall, ballAt, makeContainer, makeTank, stepSeconds, strikerRadius, validTriple,
  type ParticleOptions, type Impactor } from './model.js'
import {bodyParameters,gpuSphere} from './gpu-body.js'
import {createReactionMeter} from './reaction.js'
import { tankKernels } from './kernels.js'
export type { ParticleOptions, Impactor, Triple, TankBox, FillBox, ParticleSolid } from './model.js'

/** GPU position-based fluid. Owns all buffers, including the stable public
 * vec4(x,y,z,density/restDensity) positions. Bind those read-only for drawing.
 * Default tank is 6 x 4 x 4 metres, centred on (0,2,0). One world unit = one metre. */
export function createParticleField({spacing=.11,iterations=3,domain,fill,solids=[],acceleration,gravity=[0,-9.81,0],
  gpuBody,impactor=gpuBody!==undefined||(domain===undefined&&fill===undefined&&solids?.length===0),aeration:trackAir=false,
  anisotropy=false,reaction:trackReaction=false,fluidDensity=1000}:ParticleOptions={}){
  const params=gpuBody===undefined?null:bodyParameters(gpuBody)
  if(params&&(!impactor||trackReaction))throw RangeError('GPU body requires impactor and owns its reaction')
  if(trackReaction&&!impactor)throw RangeError('Reaction requires a moving impactor')
  if(!(fluidDensity>0&&fluidDensity<=10000&&Number.isFinite(fluidDensity)))throw RangeError('Invalid fluid density')
  if(!Number.isInteger(iterations)||iterations<1||iterations>8)throw RangeError('Invalid pressure iterations')
  if(!Array.isArray(solids))throw RangeError('Expected a list of tank solids')
  const dv=uniform(new Vector3()),up=uniform(new Vector4())
  function accelerate(x:number,y:number,z:number){
    const g=Math.hypot(x,y,z)
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||g>100)throw RangeError('Invalid tank gravity')
    dv.value.set(x,y,z).multiplyScalar(stepSeconds)
    // Bound tracer gain as gravity vanishes. Fade orientation at the
    // same rate, so arbitrarily small accelerations cannot flip a visible
    // plume. The physical acceleration above remains unmodified.
    const scale=Math.max(g,1)
    up.value.set(-x/scale,-y/scale,-z/scale,scale)
  }
  if(!validTriple(gravity))throw RangeError('Invalid tank gravity')
  accelerate(...gravity)
  const box=domain!==undefined||fill!==undefined||solids.length?makeContainer(spacing,domain,fill,impactor,solids):undefined
  const {initial,width,height,cells,count}=box??makeTank(spacing)
  const {shared,adjacent,cell,contribution,correction,entrain,predict,pressure,project,resolve,
    predictionKick,pressureKick,velocityKick}=tankKernels(box?.half,spacing,box?.solids)
  const positions=new StorageBufferAttribute(initial,4)
  const aeration=trackAir?new StorageBufferAttribute(count,1):undefined
  const air=aeration?storage(aeration,'float').toReadOnly():undefined
  const velocities=new StorageBufferAttribute(box?.speed??count,4)
  // Reuse the public buffer as an intermediate in a translated domain. The
  // final projection always lands in private scratch and publish restores
  // world space. Local integration retains subcell precision far from zero.
  const previous=box?new StorageBufferAttribute(box.local,4):positions
  const trial=[0,1].map(k=>box&&k!==iterations%2?positions:new StorageBufferAttribute(count,4))
  const constraints=new StorageBufferAttribute(params?count*3+4:trackReaction?count*3:count,2)
  const meter=trackReaction||params?createReactionMeter(constraints,count,fluidDensity*spacing**3):undefined
  const heads=new StorageBufferAttribute(new Uint32Array(cells),1)
  const links=new StorageBufferAttribute(new Uint32Array(count),1)
  const grid=uniform(new Vector3(spacing,width,height))
  const hostBall=uniform(new Vector4(0,0,0,0)),hostMove=uniform(new Vector3())
  const body=params?gpuSphere(params,meter!,constraints,ballAt(0,spacing,box?.half),spacing,dv,box):null
  const ball=body?.ball??hostBall,move=body?.move??hostMove
  const old=storage(previous,'vec4').toReadOnly()
  const velocity=storage(velocities,'vec4').toReadOnly()
  const top=storage(heads,'uint').toAtomic()
  const head=storage(heads,'uint').toReadOnly()
  const next=storage(links,'uint').toReadOnly()
  const i=instanceIndex, s=grid.x
  const clock=acceleration?uniform(0):null
  const start=Fn(()=>{
    const position=old.element(i).xyz
    const world=box?position.add(vec3(...box.center)):position
    const kick=acceleration?dv.add(acceleration(world,velocity.element(i).xyz,clock!).mul(stepSeconds)):dv
    meter?.record(predictionKick(old.element(i).xyz,velocity.element(i).xyz,s,ball,kick) as Node<'vec3'>)
    storage(trial[0],'vec4').element(i).assign(predict(old.element(i),velocity.element(i),s,ball,kick))
  })().compute(count).setName('Tank predict')
  const clear=Fn(()=>{
    atomicStore(top.element(i),uint(0))
  })().compute(cells).setName('Empty tank grid')

  function neighbourhood(source:StorageBufferAttribute){
    const input=storage(source,'vec4').toReadOnly()
    const insert=Fn(()=>{
      const at=cell(input.element(i).xyz,grid) as Node<'uint'>
      const previous=atomicExchange(top.element(at),i.add(uint(1))).toVar()
      storage(links,'uint').element(i).assign(previous)
    })().compute(count).setName('Index tank particles')
    // Each particle owns one link. Search every chain to completion, with
    // no fixed-size neighbour array or truncation in high-density impacts.
    function neighbours(p:Node<'vec3'>,visit:(j:Node<'uint'>,d:Node<'vec3'>)=>void){
      const base=(cell(p,grid) as Node<'uint'>).toVar()
      Loop(27,({i:lane})=>{
        const at=adjacent(base,lane,grid) as Node<'uint'>
        const cursor=head.element(at).toVar()
        Loop(()=>{
          If(cursor.equal(uint(0)),()=>{Break()})
          const j=cursor.sub(uint(1)).toVar()
          cursor.assign(next.element(j))
          const d=p.sub(input.element(j).xyz).div(s).toVar()
          If(d.dot(d).lessThan(4),()=>{
            visit(j,d)
          })
        })
      })
    }
    return {input,insert,neighbours}
  }
  function projection(k:number,last:boolean){
    const {input,insert,neighbours}=neighbourhood(trial[k])
    const output=storage(trial[1-k],'vec4')
    const density=Fn(()=>{
      const p=input.element(i).xyz.toVar()
      const sum=vec4(0).toVar(),g2=float(0).toVar()
      neighbours(p,(_j,d)=>{
        const pair=(contribution(d) as Node<'vec4'>).toVar()
        sum.addAssign(pair)
        g2.addAssign(pair.xyz.dot(pair.xyz))
      })
      const destination=meter?.history??storage(constraints,'vec2')
      destination.element(i).assign(pressure(p,s,ball,sum,g2))
    })().compute(count).setName('Tank density and multiplier')
    const info=meter?.history??storage(constraints,'vec2').toReadOnly()
    const shift=Fn(()=>{
      const p=input.element(i).xyz.toVar()
      const lambda=info.element(i).toVar()
      const delta=vec3(0).toVar(),blend=vec3(0).toVar()
      const history=last?air:undefined
      const stats=history?vec4(0).toVar():undefined
      const exchange=history?float(0).toVar():undefined
      neighbours(p,(j,d)=>{
        const pair=(contribution(d) as Node<'vec4'>).toVar()
        delta.addAssign(correction(d,pair,lambda.x.add(info.element(j).x),i,j) as Node<'vec3'>)
        // XSPH velocity smoothing in displacement units, evaluated using
        // one coherent Jacobi snapshot before the final correction.
        if(last){
          const relative=old.element(i).xyz.sub(old.element(j).xyz).sub(d.mul(s))
          blend.addAssign(relative.mul(pair.w))
          if(history){
            stats!.addAssign(vec4(pair.xyz,relative.dot(relative).mul(pair.w)))
            exchange!.addAssign(history.element(j).sub(history.element(i)).mul(pair.w))
          }
        }
      })
      const result=(project(p,delta,s,ball,lambda) as Node<'vec4'>).toVar()
      output.element(i).assign(result)
      meter?.record(pressureKick(p,delta,s,ball,lambda.x) as Node<'vec3'>)
      if(last){
        meter?.record(velocityKick(result.xyz,old.element(i).xyz,s,ball,move,blend) as Node<'vec3'>)
        const v=resolve(result.xyz,old.element(i).xyz,s,ball,move,blend) as Node<'vec4'>
        // Stage the new tracer in the spare velocity lane until every
        // neighbour has finished reading the old history.
        const nextAir=history?entrain(p,s,ball,lambda.y,stats!,blend,history.element(i),exchange!,v.xyz.dot(up.xyz),up.w) as Node<'float'>:null
        storage(velocities,'vec4').element(i).assign(nextAir?vec4(v.xyz,nextAir):v)
      }
    })().compute(count).setName(last?'Tank contact and velocity':'Tank pressure projection')
    return [clear,insert,density,shift]
  }
  const stages:ComputeNode[][]=[]
  const passes=body?[body.advance,start]:[start]
  for(let n=0;n<iterations;n++){
    const k=n%2, slot=n===iterations-1?2:k
    stages[slot]??=projection(k,n===iterations-1)
    passes.push(...stages[slot])
  }
  const finish=Fn(()=>{
    const final=storage(trial[iterations%2],'vec4').toReadOnly().element(i)
    const world=storage(positions,'vec4').element(i)
    if(box){
      storage(previous,'vec4').element(i).assign(final)
      world.assign(vec4(final.xyz.add(vec3(...box.center)),final.w))
    }else world.assign(final)
    if(aeration)storage(aeration,'float').element(i).assign(velocity.element(i).w)
  })().compute(count).setName('Publish tank surface')
  passes.push(finish)
  if(body)passes.push(meter!.gather,body.correct)

  const ellipsoids=anisotropy?makeEllipsoids(initial):undefined
  const display:ComputeNode[]=[]
  if(ellipsoids){
    // The last pressure grid predates the final projection. Rebuild from
    // the published positions using the same scratch, without a second grid.
    const {input,insert,neighbours}=neighbourhood(previous)
    const fit=ellipsoidFit(shared)
    const origin=box?vec3(...box.center):vec3(0)
    const buffers=[ellipsoids.centers,ellipsoids.radii,ellipsoids.rotations]
    const reconstruct=Fn(()=>{
      const particle=input.element(i).toVar()
      const first=vec4(0).toVar(),second=vec4(0).toVar(),mixed=vec3(0).toVar()
      neighbours(particle.xyz,(_j,d)=>{
        const u=float(1).sub(d.dot(d).mul(.25))
        const w=u.mul(u).toVar()
        first.addAssign(vec4(d.mul(w),w))
        second.addAssign(vec4(d.mul(d).mul(w),1))
        mixed.addAssign(d.yzx.mul(d.zxy).mul(w))
      })
      const shape=(fit(particle,s,ball,origin,first,second,mixed) as Node<'mat4'>).toVar()
      buffers.forEach((buffer,k)=>{
        storage(buffer,'vec4').element(i).assign(column(shape,uint(k)) as Node<'vec4'>)
      })
    })().compute(count).setName('Fit tank ellipsoids')
    display.push(clear,insert,reconstruct)
  }
  let displayed=-1
  let owner:WebGPURenderer|undefined
  let ticks=0,pending=0,disposed=false
  const margin=strikerRadius+spacing
  const clamp=(v:number,r:number)=>Math.max(margin-r,Math.min(r-margin,v))
  const auto=(t:number)=>box&&!impactor?{x:0,y:0,z:0,radius:0}:ballAt(t,spacing,box?.half)
  let current=auto(0),target:Impactor|undefined
  if(ellipsoids&&impactor&&!body)hostBall.value.set(current.x,current.y,current.z,current.radius)
  const check=()=>{if(disposed)throw Error('Particle field disposed')}
  return {
    positions,aeration,ellipsoids,count,spacing,radius:spacing*.5,
    /** Borrowed vec4. World velocity in m/s in XYZ, W reserved. */
    velocities,
    /** Last flushed world impulse in N s (xyz), sample duration in seconds (w). */
    reaction:body?undefined:meter?.reaction,
    /** Borrowed vec4s: world position and radius, velocity and zero,
     * measured fluid impulse and step duration. Read on GPU. */
    gpuBody:body?.state,
    /** Queue a world impulse in N s for the next solver tick. */
    applyImpactorImpulse(x:number,y:number,z:number){
      check()
      if(!body)throw Error('Enable gpuBody to apply an impulse')
      body.apply(x,y,z)
    },
    /** GPU-only consumer. Drains all completed ticks since the last sample. */
    flushReaction(renderer:WebGPURenderer){
      check()
      if(owner&&owner!==renderer)throw Error('Particle field belongs to another renderer')
      return !body&&(meter?.flush(renderer,ticks)??false)
    },
    /** Non-blocking alternative. Null if disabled, empty, or still reading. */
    async readReaction(renderer:WebGPURenderer){
      check()
      if(owner&&owner!==renderer)throw Error('Particle field belongs to another renderer')
      return !body&&meter?meter.read(renderer,ticks):null
    },
    /** Refresh display-only buffers after the final physics step of a frame.
     * No work when disabled, or when the current tick has already been fitted. */
    updateEllipsoids(renderer:WebGPURenderer){
      check()
      if(!ellipsoids)return
      if(!renderer.hasInitialized())throw Error('Initialize the renderer before fitting ellipsoids')
      if(owner&&owner!==renderer)throw Error('Particle field belongs to another renderer')
      owner=renderer
      if(displayed===ticks)return
      renderer.compute(display)
      displayed=ticks
    },
    get time(){return ticks*stepSeconds},
    /** Apply acceleration in world X,Y,Z (m/s²) to subsequent fixed steps. */
    setGravity(x:number,y:number,z:number){
      check()
      accelerate(x,y,z)
    },
    impact():Impactor{
      check()
      if(body)throw Error('Read the gpuBody storage buffer for the dynamic pose')
      const p={...current,radius:impactor?current.radius:0}
      if(box){p.x+=box.center[0];p.y+=box.center[1];p.z+=box.center[2]}
      return p
    },
    setImpactor(x:number,y:number,z:number){
      check()
      if(body)throw Error('GPU body owns the impactor')
      if(![x,y,z].every(Number.isFinite))throw RangeError('Invalid collider target')
      target=box?{
        x:clamp(x-box.center[0],box.half[0]),y:clamp(y-box.center[1],box.half[1]),
        z:clamp(z-box.center[2],box.half[2]),radius:strikerRadius,
      }:{x:clamp(x,3),y:2+clamp(y-2,2),z:clamp(z,2),radius:strikerRadius}
    },
    releaseImpactor(){
      check()
      if(body)throw Error('GPU body owns the impactor')
      target=undefined
    },
    step(renderer:WebGPURenderer,dt:number){
      check()
      if(!Number.isFinite(dt)||dt<0||dt>1)throw RangeError('Invalid tank interval')
      if(!renderer.hasInitialized())throw Error('Initialize the renderer before stepping the particle field')
      if(owner&&owner!==renderer)throw Error('Particle field belongs to another renderer')
      owner=renderer
      pending+=dt
      while(pending+1e-12>=stepSeconds){
        if(clock)clock.value=ticks*stepSeconds
        if(body){
          renderer.compute(passes)
          body.clear()
        }else{
          const p=advanceBall(current,target??auto((ticks+1)*stepSeconds))
          hostMove.value.set(p.x-current.x,p.y-current.y,p.z-current.z).multiplyScalar(1/stepSeconds)
          hostBall.value.set(p.x,p.y,p.z,impactor?p.radius:0)
          renderer.compute(passes)
          current=p
        }
        ticks++
        pending=Math.max(0,pending-stepSeconds)
      }
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const item of new Set([...passes,...display]))if(item!==meter?.gather)item.dispose()
      body?.state.dispose()
      if(ellipsoids)for(const buffer of Object.values(ellipsoids))buffer.dispose()
      meter?.dispose()
      aeration?.dispose()
      for(const buffer of [previous,velocities,...trial,constraints,heads,links])buffer.dispose()
    },
  }
}
