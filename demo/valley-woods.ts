import {
  BufferAttribute,BufferGeometry,Color,DataTexture,LinearFilter,LinearMipmapLinearFilter,
  RedFormat,Vector3 as V,
} from 'three/webgpu'
import {Batch} from './assets-geometry'
const {min,max,hypot,sin,cos,abs,floor}=Math
function rng(seed:number){
  return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}

// Four spruce silhouettes and four golden crowns. Grow the needle fans
// and leaf clusters once, then mip-filter them to preserve wispy outlines.
export function foliageAtlas(){
  const rand=rng(1791)
  const n=256,h=512
  const pixels=new Uint8Array(n*h*8*4)
  for(let species=0;species<8;species++){
    const fir=species<4
    const base=new Color([0x426837,0x426a55,0x577142,0x344e39,0xf8aa24,0xe6771f,0xf9c531,0xd95717][species])
    const bark=new Color(fir?0x443228:0x906948)
    const stamp=(x:number,y:number,r:number,paint:Color,a:number)=>{
      const x0=max(2,floor(x-r)),x1=min(n-3,floor(x+r))
      const y0=max(3,floor(y-r)),y1=min(h-4,floor(y+r))
      for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
        if((i-x)**2+(j-y)**2>r*r)continue
        const k=(i+species*n+j*8*n)*4
        pixels[k]=min(255,255*a*paint.r)
        pixels[k+1]=min(255,255*a*paint.g)
        pixels[k+2]=min(255,255*a*paint.b)
        pixels[k+3]=255
      }
    }
    const line=(x:number,y:number,u:number,v:number,r:number,paint:Color,a:number)=>{
      const count=max(1,Math.ceil(hypot(u-x,v-y)))
      for(let i=0;i<=count;i++)stamp(x+(u-x)*i/count,y+(v-y)*i/count,r,paint,a)
    }
    const lean=(rand()-.5)*.29
    const stem=(y:number)=>n*.5+lean*y*.32+1.9*sin(.021*y)
    for(let y=2;y<(fir?499:433);y++)
      stamp(stem(y),y,.94+5.2*(1-y/h),bark,.39+.66*rand())
    if(fir){
      const start=48+rand()*110
      for(let j=0;j<104;j++){
        const t=j/104,y=start+(500-start)*t
        const direction=j%2===0?1:-1
        const reach=direction*(.48+.57*rand())*(7+111*(1-t)**.77)
        const sag=.13+.53*rand()
        const light=(.23+.42*t+.73*rand())*(j%2===0?.87:1.09)
        for(let k=0;k<=abs(reach);k++){
          const d=k/abs(reach),x=stem(y)+direction*k
          const top=y+abs(reach)*d*(d*.31-sag)
          stamp(x,top,1.3,base,light)
          const drop=(1-d*.78)*(7+abs(reach)*(.16+rand()*.23))
          const dx=direction*(2+drop*.38)
          line(x,top,x+dx,top-drop,.87,base,light*(.29+.49*rand()))
          if(rand()>.26)line(x,top,x+dx*.76,top+drop*rand()*.49,1.16,base,light*(.88+.79*rand()))
        }
      }
    }else{
      for(let j=0;j<53;j++){
        const f=j/53,y=115+303*f
        const span=(rand()-.5)*(172-104*f)
        const x=stem(y)+span,top=y+29+rand()*45
        line(stem(y),y,x,top,1.5,bark,.64)
        const width=14+rand()*19
        for(let l=0;l<109;l++){
          const a=l*2.4,r=width*Math.sqrt(rand())
          const u=x+cos(a)*r,v=top+sin(a)*r
          const light=.23+.26*f+.21*sin(a)+.63*rand()
          stamp(u,v,.84+2.78*rand(),base,light)
          stamp(u+3,v+4,.71+1.91*rand(),base,light*1.6)
        }
      }
    }
  }
  const map=new DataTexture(pixels,n*8,h)
  map.generateMipmaps=true
  map.minFilter=LinearMipmapLinearFilter
  map.magFilter=LinearFilter
  map.needsUpdate=true
  return map
}

export function timberline(bed:(x:number,z:number)=>number,river:(z:number)=>number,road:(x:number)=>number){
  const rand=rng(488)
  const N=512,mask=new Uint8Array(N*N).fill(255)
  const points:number[]=[],uv:number[]=[],tints:number[]=[],ids:number[]=[]
  const rocks=new Batch(32000)
  function shadow(x:number,z:number,r:number,dark:number){
    const X=N*(.5+x/128),Z=N*(.5+z/128),R=r*N/128+.5
    for(let j=max(0,floor(Z-R));j<=min(N-1,Z+R);j++)for(let i=max(0,floor(X-R));i<=min(N-1,X+R);i++){
      const d=((i-X)**2+(j-Z)**2)/(R*R)
      if(d<1)mask[j*N+i]=min(mask[j*N+i],255*(1-dark*min(1,(1-d)*2.6)))
    }
  }
  function tree(x:number,z:number,h:number,gold:boolean,scrub=false){
    const type=gold?4:0,base=bed(x,z)-(scrub?.37:.27)
    const radius=h*(scrub?.61:gold?.34:.177+.111*rand())
    if(abs(x)<20.05+radius&&abs(z)<14.05+radius)return
    const turns=hypot(x,z)<55?3:2
    const angle=rand()*Math.PI
    const shade=(.59+.78*rand())*(scrub?.76:gold?.98:1.07)
    const red=scrub?-rand():Number(gold)
    for(let k=0;k<turns;k++){
      const a=angle+Math.PI*k/turns
      const offset=type+floor(4*rand())
      const dx=radius*cos(a),dz=radius*sin(a)
      const i=points.length/3
      for(const side of [-1,1])for(const rise of [0,1]){
        points.push(x+side*dx,base+rise*h,z+side*dz)
        uv.push((offset+.5+.497*side)/8,.002+.996*rise)
        const rim=.92-.37*side*(.52*cos(a)+.65*sin(a))
        tints.push(shade*rim*(rise?1.28:.24),red,rise)
      }
      ids.push(i,i+1,i+2,i+1,i+3,i+2)
    }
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
  const forest=new BufferGeometry()
  forest.setAttribute('position',new BufferAttribute(new Float32Array(points),3))
  forest.setAttribute('uv',new BufferAttribute(new Float32Array(uv),2))
  forest.setAttribute('tone',new BufferAttribute(new Float32Array(tints),3))
  forest.setIndex(ids)
  const map=new DataTexture(mask,N,N,RedFormat)
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  return {map,forest,rocks:rocks.geometry(false)}
}
