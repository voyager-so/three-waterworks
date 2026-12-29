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

const panes=wgsl(`
// First intersection with the four vertical panes, in eye-depth units.
// The open top is important for overhead views. Keep the normal in world
// space so the same edge can be used for refraction and glass highlights.
fn inspectionPane(ray:vec3f,world:mat4x4f,lo:vec3f,hi:vec3f)->vec4f{
  let eye=world[3].xyz;
  let dir=(world*vec4f(ray,0.)).xyz;
  let d=dir.xz;
  let face=select(hi.xz,lo.xz,d>vec2f(0.));
  // A parallel ray enters through the other face or misses the box.
  let parallel=abs(d)<vec2f(1.e-7);
  let t=select((face-eye.xz)/select(d,vec2f(1.),parallel),vec2f(-1.),parallel);
  let z=max(t.x,t.y);
  let hit=eye+dir*z;
  if(z<=0. || any(hit<lo-.0001) || any(hit>hi+.0001)){return vec4f(0.);}
  return vec4f(select(vec3f(0.,0.,-sign(d.y)),vec3f(-sign(d.x),0.,0.),t.x>t.y),z);
}
fn paneBead(uv:vec2f,frequency:f32,time:f32,foot:f32)->vec3f{
  let scale=vec2f(frequency,.69*frequency);
  let q=uv*scale;
  let i=floor(q.x);
  let strand=fract(sin(i*53.71+frequency)*361.61);
  let run=smoothstep(.69,.93,strand);
  let slide=time*run*(.22+.76*strand)+.31*sin(2.1*time+63.*strand)*run;
  let phase=q.y+slide;
  let id=vec2f(i,floor(phase));
  let u=fract(dot(id,vec2f(.271,.481))+vec3f(.023,.376,.741));
  let h=fract(u*(u+49.2)*71.17);
  let radius=.018+.126*h.y*h.y*h.y;
  let shift=vec2f(.25+.5*mix(h.z,strand,run),.32+.33*h.x);
  let d=(fract(vec2f(q.x,phase))-shift)/radius;
  let p=vec2f(d.x,d.y*mix(1.45,1.,run));
  let width=clamp(foot*frequency/radius,.14,2.);
  let a=(1.-smoothstep(.94-width*.47,1.+width*.47,length(p)))*smoothstep(.49,.76,h.x);
  let track=(1.-smoothstep(.035,.09,abs(fract(q.x)-(.25+.5*strand))))*run;
  let caustic=exp(-8.*dot(p-vec2f(.19,-.54),p-vec2f(.19,-.54)));
  let key=exp(-16.*dot(p+vec2f(.28,-.47),p+vec2f(.28,-.47)));
  let fade=1.-smoothstep(.8,2.,width);
  return vec3f(a*fade,(key*2.8+caustic*1.71+.33*smoothstep(.62,.98,length(p)))*a*fade,track);
}
`)

export const paneColumn=wgslFn(`fn paneColumn(st:vec2f,frustum:vec4f,viewToWorld:mat4x4f,lo:vec3f,hi:vec3f)->f32{
  let ray=vec3f(st*frustum.xy+frustum.zw,-1.);
  let pane=inspectionPane(ray,viewToWorld,lo,hi);
  let p=(viewToWorld*vec4f(ray*pane.w,1.)).xyz;
  let q=(p-lo)/(hi-lo);
  let u=select(q.x,q.z,pane.x!=0.);
  let side=select(select(0.,128.,pane.z>0.),select(256.,384.,pane.x>0.),pane.x!=0.);
  return side+clamp(u*128.-.5,0.,126.999);
}`,[panes])

