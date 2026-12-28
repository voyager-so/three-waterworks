import {wgslFn} from 'three/tsl'

// Slip points down the wake in the prop frame. Use the velocity after
// impact resolution: a pinned crate sheds foam even after it stops.
export const wakeSource=wgslFn(`fn debrisSlip(p:vec4f,v:vec4f,r:f32,c:vec4f,grid:vec4f)->vec4f{
  let slip=c.yz/max(.018,c.x)-v.xy;
  let speed=length(slip);
  let size=mix(.54,1.,smoothstep(.05,.37,r));
  let power=v.w*size*smoothstep(.18,1.65,speed)*smoothstep(.018,.07,c.x);
  if(p.y< -9999.||p.z>.5*grid.y*grid.z){return vec4f(0.);}
  return vec4f(slip/max(.01,speed),max(.62*grid.z,r),power);
}`)

// Two shoulders bend downstream from a broken collar. The river solver
// advects this short source patch. Never deposit through a closed gate.
export const wakePatch=wgslFn(`fn debrisPatch(
  p:vec2f,source:vec4f,cell:vec2f,h:f32,grid:vec4f,gate:vec3f
)->vec2u{
  if(h<=.018||any(abs(cell)>=.5*grid.xy*grid.z)){return vec2u(0u);}
  let delta=cell-p;
  let z=(gate.x-.5*grid.y)*grid.z;
  if(gate.x>0.&&(cell.y-z)*(p.y-z)<0.){
    let x=p.x+delta.x*((z-p.y)/delta.y);
    if(x<=gate.y||x>=gate.z){return vec2u(0u);}
  }
  let r=source.z;
  let along=dot(delta,source.xy);
  let across=abs(dot(delta,vec2f(-source.y,source.x)));
  let softness=.76*grid.z+.32*r;
  let edge=abs(across-(.79*r+.21*max(0.,along)));
  let wings=(1.-smoothstep(.0,softness,edge))*smoothstep(-.72*r,.11*r,along)
    *(1.-smoothstep(.82*r,1.43*r+.46*grid.z,along));
  let rim=1.-smoothstep(0.,softness,abs(length(delta)-r));
  let intensity=source.w*smoothstep(.018,.068,h)*max(.65*rim,wings);
  // Positive finite floats sort in bit order. Overlaps take the stronger
  // source, leaving existing whitewater and material coordinates untouched.
  return bitcast<vec2u>(vec2f(.87,.79)*intensity);
}`)
