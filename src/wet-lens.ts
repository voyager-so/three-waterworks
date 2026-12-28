import {wgsl} from 'three/tsl'

const duration=3.25

/** Wet only after the camera itself passed under the swell. The near-plane
 * cut can bisect waves several times while the lens remains above water. */
export function lensClock(){
  let armed=false,previous=-Infinity,surfaced=-Infinity
  function reset(){armed=false;previous=surfaced=-Infinity}
  function track(time:number,clearance:number){
    if(time<previous)reset()
    previous=time
    if(clearance<=-.015){
      armed=true
      surfaced=-Infinity
    }else if(armed&&clearance>=.005){
      armed=false
      surfaced=time
    }
    return time-surfaced<duration?time-surfaced:-1
  }
  return {reset,track}
}

export const lensWGSL=wgsl(`
fn lensSeed(cell:vec2f)->vec3f{
  var h=fract(cell.xyx*vec3f(.1031,.1331,.1179));
  h+=dot(h,h.zxy+33.33);
  return fract((h.xxy+h.yzz)*h.zyx);
}

// Advance each drop from its original cell, testing the previous row as
// well. Vary pinning time, slide speed, aspect and evaporation per bead.
fn lensCap(q:vec2f,t:f32,scale:f32,pixel:f32)->vec4f{
  let raw=q*scale;
  // Stagger columns without shearing the actual droplet profiles.
  let p=raw+vec2f(0.,fract(17.127*floor(raw.x)));

  let box=floor(p);
  var cap=vec4f(0.);
  for(var i=0;i<=1;i++){
    let cell=box-vec2f(0.,f32(i));
    let seed=lensSeed(cell);
    let pin=lensSeed(cell+vec2f(41.72,18.39));
    let occupied=smoothstep(.24,.49,pin.y+.094*cos(cell.x+1.26*cell.y));
    let life=occupied*(1.-smoothstep(.31+1.93*seed.z,1.05+2.17*seed.z,t));
    let clock=max(0.,t-.81*pin.x);
    let slide=clock*clock*(.09+.68*pin.z*pin.z);
    let travel=1.-exp(-slide);
    let center=cell+vec2f(.23+.54*seed.x+.026*sin(7.*travel+seed.y*14.),
      .29+.38*seed.y+travel*.862);
    let rad=(.036+.121*seed.z*seed.z)*(.5+.5*life);
    let d=p-center;
    let speed=4.*travel*(1.-travel);
    let tail=1.+(.17*seed.x+1.31*speed)*smoothstep(-.019,.19,-d.y);
    let lean=.31*(pin.x-.5);
    let xy=vec2f((d.x+lean*d.y)*(1.+.19*speed),d.y/tail)/rad;
    let radius=length(xy)*(.99+.073*sin(xy.x*4.+seed.y*30.)*cos(xy.y*3.));
    let aa=clamp(pixel*scale/rad,.02,.72);
    let coverage=life*(1.-smoothstep(1.-aa,1.+aa,radius));
    if(coverage>cap.w){cap=vec4f(xy,radius,coverage);}
  }
  return cap;
}

fn lensColor(st:vec2f,rgb:vec3f,age:f32,image:texture_2d<f32>,smp:sampler)->vec3f{
  if(age<0.){return rgb;}
  let size=vec2f(textureDimensions(image));
  let aspect=vec2f(size.y/size.x,1.);
  let q=(st-.5)/aspect;
  // Accelerating film edge and thinning rivulets at the bottom of the pane.
  let lane=sin(q.x*31.+age)+.36*sin(78.*q.x-age)+.13*sin(175.*q.x);
  let edge=st.y+.035*lane+.04*cos(q.x*10.+age)-3.8*age*age;
  let ridge=exp(-abs(edge)*91.);
  let sheet=smoothstep(-.023,.034,edge);
  let fall=q.y-1.7*age*age;
  let ripple=vec2f(sin(q.x*48.+fall*9.+lane),cos(fall*36.+lane*1.7));
  let warp=.0036*ripple*sheet+.011*ridge*vec2f(.34*lane,-1.);
  let a=lensCap(q+vec2f(.83,.71),age,7.3,1./size.y);
  let b=lensCap(q+vec2f(1.3,.39),age,18.1,1./size.y);
  let drop=select(a,b,b.w>a.w);
  let mask=drop.w*smoothstep(.02,.27,age)*(1.-.84*sheet);
  if(mask+sheet+ridge<.002){return rgb;}
  // Trace from glass through a convex water cap to air. Slopes approach
  // the critical angle at the meniscus. The finite offset represents a
  // defocused droplet close to the entrance pupil.
  let slope=drop.xy*min(.708,.736/max(.001,length(drop.xy)));
  let normal=vec3f(slope,sqrt(1.-dot(slope,slope)));
  let outRay=refract(vec3f(0.,0.,1.),-normal,1.333);
  let bend=.078*outRay.xy/max(.4,outRay.z);
  // Limit travel toward the nearest border only. Clamping warped UVs
  // to one texel would stretch the last row across a whole meniscus.
  let shift=aspect*(warp+bend*mask);
  let room=select(st,1.-st,shift>vec2f(0.));
  let uv=st+shift*smoothstep(vec2f(0.),.003+1.4*abs(shift),room);
  let spread=aspect*(.0015*sheet+.0019*mask)*vec2f(.86,.52);
  let center=textureSampleLevel(image,smp,uv,0.).rgb;
  let blur=textureSampleLevel(image,smp,uv+spread,0.).rgb+
    textureSampleLevel(image,smp,uv-spread,0.).rgb;
  let rim=smoothstep(.59,.99,drop.z);
  let spec=pow(saturate(dot(normal,normalize(vec3f(-.46,-.57,.82)))),41.);
  let bead=vec3f(.71,.88,1.)*(.46*spec+.095*rim);
  let wet=(.54*center+.23*blur)*(1.-.32*rim*mask-.14*ridge)+mask*bead+.046*ridge;
  return mix(rgb,wet,saturate(mask+sheet+ridge));
}`)
