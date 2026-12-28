import { DataTexture, HalfFloatType, DataUtils, LinearFilter, Vector3 } from 'three/webgpu'
import { wgslFn } from 'three/tsl'
import type { Spectrum } from './spectrum.js'

/** A constant exposure avoids pumping as frame times vary or the scene pauses.
 * X and Y estimate the material distance swept over 20 ms by the ripples
 * themselves and by vertical orbital motion under a grazing camera ray.
 * Z estimates the roughness floor from the short-wave tail. */
export function glintMoments(bands:readonly {spectrum:Spectrum}[]){
  let speed2=0,rippleSpeed2=0,slope2=0
  for(let j=0;j<bands.length;j++){
    const {coefficients:c,dispersion:d}=bands[j].spectrum
    for(let i=0;i<c.length;i+=4){
      const energy=2*(c[i]*c[i]+c[i+1]*c[i+1])
      if(!energy)continue
      const velocity=energy*d[i+2]*d[i+2]
      speed2+=velocity
      if(j===bands.length-1){
        rippleSpeed2+=velocity
        slope2+=energy*(d[i]*d[i]+d[i+1]*d[i+1])
      }
    }
  }
  // Slope-weighted phase speed squared is sum(E omega²) / sum(E k²).
  // Only the component transverse to a glint contributes to its sweep.
  return new Vector3(.02*.73*Math.sqrt(rippleSpeed2/Math.max(1e-12,slope2)),
    .02*.65*Math.sqrt(speed2),Math.min(.0015,.052*slope2))
}

// Cox & Munk clean-water mean square slope (wind at 12.5 m).
// Deduct the realized gravity modes before allocating the budget
// for ripples. Never amplify the short cascade for absent long waves.
export function slopeBudget(bands:readonly {spectrum:Spectrum}[],speed:number){
  const [swell,chop,short]=bands.map(({spectrum:{coefficients:c,dispersion:d}})=>{
    let sum=0
    for(let i=0;i<c.length;i+=4){
      sum+=2*(c[i]**2+c[i+1]**2)*(d[i]**2+d[i+1]**2)
    }
    return sum
  })
  const residual=Math.max(0,.003+.00512*Math.min(25,speed)/.9766-swell-chop)
  const weight=Math.min(1,Math.sqrt(residual/Math.max(short,1e-12)))
  return {weight,rms:Math.sqrt(Math.max(0,residual-weight*weight*short))}
}

// Tabulate the energy removed by the slope mips in the wind frame.
// One lookup covers all cascades. The 8 m band gets its own channels so
// a gust can modulate both its resolved slopes and its residual variance.
export function slopeLoss(bands:readonly {spectrum:Spectrum}[],direction:number){
  const x=Math.cos(direction),z=Math.sin(direction)
  const density=bands[2].spectrum.size/bands[2].spectrum.length
  const data=new Float64Array(16*4)
  for(const [index,{spectrum}] of bands.entries()){
    const {coefficients:c,dispersion:d,length,size}=spectrum
    const first=Math.log2(density*length/size)
    const channel=index===2?2:0
    // Gaussian with the second moment of a box mip followed by
    // bilinear reconstruction (variance in base texels squared).
    const widths=Array.from({length:16},(_,level)=>(3*4**Math.max(0,level-first)-1)/12)
    for(let i=0;i<c.length;i+=4){
      const energy=2*(c[i]*c[i]+c[i+1]*c[i+1])
      if(!energy)continue
      const along=energy*(x*d[i]+z*d[i+1])**2
      const across=energy*(x*d[i+1]-z*d[i])**2
      const k2=(d[i]**2+d[i+1]**2)*(length/size)**2
      for(let level=0;level<16;level++){
        const lost=1-Math.exp(-k2*widths[level])
        data[4*level+channel]+=along*lost
        data[4*level+channel+1]+=across*lost
      }
    }
  }
  const map=new DataTexture(Uint16Array.from(data,DataUtils.toHalfFloat),16,1)
  map.type=HalfFloatType
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  return map
}

// Project a fixed exposure onto the surface. At grazing incidence retain
// some cross-crest structure instead of using the full long axis everywhere.
export const glintFilter=wgslFn(`fn glintFilter(uv:vec2f,p:vec3f,eye:vec3f,params:vec3f,density:f32,slip:f32)->vec2f{
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let area=abs(dx.x*dy.y-dy.x*dx.y);
  // For foam-bearing seas preserve lateral compression across the
  // breaker. Retain the shutter limit along a moving crest.
  let pixel2=mix(.48*max(dot(dx,dx),dot(dy,dy))+.52*area,area,slip);
  let sweep=params.x+params.y/max(.28,abs(normalize(eye-p).y));
  let width=sqrt(1.18*pixel2+.59*sweep*sweep);
  return vec2f(log2(max(1.,density*width)),width);
}`)

