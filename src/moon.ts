/** Octahedral projection keeps the night sky anchored as the viewer turns.
 * Disk area is preserved below one pixel and disappears in broad reflections. */
export const moonWGSL=`
fn pinStars(ray:vec3f,frequency:f32,seed:f32)->vec3f{
  let uv=ray.xz/max(.01,dot(abs(ray),vec3f(1.)))*frequency+seed;
  let cell=floor(uv);
  let h=waterHash(cell);
  let center=vec2f(waterHash(cell+23.71),waterHash(cell-63.12))*.64+.18;
  let offset=fract(uv)-center;
  let pixel=clamp(length(fwidth(uv)),.069,1.);
  let r2=.00095+.0016*h*h + .082*pixel*pixel;
  let kernel=exp(-dot(offset,offset)/r2)*(.0025/r2);
  let tint=mix(vec3f(.46,.72,1.),vec3f(1.,.76,.56),waterHash(cell-3.1));
  return tint*kernel*smoothstep(.915,1.,h)*(1.-smoothstep(.24,.68,pixel));
}
fn moonlit(ray:vec3f,t:f32,sunDir:vec3f,sunTint:vec3f)->vec3f{
  let d=length(ray-sunDir);
  let slope=clamp(length(fwidth(ray)),.0002,.009);
  let axis=normalize(cross(vec3f(0,1,0),sunDir));
  let local=vec2f(dot(ray,axis),dot(ray,cross(sunDir,axis)))/.024;
  let rim=1.-smoothstep(.024-slope,.024+slope,d);
  let disc=vec3f(2.58,3.19,3.96)*rim*(.51+.38*waterNoise(local*4.)+.16*waterNoise(local*13.));
  let halo=vec3f(.15,.29,.57)*(.0018/(.0016+d*d)+.105*exp(-d*d*6.));
  let u=ray.xz/max(.08,ray.y+.12)*vec2f(.79,1.63)-vec2f(t*.002,.0);
  let cloud=.53*waterNoise(u)+.26*waterNoise(u*2.2)+.14*waterNoise(u*4.7)+.07*waterNoise(u*9.5);
  let veil=smoothstep(.545,.766,cloud)*smoothstep(.008,.093,ray.y);
  let stars=pinStars(ray,124.,4.2)+.58*pinStars(ray,203.,5.9);
  let band=dot(ray,normalize(vec3f(-.45,.81,.13)));
  let dust=exp(-band*band*21.)*waterNoise(ray.xy*12.)*vec3f(.005,.011,.021);
  let sky=atmosphere(ray,sunDir,sunTint)+(dust+stars)*smoothstep(.05,.36,ray.y);
  return mix(sky,vec3f(.015,.029,.066),veil)+halo*(1.-.51*veil)+disc*(1.-.92*veil);
}
`
