import { wgsl, wgslFn } from 'three/tsl'

const helpers=wgsl(`
fn fluidTangent(z:f32,left:f32,right:f32,spacing:f32)->f32{
  // One sided at silhouettes, central in the interior.
  let dl=z-left;
  let dr=right-z;
  let wl=select(0.,1.-smoothstep(.55,1.5,abs(dl)/spacing),left>0.);
  let wr=select(0.,1.-smoothstep(.55,1.5,abs(dr)/spacing),right>0.);
  return (dl*wl+dr*wr)/max(.001,wl+wr);
}
fn fluidEdge(uv:vec2f)->f32{
  let edge=min(uv,1.-uv);
  return smoothstep(0.,.052,min(edge.x,edge.y));
}
fn fluidSceneDepth(depthMap:texture_depth_2d,uv:vec2f,clip:vec4f)->f32{
  let size=vec2i(textureDimensions(depthMap));
  let p=clamp(vec2i(uv*vec2f(size)),vec2i(0),size-vec2i(1));
  return clip.w/(textureLoad(depthMap,p,0)+clip.z);
}
fn fluidProject(v:vec3f,frustum:vec4f)->vec2f{
  return (v.xy/max(.001,-v.z)-frustum.zw)/frustum.xy;
}`)

const microRead=`
  let fine=textureLoad(micro,p,0).xy*amount;
  let corona=vec3f(.86,1.06,1.23)+fine.y*vec3f(1.23,1.09,.83);
  let exterior=mix(base,vec4f(corona,1.),1.-exp(-1.31*fine.x));
`
const microComposite=`
  // Resolve the glints at the air-water interface independently of the
  // underlying whitewater. The broad air column only tints the transmission.
  let gas=.47*(1.-exp(-.95*min(thickness,integral.y)*amount/spacing));
  let gasLight=vec3f(.19,.39,.48)*(.8+.23*n.y)+
    vec3f(.31,.23,.12)*saturate(dot(n,sun));
  let churned=mix(through,gasLight,gas);
  let flecks=1.-exp(-2.68*fine.x);
  let froth=vec3f(.41,.65,.76)*(.75+.25*n.y)+
    vec3f(.93,.77,.48)*saturate(dot(n,sun));
  let lit=mix(mix(churned,froth,flecks),reflection,fresnel);
  let color=lit+glint*(1.-.66*flecks)+fine.y*vec3f(1.12,1.,.78);
  return mix(exterior,vec4f(color,1.),coverage);
`
// Search a short distance beyond the camera-ray integral. A submerged
// receiver can be closer OR farther along the refracted direction. Return
// to the bounded offset for open water, foreground silhouettes and misses.
const trace=`
  // Preserve continuity when a ray grazes an obstacle. A compressed
  // fallback adjacent to a full-length hit repeats thin vertical edges.
  var refracted=st+offset/(1.+max(0.,length(offset)-.078)*6.);
  var path=thickness;
  var visible=1.;
  let reach=min(4.,thickness*1.63+.35*spacing);
  let confidence=smoothstep(.42,1.45,thickness/spacing)*
    smoothstep(.35,1.6,length(offset*vec2f(size)));
  if(confidence>0. && bent.z < -.02){
    // Just beyond a silhouette, a shortened fallback can land on the same
    // receiver that the march just missed. Continue to that receiver's depth
    // plane to prevent replaying its edge. Fade on long, open-water misses.
    let receiver=fluidSceneDepth(solid,refracted,clip);
    let projected=(z-receiver)/bent.z;
    let estimate=fluidProject(point+bent*clamp(projected,0.,reach),frustum);
    let continuation=confidence*fluidEdge(estimate)*smoothstep(.0,spacing,projected-thickness)*
      (1.-smoothstep(1.,1.15,projected/reach));
    refracted=mix(refracted,estimate,continuation);
    var lower=0.;
    for(var step=1;step<=10;step++){
      let u=f32(step)*.1;
      var upper=reach*u*(.35+.65*u);
      let trial=point+bent*upper;
      let uv=fluidProject(trial,frustum);
      if(fluidEdge(uv)<=0.){break;}
      let obstacle=fluidSceneDepth(solid,uv,clip);
      if(obstacle<=z){break;}
      if(-trial.z>=obstacle){
        // Isolate the first crossing, keeping a known point on either side.
        var hitZ=obstacle;
        for(var i=0;i<5;i++){
          let mid=.5*(lower+upper);
          let probe=point+bent*mid;
          let sampleZ=fluidSceneDepth(solid,fluidProject(probe,frustum),clip);
          if(-probe.z>=sampleZ){upper=mid;hitZ=sampleZ;}
          else{lower=mid;}
        }
        let hit=point+bent*upper;
        let coord=fluidProject(hit,frustum);
        // Large residuals here indicate a depth step, not a ray/surface
        // intersection. The four-tap foreground test also applies below.
        let tolerance=max(.082*spacing,2.*hitZ*stepUV.x)+upper-lower;
        let residual=abs(-hit.z-hitZ);
        let discontinuity=smoothstep(tolerance,3.*tolerance,residual);
        // A ray can pass behind the silhouette of an unrelated submerged
        // object. The fallback then samples that foreground object a second
        // time. Retain the original pixel where the bent path is occluded.
        visible=1.-discontinuity;
        let weight=confidence*fluidEdge(coord)*(1.-discontinuity)*
          smoothstep(.0,.34*spacing,hitZ-z)*(1.-smoothstep(.82,1.,upper/reach));
        refracted=mix(refracted,coord,weight);
        path=mix(path,upper,weight);
        break;
      }
      lower=upper;
    }
  }
`

