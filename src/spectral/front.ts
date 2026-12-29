// A gap between rain bands illuminates the horizon. Broaden the same
// source for the unresolved reflection cone, conserving its integral.
export const frontLight=`
fn frontAir(ray:vec3f,sun:vec3f,blur:f32)->vec3f{
  let mu=saturate(dot(ray,sun));
  let w=1.+vec3f(8.,42.,410.)*blur*blur;
  let lobe=pow(vec3f(mu),vec3f(8.,42.,410.)/w)/w;
  let sky=mix(vec3f(.148,.205,.252),vec3f(.053,.076,.103),smoothstep(.0,.42,ray.y));
  return sky+vec3f(.85,.95,1.)*(.24*lobe.x+.81*lobe.y)+vec3f(3.3,3.35,3.2)*lobe.z;
}

// Distances in km. Correlate falling rain across height, then shear
// the curtain downwind. A ragged lower deck drifts in front of it.
fn stormFront(ray:vec3f,sun:vec3f,t:f32,volume:texture_3d<f32>,smp:sampler)->vec3f{
  let y=max(0.,ray.y);
  let mu=saturate(dot(ray,sun));
  let air=frontAir(ray,sun,0.);
  if(y<=0.){return air;}
  let wind=vec3f(-.006,.001,-.027)*t;
  let q=ray.xz*5.+wind.xz-vec2f(1.46,2.3)*y;
  let bank=textureSampleLevel(volume,smp,vec3f(q*.129,.35),0.);
  let ribs=textureSampleLevel(volume,smp,vec3f(q*.69,.24+y*.06),0.);
  let threads=textureSampleLevel(volume,smp,vec3f(q*2.5,.24+y*.2),0.);
  let wet=smoothstep(.31,.64,bank.r+.28*(bank.a-.5)+.2*(ribs.r-.5)+.09*(threads.r-.5));
  let rain=wet*smoothstep(.0,.037,y)*(1.-smoothstep(.18,.37,y));
  let glow=pow(mu,16.);
  let background=mix(air,vec3f(.074,.105,.133)+.23*glow,rain*.8);

  // Sample radial shells so the scud does not streak into screen rows
  // near the horizon. The cloud base rises toward the opening.
  let bend=textureSampleLevel(volume,smp,ray*.72+wind*.16,0.).rgb;
  let step=1.135;
  var r=.19;
  // Small eddies just beneath the cloud base interrupt the smooth
  // transmittance of dense cloud. Carry them with the lower wind.
  let low=ray*(.26/max(.09,y))+wind;
  let scud=textureSampleLevel(volume,smp,low*1.4+.07*bend,0.).rg;
  let curl=textureSampleLevel(volume,smp,low*5.8+.17*scud.x,0.).rg;
  let lint=textureSampleLevel(volume,smp,low*19.+.13*curl.x,0.).rg;
  let base=(.46*scud.y+.28*curl.y+.17*lint.y-.455)*smoothstep(.09,.34,y);
  var light=vec3f(0.);
  var tr=1.;
  for(var i=0;i<31;i++){
    let h=y*r;
    if(h<.105){r*=step;continue;}
    let p=(ray*r+wind)*vec3f(.155,.28,.155)+.045*(bend-.5);
    let weather=textureSampleLevel(volume,smp,p,0.);
    let height=smoothstep(.14,.46,h);
    let gap=glow*(.047+.21*pow(mu,104.));
    let cover=.71*weather.r+.29*weather.a-.568+.28*height-gap;
    if(cover>-.12){
      let wisp=textureSampleLevel(volume,smp,p*3.13+weather.rgb*.09+.14*wind,0.);
      let grain=textureSampleLevel(volume,smp,p*8.8+.061*wisp.rgb+.12*wind,0.);
      let field=cover+.23*(wisp.g-.5)+.1*(wisp.b-.69)+.12*(grain.r-.5)+base*.44;
      let rho=smoothstep(-.063,.16,field)*smoothstep(.105,.254,h);
      let opacity=1.-exp(-rho*min(.24,r*(step-1.))*13.);
      let probe=textureSampleLevel(volume,smp,p+sun*.057,0.);
      let depth=saturate((.66*probe.r+.34*probe.a-.53+.23*height-gap)*4.);
      let scatter=exp(-depth*3.4-.92*rho)*(.095+1.6*glow+.89*pow(mu,79.));
      let ambient=vec3f(.028,.039,.054)*(.61+.81*height+.84*(1.-rho));
      let cloud=(ambient+vec3f(.87,.94,1.)*scatter*(.8+.37*grain.g))*(1.-1.14*base);
      let haze=1.-exp(-.084*r);
      light+=tr*opacity*mix(cloud,min(background,vec3f(.38,.43,.49)),haze);
      tr*=1.-opacity;
      if(tr<.013){break;}
    }
    r*=step;
  }
  return mix(background,light+tr*background,smoothstep(.012,.093,y));
}`
