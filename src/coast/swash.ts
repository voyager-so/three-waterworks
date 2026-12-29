import {wgslFn} from 'three/tsl'
import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three/webgpu'

// Distance to a shared wall, rather than independent discs. Take the
// difference between the two earliest arrival times of expanding holes.
// Unequal expansion speeds bow the walls between triple junctions.
const size=1024
let pixels:Uint8Array|undefined
function makeLace(){
  let seed=73191
  const random=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  const index=(x:number,y:number)=>(y&(size-1))*size+(x&(size-1))
  const data=new Uint8ClampedArray(size*size*4)
  const first=new Float32Array(size*size),second=new Float32Array(size*size)
  function cells(channel:number,count:number){
    first.fill(4);second.fill(4)
    const pitch=size/count
    for(let j=0;j<count;j++)for(let i=0;i<count;i++){
      const x=(i+random())*pitch,y=(j+random())*pitch
      const speed=pitch*(.68+.59*random()),radius=2.3*speed
      for(let b=Math.ceil(y-radius);b<y+radius;b++)for(let a=Math.ceil(x-radius);a<x+radius;a++){
        const k=index(a,b),d=Math.sqrt((x-a)**2+(y-b)**2)/speed
        if(d<first[k]){second[k]=first[k];first[k]=d}
        else if(d<second[k])second[k]=d
      }
    }
    for(let k=0;k<first.length;k++)data[4*k+channel]=255*Math.min(1,(second[k]-first[k])*1.48)
  }
  cells(0,12)
  cells(1,47)
  // Nest smaller bubbles between large ones. Keep a dark interior and
  // a separate bright rim so the last beads can outlive the sheet.
  for(const [count,radius] of [[8500,9],[28500,4.5],[82000,2.3]]){
    for(let i=0;i<count;i++){
      const x=random()*size,y=random()*size,r=radius*(.55+.45*random())
      if(data[4*index(Math.round(x),Math.round(y))+2])continue
      for(let j=Math.ceil(y-r);j<=y+r;j++)for(let k=Math.ceil(x-r);k<=x+r;k++){
        const d=((j-y)**2+(k-x)**2)/(r*r)
        if(d>=1)continue
        const l=4*index(k,j)
        data[l+2]=Math.max(data[l+2],255*(1-d*d))
        data[l+3]=Math.max(data[l+3],255*(1-Math.abs(d-.66)*3))
      }
    }
  }
  return new Uint8Array(data.buffer)
}

export function swashTexture(){
  const tile=new DataTexture(pixels??=makeLace(),size,size)
  tile.wrapS=tile.wrapT=RepeatWrapping
  tile.minFilter=LinearMipmapLinearFilter
  tile.magFilter=LinearFilter
  tile.generateMipmaps=true
  tile.anisotropy=2
  tile.needsUpdate=true
  return tile
}

// Lift a moving tongue just inside the wet contour. The hydraulic
// surface and sparse queries retain their original depth and momentum.
export const swashLift=wgslFn(`fn swashLift(h:f32,water:vec4f,air:f32)->f32{
  let moving=smoothstep(.12,.86,length(water.yz)/max(.012,water.x));
  let rim=smoothstep(.003,.016,h)*(1.-smoothstep(.021,.074,h));
  let mat=smoothstep(.012,.063,h)*(1.-smoothstep(.085,.28,h));
  return .018*rim*max(moving,smoothstep(.02,.46,air))+.012*mat*air;
}`)

// A few mm of residual water follows narrow furrows. Give the front
// its own slope, retaining the resolved normal outside the thin film.
export const swashFront=wgslFn(`fn swashFront(p:vec2f,h:f32,n:vec3f,flow:vec2f,air:f32,t:f32,
    froth:texture_2d<f32>,smp:sampler)->vec4f{
  let grain=textureSample(froth,smp,p*1.84).rg-.5;
  let fold=textureSample(froth,smp,p*.34).rg-.5;
  let speed=length(flow);
  let wet=smoothstep(.002,.019,h)*(1.-smoothstep(.045,.116,h));
  let motion=smoothstep(.025,.57,speed);
  let strength=max(smoothstep(.014,.41,air),motion);
  let cap=textureSample(froth,smp,p*1.41+.127*fold-vec2f(.12,.27)*t).rg-.5;
  let cut=clamp(.012+.021*grain.x+.031*fold.x,.005,.023);
  let depth=h-mix(.009,cut,strength)*(1.-smoothstep(.043,.12,h));
  let x=dpdx(p);
  let y=dpdy(p);
  let area=x.x*y.y-x.y*y.x;
  let g=(dpdx(depth)*vec2f(y.y,-y.x)+dpdy(depth)*vec2f(-x.y,x.x))*sign(area)/max(1e-10,abs(area));
  let slope=g/max(.33,length(g));
  let lip=1.-smoothstep(.0,.024,abs(depth-.006));
  let tilt=wet*strength*(.22*cap-.27*lip*slope);
  return vec4f(normalize(n+vec3f(tilt.x,0.,tilt.y)),depth);
}`)

