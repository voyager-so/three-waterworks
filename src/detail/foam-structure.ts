import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three/webgpu'

// Pack circular voids in descending order on a torus. Allow the larger
// holes to merge. The smallest pores nest in the walls between them.
// RG store broad and fine cavities, BA bubble interiors and raised rims.
const size=1024
let pixels:Uint8Array|undefined
function pack(){
  const data=new Uint8ClampedArray(size*size*4)
  let seed=3977
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const index=(x:number,y:number)=>4*((y&(size-1))*size+(x&(size-1)))
  function layer(channel:number,count:number,radius:number){
    for(let i=0;i<count;i++){
      const x=random()*size,y=random()*size,r=radius*(.48+.52*random())
      if(data[index(Math.floor(x),Math.floor(y))+channel]>54)continue
      const height=162+93*random()
      for(let j=Math.ceil(y-r);j<=y+r;j++)for(let k=Math.ceil(x-r);k<=x+r;k++){
        const d=((j-y)**2+(k-x)**2)/(r*r)
        if(d>=1)continue
        const p=index(k,j)+channel
        data[p]=Math.max(data[p],height*(1-d*d))
        if(channel===2)data[p+1]=Math.max(data[p+1],255*(1-Math.abs(d-.74)*4))
      }
    }
  }
  layer(0,88,94)
  layer(0,308,46)
  layer(0,890,24)
  layer(1,2400,19)
  layer(1,8700,10)
  layer(1,24000,5)
  layer(2,18500,6)
  layer(2,85000,3)
  layer(2,140000,1.7)
  return new Uint8Array(data.buffer)
}

export function foamStructure(){
  const map=new DataTexture(pixels??=pack(),size,size)
  map.wrapS=map.wrapT=RepeatWrapping
  map.minFilter=LinearMipmapLinearFilter
  map.magFilter=LinearFilter
  map.generateMipmaps=true
  map.anisotropy=4
  map.needsUpdate=true
  return map
}

// Each phase makes its own holes before the crossfade. Blending
// coordinates instead would drag the whole sheet backwards at reset.
export const foamStructureWGSL=`
fn coastLace(q:vec2f,mass:f32,young:f32,h:f32,offset:vec2f,sun:vec2f,
    froth:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>,linear:sampler)->vec4f{
  let dx=dpdx(q);
  let dy=dpdy(q);
  if(mass+young<.012){return vec4f(0.);}
  let island=textureSampleGrad(froth,smp,q*.082,dx*.082,dy*.082).rg-.5;
  let eddy=textureSampleGrad(froth,smp,q*.31+.07*island,dx*.31,dy*.31).rg-.5;
  let warp=q+.21*island+.082*eddy;
  let mat=textureSampleGrad(cells,linear,warp*.234,dx*.234,dy*.234);
  let turn=mat2x2f(.8,.6,-.6,.8)*.91;
  let beads=textureSampleGrad(cells,linear,turn*(warp+.022*eddy),turn*dx,turn*dy);
  let lit=textureSampleGrad(cells,linear,(warp+.009*sun)*.234,dx*.234,dy*.234);
  let pore=.58-mat.b+.61*(mat.a-.27);
  let speck=.58-beads.b+.61*(beads.a-.27);
  let edge=(1.-smoothstep(.009,.04,h+.024*eddy.x))*smoothstep(.024,.21,mass);
  let sheet=1.-smoothstep(.12,.56,h);
  let load=saturate(mass+.14*young+.46*edge+.075*sheet*smoothstep(.018,.21,mass));
  let holes=dot(mat.rg,vec2f(.57,.32))+dot(beads.rg,vec2f(.22,.18));
  let body=.82*island.x+.51*eddy.y+.21*pore+.18*speck;
  let height=.83*sqrt(load)+body-holes+.101;
  let aa=.048+min(.17,1.4*max(length(dx),length(dy)));
  let cover=smoothstep(-aa,aa,height)*smoothstep(.014,.17,load)*saturate(.9+.24*pore+.26*speck);
  let relief=.52*(lit.r-mat.r)+.31*(lit.g-mat.g)+.26*pore+.24*speck+.47*eddy.x+.49*island.y+.37*clamp(height,-.4,.4);
  let shade=textureSampleLevel(cells,linear,(warp+offset)*.234,3.1).rg;
  let shadow=smoothstep(-.24,.21,.86*sqrt(load)+.64*island.x-dot(shade,vec2f(.57,.32))-.085);
  return vec4f(cover,relief,shadow,eddy.y);
}`
