import type { StorageBufferAttribute } from 'three/webgpu'
import { contactSites } from './contact.js'
import { sampleWavesAt, type WaterStyle } from './waves.js'

export interface Slam {
  x:number; z:number; nx:number; nz:number
  y:number; birth:number; strength:number; seed:number
}

const rate=24, lifetime=1.85, cooldown=20
const clamp=(v:number)=>Math.min(1,Math.max(0,v))
const seedAt=(i:number,tick:number)=>{
  let x=Math.imul(i+1,0x9e3779b1)^Math.imul(tick,0x85ebca6b)
  x=Math.imul(x^(x>>>16),0x7feb352d)
  x=Math.imul(x^(x>>>15),0x846ca68b)
  return ((x^(x>>>16))>>>0)/4294967296
}

function exposed(sdf:StorageBufferAttribute){
  const n=Math.sqrt(sdf.count)
  const distance=(x:number,z:number)=>{
    const i=Math.round(clamp(x/64+.5)*(n-1))
    const j=Math.round(clamp(z/64+.5)*(n-1))
    return sdf.array[i+j*n]
  }
  return contactSites(sdf.array,n).map(({x,z,nx,nz})=>{
    // Discount lee faces and contact lines trapped in a narrow crevice.
    const facing=clamp(-.61*nx-.79*nz)
    const clearance=clamp(distance(x+1.1*nx,z+1.1*nz)/.9)
    const exposure=(.47+.53*facing)*(.35+.65*clearance)
    return {x,z,nx,nz,exposure}
  }).filter(s=>s.exposure>.34)
}

/** Peak incident velocity at the rock edge. The analytic swell lets us test
 * the next sample without delaying the event or reading back GPU state. */
export function createSlams(sdf:StorageBufferAttribute,{style='reef',swellScale=1}:{style?:WaterStyle;swellScale?:number}={}){
  let version=-1,last=-Infinity,sites:ReturnType<typeof exposed>=[]
  let events:Slam[]=[]
  let peaks:{tick:number;i:number}[]=[]
  let prev=new Float64Array(),now=new Float64Array(),next=new Float64Array()
  let heights=new Float64Array(),future=new Float64Array()
  function sample(tick:number,scores:Float64Array,y:Float64Array){
    for(let i=0;i<sites.length;i++){
      const {x,z,nx,nz,exposure}=sites[i]
      const {height,velocity:v}=sampleWavesAt(x,z,tick/rate,style,swellScale)
      const incident=-(v.x*nx+v.z*nz)
      y[i]=height
      scores[i]=height>.04 && incident>.08 && v.y>0
        ? exposure*(.86*incident+.38*height+.34*v.y) : 0
    }
  }
  const near=(i:number,j:number,d:number)=>{
    const a=sites[i],b=sites[j]
    return (a.x-b.x)**2+(a.z-b.z)**2<d*d
  }
  function step(tick:number){
    sample(tick+1,next,future)
    while(peaks.length && tick-peaks[0].tick>=cooldown)peaks.shift()
    for(let i=0;i<sites.length;i++){
      const score=now[i]
      if(score<.84 || score<=prev[i] || score<next[i])continue
      // Suppress weaker points on the same incoming front before cooldown.
      let dominant=true
      for(let j=0;j<sites.length;j++){
        if((now[j]>score || (now[j]===score && j<i)) && near(i,j,3.1)){
          dominant=false
          break
        }
      }
      if(!dominant)continue
      const blocked=peaks.some(p=>near(i,p.i,3.1))
      // Record even suppressed local maxima. This bounds the replay window
      // for a seek and makes direct queries match sequential animation.
      peaks.push({i,tick})
      if(blocked)continue
      const {x,z,nx,nz}=sites[i]
      events.push({x,z,nx,nz,y:heights[i],birth:tick/rate,
        strength:clamp((score-.55)/1.18),seed:seedAt(i,tick)})
      if(events.length>24)events.shift()
    }
    const tmp=prev;prev=now;now=next;next=tmp
    const y=heights;heights=future;future=y
  }
  function sampleSlams(t:number):readonly Slam[]{
    if(!Number.isFinite(t))throw RangeError('Invalid slam time')
    const tick=Math.floor(t*rate)
    if(!Number.isSafeInteger(tick))throw RangeError('Invalid slam time')
    if(version!==sdf.version){
      sites=exposed(sdf)
      version=sdf.version
      last=-Infinity
    }
    if(!sites.length || swellScale===0)return []
    const start=tick-Math.ceil(lifetime*rate)-cooldown
    if(tick<last || last<start){
      events=[];peaks=[]
      const n=sites.length
      prev=new Float64Array(n);now=new Float64Array(n);next=new Float64Array(n)
      heights=new Float64Array(n);future=new Float64Array(n)
      sample(start-1,prev,heights)
      sample(start,now,heights)
      last=start-1
    }
    while(last<tick)step(++last)
    // Only evict on an integer sample boundary. Between ticks a scrub can
    // cross the exact 1.85 s expiry in either direction without re-sampling.
    while(events.length && tick/rate>=events[0].birth+lifetime)events.shift()
    let first=0
    while(first<events.length && t>=events[first].birth+lifetime)first++
    return events.slice(first)
  }
  return {sample:sampleSlams}
}
