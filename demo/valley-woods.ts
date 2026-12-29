import {weatherFirs} from './inland-firs'
import {fullResolution} from './dive-quality'
import type {Plant} from './plants'
import {
  Color,DataTexture,LinearFilter,
  RedFormat,Vector3 as V,
} from 'three/webgpu'
import {Batch} from './assets-geometry'
const {min,max,hypot,sin,cos,abs,floor}=Math
function rng(seed:number){
  return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}

export function timberline(bed:(x:number,z:number)=>number,river:(z:number)=>number,road:(x:number)=>number,ferns:Plant[]){
  const rand=rng(488)
  const N=512,mask=new Uint8Array(N*N).fill(255)
  const forest:Plant[]=[]
  const rocks=new Batch(32000)
  function shadow(x:number,z:number,r:number,dark:number){
    const X=N*(.5+x/128),Z=N*(.5+z/128),R=r*N/128+.5
    for(let j=max(0,floor(Z-R));j<=min(N-1,Z+R);j++)for(let i=max(0,floor(X-R));i<=min(N-1,X+R);i++){
      const d=((i-X)**2+(j-Z)**2)/(R*R)
      if(d<1)mask[j*N+i]=min(mask[j*N+i],255*(1-dark*min(1,(1-d)*2.6)))
    }
  }
  function tree(x:number,z:number,h:number,gold:boolean,scrub=false){
    const radius=h*(scrub?.61:gold?.34:.177+.111*rand())
    if(abs(x)<20.05+radius&&abs(z)<14.05+radius)return
    const root=new V(x,bed(x,z)-(scrub?.18:.36),z)
    const distance=hypot(x,z)
    const kind=scrub?'sumac':gold?'island':'fir'
    const tint=scrub?new Color(.87,1.04,.76):
      gold?new Color(3.72,.86+1.34*rand(),.29):new Color(.83,1.04,1.19)
    forest.push({kind,root,height:h,width:radius/h*(scrub?2.54:gold?1.86:3.39),tint,distance,
      minLevel:distance>47||scrub&&distance>25?2:distance>23||scrub?1:undefined})
    if(max(abs(x),abs(z))>72)return
    shadow(x,z,radius*1.05,.89)
    for(let j=1;j<=13;j++){
      const f=j/13
      const spread=gold?Math.sin(f*2.74)*.86:(1-f)**.56
      shadow(x+.93*f*h,z+1.16*f*h,max(.11,spread*radius*(.59+.45*rand())),.92-.19*rand())
    }
  }
  // Jittered clusters with broad open sight lines down the stream.
  for(let j=-39;j<=39;j++)for(let i=-39;i<=39;i++){
    const x=(i+rand())*2.59,z=(j+rand())*2.59
    const d=hypot(x,z)
    if(d>106||abs(x-river(z))<8.8||abs(z-road(x))<5.2)continue
    const stand=sin(.23*x+.13*z)+.73*cos(.33*z-.18*x)
    if(rand()>.63+.2*stand)continue
    const gold=sin(.44*z+.38*x)+.83*cos(x*.23-z*.38)+rand()*.49>1.11
    const gap=1-.56*Math.exp(-(((x-z)*.109)**2))*(z<0&&x<0?1:0)
    const h=(4.5+rand()*8.6)*(gold?.73:1)*gap
    tree(x,z,h,gold)
  }
  // Clumps of willow and bracken break up the tree line and trap
  // pockets of deep shade around the feet of the firs.
  for(let i=0;i<620;i++){
    const z=rand()*96-48,x=rand()*96-48
    if(abs(x-river(z))<9.36||abs(z-road(x))<4.7||abs(x)<19.5&&abs(z)<13.5)continue
    for(let j=0;j<5;j++){
      const px=x+1.46*cos(2.4*j),pz=z+1.26*sin(2.4*j)
      tree(px,pz,.73+rand()**2*1.57,true,true)
    }
  }
  const stone=new Color()
  for(let i=0;i<920;i++){
    const z=rand()*112-56,coast=i<420
    const x=coast?river(z)+(rand()<.5?-1:1)*(4.25+4.19*rand()):rand()*110-55
    const r=coast?.08+.71*rand()**3:.19+2.54*rand()**4
    if(abs(x)<20.1+r*1.5&&abs(z)<14.1+r*1.5||abs(z-road(x))<3.6+r)continue
    const height=r*(.48+rand()*.75),base=bed(x,z)
    const slant=rand()-.5
    const turn=rand()*6.28
    let last:V[]=[]
    for(let row=0;row<3;row++){
      const points:V[]=[]
      for(let j=0;j<7;j++){
        const a=turn+j*2*Math.PI/7,scale=[1,.84,.57][row]*(.72+.34*rand())
        const dx=r*(cos(a)*scale+.09*row)
        const y=base+height*[-1,.44,.77][row]+dx*.48*slant+height*rand()*.19
        points.push(new V(x+dx,y,z+r*sin(a)*scale))
      }
      if(row)for(let j=0;j<7;j++){
        const k=(j+1)%7
        stone.setHex([0x807975,0x5f5b56,0x817e77,0x636362][floor(4*rand())])
        rocks.quad(last[j],last[k],points[k],points[j],stone)
        if(row===2)rocks.tri(points[j],points[k],new V(x,base+.87*height,z),stone)
      }
      last=points
    }
    shadow(x+.67*height,z+.76*height,r*1.1,.81)
  }
  if(fullResolution(true))weatherFirs(forest,rocks)
  for(const {root,height} of ferns)shadow(root.x,root.z,height*.89,.81)
  const map=new DataTexture(mask,N,N,RedFormat)
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  return {map,forest,rocks:rocks.geometry(false)}
}
