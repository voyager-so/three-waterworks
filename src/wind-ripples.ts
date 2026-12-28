import { wgslFn, type wgsl } from 'three/tsl'
import type { WaterStyle } from './waves.js'

// Fill the gap below the shortest geometric swell (1.1 m). Directions in
// degrees from +X towards +Z, slope amplitudes in radians at small angles.
// Spread the dominant train around the long swell with two crossing trains.
export const windBands=[
  [1.037,63,.046], [.918,21,.036], [.842,84,.035], [.739,137,.027],
  [.661,43,.045], [.594,95,.032], [.514,6,.034], [.464,54,.040],
  [.393,70,.038], [.327,-21,.024], [.271,114,.027], [.245,51,.035],
  [.197,38,.033], [.154,16,.025], [.132,88,.024], [.108,129,.021],
  [.084,58,.032], [.071,13,.028], [.052,102,.025], [.041,75,.021],
].map(([length,angle,slope],i)=>{
  const k=Math.PI*2/length
  const azimuth=angle*Math.PI/180
  // Deep water with a surface-tension correction for the shortest waves.
  const omega=Math.sqrt(k*(9.81+7.3e-5*k*k))
  return {kx:k*Math.cos(azimuth),kz:k*Math.sin(azimuth),omega,
    phase:(2.39996*i*i+1.273*i)%(2*Math.PI),slope}
})

function packet(start:number){
  const part=windBands.slice(start,start+4)
  const pack=(f:(v:typeof windBands[number])=>number)=>
    'vec4f('+part.map(v=>f(v).toFixed(8)).join(',')+')'
  return `{
    let kx=${pack(v=>v.kx)};
    let kz=${pack(v=>v.kz)};
    let amplitude=${pack(v=>v.slope)};
    let phase=kx*q.x+kz*q.y-${pack(v=>v.omega)}*t+${pack(v=>v.phase)};
    let du=kx*dx.x+kz*dx.y;
    let dv=kx*dy.x+kz*dy.y;
    // A Gaussian footprint projected along each propagation direction.
    // Add the phase swept over a fixed 20 ms shutter, independent of FPS.
    let transfer=exp(-.13*(du*du+dv*dv)-${pack(v=>(v.omega*.02)**2/24)});
    let modes=sampleGain*transfer*amplitude*cos(phase);
    slope+=vec2f(dot(modes,${pack(v=>v.kx/Math.hypot(v.kx,v.kz))}),
                 dot(modes,${pack(v=>v.kz/Math.hypot(v.kx,v.kz))}));
    lost+=dot(amplitude*amplitude,1.-transfer*transfer);
  }`
}

/** Additional slope.xy and unresolved total slope variance in z. The
 * reflected scene, sky, direct sunlight and transmission share this sample. */
export function windRipples(style:WaterStyle,optics:ReturnType<typeof wgsl>){
  const gain={reef:.87,storm:1.28,sunset:.91}[style]
  return wgslFn(`fn windRipples(p:vec2f,t:f32,state:vec4f)->vec3f{
    let wind=vec2f(.58,.81);
    let gust=waterNoiseGrad(p*.39-wind*t*.28);
    let breeze=waterNoiseGrad(vec2f(dot(p,wind)*.11-t*.14,dot(p,vec2f(-wind.y,wind.x))*.29));
    let q=p+.067*gust.yz+.18*state.yz+.083*breeze.yz;
    let dx=dpdx(q);
    let dy=dpdy(q);
    let compression=1.+.19*clamp(state.x*2.1,-1.,1.);
    let sampleGain=${gain}*(.42+.62*gust.x+.63*breeze.x)*compression*(1.-.42*saturate(state.w));
    var slope=vec2f(0.);
    var lost=0.;
    ${[0,4,8,12,16].map(packet).join('\n    ')}
    return vec3f(slope,.5*sampleGain*sampleGain*lost);
  }`,[optics])
}
