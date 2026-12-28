import type { Node } from 'three/webgpu'
import {
  cameraFar, cameraNear, cameraPosition, cameraProjectionMatrix, cameraViewMatrix,
  floor, linearDepth, mix, positionWorld, screenSize, screenUV, vec2, vec4, viewportDepthTexture, viewportTexture, wgslFn,
} from 'three/tsl'

/**
 * Screen-space transmission. Estimate thickness along the unbent ray,
 * approximate the bottom locally by a horizontal tangent, then send one
 * refracted ray through that plane. This needs the opaque scene drawn first.
 */
export function createTransmission(state: Node<'vec4'>) {
  const project = wgslFn(`fn oceanRefract(
    p: vec3f, eye: vec3f, st: vec2f, slope: vec2f,
    gap: f32, v: mat4x4f, projection: mat4x4f
  ) -> vec4f {
    let ray = normalize(p-eye);
    let normal = normalize(vec3f(-slope.x,1.,-slope.y));
    let bent = refract(ray,normal,1./1.333);
    let vertical = clamp(gap / max(0.1,-(v*vec4f(ray,0.)).z),0.,50.) * max(0.,-ray.y);
    let lengthInWater = vertical / max(0.15,-bent.y);
    let hit = projection*v*vec4f(p + bent*lengthInWater,1.);
    let projected = vec2f(0.5)+vec2f(0.5,-0.5)*hit.xy/max(hit.w,0.01);
    // Radially compress very large offsets: a single screen sample has no
    // information on the far side of a partially submerged obstacle.
    let offset = projected-st;
    let uv = st + offset / (1.0 + 16.0*length(offset));
    let edge = min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
    let confidence = smoothstep(0.,0.065,edge)*(1.-smoothstep(28.,50.,gap));
    // A distant clear-depth sample is open water. In particular, the
    // estimated vertical component would otherwise approach zero at grazing.
    let travel = mix(50.,lengthInWater,1.-smoothstep(22.,45.,gap));
    return vec4f(mix(st,uv,confidence),travel,max(.15,-bent.y));
  }`)
  const depth = viewportDepthTexture()
  const thickness = linearDepth(depth).sub(linearDepth()).mul(cameraFar.sub(cameraNear))
  const projected = project({
    p: positionWorld, eye: cameraPosition, st: screenUV, slope: state.yz,
    gap: thickness, v: cameraViewMatrix, projection: cameraProjectionMatrix,
  }) as Node<'vec4'>
  // Color can be filtered, but the depth attachment is sampled nearest.
  // Check the full bilinear footprint, including samples on either side
  // of silhouettes. The four reads share the same viewport depth copy.
  const base=floor(projected.xy.mul(screenSize).sub(.5)).add(.5)
  const at=(x:number,y:number)=>depth.sample(base.add(vec2(x,y)).div(screenSize))
  const taps=[at(0,0),at(1,0),at(0,1),at(1,1)]
  const gaps=vec4(linearDepth(taps[0]),linearDepth(taps[1]),linearDepth(taps[2]),linearDepth(taps[3]))
    .sub(linearDepth()).mul(cameraFar.sub(cameraNear))
  const confidence=wgslFn(`fn oceanFootprint(
    p:vec3f,eye:vec3f,st:vec2f,slope:vec2f,base:vec2f,size:vec2f,sampleUV:vec2f,
    gap:f32,gaps:vec4f,v:mat4x4f,projection:mat4x4f
  )->vec2f{
    // Reconstruct each neighbor relative to the current fragment. In
    // perspective, one pixel steps 2*viewDepth/(size*projectionScale)
    // along camera right or down. This also works for off-axis frusta.
    let ray=p-eye;
    let z=max(.0001,-(v*vec4f(ray,0.)).z);
    let scale=vec2f(2.,-2.)/(size*vec2f(projection[0][0],projection[1][1]));
    let offset=base-st*size;
    let dx=(vec4f(offset.x)+vec4f(0.,1.,0.,1.))*scale.x*(vec4f(z)+gaps);
    let dy=(vec4f(offset.y)+vec4f(0.,0.,1.,1.))*scale.y*(vec4f(z)+gaps);
    let below=-ray.y/z*gaps-v[1].x*dx-v[1].y*dy;
    let along=vec3f(slope.x,0.,slope.y);
    let tilt=(v*vec4f(along,0.)).xy;
    let plane=dot(ray,along)/z*gaps+tilt.x*dx+tilt.y*dy;
    // Limit local tangent extrapolation on long paths and steep waves.
    let clearance=below+clamp(plane,vec4f(-.11),vec4f(.11));
    let closest=min(min(clearance.x,clearance.y),min(clearance.z,clearance.w));
    let nearGap=min(min(gaps.x,gaps.y),min(gaps.z,gaps.w));
    let farGap=max(max(gaps.x,gaps.y),max(gaps.z,gaps.w));
    let thickness=max(0.,gap);
    let agreement=1.-smoothstep(.12+.06*thickness,.4+.18*thickness,farGap-nearGap);
    let bounded=1.-smoothstep(1.38*thickness+.12,1.7*thickness+.25,farGap);
    // Match the depth to the bilinear colour footprint, including roll.
    // Keep the original ray length for a rejected projection.
    let f=sampleUV*size-base;
    let depth=mix(mix(below.x,below.y,f.x),mix(below.z,below.w,f.x),f.y);
    return vec2f(smoothstep(.003,.06,closest)*agreement*bounded,max(0.,depth));
  }`)
  const hit=confidence({sampleUV:projected.xy,
    p:positionWorld,eye:cameraPosition,st:screenUV,slope:state.yz,base,size:screenSize,
    gap:thickness,gaps,v:cameraViewMatrix,projection:cameraProjectionMatrix,
  }) as Node<'vec2'>
  // Blend only the two validated colors. Interpolating the UVs instead
  // could cross an unsampled foreground object between them.
  const bottom=viewportTexture()
  const refracted=bottom.sample(projected.xy)
  // A clear depth sample must still behave as open water at grazing.
  const travel=mix(projected.z,hit.y.div(projected.w),hit.x.mul(thickness.smoothstep(22,45).oneMinus()))
  const sample=vec4(mix(bottom.rgb,refracted.rgb,hit.x),travel)
  return {
    sample,
    dispose() {
      refracted.dispose()
      bottom.dispose()
      for(const tap of taps)tap.dispose()
      depth.dispose()
    },
  }
}
