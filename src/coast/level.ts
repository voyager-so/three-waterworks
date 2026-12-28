/** Cosine constituent. Range is high minus low in metres, period in
 * simulation seconds, phase in radians (zero starts at high water). */
interface Constituent {
  range:number
  period:number
  phase?:number
}

export type CoastLevel=number|((seconds:number)=>number)|(Constituent&{second?:Constituent})

function harmonic({range,period,phase=0}:Constituent){
  if(!Number.isFinite(range)||range<0||!Number.isFinite(period)||period<1||!Number.isFinite(phase))
    throw RangeError('Invalid tide constituent')
  return (seconds:number)=>.5*range*Math.cos(2*Math.PI*(seconds%period)/period+phase)
}

function checked(value:number){
  if(!Number.isFinite(value)||Math.abs(value)>1.5)throw RangeError('Coast level must be within ±1.5 m')
  return value
}

function signal(source:CoastLevel){
  if(typeof source==='function')return source
  if(typeof source==='number'){
    checked(source)
    return ()=>source
  }
  if(!source||source.range+(source.second?.range??0)>3)throw RangeError('Invalid tide range')
  const main=harmonic(source),second=source.second&&harmonic(source.second)
  return (seconds:number)=>main(seconds)+(second?.(seconds)??0)
}

/** Drive both substeps from the fixed clock. Replacing a signal keeps
 * the current stage and absolute time, including the phase of a tide. */
export function coastLevel(source:CoastLevel){
  let target=signal(source)
  let value=checked(target(0))
  return {
    get value(){return value},
    setLevel(next:CoastLevel){target=signal(next)},
    advance(seconds:number){
      const delta=checked(target(seconds))-value
      value+=Math.max(-.25/60,Math.min(.25/60,delta))
      return value
    },
  }
}

// The outermost row is a reservoir. Prescribe stage and extrapolate
// normal velocity from the first interior row, relaxing it towards
// incident velocity to damp reflections. The *same* Riemann flux as
// every internal face then transfers volume into or out of the domain.
// Never relax interior stage, even in deep, disconnected depressions.
export function levelBoundary(size:number,wave:string){
  return `
    let x=i%${size}u;
    let z=i/${size}u;
    let end=${size-1}u;
    if(x==0u||x==end||z==0u||z==end){
      let wave=${wave};
      let still=datum-c.w;
      let h=clamp(still+wave.x,0.,5.5);
      var velocity=wave.yz;
      if(x==0u||x==end){
        velocity.x=mix(coastFlow(select(w,e,x==0u)).x,wave.y,.16);
      }
      if(z==0u||z==end){
        velocity.y=mix(coastFlow(select(s,n,z==0u)).y,wave.z,.16);
      }
      let speed=min(1.,4.4/max(.0001,length(velocity)));
      return vec4f(h,velocity*speed*select(0.,h,h>.002),c.w);
    }
    let weight=0.;`
}
