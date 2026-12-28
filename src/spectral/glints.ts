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
export const glintFilter=wgslFn(`fn glintFilter(uv:vec2f,p:vec3f,eye:vec3f,params:vec3f,density:f32)->vec2f{
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let area=abs(dx.x*dy.y-dy.x*dx.y);
  let pixel2=.48*max(dot(dx,dx),dot(dy,dy))+.52*area;
  let sweep=params.x+params.y/max(.28,abs(normalize(eye-p).y));
  // The short repeat slips against the moving normal field. Integrate
  // more of that sweep into its mip, transferring the lost variance to
  // the specular lobe without softening the resolved gravity waves.
  let width=sqrt(1.86*pixel2+1.96*sweep*sweep);
  return vec2f(log2(max(1.,density*width)),sqrt(1.18*pixel2+.59*sweep*sweep));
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
