import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three/webgpu'

// Scatter smooth, overlapping lobes across a torus. RG are independent
// turbulent fields. BA hold depressions and bright lips of individual pores.
// Keep the source bytes, but let each ocean own its mip chain and lifetime.
let pixels:Uint8Array|undefined
function makeFroth(n:number){
  const field=new Float32Array(n*n*4)
  let seed=7321
  const random=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  function scatter(count:number,radius:number,weight:number){
    for(let i=0;i<count;i++){
      const x=random()*n,y=random()*n,r=radius*(.35+.65*random())
      const a=(random()-.5)*weight,b=(random()-.5)*weight
      for(let v=Math.ceil(y-r);v<=y+r;v++)for(let u=Math.ceil(x-r);u<=x+r;u++){
        const d=((u-x)**2+(v-y)**2)/(r*r)
        if(d>=1)continue
        const j=4*((v&(n-1))*n+(u&(n-1)))
        if(weight){
          const k=(1-d)**2
          field[j]+=a*k
          field[j+1]+=b*k
        }else{
          field[j+2]=Math.max(field[j+2],1-d*d)
          field[j+3]=Math.max(field[j+3],1-Math.abs(d-.65)*3)
        }
      }
    }
  }
  scatter(160,32,.58)
  scatter(640,16,.38)
  scatter(2560,8,.26)
  scatter(10240,4,.18)
  scatter(1800,5,0)
  const bytes=new Uint8ClampedArray(field.length)
  for(let i=0;i<field.length;i++)bytes[i]=255*(field[i]+(i%4<2?.5:0))
  return new Uint8Array(bytes.buffer)
}

export function frothTexture(){
  const n=256
  const map=new DataTexture(pixels??=makeFroth(n),n,n)
  map.wrapS=map.wrapT=RepeatWrapping
  map.minFilter=LinearMipmapLinearFilter
  map.magFilter=LinearFilter
  // A grazing footprint can still resolve bubbles across the crest.
  map.anisotropy=2
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

// Thin films pass coloured light from below. As the bubble layer builds,
// repeated scattering washes out the water colour and the forward peak.
// Keep the sun separate from the diffuse fill, including under a low sun.
export const foamLightWGSL=`
fn foamLight(fill:vec3f,key:vec3f,water:vec3f,density:f32,tone:f32,exposure:f32,back:f32)->vec3f{
  let relief=clamp(tone,.28,1.64);
  let thin=1.-smoothstep(.08,1.12,density*relief);
  let forward=back*back*(.09+.48*thin);
  let diffuse=fill+key*(saturate(exposure)+forward);
  return mix(diffuse*relief,min(water,diffuse),.53*thin);
}`

// Wake density, lit tone and submerged air. The slowly decaying solver
// channel supplies mass. Younger patches hold a thicker cap above it.
export const wakeFrothWGSL=`
fn wakeFroth(dx:vec2f,dy:vec2f,labels:vec2f,mass:f32,young:f32,sun:vec2f,
    froth:texture_2d<f32>,smp:sampler)->vec3f{
  if(mass<=.001){return vec3f(0.);}
  let swirl=textureSampleGrad(froth,smp,labels*.085,dx*.085,dy*.085).rg-.5;
  let q=labels+.24*swirl;
  let island=textureSampleGrad(froth,smp,q*.31,dx*.31,dy*.31).rg-.5;
  let st=q*.94+.082*island;
  let tuft=textureSampleGrad(froth,smp,st,dx*.94,dy*.94);
  let cap=textureSampleGrad(froth,smp,st+.017*sun,dx*.94,dy*.94);
  // Resolve a smaller population across the stretched tufts. Filter in
  // metres, before distortion, to lose the highlights together with the pits.
  let fine=textureSampleGrad(froth,smp,labels*3.67+.03*tuft.rg,dx*3.67,dy*3.67);
  let grain=.5-fine.b+.6*(fine.a-.28);
  let pore=.5-tuft.b+.52*(tuft.a-.28);
  let film=.14-abs(island.y);
  let ridge=tuft.r-.5;
  let relief=tuft.r-cap.r+.22*(cap.b-tuft.b);
  let lace=.73*swirl.x+.65*island.x+.53*ridge+.23*pore+.18*grain+mix(1.26,.57,young)*film;
  // Keep strands of older wash at low mass. Larger voids open
  // between them while younger tufts retain dense bubble clusters.
  let signal=sqrt(mass)*mix(.61,.91,young)+1.24*lace+.54*(fine.g-.5);
  let edge=smoothstep(.0,.26,mass);
  let density=edge*smoothstep(.33,.85,signal)*saturate(.86+.09*pore+.13*grain+.16*ridge);
  let tone=1.+.54*ridge+.23*pore+.37*grain+.54*film+.92*relief;
  return vec3f(density,tone,edge*smoothstep(.03,.88,mass+.3*lace));
}`
