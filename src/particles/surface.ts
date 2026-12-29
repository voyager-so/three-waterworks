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
export const relax=(sheet:boolean,dense=false)=>wgslFn(`fn particleRelax(
  image:texture_2d<f32>,pixel:vec2u,axis:vec2f,spacing:f32,span:f32,scale:f32${sheet?",volume:texture_2d<f32>":""}
)->f32{
  let size=vec2i(textureDimensions(image));
  let p=vec2i(pixel);
  let centre=textureLoad(image,p,0).x;
  if(centre<=0.){return 0.;}
  ${dense?`// Fit depth = intercept + slope * distance over each connected
  // run. A rounded two-tap tangent can flip as one tap leaves a crest.
  // Instead estimate both coefficients continuously from all valid taps.
  let depth=textureLoad(volume,p/3,0).z;
  let body=smoothstep(.19,1.18,depth/spacing);
  // Preserve a physical smoothing length on fine grids. Several
  // rows contribute to a bulk normal, just one across a filament.
  let fine=1.-smoothstep(.06,.1,spacing);
  let radius=clamp(spacing*scale*span*mix(.51+.34*fine,1.24,body)*(1.+.8*fine)/centre,1.45,32.);
  let limit=spacing*mix(.69+.83*fine,1.46+.73*fine,body);
  var connected=vec2f(1.);
  var previous=vec2f(centre);
  var moments=vec3f(0.);`:
  sheet?`// The first two spacings distinguish a coherent body of water
  // from a filament, even in front of a second sheet. Limit each half
  // kernel to the connected run so it cannot jump a hole in a crest.
  let depth=textureLoad(volume,p/2,0).z;
  let body=smoothstep(.19,1.18,depth/spacing);
  var connected=vec2f(1.);
  let radius=clamp(spacing*scale*span*mix(.43,1.24,body)/centre,1.45,32.);`:
    'let radius=clamp(spacing*scale*span/centre,2.,32.);'}
  ${dense?'':`// Estimate the local tangent at a fraction of a particle diameter.
  // Reject depth discontinuities relative to that plane, not a constant
  // view depth. Otherwise a sloping wall rejects its own neighbors and the
  // unresolved rows of spherical caps become visible as bright stripes.
  let k=max(1.,round(.65*radius/span));
  let ks=vec2i(axis*k);
  let lower=textureLoad(image,max(p-ks,vec2i(0)),0).x;
  let upper=textureLoad(image,min(p+ks,size-vec2i(1)),0).x;
  let consistent=min(lower,upper)>0. && max(abs(upper-centre),abs(lower-centre))<2.7*spacing;
  let slope=select(0.,(upper-lower)/max(2.,2.*k),consistent);`}
  // Fixed pixel steps avoid snapping offsets as the camera moves. Fade
  // the last few taps to zero rather than switching them on at unit weight.
  let stride=max(1,i32(f32(size.y)/720.+.5));
  ${dense?`// The broader grid fit can use a sparser tail. The immediate
  // pair connects adjacent pixel phases even at a three-pixel stride.
  let pitch=2*stride-1;
  let steps=min(13,1+i32(radius*1.34/f32(pitch)));`:
  `let steps=min(13,i32(ceil(radius*1.34/f32(stride))));`}
  var delta=0.;
  var sum=1.;
  let range=spacing*(1.7+span*.72${dense?"+1.9*fine*body":""});
  for(var i=1;i<=steps;i++){
    ${dense?'let dist=f32(1+(i-1)*pitch);':`// Alternate odd and even offsets. At 1080p a uniform stride of two
    // relaxes four interleaved depth images independently.
    let dist=f32(i*stride-(i%2)*(stride/2));`}
    let t=dist/radius;
    let offset=vec2i(axis*dist);
    let spatial=exp(-2.36*t*t)*(1.-smoothstep(.92,1.34,t));
    // Fetch both sides together. Keep their accumulation order so the
    // next pass sees the same tangent at a thin edge.
    let z=vec2f(textureLoad(image,max(p-offset,vec2i(0)),0).x,
                textureLoad(image,min(p+offset,size-1),0).x);
    ${dense?`let residual=z-centre;
    let jump=abs(z-previous);
    previous=z;
    // A receding face can span many spacings even without a depth
    // step. Limit its range so a near-horizontal sheet keeps its slope.
    let mask=(1.-smoothstep(vec2f(.32*limit),vec2f(limit),jump))*
      (1.-smoothstep(vec2f(.32*range),vec2f(range),abs(residual)));
    connected=min(connected,select(vec2f(0.),mask,z>vec2f(0.)));
    if(all(connected<=vec2f(0.))){break;}
    // Give the fitted tangent more support from a full layer
    // than from a few grazing fragments at its silhouette.
    let mass=vec2f(textureLoad(volume,max(p-offset,vec2i(0))/3,0).z,
                   textureLoad(volume,min(p+offset,size-1)/3,0).z);
    let w=spatial*connected*mix(vec2f(.4),vec2f(1.3),smoothstep(vec2f(.12),vec2f(1.),mass/spacing));
    moments+=vec3f(t*(w.y-w.x),t*t*(w.x+w.y),t*dot(w,residual*vec2f(-1.,1.)));`:
    `let residual=(z-centre)-slope*dist*vec2f(-1.,1.);
    ${sheet?`let threshold=range*mix(.45,1.,body);
    let mask=select(vec2f(0.),1.-smoothstep(vec2f(.28*threshold),vec2f(threshold),abs(residual)),z>vec2f(0.));
    connected=min(connected,mask);
    if(all(connected<=vec2f(0.))){break;}
    let w=spatial*connected;`:
      'let w=select(vec2f(0.),spatial*(1.-smoothstep(vec2f(.18*range),vec2f(range),abs(residual))),z>vec2f(0.));'}`}
    sum+=w.x;
    delta+=residual.x*w.x;
    sum+=w.y;
    delta+=residual.y*w.y;
  }
  ${dense?`// Regularisation returns the mean on a nearly singular run.
  let slope=(moments.z*sum-moments.x*delta)/(sum*(moments.y+.16)-moments.x*moments.x);
  delta-=moments.x*slope*mix(1.,.33,body);`:''}
  return centre+delta/sum;
}`)

// Weight the optical path through churned water. Hide bubbles behind a
// clear foreground layer instead of painting deep foam over its entire ray.
export const churn=wgslFn(`fn particleChurn(
  depthMap:texture_2d<f32>,st:vec2f,z:f32,air:f32,spacing:f32,stretch:f32
)->vec4f{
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
  let depth=(z-entry)/spacing;
  let front=1.-smoothstep(.64,1.95,depth);
  // Require a filled interval immediately beyond the first layer before
  // allowing refraction through the whole column. A distant second surface
  // contributes to total mass but cannot supply this support.
  let middle=smoothstep(.75,1.8,depth)*(1.-smoothstep(2.5,3.6,depth));
  return reach*vec4f(1.,fraction,front,middle);
}`)
