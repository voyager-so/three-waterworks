import { StorageBufferAttribute } from 'three/webgpu'
import { wgslFn,type wgsl } from 'three/tsl'

/** Borrowed display buffers. Each particle has a world-space center and
 * density, unit-volume relative radii (XYZ,1), and a local-to-world XYZW
 * quaternion. Solver positions and collisions remain spherical. */
export interface ParticleEllipsoids {
  centers:StorageBufferAttribute
  radii:StorageBufferAttribute
  rotations:StorageBufferAttribute
}

export function makeEllipsoids(initial:Float32Array):ParticleEllipsoids{
  const q=new Float32Array(initial.length)
  for(let i=3;i<q.length;i+=4)q[i]=1
  return {
    centers:new StorageBufferAttribute(initial.slice(),4),
    radii:new StorageBufferAttribute(new Float32Array(initial.length).fill(1),4),
    rotations:new StorageBufferAttribute(q,4),
  }
}

export const column=wgslFn('fn ellipsoidColumn(m:mat4x4f,i:u32)->vec4f{return m[i];}')

// One regularized covariance fit in units of particle spacing. Three cyclic
// Jacobi sweeps diagonalize the symmetric matrix without an eigenvector
// sort. Permuting axes leaves the shape invariant even at crossing values.
export function ellipsoidFit(bounds:ReturnType<typeof wgsl>){
  return wgslFn(`fn tankEllipsoid(
    particle:vec4f,s:f32,ball:vec4f,origin:vec3f,
    first:vec4f,second:vec4f,mixed:vec3f
  )->mat4x4f{
    let p=particle.xyz;
    let weight=first.w;
    // Three collinear parcels one spacing apart have weight 2.125
    // including self. Retain a partial fit along a tearing ligament,
    // increasing to full confidence in a single layer with four neighbours.
    let confidence=smoothstep(1.32,2.7,weight)*smoothstep(2.,5.,second.w);
    let mean=first.xyz/max(1.,weight);
    let variance=max(vec3f(0.),second.xyz/max(1.,weight)-mean*mean);
    if(confidence<=0. || dot(variance,vec3f(1.))<1e-5){
      return mat4x4f(vec4f(p+origin,particle.w),vec4f(1.),vec4f(0.,0.,0.,1.),vec4f(0.));
    }
    // Distances were gathered as p - neighbour. Shift towards the centroid
    // and reapply wall/solid contact in local coordinates before translation.
    let q=bounded(p-s*limited(.42*confidence*mean,.18),s,ball);
    var diag=variance;
    var off=mixed/weight-mean.yzx*mean.zxy;
    var rot=vec4f(0.,0.,0.,1.);
    for(var lane=0u;lane<9u;lane++){
      let a=lane%3u;
      let b=(lane+1u)%3u;
      let c=(lane+2u)%3u;
      let h=off[c];
      if(abs(h)<1e-6){continue;}
      let delta=diag[a]-diag[b];
      let tangent=select(-2.,2.,delta>=0.)*h/(abs(delta)+sqrt(delta*delta+4.*h*h));
      let co=inverseSqrt(1.+tangent*tangent);
      let sn=tangent*co;
      diag[a]+=tangent*h;
      diag[b]-=tangent*h;
      let ca=off[b];
      let cb=off[a];
      off[b]=co*ca+sn*cb;
      off[a]=co*cb-sn*ca;
      off[c]=0.;
      // Compose the same rotation in the current local basis.
      let halfCos=sqrt(.5+.5*co);
      var axis=vec3f(0.);
      axis[c]=.5*sn/halfCos;
      rot=rot*halfCos+vec4f(rot.w*axis+cross(rot.xyz,axis),-dot(rot.xyz,axis));
    }
    // Centre the log radii and scale all deviations together. Their sum
    // stays zero, so the three factors multiply to 1 even at the limit.
    let raw=log(max(vec3f(0.),diag)+.045);
    let dev=raw-vec3f(dot(raw,vec3f(1./3.)));
    let peak=max(max(abs(dev.x),abs(dev.y)),abs(dev.z));
    let factors=exp(dev*(confidence*min(.39,.354/max(peak,1e-6))));
    return mat4x4f(vec4f(q+origin,particle.w),vec4f(factors,1.),normalize(rot),vec4f(0.));
  }`,[bounds])
}