export const glazing=wgslFn(`fn inspectionGlass(
  color:vec4f,st:vec2f,surface:texture_2d<f32>,solid:texture_depth_2d,clip:vec4f,
  frustum:vec4f,viewToWorld:mat4x4f,lo:vec3f,hi:vec3f,time:f32,fronts:vec2f
)->vec4f{
  let ray=vec3f(st*frustum.xy+frustum.zw,-1.);
  let pane=inspectionPane(ray,viewToWorld,lo,hi);
  if(pane.w<=0. || pane.w>=fluidSceneDepth(solid,st,clip)){return color;}
  let dir=(viewToWorld*vec4f(ray,0.)).xyz;
  let p=viewToWorld[3].xyz+dir*pane.w;
  let uv=vec2f(select(p.x,p.z,pane.x!=0.),p.y);
  let a=abs(dot(normalize(dir),pane.xyz));
  let pix=pane.w*frustum.x/f32(textureDimensions(surface).x)/max(.32,a);
  let side=select(min(hi.x-p.x,p.x-lo.x),min(hi.z-p.z,p.z-lo.z),pane.x!=0.);
  let edge=min(side,min(p.y-lo.y,hi.y-p.y));
  let bevel=1.-smoothstep(.006,.012+pix,edge);
  let seam=1.-smoothstep(.012,.033+pix,edge);
  let r=reflect(normalize(dir),pane.xyz);
  let sky=mix(vec3f(.031,.067,.08),vec3f(.63,.8,1.),smoothstep(-.36,.38,r.y));
  let f=.041+.87*pow(1.-a,5.);
  let drops=paneBead(uv,7.3,time,pix)+paneBead(uv+.27,21.7,time,pix);
  let level=p.y-lo.y;
  let line=fronts.x+.011*sin(uv.x*42.+p.y*4.)-.049*drops.z;
  let film=(1.-smoothstep(line-.025,line+.024,level))*smoothstep(.0,.32,fronts.y-fronts.x)*smoothstep(.0,.14,line);
  let trail=1.-smoothstep(fronts.y-.03,fronts.y+.06,level);
  let wet=trail*smoothstep(lo.y+.18,lo.y+1.2,p.y)*(1.-smoothstep(hi.y-.87,hi.y,p.y));
  let coat=mix(color.rgb,sky,f)*(1.-.49*wet*drops.x-.36*seam+.039*wet*drops.z);
  let run=film*(.021+.086*drops.z+.093*smoothstep(line-.052,line,level));
  return vec4f(mix(coat,sky*1.52,run)+vec3f(.79,.95,1.)*(.28*bevel+.59*wet*drops.y),color.w);
}`,[helpers,panes])

const microRead=`
  let fine=textureLoad(micro,p,0).xy*amount;
  let corona=vec3f(.86,1.06,1.23)+fine.y*vec3f(1.23,1.09,.83);
  let exterior=mix(base,vec4f(corona,1.),1.-exp(-1.31*fine.x));
`
const microComposite=(glass:boolean)=>`
  // Resolve the glints at the air-water interface independently of the
  // underlying whitewater. The broad air column only tints the transmission.
  ${glass?`// A curve at the edge of a detached ligament has no backing
  // column to diffuse light. Keep the clear rim and the individual
  // bubbles, even if the pool seen through it is full of air.
  let backed=smoothstep(.32,1.44,support)*mix(.23,1.,continuity);
  let gas=.23*backed*(1.-exp(-.95*min(thickness,integral.y)*amount/spacing));`:
    'let gas=.47*(1.-exp(-.95*min(thickness,integral.y)*amount/spacing));'}
  let gasLight=vec3f(.19,.39,.48)*(.8+.23*n.y)+
    vec3f(.31,.23,.12)*saturate(dot(n,sun));
  let churned=mix(through,gasLight,gas);
  let flecks=1.-exp(-2.68*fine.x);
  let froth=vec3f(.41,.65,.76)*(.75+.25*n.y)+
    vec3f(.93,.77,.48)*saturate(dot(n,sun));
  let lit=mix(mix(churned,froth,flecks),reflection,fresnel)${glass?
    '+vec3f(.48,.56,.61)*smoothstep(.14,.54,support)*(1.-smoothstep(.54,1.25,support))*(1.-nv)':''};
  let color=lit+glint*(1.-.66*flecks)+fine.y*vec3f(1.12,1.,.78);
  return mix(exterior,vec4f(color,1.),coverage);
`
// Search a short distance beyond the camera-ray integral. A submerged
// receiver can be closer OR farther along the refracted direction. Return
// to the bounded offset for open water, foreground silhouettes and misses.
const trace=(layer:boolean)=>`
  // Preserve continuity when a ray grazes an obstacle. A compressed
  // fallback adjacent to a full-length hit repeats thin vertical edges.
  var refracted=st+offset/(1.+max(0.,length(offset)-.078)*6.);
  var path=thickness;
  var visible=1.;
  ${layer?'var receiverUV=vec3f(st,0.);':''}
  let reach=min(4.,thickness*1.63+.35*spacing);
  let confidence=smoothstep(.42,1.45,thickness/spacing)*
    smoothstep(.35,1.6,length(offset*vec2f(size)));
  if(confidence>0. && bent.z < -.02){
    // Just beyond a silhouette, a shortened fallback can land on the same
    // receiver that the march just missed. Continue to that receiver's depth
    // plane to prevent replaying its edge. Fade on long, open-water misses.
    let receiver=fluidSceneDepth(${layer?"backDepth":"solid"},refracted,clip);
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
        ${layer?`// Only a resolved crossing may fetch the submerged layer.
        // The unobstructed plate fills its disoccluded silhouette.
        if(fluidSceneDepth(backDepth,coord,clip)>hitZ+.001){
          receiverUV=vec3f(coord,visible*fluidEdge(coord));
        }`:''}
        let weight=confidence*fluidEdge(coord)*(1.-discontinuity)*
          smoothstep(.0,.34*spacing,hitZ-z)*(1.-smoothstep(.82,1.,upper/reach));
        refracted=mix(refracted,coord,weight);
        path=mix(path,upper,weight);
        ${layer?`if(receiverUV.z==0. && discontinuity>.0){
          visible=1.;
          refracted=st+offset;
          path=thickness;
        }`:''}
        break;
      }
      lower=upper;
    }
  }
`

