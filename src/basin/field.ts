import { StorageBufferAttribute, Vector4, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, select, storage, uint, uniform, wgslFn } from 'three/tsl'

export interface BasinPressure {
  x:number
  z:number
  /** Equivalent head in metres. Positive depresses the surface. */
  head:number
  radius?:number
}

export interface BasinOptions {
  width:number
  depth:number
  columns:number
  rows:number
  waveSpeed:number
  damping:number
}

const defaults:BasinOptions={width:12,depth:18,columns:257,rows:385,waveSpeed:2.75,damping:.65}

function configure(options:Partial<BasinOptions>){
  const config={...defaults,...options}
  const {width,depth,columns,rows,waveSpeed,damping}=config
  if(![width,depth,waveSpeed,damping].every(Number.isFinite)||width<=0||depth<=0||waveSpeed<=0||damping<0||
    !Number.isInteger(columns)||!Number.isInteger(rows)||columns<3||rows<3||columns*rows>2048*2048){
    throw RangeError('Invalid basin dimensions or wave parameters')
  }
  const dx=width/(columns-1),dz=depth/(rows-1)
  // Leapfrog requires (c dt / dx)^2 + (c dt / dz)^2 <= 1. Keep 15%
  // headroom, and use an integral number of steps per 60 Hz frame.
  const rate=60*Math.max(1,Math.ceil(waveSpeed*Math.hypot(1/dx,1/dz)/(.85*60)))
  if(rate>960)throw RangeError('Basin spacing requires more than 960 steps/s')
  const dt=1/rate
  const drag=damping*dt/2
  const grid=new Vector4(waveSpeed**2*dt/dx**2,waveSpeed**2*dt/dz**2,1-drag,1/(1+drag))
  const clock=new Vector4(dt,.5/dx,.5/dz,Math.exp(-dt*1.65))
  return {...config,dx,dz,dt,grid,clock,count:columns*rows}
}
type Grid=ReturnType<typeof configure>

// Stamp a compact, separable Gaussian and its discrete Laplacian. The
// mirrored ghosts are identical to the wave stencil's. This guarantees a
// zero-volume source, including at walls and corners (half-area edge nodes).
function stamp(g:Grid,values:Float32Array,x:number,z:number,r:number,scale:number,channel:number){
  const {columns:n,rows:m,dx,dz}=g
  const cx=x+g.width/2,cz=z+g.depth/2
  const xs=Math.max(0,Math.floor((cx-4*r)/dx)-1),xe=Math.min(n-1,Math.ceil((cx+4*r)/dx)+1)
  const zs=Math.max(0,Math.floor((cz-4*r)/dz)-1),ze=Math.min(m-1,Math.ceil((cz+4*r)/dz)+1)
  const gaussian=(d:number)=>Math.abs(d)>4*r?0:Math.exp(-d*d/(r*r))
  const axis=(a:number,h:number,len:number,center:number,start:number,end:number)=>{
    const f=new Float64Array(a)
    for(let i=start;i<=end;i++){
      const p=i*h
      f[i]=gaussian(p-center)+gaussian(p+center)+gaussian(p-2*len+center)
    }
    return f
  }
  const fx=axis(n,dx,g.width,cx,xs,xe),fz=axis(m,dz,g.depth,cz,zs,ze)
  const lap=(f:Float64Array,i:number,h:number)=>
    (f[i?i-1:1]+f[i+1<f.length?i+1:i-1]-2*f[i])/(h*h)
  const norm=scale/(fx[Math.round(cx/dx)]*fz[Math.round(cz/dz)])
  for(let j=zs;j<=ze;j++){
    const z2=lap(fz,j,dz)
    for(let i=xs;i<=xe;i++){
      values[2*(j*n+i)+channel]+=norm*(fz[j]*lap(fx,i,dx)+fx[i]*z2)
    }
  }
}

