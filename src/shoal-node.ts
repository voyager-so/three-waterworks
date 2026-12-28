import {floor,fract,storage,uint,wgslFn} from 'three/tsl'
import type {Node} from 'three/webgpu'
import {spectrum,sharpness,gain,type WaterStyle} from './waves.js'
import {breakerDepth,DX,N,type Shoaling} from './shoaling.js'

// Shared atlas lookup for the water vertices and for incident flow on
// rocks. Interpolate cos/sin coefficients, differentiating the bilinear
// field exactly to include changes in wave direction AND envelope.
export function shoalNode(map:Shoaling,style:WaterStyle,orbital=false){
  const cells=storage(map.atlas,'vec4').toReadOnly()
  const component=(l:number)=>{
    const {kx,kz,phase,omega,amplitude}=spectrum[l]
    const axis='xyz'[l]
    const re=axis?`vec3f(f.${axis},fx.${axis},fz.${axis})`:'vec3f(g.w,gx.w,gz.w)'
    const im=axis?`vec3f(g.${axis},gx.${axis},gz.${axis})`:'vec3f(0.)'
    return `{
      let k=vec2f(${kx},${kz});
      let a=dot(p,k)-t*${omega}+${phase};
      let s=sin(a);let c=cos(a);
      let re=${re};let im=${im};
      let u=s*re.x+c*im.x;
      let m=re.x*re.x+im.x*im.x;
      let h=u+${sharpness}*(2.*u*u-m);
      total.x+=${amplitude}*h;
      ${orbital?`
      let wave=k+(im.yz*re.x-re.yz*im.x)/max(.001,m);
      total.y+=${amplitude*omega}*u*wave.x/max(.001,length(wave));
      total.z+=${amplitude*omega}*u*wave.y/max(.001,length(wave));`:`
      let d=k*(c*re.x-s*im.x)+s*re.yz+c*im.yz;
      let grad=(1.+${4*sharpness}*u)*d-${2*sharpness}*(re.x*re.yz+im.x*im.yz);
      total.y+=${amplitude}*grad.x;
      total.z+=${amplitude}*grad.y;`}
    }`
  }
  const fit=wgslFn(`fn ${orbital?'shoreOrbit':'shoreSwell'}(p:vec2f,t:f32,uv:vec2f,
      a0:vec4f,b0:vec4f,c0:vec4f,d0:vec4f,a1:vec4f,b1:vec4f,c1:vec4f,d1:vec4f${orbital?",shore:f32":""})->vec3f{
    let f=mix(mix(a0,b0,uv.x),mix(c0,d0,uv.x),uv.y);
    let r=f.w*${breakerDepth*gain[style]};
    ${orbital?"if(shore<0. || (shore>=2. && r<=.37)){return vec3f(0.);}":""}
    let g=mix(mix(a1,b1,uv.x),mix(c1,d1,uv.x),uv.y);
    let fx=mix(b0-a0,d0-c0,uv.y)*${1/DX}.;
    let fz=mix(c0-a0,d0-b0,uv.x)*${1/DX}.;
    let gx=mix(b1-a1,d1-c1,uv.y)*${1/DX}.;
    let gz=mix(c1-a1,d1-b1,uv.x)*${1/DX}.;
    var total=vec3f(0.);
    ${Array.from({length:orbital?3:spectrum.length},(_,i)=>component(i)).join('\n')}
    let limit=1./(1.+r*r*r*r);
    let scale=${gain[style]}*sqrt(sqrt(limit));
    ${orbital?`return vec3f(total.yz*scale,smoothstep(.37,.86,r)*smoothstep(.03,.24,total.x));`:`
    let dlog=-${breakerDepth*gain[style]}*r*r*r*limit;
    return vec3f(total.x,total.yz+total.x*dlog*vec2f(fx.w,fz.w))*scale;`}
  }`)
  return (p:Node<'vec2'>,t:Node<'float'>,shore?:Node<'float'>)=>{
    const grid=p.add(32).mul(1/DX).clamp(0,N-1.0001)
    const lower=floor(grid)
    const i=uint(lower.y.mul(N).add(lower.x).mul(2))
    const samples=[0,2,N*2,N*2+2,1,3,N*2+1,N*2+3].map(k=>cells.element(i.add(uint(k))))
    return fit(p,t,fract(grid),...samples,...(shore?[shore]:[])) as Node<'vec3'>
  }
}