// Reconstruct the same normal for a caller's TSL environment. With the
// analytic fallback this second entry point is absent from the graph.
const surfaceFrame=(glass:boolean)=>`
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
  var normal=normalize(cross(down,right));
  ${glass?`let pane=inspectionPane(ray,viewToWorld,lo,hi);
  // Contact feeds smoothly into the meniscus. Isolated caps against
  // the wall keep their curved edges and can still catch the light.
  let depthRange=max(max(abs(z-left),abs(z-rightZ)),max(abs(z-top),abs(z-bottom)));
  let planarWeight=1.-smoothstep(.13,.6,depthRange/spacing);
  let contact=select(0.,planarWeight*(1.-smoothstep(.09,.61,(z-pane.w)*length(ray)/spacing)),pane.w>0.);
  let face=(vec4f(pane.xyz,0.)*viewToWorld).xyz;
  normal=normalize(mix(normal,face,contact));`:''}
  let direction=normalize(ray);
  let nv=saturate(dot(normal,-direction));
  let n=(viewToWorld*vec4f(normal,0.)).xyz;
  let view=(viewToWorld*vec4f(direction,0.)).xyz;
`
export const reflected=(glass:boolean)=>wgslFn(`fn fluidReflection(st:vec2f,surface:texture_2d<f32>,
    frustum:vec4f,viewToWorld:mat4x4f,spacing:f32${glass?",lo:vec3f,hi:vec3f":""})->vec3f{
  let size=vec2i(textureDimensions(surface));
  let p=vec2i(st*vec2f(size));
  let z=textureLoad(surface,p,0).x;
  if(z<=0.){return vec3f(0.,1.,0.);}
  ${surfaceFrame(glass)}
  return reflect(view,n);
}`,glass?[helpers,panes]:[helpers])