function controller(g:Grid,forces:Float32Array){
  let ticks=0,accumulated=0,dirty=false,kick=false,disposed=false
  const {width,depth,columns,rows,dt}=g
  const check=()=>{if(disposed)throw Error('Basin disposed')}
  function radius(x:number,z:number,strength:number,r:number){
    check()
    if(![x,z,strength,r].every(Number.isFinite)||r<=0)throw RangeError('Invalid basin forcing')
    return Math.max(r,1.5*g.dx,1.5*g.dz)
  }
  const inside=(x:number,z:number)=>Math.abs(x)<=width/2&&Math.abs(z)<=depth/2
  function setPressures(loads:readonly BasinPressure[]){
    // Validate the entire replacement before changing the current state.
    const sizes=loads.map(({x,z,head,radius:r=.55})=>radius(x,z,head,r))
    check()
    for(let i=1;i<forces.length;i+=2)forces[i]=0
    for(let i=0;i<loads.length;i++){
      const {x,z,head}=loads[i]
      if(inside(x,z)&&head)stamp(g,forces,x,z,sizes[i],head*g.waveSpeed**2*dt,1)
    }
    dirty=true
  }
  return {
    surface:{
      width,depth,columns,rows,dt,
      get time(){return ticks*dt},
      /** Downward drop. A unit impact at 35 cm radius produces a roughly
       * 10 cm depression. Multiple hits before a tick add linearly. */
      splash(x:number,z:number,strength=1,r=.35){
        const size=radius(x,z,strength,r)
        if(!inside(x,z)||!strength)return
        stamp(g,forces,x,z,size,.08*strength*g.waveSpeed*size,0)
        dirty=kick=true
      },
      /** Replace sustained pressure, in metres of equivalent water head.
       * Passing strength zero releases the previous forcing. */
      setPressure(x:number,z:number,strength:number,r=.55){
        setPressures([{x,z,head:strength,radius:r}])
      },
      /** Replace all held loads atomically. An empty array releases them. */
      setPressures,
    },
    step(elapsed:number,run:(dirty:boolean,kick:boolean)=>void){
      check()
      if(!Number.isFinite(elapsed)||elapsed<0)throw RangeError('Invalid basin time step')
      accumulated+=Math.min(elapsed,.1)
      while(accumulated+1e-10>=dt){
        run(dirty,kick)
        if(kick)for(let i=0;i<forces.length;i+=2)forces[i]=0
        kick=dirty=false
        ticks++
        accumulated-=dt
      }
    },
    release(){
      if(disposed)return false
      disposed=true
      return true
    },
  }
}

const integrate=wgslFn(`fn basinIntegrate(
  c:vec4f,w:f32,e:f32,s:f32,n:f32,v:f32,force:vec2f,kick:f32,grid:vec4f,clock:vec4f
)->vec4f{
  let impulse=force.x*kick;
  let dv=(w-c.x+e-c.x)*grid.x+(s-c.x+n-c.x)*grid.y;
  let next=(grid.z*v+dv+impulse+force.y)*grid.w;
  return vec4f(c.x+clock.x*next,next,0.,max(c.w*clock.w,smoothstep(.35,2.25,abs(impulse))));
}`)

const resolve=wgslFn(`fn basinResolve(c:vec4f,w:f32,e:f32,s:f32,n:f32,clock:vec4f)->vec4f{
  let slope=vec2f(e-w,n-s)*clock.yz;
  let churn=smoothstep(.24,.8,length(slope))*smoothstep(.4,1.3,abs(c.y));
  return vec4f(c.x,slope,max(c.w,churn));
}`)

/** Linear damped wave equation on a closed rectangular basin. Grid nodes
 * include both walls. Centered at XZ=(0,0), stored row-major, X fastest.
 * Each field sample is [height, slopeX, slopeZ, foam]. */