// Reconstruct the same normal for a caller's TSL environment. With the
// analytic fallback this second entry point is absent from the graph.
const surfaceFrame=`
  // A short baseline smooths quantisation on wide splats.
  let x=vec2i(2,0);
  let y=vec2i(0,2);
  let left=textureLoad(surface,max(p-x,vec2i(0)),0).x;
  let rightZ=textureLoad(surface,min(p+x,size-vec2i(1)),0).x;
  let top=textureLoad(surface,max(p-y,vec2i(0)),0).x;
  let bottom=textureLoad(surface,min(p+y,size-vec2i(1)),0).x;
  let dx=.5*fluidTangent(z,left,rightZ,spacing);
  let dy=.5*fluidTangent(z,top,bottom,spacing);
  let ray=vec3f(st*frustum.xy+frustum.zw,-1.);
  let stepUV=frustum.xy/vec2f(size);
  let right=ray*dx+vec3f(stepUV.x*z,0.,0.);
  let down=ray*dy+vec3f(0.,stepUV.y*z,0.);
  let normal=normalize(cross(down,right));
  let direction=normalize(ray);
  let nv=saturate(dot(normal,-direction));
  let n=(viewToWorld*vec4f(normal,0.)).xyz;
  let view=(viewToWorld*vec4f(direction,0.)).xyz;
`
export const reflected=wgslFn(`fn fluidReflection(st:vec2f,surface:texture_2d<f32>,
    frustum:vec4f,viewToWorld:mat4x4f,spacing:f32)->vec3f{
  let size=vec2i(textureDimensions(surface));
  let p=vec2i(st*vec2f(size));
  let z=textureLoad(surface,p,0).x;
  if(z<=0.){return vec3f(0.,1.,0.);}
  ${surfaceFrame}
  return reflect(view,n);
}`,[helpers])

