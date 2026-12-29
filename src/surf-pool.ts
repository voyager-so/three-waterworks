import { HalfFloatType, LinearFilter, StorageBufferAttribute, StorageTexture, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, float, instanceIndex, storage, texture, textureStore, uint, uniform, uvec2, vec2, vec4, wgslFn } from 'three/tsl'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerEdge, crestBand } from './breaker-profile.js'
import { sampleWaves } from './waves.js'
import { shorelineScale } from './shoreline.js'

const spacing=.125,scale=1/spacing
const x0=BREAKER_EXTENT*scale+.5,z0=7*scale+.5
const width=2*BREAKER_EXTENT/spacing+1,height=13/spacing+1
const beach={start:-3,end:5.5}

// The falling tip meets a locally level pool. A depression centred on
// that contact splits into a lip behind it and a shoreward rebound.
// Each positive lobe returns part of the volume of the negative lobe.
const impulse=wgslFn(`fn surfImpulse(z:f32,source:vec4f,cycle:f32)->vec4f{
  let age=(fract(cycle-source.y+.5)-.5)*${BREAKER_PERIOD}.;
  let d=z-source.x;
  if(age< -2.6 || age>2.52 || abs(d)>5.){return vec4f(0.);}
  let approach=smoothstep(-2.6,-1.13,age)*(1.-smoothstep(-.5,0.,age));
  let dx=d-1.42*age;
  let dip=exp(-.75*dx*dx);
  let trough=approach*(.047*exp(-.21*dx*dx)-.15*dip);
  let still=smoothstep(-.61,-.08,age)*(1.-smoothstep(.19,1.12,age));
  let level=-source.w*exp(-.95*d*d)*still;
  // A low bow wave runs ahead of the plunging jet. Keep its
  // trailing ripples clear of the contact point and fade into rebound.
  let lead=d-.72-.92*age;
  let bow=smoothstep(-.58,-.11,age)*(1.-smoothstep(.0,.23,age))
    *smoothstep(.12,.58,d)*exp(-1.42*lead*lead)*(.077+.023*cos(13.*lead));
  let u=max(0.,age);
  let radius=.48+u*(1.92-.48*u);
  let spread=.54+.24*u;
  let front=(d-radius)/spread;
  let back=(d+.68*radius)/(.95*spread);
  let hole=d/(1.62*spread);
  let rebound=.32+.36*smoothstep(.09,.31,u)*(1.-smoothstep(.31,.75,u));
  let lobes=rebound*exp(-front*front)+.19*exp(-back*back)-(.18+rebound)/1.62*exp(-hole*hole);
  let hit=smoothstep(0.,.09,u)*exp(-1.4*u)*(1.-smoothstep(1.55,2.52,u));
  let end=1.-smoothstep(4.65,5.49,z);
  let bubbles=smoothstep(.0,.13,u)*exp(-.68*u)*(1.-smoothstep(1.58,2.49,u));
  let pocket=exp(-.87*front*front)+.69*exp(-hole*hole);
  return vec4f(level+source.z*end*(trough+bow+hit*lobes),source.z*end*bubbles*pocket,0.,0.);
}`)

const deform=wgslFn(`fn surfPool(p:vec2f,water:vec4f,field:texture_2d<f32>,smp:sampler)->vec4f{
  if(abs(p.x)>=${BREAKER_EXTENT}. || p.y<= -7. || p.y>=6.){return water;}
  let step=1./vec2f(textureDimensions(field));
  let uv=(p*${scale}.+vec2f(${x0},${z0}))*step;
  let h=textureSampleLevel(field,smp,uv,0.).rg;
  let sx=textureSampleLevel(field,smp,uv+vec2f(step.x,0.),0.).r-textureSampleLevel(field,smp,uv-vec2f(step.x,0.),0.).r;
  let sz=textureSampleLevel(field,smp,uv+vec2f(0.,step.y),0.).r-textureSampleLevel(field,smp,uv-vec2f(0.,step.y),0.).r;
  return water+vec4f(h.x,${scale/2}.*sx,${scale/2}.*sz,h.y);
}`)

export function surfPool(){
  const cycle=uniform(0),air=uniform(0)
  let connected=false
  const field=new StorageTexture(width,height)
  field.type=HalfFloatType
  field.minFilter=field.magFilter=LinearFilter
  const map=texture(field)
  const line=new StorageBufferAttribute(width,4)
  for(let i=0;i<width;i++){
    const x=i*spacing-BREAKER_EXTENT
    const edge=breakerEdge(x,0)
    const energy=Math.min(1.44,Math.sqrt(edge.impactEnergy/345))
    line.setXYZW(i,edge.impactZ,edge.impactTime/BREAKER_PERIOD,energy*(1+.24*crestBand(.87*x)),0)
  }
  const sources=storage(line,'vec4').toReadOnly()
  const pass=Fn(()=>{
    const i=instanceIndex.mod(uint(width)),j=instanceIndex.div(uint(width))
    const output=impulse({z:float(j).mul(spacing).sub(7),source:sources.element(i),cycle}) as Node<'vec4'>
    textureStore(field,uvec2(i,j),output).toWriteOnly()
  })().compute(width*height).setName('Displace surf pool')
  return {
    shoreline:{...beach,deform(p:Node<'vec2'>,water:Node<'vec4'>){
      connected=true
      const result=deform({p,water,field:map,smp:map}) as Node<'vec4'>
      return vec4(result.xyz,water.w.add(result.w.sub(water.w).mul(air)))
    }},
    offset(p:Node<'vec2'>){
      return texture(field,p.mul(scale).add(vec2(x0,z0)).div(vec2(width,height))).level(float(0)).x
    },
    update(renderer:WebGPURenderer,t:number,swellTime:number,foam:number){
      // A caller retaining a plain shoreline sees the undisturbed pool.
      if(!connected)return
      air.value=Math.min(1,Math.max(0,foam))
      cycle.value=t/BREAKER_PERIOD
      for(let i=0;i<width;i++){
        const z=line.getX(i)
        const swell=sampleWaves(i*spacing-BREAKER_EXTENT,z,swellTime,'reef')*shorelineScale(z,beach)
        line.setW(i,swell*Math.min(1,line.getZ(i)*1.75))
      }
      line.needsUpdate=true
      renderer.compute(pass)
    },
    dispose(){
      pass.dispose()
      line.dispose()
      field.dispose()
    },
  }
}

export type SurfPool=ReturnType<typeof surfPool>
