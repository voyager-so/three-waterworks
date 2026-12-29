import {wgsl,wgslFn} from 'three/tsl'

// In a moving vertical plane, x points shoreward and y is measured from
// the trough. A rounded rim joins the falling sheet to the rising inner wall.
const profile=wgsl(`
struct CurlSection {
  shoulder:vec2f, crown:vec2f, tip:vec2f, inner:vec2f, wall:vec2f, foot:vec2f,
  age:f32, height:f32, noise:f32
}
fn curlNoise(x:f32)->f32{
  let i=floor(x);
  let h=fract(sin(vec2f(i,i+1.)*17.17+1.5)*138.53);
  return mix(h.x,h.y,smoothstep(0.,1.,fract(x)))*2.-1.;
}
fn curlSection(p:vec2f,q:vec4f,h:vec4f,axis:vec2f)->CurlSection{
  let d=q.xy/max(.001,length(q.xy));
  let centre=p-q.z*d;
  let s=dot(centre,axis);
  // Use a slow envelope for the crest. Narrow rivulets lengthen the
  // dropping rim without modulating the pitch of the entire section.
  let wave=curlNoise(.77*s)+.26*curlNoise(1.8*s);
  let tuft=curlNoise(3.73*s+.38*wave);
  let thread=curlNoise(9.6*s+.16*tuft);
  let age=q.w;
  let pitch=smoothstep(.24,.59,age);
  let fall=smoothstep(.425,.748,age);
  let height=clamp(h.x-h.y+.26+.017*wave,.4,1.65);
  let finger=smoothstep(-.73,1.32,tuft+.47*thread+.17*wave);
  let tear=(.022+.055*smoothstep(.29,.57,age))*finger+.007*thread;
  let lip=vec2f(.31+.72*pitch+.014*wave,.985-.85*fall+.012*wave);
  let tip=lip+vec2f(.09,-1.)*tear;
  let radius=.092-.037*fall-.023*finger;
  return CurlSection(vec2f(-1.72,.77),vec2f(tip.x,lip.y+.18+.39*fall),tip,
    vec2f(radius,.084+.23*fall),vec2f(.06,.48),vec2f(1.62,0.),age,height,wave);
}
fn curlCubic(a:vec2f,b:vec2f,c:vec2f,d:vec2f,t:f32)->vec2f{
  let r=1.-t;
  return a*r*r*r+3.*r*t*(b*r+c*t)+d*t*t*t;
}
fn curlPoint(f:CurlSection,u:f32)->vec2f{
  var v=vec2f(0.);
  let r=f.inner.x;
  let inner=f.tip-vec2f(2.*r,0.);
  if(u<-.56){
    v=curlCubic(f.shoulder,vec2f(-.76,1.02),f.crown,f.tip,saturate((u+1.72)/1.16));
  }else if(u<-.32){
    let angle=(u+.56)*(3.14159265/.24);
    v=f.tip+r*vec2f(cos(angle)-1.,-sin(angle));
  }else if(u<.64){
    v=curlCubic(inner,inner+vec2f(0.,f.inner.y),vec2f(.12,.92),f.wall,(u+.32)/.96);
  }else{
    v=curlCubic(f.wall,vec2f(.02,.16),vec2f(.43,0.),f.foot,saturate((u-.64)/.98));
  }
  let slam=smoothstep(.59,.79,f.age);
  let rollers=exp(-4.*(u+.22)*(u+.22));
  let advance=u+.56*(1.-smoothstep(-.17,.69,u))+.39*rollers;
  let rebound=.82*(1.-smoothstep(-.53,.78,u))+.28*rollers*(1.+.6*f.noise);
  return mix(v,vec2f(advance,rebound),slam)*vec2f(1.,f.height);
}
`)

export const fold=wgslFn(`fn barrelFold(p:vec2f,q:vec4f,h:vec4f,base:vec3f,axis:vec2f)->vec4f{
  let u=q.z;
  if(abs(u)>=1.94||dot(q.xy,q.xy)<1e-8){return vec4f(base,0.);}
  let f=curlSection(p,q,h,axis);
  let strength=smoothstep(.06,.41,f.age)*(1.-smoothstep(.66,.9,f.age));
  let w=length(q.xy)*strength*(1.-smoothstep(1.08,1.94,abs(u)));
  let v=curlPoint(f,u);
  let xz=p+normalize(q.xy)*(v.x-u);
  return vec4f(mix(base,vec3f(xz.x,h.y+v.y,xz.y),w),w);
}`,[profile])

// Measure the opposing branch rather than the solver's full water depth.
// Intersect a vertical line with the monotone half of the opposing cubic,
// then use the chord projected along the local normal near the rounded tip.
// Also integrate signed distance along the face for the surface texture.
export const metrics=wgslFn(`fn barrelMetrics(p:vec2f,q:vec4f,h:vec4f,w:f32,axis:vec2f)->vec4f{
  if(w<.001){return vec4f(1.,0.,1.,q.z);}
  let f=curlSection(p,q,h,axis);
  let u=q.z;
  let v=curlPoint(f,u);
  let tangent=curlPoint(f,u+.012)-curlPoint(f,u-.012);
  let n=vec2f(-tangent.y,tangent.x)/max(.0001,length(tangent));
  var path=1.6;
  if(abs(u+.44)>.13 && u> -1.24 && u<.62 && v.x>f.wall.x){
    var lo=0.;
    var hi=select(1.08,1.28,u>=-.44);
    let signU=select(1.,-1.,u>=-.44);
    for(var i=0;i<7;i++){
      let mid=(lo+hi)*.5;
      let other=curlPoint(f,-.44+signU*mid);
      if(other.x>v.x){lo=mid;}else{hi=mid;}
    }
    let chord=curlPoint(f,-.44+signU*(lo+hi)*.5)-v;
    path=max(.012,abs(dot(chord,n)));
  }
  // At the turn the two branches no longer share an x-coordinate.
  // Blend from the local diameter to the opposing chord out on the roof.
  let thickness=f.inner.x*(1.+abs(n.x));
  path=mix(thickness,path,smoothstep(.13,.31,abs(u+.44)));
  var dist=0.;
  var last=curlPoint(f,-.44);
  for(var j=1;j<=5;j++){
    let arc=curlPoint(f,mix(-.44,u,f32(j)*.2));
    dist+=length(arc-last);
    last=arc;
  }
  return vec4f(n,path,dist*sign(u+.44));
}`,[profile])
