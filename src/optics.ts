import { waterSpecular } from './spectral/glints.js'
import {moonWGSL} from './moon.js'
import { foamLightWGSL, wakeFrothWGSL } from './spectral/froth.js'
import { bubbleWGSL } from './foam-history.js'
import { SUN, type WaterStyle } from './waves.js'

/** Linear-light artistic controls, used by both the sky and the water reflection. */
export const grades = {
  moonlight: {
    zenith: '0.0015,0.0041,0.016', horizon: '0.035,0.058,0.105', sun: [0.45,0.70,1.0],
    deep: [0.0006,0.003,0.0085], shallow: [0.001,0.013,0.024],
    scatter: [0.003,0.022,0.040], foam: '0.059,0.134,0.203',
    cloud: '0.015,0.029,0.066', cover: 0.59, sunPower: 0.075, chop: 0.46, crest: 0.42,
  },
  polar: {
    zenith: '0.029,0.105,0.245', horizon: '0.49,0.65,0.87', sun: [1.0,0.68,0.45],
    deep: [0.003,0.022,0.054], shallow: [0.009,0.112,0.148],
    scatter: [0.02,0.23,0.24], foam: '0.82,0.91,1.0',
    cloud: '0.49,0.58,0.73', cover: 0.51, sunPower: 0.82, chop: 0.54, crest: 0.34,
  },
  twilight: {
    zenith: '0.007,0.025,0.072', horizon: '0.32,0.315,0.42', sun: [1.0,0.37,0.16],
    deep: [0.003,0.013,0.026], shallow: [0.008,0.032,0.049],
    scatter: [0.016,0.072,0.096], foam: '0.28,0.38,0.51',
    cloud: '0.05,0.065,0.121', cover: 0.44, sunPower: 0.06, chop: 0.43, crest: 0.39,
  },
  reef: {
    zenith: '0.045,0.26,0.66', horizon: '0.70,1.06,1.20', sun: [1.0,0.88,0.63],
    deep: [0.002,0.045,0.104], shallow: [0.012,0.52,0.39],
    scatter: [0.034,0.67,0.55], foam: '1.11,1.28,1.3',
    cloud: '1.26,1.37,1.44', cover: 0.57, sunPower: 1.0, chop: 0.68, crest: 0.26,
  },
  storm: {
    zenith: '0.031,0.055,0.112', horizon: '0.32,0.46,0.54', sun: [0.71,0.91,1.0],
    deep: [0.005,0.034,0.051], shallow: [0.012,0.074,0.099],
    scatter: [0.026,0.28,0.30], foam: '0.65,0.81,0.90',
    cloud: '0.13,0.18,0.24', cover: 0.30, sunPower: 0.12, chop: 1.22, crest: 0.48,
  },
  sunset: {
    zenith: '0.071,0.11,0.32', horizon: '1.32,0.43,0.22', sun: [1.0,0.45,0.14],
    deep: [0.021,0.032,0.082], shallow: [0.038,0.094,0.141],
    scatter: [0.068,0.20,0.22], foam: '1.10,0.86,0.73',
    cloud: '0.63,0.28,0.24', cover: 0.50, sunPower: 1.32, chop: 0.61, crest: 0.36,
  },
} as const

export type WaterLighting=keyof typeof grades

export function presetSun(lighting:WaterLighting):readonly [number,number,number]{
  return lighting==='moonlight'?[-.55,.36,-.74]:lighting==='twilight'?[-.45,-.049,-.89]:lighting==='polar'?[-.69,.27,-.66]:SUN[lighting]
}

