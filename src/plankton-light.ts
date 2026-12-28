/** A cool fresh flash fades to a greener cloud as it drifts. The sparse
 * bright cores are sampled in metres. Integrate their energy over a pixel
 * rather than turning individual sparks on and off at the horizon. */
export const coloniesWGSL=`
fn colonies(uv:vec2f,t:f32)->f32{
  let tile=floor(uv);
  let h=waterHash(tile);
  let center=vec2f(h,waterHash(tile+34.18))*.6+.20;
  let r=fract(uv)-center;
  let size2=.00083+.0032*h;
  let blur=size2+.088*dot(fwidth(uv),fwidth(uv));
  let pulse=.6+.4*sin(31.1*h+t*(2.18+5.11*h));
  return pulse*exp(-dot(r,r)/blur)*(size2/blur)*smoothstep(.0,.32,h);
}
`
export const planktonLightWGSL=`fn planktonGlow(pos:vec3f,eye:vec3f,t:f32,s:vec4f,light:vec4f)->vec3f{
  let view=normalize(eye-pos);
  let p=pos.xz+.092*s.yz;
  let eddy=waterNoise(p*3.+vec2f(-.17,.12)*t);
  let q=p+vec2f(.14,-.11)*eddy;
  let bubbles=waterNoise(13.*q-.29*t);
  let sheets=smoothstep(.12,.83,.61*eddy+.39*bubbles);
  let points=colonies(15.*q,t)+.57*colonies(33.*p,t);
  let blue=vec3f(.005,.53,1.22)*light.y;
  let green=vec3f(.002,.28,.29)*light.z;
  let cloud=(green+blue)*(.16+1.43*sheets*sheets);
  let glints=points*vec3f(.39,2.85,3.31)*(light.x+light.w);
  let surface=.36+.64*smoothstep(.022,.50,abs(view.y));
  return (cloud+glints)*surface*(1.-smoothstep(27.,32.,max(abs(p.x),abs(p.y))));
}
`
