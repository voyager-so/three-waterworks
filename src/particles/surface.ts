import { wgslFn } from 'three/tsl'

// Perspective view coordinates, +Z distance stored in .z. For each axis
// the two tangent slopes m solve (m*z-x)^2 = r^2*(1+m^2).
// Analytic bounds reduce overdraw, especially off the optical axis.
export const corner=wgslFn(`fn particleCorner(c:vec4f,q:vec2f,projection:mat4x4f,clip:vec4f)->vec4f{
  if(c.z+c.w<=clip.x || c.z-c.w>=clip.y){return vec4f(2.,2.,2.,1.);}
  if(c.z<=1.001*c.w){return vec4f(q,.5,1.);}
  let denom=c.z*c.z-c.w*c.w;
  let slope=(c.xy*c.z+q*c.w*sqrt(c.xy*c.xy+denom))/denom;
  let ndc=slope*vec2f(projection[0].x,projection[1].y)-projection[2].xy;
  return vec4f(clamp(ndc,vec2f(-1.01),vec2f(1.01)),.5,1.);
}`)

// Evaluate the actual perspective ray/sphere interval. The opaque depth
// truncates the chord independently in each pixel, including inside a drop.
export const sphere=wgslFn(`fn particleHit(
  c:vec4f,st:vec2f,frustum:vec4f,clip:vec4f,solid:texture_depth_2d
)->vec4f{
  let ray=vec3f(st*frustum.xy+frustum.zw,1.);
  let inv=1./dot(ray,ray);
  let closest=dot(ray,c.xyz)*inv;
  let delta=ray*closest-c.xyz;
  let h=c.w*c.w-dot(delta,delta);
  if(h<=0.){discard;}
  let halfDepth=sqrt(max(0.,h*inv));
  let d=textureLoad(solid,vec2i(st*vec2f(textureDimensions(solid))),0);
  let obstacle=clip.w/(d+clip.z);
  let front=max(clip.x,closest-halfDepth);
  let back=min(obstacle,closest+halfDepth);
  if(back<=front){discard;}
  let t=(back-front)*inverseSqrt(inv);
  return vec4f(front,-clip.z+clip.w/front,t,sqrt(h)/c.w);
}`)

// A short early pass removes corrugations at the scale of the particles.
// A broader pass follows folds without drawing background depth over a crest.
export const relax=(sheet:boolean)=>wgslFn(`fn particleRelax(
  image:texture_2d<f32>,pixel:vec2u,axis:vec2f,spacing:f32,span:f32,scale:f32${sheet?",volume:texture_2d<f32>":""}
)->f32{
  let size=vec2i(textureDimensions(image));
  let p=vec2i(pixel);
  let centre=textureLoad(image,p,0).x;
  if(centre<=0.){return 0.;}
  ${sheet?`// The first two spacings distinguish a coherent body of water
  // from a filament, even in front of a second sheet. Limit each half
  // kernel to the connected run so it cannot jump a hole in a crest.
  let depth=textureLoad(volume,p/2,0).z;
  let body=smoothstep(.19,1.18,depth/spacing);
  var connected=vec2f(1.);
  let radius=clamp(spacing*scale*span*mix(.43,1.24,body)/centre,1.45,32.);`:
    'let radius=clamp(spacing*scale*span/centre,2.,32.);'}
  // Estimate the local tangent at a fraction of a particle diameter.
  // Reject depth discontinuities relative to that plane, not a constant
  // view depth. Otherwise a sloping wall rejects its own neighbors and the
  // unresolved rows of spherical caps become visible as bright stripes.
  let k=max(1.,round(.65*radius/span));
  let ks=vec2i(axis*k);
  let lower=textureLoad(image,max(p-ks,vec2i(0)),0).x;
  let upper=textureLoad(image,min(p+ks,size-vec2i(1)),0).x;
  let consistent=min(lower,upper)>0. && max(abs(upper-centre),abs(lower-centre))<2.7*spacing;
  let slope=select(0.,(upper-lower)/max(2.,2.*k),consistent);
  // Fixed pixel steps avoid snapping offsets as the camera moves. Fade
  // the last few taps to zero rather than switching them on at unit weight.
  let stride=max(1,i32(f32(size.y)/720.+.5));
  let steps=min(13,i32(ceil(radius*1.34/f32(stride))));
  var delta=0.;
  var sum=1.;
  let range=spacing*(1.7+span*.72);
  for(var i=1;i<=steps;i++){
    // Alternate odd and even offsets. At 1080p a uniform stride of two
    // relaxes four interleaved depth images independently.
    let dist=f32(i*stride-(i%2)*(stride/2));
    let t=dist/radius;
    let offset=vec2i(axis*dist);
    let spatial=exp(-2.36*t*t)*(1.-smoothstep(.92,1.34,t));
    // Fetch both sides together. Keep their accumulation order so the
    // next pass sees the same tangent at a thin edge.
    let z=vec2f(textureLoad(image,max(p-offset,vec2i(0)),0).x,
                textureLoad(image,min(p+offset,size-1),0).x);
    let residual=(z-centre)-slope*dist*vec2f(-1.,1.);
    ${sheet?`let threshold=range*mix(.45,1.,body);
    let mask=select(vec2f(0.),1.-smoothstep(vec2f(.28*threshold),vec2f(threshold),abs(residual)),z>vec2f(0.));
    connected=min(connected,mask);
    if(all(connected<=vec2f(0.))){break;}
    let w=spatial*connected;`:
      'let w=select(vec2f(0.),spatial*(1.-smoothstep(vec2f(.18*range),vec2f(range),abs(residual))),z>vec2f(0.));'}
    sum+=w.x;
    delta+=residual.x*w.x;
    sum+=w.y;
    delta+=residual.y*w.y;
  }
  return centre+delta/sum;
}`)

// Weight the optical path through churned water. Hide bubbles behind a
// clear foreground layer instead of painting deep foam over its entire ray.
export const churn=wgslFn(`fn particleChurn(
  depthMap:texture_2d<f32>,st:vec2f,z:f32,air:f32,spacing:f32,stretch:f32
)->vec3f{
  let p=vec2i(st*vec2f(textureDimensions(depthMap)));
  let entry=textureLoad(depthMap,p,0).x;
  // A broad kernel can reach a pixel that misses the actual droplet.
  // Reject foreground mass there before it fogs the distant visible layer.
  // On a dense sphere the maximum gap at a tangent is
  // sqrt(1.21²-.84²) = .871 spacings, within the full-weight plateau.
  // For ellipsoids this bound scales with the largest principal stretch.
  let reach=1.-smoothstep(.90,1.48,(entry-z)/(spacing*stretch));
  let fraction=saturate(air)*exp(-max(0.,z-entry)/max(.13,1.6*spacing));
  // A second integral counts support immediately behind the entry. A thin
  // curtain over a deep pool should still bend light like a curtain.
  let front=1.-smoothstep(.64,1.95,(z-entry)/spacing);
  return vec3f(reach,reach*fraction,reach*front);
}`)