export function opticsWGSL(style: WaterStyle,lighting:WaterLighting=style,history=false,windRipples=false,moving=false,fft=false) {
  const g = grades[lighting]
  const surfaceFrame=`
  let footprint = max(length(dpdx(p)),length(dpdy(p)));
  let wind = vec2f(0.58,0.81);
  let drift = p-wind*t*0.74;
  let warp = waterNoiseGrad(drift*0.84);
  let uv = p + warp.yz*0.062 + 0.07*state.yz;
  let r1 = waterNoiseGrad(uv*4.39 - vec2f(1.42,3.70)*t);
  let r2 = waterNoiseGrad(uv*10.9 - vec2f(7.38,2.3)*t);
  ${windRipples?'let slope = state.yz;':`let r0 = waterNoiseGrad(uv*2.17 - wind*t*2.76);
  let r3 = waterNoiseGrad(uv*22.6 - wind*t*10.57);
  let detail = 0.082*r0.yz*(1.0-smoothstep(0.12,0.42,footprint))
    + 0.073*r1.yz*(1.0-smoothstep(0.055,0.24,footprint))
    + 0.068*r2.yz*(1.0-smoothstep(0.022,0.090,footprint))
    + 0.053*r3.yz*(1.0-smoothstep(0.010,0.040,footprint));
  let rot = mat2x2f(0.8,0.6,-0.6,0.8);
  let micro = 0.051 * (rot * waterNoiseGrad((uv * rot)*15.8 - wind*t*9.27).yz);
  let slope = state.yz + (detail + micro*(1.-smoothstep(0.014,0.060,footprint)))*${g.chop};`}
  let n = normalize(vec3f(-slope.x,1.0,-slope.y));
`
  return `
${windRipples?waterSpecular:''}
const nearHorizon = vec3f(${g.horizon});

fn waterHash(p: vec2f) -> f32 {
  var a = fract(p.xyx * vec3f(0.1031, 0.11369, 0.13787));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}

// Analytic gradient keeps the short-wave normal smooth between texels.
fn waterNoiseGrad(p: vec2f) -> vec3f {
  let i = floor(p);
  let f = fract(p);
  let a = waterHash(i);
  let b = waterHash(i + vec2f(1,0));
  let c = waterHash(i + vec2f(0,1));
  let d = waterHash(i + vec2f(1,1));
  let u = f*f*(3.0-2.0*f);
  let du = 6.0*f*(1.0-f);
  let k = a-b-c+d;
  return vec3f(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,
    du*(vec2f(b-a,c-a) + k*u.yx));
}
fn waterNoise(p: vec2f) -> f32 {
  return waterNoiseGrad(p).x;
}
fn atmosphere(ray: vec3f,sunDir:vec3f,sunTint:vec3f) -> vec3f {
  let cosine = max(dot(ray, sunDir),0.0);
  let horizon = pow(1.0-saturate(ray.y),4.2);
  let skyColor = mix(vec3f(${g.zenith}),nearHorizon,horizon);
  ${lighting==='twilight'?`let westernGlow=vec3f(.86,.179,.021)*pow(cosine,5.)*exp(-10.*abs(ray.y));
  return skyColor+westernGlow;`:`return skyColor + sunTint*(0.29*pow(cosine,8.0) + 0.83*pow(cosine,90.0));`}
}
${lighting==='moonlight'?moonWGSL+`fn skyColorAt(ray:vec3f,t:f32,sunDir:vec3f,sunTint:vec3f)->vec3f{return moonlit(ray,t,sunDir,sunTint);}`:`fn skyColorAt(ray: vec3f, t: f32,sunDir:vec3f,sunTint:vec3f) -> vec3f {
  let d = saturate(dot(ray,sunDir));
  let p = ray.xz / max(ray.y + 0.09, 0.04) * vec2f(1.55,2.65) - t*vec2f(0.016,0.006);
  let warp = waterNoise(p*0.61);
  let u = p+vec2f(warp,warp*0.53);
  let clouds = 0.48*waterNoise(u) + 0.27*waterNoise(u*2.17)
    + 0.15*waterNoise(u*4.57)+0.07*waterNoise(u*9.2)+0.03*waterNoise(u*19.8);
  let opacity = smoothstep(${g.cover}, ${g.cover+0.2},clouds) * smoothstep(0.01,0.18,ray.y);
  let cloudColor = vec3f(${g.cloud})*(1.5-clouds) + pow(d,10.0)*sunTint*0.55;
  let glow = sunTint * (pow(d,680.0)*1.54 + 13.0*smoothstep(0.99988,0.99994,d));
  return mix(atmosphere(ray,sunDir,sunTint),cloudColor,opacity*0.93) + glow*(1.0-opacity*0.85);
}

`}

// Approximate concentration of sunlight on a locally flat receiver. Each
// term is one short-wave contribution to the horizontal slope Hessian
// (xx,xz,zz). For small angles the optical map is I + depth*(1-1/n)*H.
// Limit peak energy near folds instead of dividing by a zero footprint.
fn focusingBand(p: vec2f, k: vec2f, t: f32, amp: f32) -> vec3f {
  return amp*sin(dot(p,k)-t*sqrt(9.81*length(k)))*k.xxy*k.xyy;
}
fn sunCaustic(p: vec2f, t: f32, depth: f32, footprint: f32, incidence:f32) -> f32 {
  // Two crossing packets. Nearly parallel modes with opposite phase
  // velocities would resolve into a standing grating across a level bed.
  let drift = waterNoiseGrad(p*.91 - vec2f(.36,.61)*t).yz;
  let u = p + .17*drift;
  let v = p - .13*drift.yx;
  let h = focusingBand(u,vec2f(3.8,5.1),t,.031)
    + focusingBand(u,vec2f(-6.2,3.4),t,.027)
    + focusingBand(u,vec2f(1.7,-8.6),t,.016)
    + focusingBand(u,vec2f(9.7,1.4),t,.011)
    + focusingBand(v,vec2f(-4.7,-4.9),t,.024)
    + focusingBand(v,vec2f(7.6,-4.5),t,.017)
    + focusingBand(v,vec2f(-2.9,10.3),t,.009)
    + focusingBand(v,vec2f(8.1,8.9),t,.006);
  let lens = vec3f(1.,0.,1.) + min(depth,2.2)*.25*h;
  let jac = abs(lens.x*lens.z - lens.y*lens.y);
  // Widen bright folds as the receiver becomes unresolved. Preserve
  // the low-frequency illumination instead of fading it to black.
  let spread=depth*(.013+.065*(1.-incidence));
  let width = .067+min(.46,2.7*footprint+spread);
  let flux = .22*inverseSqrt(jac*jac+width*width);
  let contrast=smoothstep(.02,.58,incidence)*(1.-smoothstep(.045,.16,footprint));
  return max(0.,mix(.29,flux,contrast${fft?'*1.26':''}))*smoothstep(.04,.69,depth);
}

// Expose the same filtered normal to external TSL samplers.
fn coastalNormal(p:vec2f,state:vec4f,t:f32)->vec3f{
  ${surfaceFrame}
  return n;
}

${foamLightWGSL}
${wakeFrothWGSL}
${history?bubbleWGSL:''}
fn oceanColor(pos: vec3f, eye: vec3f, t: f32, state: vec4f, flow: ${history?'vec4f':'vec2f'}, boat: vec4f, amount: f32, sdf: f32, reflectedScene: vec3f, blend: f32, bed: vec4f, bedSlope:vec2f, skyLight: vec3f, horizon: vec3f,
    sunDir:vec3f,sunTint:vec3f,direct:vec3f,deep:vec3f,shallow:vec3f,scatter:vec3f,extinction:vec3f,widthExtra:f32,hazeAmount:f32,froth:texture_2d<f32>,smp:sampler${windRipples?", variance:f32":""}) -> vec3f {
  let view = normalize(eye-pos);
  let dist = distance(eye,pos);
  let p = pos.xz;
  let bounded = ${moving?"1.0":"1.0 - smoothstep(30.,32.,max(abs(p.x),abs(p.y)))"};
  ${surfaceFrame}
  let facing = saturate(dot(n,view));
  let reflected = reflect(-view,n);
  let skyReflect = select(atmosphere(vec3f(reflected.x,abs(reflected.y),reflected.z),sunDir,sunTint),skyLight,skyLight.x>=0.);
  // The mean-plane capture cannot know that a high crest between the eye
  // and the hull occludes the hull's mirror. Suppress that sample behind
  // a moving hull; retain it on the near side where the mirror is visible.
  let speed = length(boat.zw);
  let relBoat = p-boat.xy;
  let lateral = abs(dot(relBoat,vec2f(view.z,-view.x)));
  let corridor = 1.0 - smoothstep(3.0,5.0,lateral);
  let inWake = corridor*(1.0-smoothstep(12.,18.,length(relBoat)))*smoothstep(0.0,0.2,speed);
  let vis = mix(1.0,smoothstep(0.15,1.4,dot(relBoat,view.xz)),inWake);
  // Distant looking-glass rays can miss the finite sky dome beyond
  // the mouth of a harbor. Transition to analytic sky before that seam.
  let mirrorWeight = 0.88*blend*vis${lighting==='twilight'||lighting==='moonlight'?'*(1.-smoothstep(25.,46.,dist))':''};
  let reflection = mix(skyReflect,min(reflectedScene,vec3f(${lighting==='twilight'?8.2:1.8})),mirrorWeight);
  ${windRipples?`// Project the unresolved packet onto its dominant wind axes.
  let base=.00042+widthExtra*widthExtra;
  let alpha=sqrt(base+vec2f(0.70*variance,.34*variance));
  let spec=waterSpecular(n,view,sunDir,wind,alpha);
  let fresnel=spec.x;`:'let fresnel = 0.021 + 0.84*pow(1.0-facing,5.0);'}

  // Approximate optical depth and shafts of light escaping thin crests.
  let shelf = (1.0-smoothstep(6.0,28.0,length(p))) * (0.54 + 0.46*waterNoise(p*0.21+n.xz*0.4));
  let body = mix(deep,shallow,shelf);
  let crest = smoothstep(0.0,${g.crest*1.65},pos.y+0.05);
  let axis = boat.zw / max(speed,0.001);
  let side = vec2f(-axis.y,axis.x);
  let present = smoothstep(0.0,0.2,speed);
  let backlight = pow(saturate(dot(-view,sunDir)),3.0);
  let transmission = scatter*crest*(0.17+0.75*backlight*direct)${windRipples?'*(.8+.36*saturate(dot(n,sunDir)))':''};
  var interior = body*(0.70+0.52*saturate(dot(n,sunDir))*direct)+transmission;
  // Use the same ray for the colour lookup, light path and caustic footprint.
  let bedNormal = ${windRipples?'normalize(vec3f(-bedSlope.x,1.,-bedSlope.y))':'n'};
  let floorHit = pos + refract(-view,bedNormal,1./1.333)*bed.w;
  let path = max(0.,pos.y-floorHit.y);
  let light = refract(-sunDir,vec3f(0,1,0),1./1.333);
  let incident = path/max(.15,-light.y);
  let entry = floorHit.xz - light.xz*incident;
  let receiver = max(length(dpdx(entry)),length(dpdy(entry)));
  if (bed.w >= 0.0) {
    let focusing = sunCaustic(entry, t, path, receiver, saturate(sunDir.y));
    let grounded = mix(1.,smoothstep(0.35,2.4,sdf),bounded);
    let beer = exp(-extinction*bed.w) * grounded * smoothstep(0.04,0.38,view.y);
    // Incoming ray crosses the waterline before illuminating the bed.
    // Widen the penumbra as the receiver drops away from the keel.
    let beneath = entry-boat.xy;
    let station = dot(beneath,axis);
    let beam = abs(dot(beneath,side));
    let edge = length(vec2f(station-clamp(station,-1.39,1.12),beam));
    let hullShadow = present*(1.-smoothstep(.47,.78+.16*path,edge));
    let floorLight = bed.rgb*exp(-extinction*incident)*(.74+sunTint*focusing)*(1.-.63*hullShadow);
    interior = mix(interior, floorLight,beer);
  }
  var color = mix(interior,reflection,fresnel);

  ${windRipples?`// The planar pass includes the solar disc. Keep a narrow glint on
  // the facets facing the light without adding a second broad highlight.
  color+=sunTint*min(18.,.18*spec.y)*(1.-.56*mirrorWeight);`:`
  let halfVec = normalize(view+sunDir);
  let nh = saturate(dot(n,halfVec));
  let spread = widthExtra*widthExtra + mix(0.00058,0.012,smoothstep(0.012,0.28,footprint));
  let lobe = spread / pow(1.0-(1.0-spread)*nh*nh,2.0);
  color += sunTint*lobe*(0.010+0.080*pow(1.0-facing,3.0));`}

  // Contact darkening under a moving hull. This is a soft occlusion
  // approximation, independent of the scene's shadow map.
  let rel = p-boat.xy + n.xz*0.22;
  let along = dot(rel,axis);
  let beam = abs(dot(rel,side));
  let edge = length(vec2f(along-clamp(along,-1.56,1.22),beam));
  let width = .74-.25*smoothstep(.52,1.9,along);
  let shade = present*(1.-smoothstep(width-.13,width+.57,edge));
  let rockShade = bounded*(1.0-smoothstep(0.0,2.1,sdf + 0.24*warp.y));
  color *= (1.0 - shade*0.69) * (1.0 - 0.72*rockShade);

  // New churn starts opaque, then stretches into broken lace and stops
  // reflecting direct glints. Resolve fine grain only near the camera.
  ${history?`let churn = flow.x/(.04+state.w);
  let soaked = bounded*flow.w;
  let local = bounded*smoothstep(.008,.22,state.w+.38*soaked);
  let current = p-flow.yz;
  let twist = waterNoiseGrad(current*1.86+wind*t*.081);
  let labels = current+twist.yz*.056+state.yz*.035;
  // Keep both coordinates bounded relative to p. Blending unbounded wind
  // travel with local offsets would stretch each patch more as time passes.
  let foamUV = mix(p+warp.yz*.13,labels,bounded);
  let young=saturate(churn)*local;
  let pores=airRings(foamUV*11.8+twist.yz*.25,footprint*11.8);
  let rim=local*(.23*pores.y-.071*pores.x);`
    :`let foamUV = p-wind*t*.16-flow*.093+warp.yz*.083;
  let young=smoothstep(.3,1.,state.w);
  let soaked=state.w;
  let rim=0.;`}
  let breaker = smoothstep(${g.crest},${g.crest*1.96},pos.y);
  let coverage = saturate(state.w + breaker*.71);
  let wake=wakeFroth(dpdx(p),dpdy(p),foamUV,coverage,young,sunDir.xz,froth,smp);
  // Keep diffuse return below unity even at the maximum pore relief
  // (1.64). A dark borrowed sky and extinguished sun also darken the air.
  let ambient=select(vec3f(1.),saturate(horizon+direct),horizon.x>=0.);
  let haze=vec3f(${g.foam})*vec3f(.081,.34,.37)*ambient;
  let entrained=max(.76*soaked,.65*wake.z);
  color=mix(color,haze*(1.-.58*shade-.33*rockShade),saturate(amount*entrained)*(.78-.32*fresnel));
  let white=vec3f(${g.foam});
  let visibility=1.-.47*shade-.39*rockShade;
  let fill=min(white*vec3f(.46,.54,.59),vec3f(.6))*ambient;
  let bubbles=foamLight(fill*visibility,white*direct*visibility,haze,wake.x,wake.y+rim,
    .12+.51*dot(n,sunDir),backlight);
  color=mix(color,bubbles,saturate(amount*wake.x));
  let fogDistance = dist/max(1.0,eye.y*0.065);
  return mix(color,select(atmosphere(-view,sunDir,sunTint),horizon,horizon.x>=0.),hazeAmount*smoothstep(${lighting==='twilight'||lighting==='moonlight'?'30.,89.':'35.,161.'},fogDistance));
}
`
}