// GGX in a tangent frame aligned to wind. Return directional albedo and
// reflected radiance per unit solar irradiance. The former approximates
// the hemispherical integral for water (F0=.0204), using the slope width
// seen by the eye. The remaining energy enters the water column.
export const waterSpecular=`
fn waterSpecular(n:vec3f,v:vec3f,l:vec3f,wind:vec2f,alpha:vec2f)->vec2f{
  let across=normalize(cross(n,vec3f(wind.x,0.,wind.y)));
  let along=cross(across,n);
  let nv=saturate(dot(n,v));
  let nl=saturate(dot(n,l));
  let vxy=vec2f(dot(v,along),dot(v,across));
  let lxy=vec2f(dot(l,along),dot(l,across));
  let av=alpha*vxy;
  let al=alpha*lxy;
  let a=sqrt(dot(av,av)+nv*nv*.5*dot(alpha,alpha));
  let grazing=pow(1.-nv,5.)/(1.+14.*a*exp(-8.*nv)+22.*a*a);
  let energy=.0204/(1.+2.*a*a)+.9796*grazing;
  let h=(v+l)*inverseSqrt(max(1e-8,dot(v+l,v+l)));
  let q=vec3f(vec2f(dot(h,along),dot(h,across))/alpha,dot(n,h));
  let den=dot(q,q);
  let D=1./max(1e-7,3.141593*alpha.x*alpha.y*den*den);
  let vis=.5/max(.0001,nl*sqrt(nv*nv+dot(av,av))+nv*sqrt(nl*nl+dot(al,al)));
  let F=.0204+.9796*pow(1.-saturate(dot(v,h)),5.);
  return vec2f(energy,F*D*vis*nl);
}`

// The nearest metre can resolve capillaries smaller than the FFT texels.
// Integrate a fixed shutter and roll off before the 60 Hz Nyquist limit.
// Higher frequencies still broaden reflection, even at the camera.
export const capillaries=Array.from({length:24},(_,i)=>{
  const k=2*Math.PI*10*20**((i/23)**.59)
  const angle=1.18*Math.sin(i*2.399963)
  const omega=Math.sqrt(k*(9.81+.073/1025*k*k))
  const roll=Math.min(1,Math.max(0,(60*Math.PI-omega)/70))
  const transfer=Math.exp(-((omega/60)**2)/24)*roll*roll*(3-2*roll)
  return {x:k*Math.cos(angle),z:k*Math.sin(angle),omega,transfer}
})

function packet(i:number){
  const modes=capillaries.slice(i,i+4)
  const pack=(f:(mode:typeof modes[number])=>number)=>'vec4f('+modes.map(m=>f(m).toFixed(8)).join(',')+')'
  return `{
    let kx=${pack(m=>m.x)};
    let kz=${pack(m=>m.z)};
    let phase=kx*q.x+kz*q.y-${pack(m=>m.omega)}*t+${pack(m=>m.omega*3.37%6.283185)};
    let dx=kx*du.x+kz*du.y;
    let dy=kx*dv.x+kz*dv.y;
    let amp=gain*${pack(m=>m.transfer)}*exp(-.12*(dx*dx+dy*dy));
    let r=amp*cos(phase);
    slope+=vec2f(dot(r,${pack(m=>m.x/Math.hypot(m.x,m.z))}),dot(r,${pack(m=>m.z/Math.hypot(m.x,m.z))}));
    lost-=.5*dot(amp,amp);
  }`
}

export const closeRipples=wgslFn(`fn closeRipples(uv:vec2f,t:f32,wind:vec3f,d:f32,rms:f32)->vec3f{
  let q=vec2f(dot(uv,wind.xy),dot(uv,vec2f(-wind.y,wind.x)));
  let du=dpdx(q);
  let dv=dpdy(q);
  var lost=rms*rms;
  var slope=vec2f(0.);
  if(d<3.5){
    let gain=rms*(1.-smoothstep(1.1,3.5,d))*${Math.sqrt(2/capillaries.length)};
    ${[0,4,8,12,16,20].filter(i=>capillaries[i].transfer>0).map(packet).join('\n')}
  }
  return vec3f(wind.xy*slope.x+vec2f(-wind.y,wind.x)*slope.y,max(0.,lost));
}`)