export function createBasinField(options:Partial<BasinOptions>={}){
  const g=configure(options)
  const field=new StorageBufferAttribute(g.count,4)
  const state=new StorageBufferAttribute(g.count,4)
  const forcing=new StorageBufferAttribute(g.count,2)
  const controllerState=controller(g,forcing.array as Float32Array)
  const surface=storage(field,'vec4'),tmp=storage(state,'vec4'),force=storage(forcing,'vec2').toReadOnly()
  const grid=uniform(g.grid),clock=uniform(g.clock),kick=uniform(0)
  const i=instanceIndex,row=uint(g.columns),x=i.mod(row)
  const left=select(x.equal(uint(0)),i.add(uint(1)),i.sub(uint(1)))
  const right=select(x.equal(uint(g.columns-1)),i.sub(uint(1)),i.add(uint(1)))
  const back=select(i.lessThan(row),i.add(row),i.sub(row))
  const front=select(i.greaterThanEqual(uint(g.count-g.columns)),i.sub(row),i.add(row))
  // Only the calling thread accesses its own staggered velocity. The second
  // dispatch is a grid-wide barrier before neighbouring heights are read.
  const evolve=Fn(()=>{
    tmp.element(i).assign(integrate(surface.element(i),surface.element(left).x,surface.element(right).x,
      surface.element(back).x,surface.element(front).x,tmp.element(i).y,force.element(i),kick,grid,clock))
  })().compute(g.count).setName('Basin pressure and elevation')
  const pack=Fn(()=>{
    surface.element(i).assign(resolve(tmp.element(i),tmp.element(left).x,tmp.element(right).x,
      tmp.element(back).x,tmp.element(front).x,clock))
  })().compute(g.count).setName('Basin normals and foam')
  const passes=[evolve,pack]
  return Object.assign(controllerState.surface,{
    field,
    step(renderer:WebGPURenderer,dt:number){
      controllerState.step(dt,(dirty,impulse)=>{
        if(dirty)forcing.needsUpdate=true
        kick.value=Number(impulse)
        renderer.compute(passes)
      })
    },
    dispose(){
      if(!controllerState.release())return
      for(const pass of passes)pass.dispose()
      field.dispose()
      state.dispose()
      forcing.dispose()
    },
  })
}

function smooth(a:number,b:number,value:number){
  const u=Math.min(1,Math.max(0,(value-a)/(b-a)))
  return u*u*(3-2*u)
}

/** CPU reference for deterministic validation. field is a packed Float32Array.
 * Heights can be initialized directly before the first step. */
export function createBasinReference(options:Partial<BasinOptions>={}){
  const g=configure(options)
  const {columns:n,rows:m,grid,clock}=g
  const field=new Float32Array(g.count*4)
  const velocity=new Float32Array(g.count)
  const next=new Float32Array(g.count)
  const forces=new Float32Array(g.count*2)
  const controls=controller(g,forces)
  function advance(){
    for(let z=0;z<m;z++)for(let x=0;x<n;x++){
      const i=z*n+x,k=i*4
      const l=x?i-1:i+1,r=x<n-1?i+1:i-1
      const b=z?i-n:i+n,f=z<m-1?i+n:i-n
      const h=field[k]
      const dv=grid.x*(field[l*4]+field[r*4]-2*h)+grid.y*(field[b*4]+field[f*4]-2*h)
      const impulse=forces[2*i]
      velocity[i]=(grid.z*velocity[i]+dv+impulse+forces[2*i+1])*grid.w
      next[i]=h+clock.x*velocity[i]
      field[k+3]=Math.max(field[k+3]*clock.w,smooth(.35,2.25,Math.abs(impulse)))
    }
    for(let z=0;z<m;z++)for(let x=0;x<n;x++){
      const i=z*n+x,k=i*4
      const sx=x&&x<n-1?(next[i+1]-next[i-1])*clock.y:0
      const sz=z&&z<m-1?(next[i+n]-next[i-n])*clock.z:0
      field[k]=next[i]
      field[k+1]=sx
      field[k+2]=sz
      const churn=smooth(.24,.8,Math.hypot(sx,sz))*smooth(.4,1.3,Math.abs(velocity[i]))
      field[k+3]=Math.max(field[k+3],churn)
    }
  }
  return Object.assign(controls.surface,{
    field,
    step(_renderer:WebGPURenderer,dt:number){controls.step(dt,advance)},
    dispose(){controls.release()},
  })
}