// Sample distances along both material trajectories. Extract one contour
// after the phase blend so the foreground never shows two ghost sheets.
export const swashWGSL=`
fn washPhase(q:vec2f,dx:vec2f,dy:vec2f,sun:vec2f,
    froth:texture_2d<f32>,smp:sampler,tile:texture_2d<f32>,linear:sampler)->vec4f{
  let broad=textureSampleGrad(froth,smp,q*.103,dx*.103,dy*.103).rg-.5;
  let fold=textureSampleGrad(froth,smp,q*.39+.047*broad,dx*.39,dy*.39).rg-.5;
  let fine=textureSampleGrad(froth,smp,q*1.76+.14*fold,dx*1.76,dy*1.76).rg-.5;
  let st=(q+.25*broad+.084*fold+.014*fine)*.32;
  let field=textureSampleGrad(tile,linear,st,dx*.32,dy*.32);
  let up=textureSampleGrad(tile,linear,st+.0038*sun,dx*.32,dy*.32);
  let down=textureSampleGrad(tile,linear,st-.0038*sun,dx*.32,dy*.32);
  let beads=textureSampleGrad(tile,linear,q*.87+.024*fold,dx*.87,dy*.87);
  let voids=dot(field.rg,vec2f(.58,.26))+.17*beads.g;
  let island=.69*broad.x+.42*fold.y+.19*fine.x;
  let rim=beads.a-.48*beads.b+.21*field.a-.18*field.b;
  let slope=dot(up.rg-down.rg,vec2f(.52,.29));
  let shelter=dot(field.rg-up.rg,vec2f(.51,.34));
  return vec4f(.43-voids+island+.15*rim,slope+.82*fold.x+.56*fine.y,shelter,rim);
}
fn washSheet(p:vec2f,u:vec2f,v:vec2f,blend:f32,mass:f32,young:f32,lip:f32,cycle:f32,sun:vec2f,
    froth:texture_2d<f32>,smp:sampler,tile:texture_2d<f32>,linear:sampler)->vec4f{
  // Change patch only when its contribution is zero.
  let a=p-u+fract(floor(cycle)*vec2f(.618,.372))*8.;
  let b=p-v+fract(floor(cycle+.5)*vec2f(.414,.732))*8.;
  let ax=dpdx(a);
  let ay=dpdy(a);
  let bx=dpdx(b);
  let by=dpdy(b);
  let pixel=max(length(dpdx(p)),length(dpdy(p)));
  let load=saturate(mass+.27*young+.17*lip);
  if(load<.008){return vec4f(0.);}
  let one=washPhase(a,ax,ay,sun,froth,smp,tile,linear);
  let two=washPhase(b,bx,by,sun,froth,smp,tile,linear);
  let mat=mix(two,one,blend);
  let signal=mat.x*inverseSqrt(1.-1.65*blend*(1.-blend));
  let thickness=signal+.85*sqrt(load)-.638+.14*lip;
  let aa=.032+min(.28,3.8*pixel);
  let sheet=smoothstep(-aa,aa,thickness);
  let raft=smoothstep(-.19,.02,thickness)*smoothstep(.04,.47,mat.w);
  let cover=max(raft,sheet)*smoothstep(.008,.089,load);
  let relief=.69*mat.y+.32*mat.w+.48*clamp(thickness,-.34,.19)-.29*max(0.,mat.z);
  // Rims cast a short contact shadow into the adjacent clear film.
  return vec4f(cover,relief,saturate(.48*cover+1.8*mat.z+.28*smoothstep(-.12,.06,thickness)),mat.w);
}`
