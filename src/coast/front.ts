import {wgsl,wgslFn} from 'three/tsl'

// Estimate a stage from substantial wet columns on the low side of a
// steep bank. A trickle left in a high cell must not lift a whole triangle.
export const contact=wgslFn(`fn coastContact(s:vec4f,c:vec4f,w:vec4f,e:vec4f,n:vec4f,b:vec4f,dx:f32)->vec4f{
  let bed=vec4f(w.w,e.w,n.w,b.w);
  let water=vec4f(w.x,e.x,n.x,b.x);
  let cliff=smoothstep(.34,.87,length(vec2f(e.w-w.w,b.w-n.w))/(2.*dx));
  let weight=smoothstep(vec4f(.024),vec4f(.135),water)*smoothstep(vec4f(0.),vec4f(.14),vec4f(c.w)-bed);
  let sum=dot(weight,vec4f(1.));
  let edge=dot(water+bed,weight)/max(.001,sum);
  let blend=cliff*smoothstep(.02,.5,sum)*(1.-smoothstep(.025,.21,c.x));
  let stage=mix(s.x,min(s.x,edge+.007),blend);
  return vec4f(stage,s.yz*(1.-blend),stage-c.w);
}`)

export const lip=wgsl(`
// The envelope travels with the set. Separate along-front frequencies
// prevent the whole crest spilling at the same time.
fn coastLip(p:vec2f,t:f32)->vec2f{
  let a=sin(dot(p,vec2f(1.24,-.65))+1.87*t);
  let b=sin(dot(p,vec2f(-.84,1.57))-4.79*t+1.1);
  let c=sin(dot(p,vec2f(3.43,1.52))-5.4*t+a);
  let fine=sin(dot(p,vec2f(-8.7,3.13))-9.2*t+b*2.);
  return vec2f(smoothstep(-.46,1.01,a+.56*b+.31*c),.46*a+.35*b+.24*c+.13*fine);
}`)

export const lean=wgslFn(`fn coastLean(p:vec2f,s:vec4f,c:vec4f,a:vec4f,fade:f32,t:f32)->vec3f{
  let u=c.yz/max(.01,c.x);
  let weight=smoothstep(.18,.65,s.w)*smoothstep(.04,.51,s.x);
  let lip=coastLip(p,t);
  let jump=weight*smoothstep(.06,.46,a.w)*smoothstep(.15,.62,length(s.yz))*fade;
  let advect=u*(.06*weight*fade+jump*(.09+.097*lip.x));
  let sheet=a.x*smoothstep(.012,.056,s.w)*(1.-smoothstep(.21,.46,s.w));
  let lift=weight*.11*s.x+jump*(.19+.18*lip.y)+.009*sheet;
  return vec3f(p.x+advect.x,s.x+lift,p.y+advect.y);
}`,[lip])