export const illuminate=(detailed:boolean,traced=false,glass=false,layer=false)=>wgslFn(`fn fluidLight(
  st:vec2f,surface:texture_2d<f32>,volume:texture_2d<f32>,colorMap:texture_2d<f32>,
  linearSampler:sampler,solid:texture_depth_2d,frustum:vec4f,clip:vec4f,
  viewToWorld:mat4x4f,sun:vec3f,spacing:f32,skyLight:vec3f,key:vec3f,
  deep:vec3f,extinction:vec3f,amount:f32,widthExtra:f32${layer?",plate:texture_2d<f32>,backDepth:texture_depth_2d":""}${glass?",lo:vec3f,hi:vec3f":""}${detailed?",micro:texture_2d<f32>":""}
)->vec4f{
  let size=vec2i(textureDimensions(surface));
  let p=vec2i(st*vec2f(size));
  let base=textureSampleLevel(colorMap,linearSampler,st,0.);
  let z=textureLoad(surface,p,0).x;
  ${detailed?microRead:'let exterior=base;'}
  if(z<=0.){return exterior;}
  let behind=fluidSceneDepth(solid,st,clip)-z;
  if(behind<=0.){return exterior;}

  ${surfaceFrame(glass)}
  let point=ray*z;

  // Smooth the line integral in a short cross. Thickness is independent of
  // curvature filtering and bounded by the original solid depth.
  let stride=clamp(.38*spacing/(z*stepUV.x),1.,6.)/vec2f(size);
  let integral=textureSampleLevel(volume,linearSampler,st,0.).xyz;
  let centre=integral.x;
  let near=textureSampleLevel(volume,linearSampler,st+vec2f(stride.x,0.),0.).x+
    textureSampleLevel(volume,linearSampler,st-vec2f(stride.x,0.),0.).x+
    textureSampleLevel(volume,linearSampler,st+vec2f(0.,stride.y),0.).x+
    textureSampleLevel(volume,linearSampler,st-vec2f(0.,stride.y),0.).x;
  let full=min(${layer?"(fluidSceneDepth(backDepth,st,clip)-z)":"behind"}*length(ray),.4*centre+.15*near);
  ${glass?`let attached=smoothstep(.28,1.14,integral.z/spacing);
  let thickness=mix(min(full,integral.z),full,attached);`:'let thickness=full;'}
  let bent=refract(direction,normal,1./1.333);
  let endPoint=point+bent*min(3.,thickness);
  let offset=fluidProject(endPoint,frustum)-st;
  ${traced?trace(layer):'let refracted=st+offset/(1.+7.*length(offset));'}
  // Reject all four texels of a refracted bilinear footprint if any
  // belongs to foreground geometry.
  let dims=vec2i(textureDimensions(solid));
  let floorUV=floor(refracted*vec2f(dims)-.5)+.5;
  var clearance=clip.y;
  for(var i=0;i<4;i++){
    let uv=(floorUV+vec2f(f32(i%2),f32(i/2)))/vec2f(dims);
    clearance=min(clearance,fluidSceneDepth(${layer?"backDepth":"solid"},uv,clip)-z);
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
  ${layer?`let clear=mix(textureSampleLevel(plate,linearSampler,st,0.).rgb,
    textureSampleLevel(plate,linearSampler,refracted,0.).rgb,bentWeight);
  let resolved=mix(clear,textureSampleLevel(colorMap,linearSampler,receiverUV.xy,0.).rgb,receiverUV.z);
  let under=mix(base.rgb,resolved,confidence);`:
  'let under=mix(base.rgb,textureSampleLevel(colorMap,linearSampler,refracted,0.).rgb,bentWeight);'}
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
      reflection=mix(reflection,texel,${glass?"smoothstep(.58,1.57,integral.z/spacing)*":""}edge*.82*(1.-smoothstep(4.,7.,d)));
      break;
    }
    last=d;
  }
  let fresnel=.0204+.9796*pow(1.-nv,5.)*(.32+.68*continuity);
  let albedo=mix(through,reflection,fresnel);
  let alignment=saturate(dot(r,sun));
  let sharpness=1./(1.+64.*widthExtra*widthExtra);
  let glint=key*sharpness*continuity*${glass?
    '(.19*pow(alignment,71.*sharpness)+31.*pow(alignment,2280.*sharpness))':
    '(.93*pow(alignment,39.*sharpness)+18.*pow(alignment,460.*sharpness))'}*
    smoothstep(0.,.15,dot(n,sun));
  // Taper sparse chains and the open edge using the integrated kernel,
  // without drawing a second, one-pixel Fresnel rim at the depth cut.
  let support=${glass?'min(.55*centre+.1125*near,integral.z*1.62)':'(.55*centre+.1125*near)'}/spacing;
  let coverage=smoothstep(.05,${glass?'.53':'.76'},support);
  ${detailed?microComposite(glass):`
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
}`,glass?[helpers,panes]:[helpers])