export const illuminate=(detailed:boolean,traced=false)=>wgslFn(`fn fluidLight(
  st:vec2f,surface:texture_2d<f32>,volume:texture_2d<f32>,colorMap:texture_2d<f32>,
  linearSampler:sampler,solid:texture_depth_2d,frustum:vec4f,clip:vec4f,
  viewToWorld:mat4x4f,sun:vec3f,spacing:f32,skyLight:vec3f,key:vec3f,
  deep:vec3f,extinction:vec3f,amount:f32,widthExtra:f32${detailed?",micro:texture_2d<f32>":""}
)->vec4f{
  let size=vec2i(textureDimensions(surface));
  let p=vec2i(st*vec2f(size));
  let base=textureSampleLevel(colorMap,linearSampler,st,0.);
  let z=textureLoad(surface,p,0).x;
  ${detailed?microRead:'let exterior=base;'}
  if(z<=0.){return exterior;}
  let behind=fluidSceneDepth(solid,st,clip)-z;
  if(behind<=0.){return exterior;}

  ${surfaceFrame}
  let point=ray*z;

  // Smooth the line integral in a short cross. Thickness is independent of
  // curvature filtering and bounded by the original solid depth.
  let stride=clamp(.38*spacing/(z*stepUV.x),1.,6.)/vec2f(size);
  let integral=textureSampleLevel(volume,linearSampler,st,0.).xy;
  let centre=integral.x;
  let near=textureSampleLevel(volume,linearSampler,st+vec2f(stride.x,0.),0.).x+
    textureSampleLevel(volume,linearSampler,st-vec2f(stride.x,0.),0.).x+
    textureSampleLevel(volume,linearSampler,st+vec2f(0.,stride.y),0.).x+
    textureSampleLevel(volume,linearSampler,st-vec2f(0.,stride.y),0.).x;
  let thickness=min(behind*length(ray),.4*centre+.15*near);
  let bent=refract(direction,normal,1./1.333);
  let endPoint=point+bent*min(3.,thickness);
  let offset=fluidProject(endPoint,frustum)-st;
  ${traced?trace:'let refracted=st+offset/(1.+7.*length(offset));'}
  // Reject all four texels of a refracted bilinear footprint if any
  // belongs to foreground geometry.
  let dims=vec2i(textureDimensions(solid));
  let floorUV=floor(refracted*vec2f(dims)-.5)+.5;
  var clearance=clip.y;
  for(var i=0;i<4;i++){
    let uv=(floorUV+vec2f(f32(i%2),f32(i/2)))/vec2f(dims);
    clearance=min(clearance,fluidSceneDepth(solid,uv,clip)-z);
  }
  ${traced?`// Also check the final bilinear footprint, including extrapolated
  // misses that stop the march just short of a submerged depth step.
  let margin=max(.45*spacing,2.*z*stepUV.x);
  visible*=smoothstep(-3.*margin,-margin,clearance+bent.z*path);`:''}
  // Long deflections on a thin sheet stretch distant scenery across
  // the whole splash. Lose confidence before reaching that limit.
  let deflection=length((refracted-st)*frustum.xy);
  let curve=abs(left+rightZ-2.*z)+abs(top+bottom-2.*z);
  let continuity=1.-smoothstep(.024,.24,curve/spacing);
  let trust=1.-smoothstep(.105,.23,deflection);
  let bentWeight=${traced?'visible*':''}trust*fluidEdge(refracted)*smoothstep(.01,.09,clearance);
  let under=mix(base.rgb,textureSampleLevel(colorMap,linearSampler,refracted,0.).rgb,bentWeight);
  let attenuation=exp(-${traced?"mix(thickness,path,bentWeight)":"thickness"}*extinction);
  let scatter=deep*(.54+.46*saturate(.5+.5*n.y)+
    .66*pow(saturate(dot(view,sun)),5.));
  let through=mix(scatter,under,attenuation);

  // Screen-space reflected solids with a soft horizon/sky fallback.
  let reflected=reflect(direction,normal);
  let r=(viewToWorld*vec4f(reflected,0.)).xyz;
  var reflection=mix(vec3f(.033,.078,.093),vec3f(1.34,1.63,1.82),
    smoothstep(-.25,.22,r.y));
  reflection=mix(reflection,vec3f(.28,.69,1.08),smoothstep(.18,.89,r.y));
  if(skyLight.x>=0.){reflection=skyLight;}
  var last=.0;
  for(var i=1;i<=12;i++){
    let d=.047*f32(i*i)+.055;
    let hit=point+reflected*d;
    if(-hit.z<clip.x){break;}
    let uv=fluidProject(hit,frustum);
    let edge=fluidEdge(uv);
    if(edge<=0.){break;}
    let gap=-hit.z-fluidSceneDepth(solid,uv,clip);
    if(gap>0. && gap<1.2*(d-last)){
      let texel=textureSampleLevel(colorMap,linearSampler,uv,0.).rgb;
      reflection=mix(reflection,texel,edge*.82*(1.-smoothstep(4.,7.,d)));
      break;
    }
    last=d;
  }
  let fresnel=.0204+.9796*pow(1.-nv,5.)*(.32+.68*continuity);
  let albedo=mix(through,reflection,fresnel);
  let alignment=saturate(dot(r,sun));
  let sharpness=1./(1.+64.*widthExtra*widthExtra);
  let glint=key*sharpness*continuity*(.93*pow(alignment,39.*sharpness)+18.*pow(alignment,460.*sharpness))*
    smoothstep(0.,.15,dot(n,sun));
  // Taper sparse chains and the open edge using the integrated kernel,
  // without drawing a second, one-pixel Fresnel rim at the depth cut.
  let support=(.55*centre+.1125*near)/spacing;
  let coverage=smoothstep(.05,.76,support);
  ${detailed?microComposite:`
  // Single-channel path textures implicitly return zero in green.
  // Treat air as optical depth inside the fluid. The specular boundary
  // stays visible even at a saturated plume. Thin depth support and
  // terrain intersections cannot scatter a whole column of light.
  let airPath=min(thickness,integral.y)*amount/spacing;
  let cloud=1.-exp(-1.27*airPath);
  let shallow=1.-smoothstep(.16,1.8,thickness);
  let facing=saturate(dot(n,sun));
  let backLight=pow(max(.0,dot(view,sun)),4.);
  let ambient=mix(vec3f(.018,.116,.15),vec3f(.48,.72,.85),saturate(.37+.58*n.y));
  let body=mix(vec3f(.03,.25,.29),vec3f(.76,.91,.97),cloud);
  let scatterLight=ambient+vec3f(1.12,.85,.58)*(.72*facing+.17*shallow)
    +vec3f(.24,.46,.52)*backLight;
  let plume=body*scatterLight;
  let aerated=mix(through,plume,cloud*.93);
  let color=mix(aerated,reflection,fresnel)+glint;
  return mix(base,vec4f(color,1.),coverage);`}
}`,[helpers])
