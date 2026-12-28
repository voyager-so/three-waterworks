import { Color, DoubleSide, Mesh, MeshBasicNodeMaterial, Vector3 as V, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import { Batch, type Tint } from './assets-geometry'

const {cos,sin,abs,PI}=Math
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const move=(p:V,x:number,y:number,z:number)=>v(p.x+x,p.y+y,p.z+z)
const limestone=0xe1c49d,marble=0xf2dfbd,ochre=0xae6647,basalt=0x41383a,bronze=0x82542b
const oculus={x:-2.8,z:-2,y:7,rx:4.1,rz:5.3}
const {x:ox,z:oz,y:roof,rx,rz}=oculus

/** Visibility of the sun through the single opening in the roof. */
export const cisternSunWGSL=`fn cisternSun(p:vec3f)->f32{
  let sun=vec3f(-.42,.86,-.29);
  let atRoof=p.xz+sun.xz*((${roof}.-p.y)/sun.y);
  let r=length((atRoof-vec2f(${ox},${oz}))/vec2f(${rx},${rz}));
  let width=.001+.0018*max(0.,${roof}.-p.y);
  return 1.-smoothstep(1.-width,1.+width,r);
}`

// Surface colours are linear before the camera's tonemapper. The covered
// ambulatory catches warm bounce on plaster and blue light from the pool.
const stone=wgsl(`
${cisternSunWGSL}
fn cisternGrain(uv:vec2f)->f32{
  let i=floor(uv);
  let f=fract(uv);
  let u=f*f*(3.-2.*f);
  let a=fract(dot(i,vec2f(.1031,.1137))+vec4f(0.,.1031,.1137,.2168));
  let h=fract((a+31.3)*a*47.13);
  return mix(mix(h.x,h.y,u.x),mix(h.z,h.w,u.x),u.y);
}
fn cisternFacing(p:vec3f,eye:vec3f)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  return a*inverseSqrt(max(dot(a,a),1e-22))*sign(dot(a,eye-p));
}
fn bathLight(p:vec3f,n:vec3f,sun:f32,flux:f32)->vec3f{
  let fromRoof=vec3f(-2.8,7.,-2.)-p;
  let fromPool=vec3f(.6,0.,.4)-p;
  let near=1.-smoothstep(.01,5.,max(abs(p.x)-6.,abs(p.z)-9.));
  let top=saturate(.53+.47*dot(n,normalize(fromRoof)));
  let sky=vec3f(.25,.37,.49)*top*top*(.18+.82*near);
  let bounce=saturate(.28+.72*dot(n,normalize(fromPool)));
  let reflected=vec3f(.024,.29,.32)*bounce*near;
  let warm=vec3f(.32,.17,.095)*(.48+.52*near)*(.71+.25*n.z+.21*n.x+.27*n.y);
  let direct=vec3f(2.97,2.49,1.9)*sun*saturate(dot(n,normalize(vec3f(-.42,.86,-.29))));
  return sky+warm+reflected+direct*flux;
}
`)

const aged=wgslFn(`fn bathStone(p:vec3f,c:vec3f,eye:vec3f,t:f32)->vec3f{
  let n=cisternFacing(p,eye);
  let q=p.xy+p.z*vec2f(.72,.18);
  let m=p.xz+p.y*vec2f(-.6,.41);
  let size=length(fwidth(p));
  let cloud=cisternGrain(q*.76);
  let stain=cisternGrain(m*2.64+cloud);
  let pore=cisternGrain(m*16.3+stain);
  let vein=cisternGrain(vec2f(q.x*1.5,q.y*6.+p.z*1.3)+stain*2.3+.55*pore);
  let grit=(cisternGrain(q*61.2+pore)-.5)*(1.-smoothstep(.011,.059,size));
  let fleck=smoothstep(.71,.84,pore+.17*grit)*(1.-smoothstep(.044,.121,size));
  let erosion=.25+.49*cloud+.29*stain+.38*pore+.22*vein+.41*grit;
  let moss=smoothstep(.6,.79,.51*stain+.27*cloud+.22*pore+.14*grit);
  let patina=mix(c*erosion*(.93-.36*fleck),vec3f(.066,.082,.018),.61*moss);
  let sun=cisternSun(p);
  let base=smoothstep(.21,.61,p.y);
  let recess=min(1.,min(10.-abs(p.x),13.-abs(p.z))+.26);
  let wet=1.-smoothstep(.13,.47,p.y+.09*stain);
  let light=bathLight(p,n,sun,1.);
  let view=normalize(eye-p);
  let facing=saturate(1.-abs(dot(view,n)));
  let gleam=pow(saturate(dot(n,normalize(normalize(vec3f(-.42,.86,-.29))+view))),68.);
  let gold=smoothstep(.57,.75,c.r)*(1.-smoothstep(.12,.44,c.b));
  let spec=gleam*sun*(.28+.91*wet)+facing*facing*(.027+.08*wet);
  let arc=sin(3.17*p.z+2.4*t+3.*cloud)+cos(2.3*p.x+1.7*t+4.*stain);
  let shimmer=pow(saturate(1.-abs(arc)*1.4),4.)*(1.-smoothstep(.1,2.2,p.y));
  let tint=vec3f(.034,.21,.20)*shimmer;
  let ao=mix(.61,1.,saturate(recess))*(.68+.32*base);
  let streak=cisternGrain(vec2f(10.*p.x+8.*p.z,p.y*.68));
  let age=1.-.36*smoothstep(.53,.96,streak+.29*stain)*(1.-base*.57);
  var result=patina*ao*(light+tint)*(1.-.24*wet)*age+spec*(.44+gold);
  // Soft bands of light through the grilles behind the arcade.
  let key=vec3f(-.57,.37,-.74);
  let shafts=vec2f(p.x-.77*p.z,p.y+.5*p.z);
  let ray=fract((shafts.x+2.3)/4.6)-.5;
  let gateLight=1.-smoothstep(.12,.32,abs(ray));
  let warmth=gateLight*smoothstep(.67,4.7,p.z+9.66)*(1.-smoothstep(-3.,.1,shafts.y));
  let grid=.27+.73*smoothstep(.04,.29,abs(fract(shafts.x*3.6)-.5));
  result+=patina*vec3f(2.16,1.04,.43)*warmth*grid*saturate(dot(n,key));
  // Leaf cards are two-sided and transmit some of the oculus light.
  if(c.g>c.r*1.07&&c.b<c.g*.58){
    let canopy=.34+.69*smoothstep(.21,.86,.36*cloud+.64*stain);
    result=c*(light+vec3f(.41,.42,.13))*canopy;
  }
  if(c.r>1.5){result=c*(.25+.27*cloud+.28*stain);}
  let shaft=abs(p.x)-6.9;
  let end=abs(p.z)-9.66;
  let sideDist=length(vec2f(shaft,p.z-round(p.z/4.83)*4.83));
  let endDist=length(vec2f(end,p.x-2.3-round((p.x-2.3)/4.6)*4.6));
  let columnShadow=smoothstep(.57,1.49,min(sideDist,endDist));
  result*=mix(.42+.58*columnShadow,1.,smoothstep(.22,1.1,p.y));
  let horizontal=smoothstep(.77,.98,n.y);
  let z=select(p.x/4.6,p.z/4.83,shaft>end);
  let side=fract(z+.5)-.5;
  let gate=smoothstep(.21,.29,abs(side))*(1.-smoothstep(.27,.51,abs(side)));
  let rays=pow(saturate(1.-3.*abs(fract(z*15.+p.x*.072)-.5)),.7);
  result+=c*vec3f(1.26,.71,.29)*gate*horizontal*rays;
  let fog=.116*smoothstep(3.,18.,length(p-eye));
  result*=vec3f(1.044,1.,.934);
  let frieze=1.-smoothstep(.085,.11,abs(p.y-6.28));
  let hz=select(p.x,p.z,abs(n.x)>.6);
  let keyline=1.-smoothstep(.022,.035,abs(.048*sin(10.8*hz)+p.y-6.28));
  result+=vec3f(.36,.19,.05)*frieze*keyline*(1.-smoothstep(1.5,2.9,max(shaft,end)));
  result=mix(result,vec3f(.214,.243,.232),fog);
  return result;
}`,[stone])

// Tesserae are sampled in metres and follow the same pattern on the bottom
// and submerged side walls. Assemble a central eight-petal opus sectile,
// braided ribbon borders, and smaller quatrefoils on the outer carpet.
const inlay=wgsl(`
fn bathRing(q:f32,r:f32,w:f32,aa:f32)->f32{
  return 1.-smoothstep(w-aa,w+aa,abs(q-r));
}
fn bathMosaic(p:vec2f,aa:f32)->vec3f{
  let ivory=vec3f(.79,.64,.42);
  let azure=vec3f(.021,.19,.23);
  let ink=vec3f(.015,.047,.07);
  let clay=vec3f(.49,.113,.043);
  let honey=vec3f(.94,.49,.083);
  let border=min(6.-abs(p.x),9.-abs(p.y));
  let edge=select(p.x,p.y,6.-abs(p.x)<9.-abs(p.y));
  let tile=fract(p*.666667+.5)-.5;
  let d=abs(tile.x)+abs(tile.y);
  var c=mix(ivory,azure,bathRing(d,.5,.037,aa));
  c=mix(c,ink,bathRing(d,.348,.018,aa));
  c=mix(c,clay,1.-smoothstep(.10-aa,.10+aa,d));
  let r=length(p);
  let a=atan2(p.y,p.x+.0001);
  if(r<3.38){
    c=ink;
    c=mix(c,ivory,bathRing(r,2.77,.308,aa));
    c=mix(c,azure,bathRing(r,1.65,.81,aa));
    let leaf=1.37+.86*cos(8.*a);
    c=mix(c,ivory,1.-smoothstep(leaf-aa,leaf+aa,r));
    c=mix(c,honey,bathRing(r,leaf,.062,aa));
    c=mix(c,clay,bathRing(r,1.1+.67*cos(8.*a),.108,aa));
    c=mix(c,ink,bathRing(r,2.795+.135*sin(24.*a),.053,aa));
    c=mix(c,clay,bathRing(r,2.795-.135*sin(24.*a),.049,aa));
    c=mix(c,honey,bathRing(r,3.2,.04,aa)+bathRing(r,.6,.038,aa));
    c=mix(c,clay,1.-smoothstep(.41-aa,.41+aa,r));
    c=mix(c,honey,1.-smoothstep(.24-aa,.24+aa,r));
  }
  if(border<.94){
    c=ink;
    c=mix(c,azure,bathRing(border,.49,.28,aa));
    c=mix(c,honey,bathRing(border,.127,.041,aa)+bathRing(border,.85,.029,aa));
    c=mix(c,ivory,bathRing(border,.49+.161*cos(6.28318*edge),.072,aa));
    c=mix(c,clay,bathRing(border,.49-.161*cos(6.28318*edge),.053,aa));
  }
  return c;
}
`)
const tiles=wgslFn(`fn bathTiles(p:vec3f,n:vec3f,flux:f32)->vec3f{
  let wall=abs(n.y)<.5;
  let at=select(p.z,p.x,abs(n.z)>.5);
  let q=select(p.xz,vec2f(at*.83,8.11-p.y*.45),wall);
  let uv=select(p.xz,vec2f(at,p.y),wall);
  let grain=cisternGrain(uv*3.6);
  let m=uv*14.+.077*grain;
  let cell=floor(m);
  let id=fract(43.1*fract(dot(cell,vec2f(.1312,.1121)))+.1);
  let aa=max(.002,length(fwidth(uv))*.39);
  let joint=max(abs(fract(m.x)-.5),abs(fract(m.y)-.5));
  let line=mix(1.-smoothstep(.42-aa*7.,.493+aa*7.,joint),.86,smoothstep(.02,.07,aa));
  let dye=bathMosaic(q+.018*(id-.5),min(.067,aa));
  let silt=cisternGrain(uv*1.81+.49*grain);
  let fine=cisternGrain(uv*23.7);
  let crack=smoothstep(.59,.79,.32*grain+.44*silt+.24*fine);
  let worn=mix(dye,vec3f(.29,.218,.117),crack*.89);
  let surface=mix(vec3f(.058,.048,.031),worn,line)*(.49+.33*grain+.42*id+.22*fine);
  let ao=.58+.42*smoothstep(-.04,.83,min(6.-abs(p.x),9.-abs(p.z))+select(0.,p.y+1.8,wall));
  // The submerged irradiance projector already applies the aperture,
  // cosine and refraction. Air-side tiles use the unbent beam.
  let air=bathLight(p,n,cisternSun(p),1.);
  let direct=vec3f(2.97,2.49,1.9)*.86*flux;
  let below=bathLight(p,n,0.,1.)*.59+direct;
  let light=select(air,below,p.y<=0.);
  return surface*light*ao;
}`,[stone,inlay])

const sunVisibility=wgslFn(`fn bathSunVisibility(p:vec3f)->f32{
  return cisternSun(p);
}`,[stone])
const facing=wgslFn(`fn bathFacing(p:vec3f,eye:vec3f)->vec3f{
  return cisternFacing(p,eye);
}`,[stone])

export function cisternSun(p:Node<'vec3'>):Node<'float'>{
  return sunVisibility({p}) as Node<'float'>
}

/** Use the inward-facing pool normal at the refracted hit. */
export function shadeMosaic(p:Node<'vec3'>,normal:Node<'vec3'>,flux:Node<'float'>):Node<'vec3'>{
  return tiles({p,n:normal,flux}) as Node<'vec3'>
}

function architecture(){
  const b=new Batch(196000),pool=new Batch()
  let seed=53913
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const color=(c:Tint,f:number)=>new Color(c).multiplyScalar(f)
  function box(x:number,y:number,z:number,w:number,h:number,d:number,c:Tint){
    const p=(i:number,j:number,k:number)=>v(x+i*w*.5,y+j*h*.5,z+k*d*.5)
    for(const s of [-1,1]){
      b.quad(p(s,-1,-1),p(s,1,-1),p(s,1,1),p(s,-1,1),c)
      b.quad(p(-1,s,-1),p(1,s,-1),p(1,s,1),p(-1,s,1),c)
      b.quad(p(-1,-1,s),p(1,-1,s),p(1,1,s),p(-1,1,s),c)
    }
  }
  function lathe(x:number,z:number,profile:[number,number][],c:Tint,n=32){
    const point=(j:number,i:number)=>{
      const [y,r]=profile[j]
      return v(x+r*cos(i*2*PI/n),y,z+r*sin(i*2*PI/n))
    }
    for(let j=1;j<profile.length;j++){
      const shade=color(c,profile[j][1]>profile[j-1][1]?.71:.99)
      for(let i=0;i<n;i++)b.quad(point(j-1,i),point(j-1,i+1),point(j,i+1),point(j,i),shade)
    }
  }
  function column(x:number,z:number){
    box(x,.369,z,1.22,.238,1.22,basalt)
    box(x,.51,z,1.15,.12,1.15,limestone)
    lathe(x,z,[[.56,.555],[.61,.555],[.65,.477],[.67,.458],[.698,.467],[.74,.429],[.77,.415]],marble)
    // Alternating concave grooves and rounded ribs, with gentle entasis.
    const n=24
    const shaft=(a:number,y:number,r:number)=>v(x+cos(a*2*PI/n)*r,y,z+sin(a*2*PI/n)*r)
    for(let i=0;i<n;i++){
      for(const [a,d,g] of [[0,.19,1],[.19,.52,.72],[.52,.82,.81],[.82,1,1]]){
        const from=(y:number,r:number)=>shaft(i+a,y,r-(a===.52?.025:0))
        const to=(y:number,r:number)=>shaft(i+d,y,r-(d===.52?.025:0))
        const tint=color(0xdac1a1,g*(.79+.23*rand()))
        b.quad(from(.76,.425),to(.76,.425),to(1.43,.418),from(1.43,.418),tint)
        b.quad(from(1.43,.418),to(1.43,.418),to(3.18,.358),from(3.18,.358),tint)
      }
    }
    lathe(x,z,[[3.16,.37],[3.19,.389],[3.22,.398],[3.25,.38],[3.3,.414],[3.39,.511],[3.43,.54]],marble)
    box(x,3.46,z,1.08,.096,1.08,limestone)
    box(x,3.56,z,1.16,.118,1.16,marble)
    for(let i=0;i<20;i++){
      const a=i*2*PI/20
      b.tri(shaft(i*n/20,3.24,.404),v(x+.527*cos(a-.113),3.42,z+.527*sin(a-.113)),
        v(x+.527*cos(a+.113),3.42,z+.527*sin(a+.113)),color(marble,.87+.1*rand()))
    }
  }
  function urn(x:number,z:number,h:number){
    const profile:[number,number][]=[[0,.2],[.08,.22],[.14,.17],[.25,.23],[.48,.344],[.63,.342],[.77,.27],[.88,.136],[.945,.148],[.95,.2],[1,.21],[1,.142],[.79,.098]]
    lathe(x,z,profile.map(([y,r])=>[.25+h*y,h*r]),color(0xbd5d37,.66+rand()*.39),18)
    lathe(x,z,[[.25+.63*h,.347*h],[.25+.66*h,.334*h]],basalt,18)
    b.rod(v(x,.25+h*.77,z),v(x,.25+h*.8,z),h*.14,0x231916)
    for(const s of [-1,1]){
      let prev=v(x+s*h*.14,.25+h*.89,z)
      for(let i=1;i<=9;i++){
        const a=i*PI/9,p=v(x+s*h*(.15+.141*i/9+.19*sin(a)),.25+h*(.89-.26*i/9),z)
        b.rod(prev,p,.022*h,0x914631)
        prev=p
      }
    }
  }
  function vine(anchor:V,length:number,lush:number){
    const leaves=[0x55722d,0x99a148,0x7b9a37,0x344c22,0x385524,0x637326]
    let p=anchor
    const n=8+Math.ceil(length*12)
    const angle=rand()*PI*2
    const spread=.3*rand()+.22
    const c=cos(angle),s=sin(angle)
    for(let i=0;i<n;i++){
      const t=(i+1)/n
      const reach=spread*(sin(t*2.7)+.24*sin(t*18.))
      const q=move(anchor,c*reach,-length*t,s*reach+.118*sin(7*t+angle))
      b.rod(p,q,.009,0x423825,.007,4)
      for(let k=0;k<lush;k++){
        const a=2.4*i+angle+1.92*k
        const size=(1-.49*t)*(.094+.22*rand())
        const tint=color(leaves[Math.floor(rand()*leaves.length)],.7+.61*rand())
        const mid=move(q,.43*size*cos(a),.11*size,.43*size*sin(a))
        const tip=move(q,.82*size*cos(a),-(.11+.53*rand())*size,.82*size*sin(a))
        for(const side of [-1,1]){
          const l=.28*side*size
          const edge=move(mid,l*sin(a),-.14*size,-l*cos(a))
          b.tri(q,edge,mid,tint)
          b.tri(mid,edge,tip,color(tint,side<0?.8:1.18))
        }
      }
      p=q
    }
  }
  function fern(root:V,size:number){
    for(let i=0;i<15;i++){
      const a=2.39*i,d=.47+.52*rand(),h=.47+.49*rand()
      const point=(t:number)=>move(root,d*size*t*cos(a),size*(.72*sin(2.2*t)+.18*t)*h,d*size*t*sin(a))
      for(let k=0;k<8;k++){
        const t=k/8,p=point(t),next=point(t+.125)
        const hue=color(i%2?0x7f9d39:0x47651e,.48+t*.69)
        for(const s of [-1,1]){
          const l=s*size*(.028+.058*sin(t*PI))
          const edge=move(point(t+.061),sin(a)*l,-abs(l)*.79,-cos(a)*l)
          b.tri(p,edge,next,hue)
        }
      }
    }
  }
  pool.quad(v(-6,-1.8,-9),v(6,-1.8,-9),v(6,-1.8,9),v(-6,-1.8,9),marble)
  const glow=color(0xffdda4,3.24)
  for(const s of [-1,1]){
    box(0,3.43,s*13.1,20.32,7.2,.15,0x72513f)
    box(s*10.1,3.43,0,.15,7.2,26.32,0x735142)
    box(0,.07,s*11.2,20.27,.26,3.8,0x7f5b3d)
    box(s*8.1,.07,0,3.8,.26,26,0x7f5b3d)
  }
  for(const side of [true,false])for(const sign of [-1,1]){
    const width=side?9:6,limit=side?6:9
    const at=(a:number,y:number,r:number)=>side?v(sign*r,y,a):v(a,y,sign*r)
    const block=(a:number,y:number,r:number,w:number,h:number,d:number,c:Tint)=>{
      const p=at(a,y,r)
      box(p.x,p.y,p.z,side?d:w,h,side?w:d,c)
    }
    pool.quad(at(-width,-1.8,limit),at(width,-1.8,limit),at(width,.15,limit),at(-width,.15,limit),limestone)
    // Flush coping stones, staggered pavement joints and a worn gold fillet.
    const edge=side?9.54:6
    block(0,.185,limit+2,edge*2,.096,4,basalt)
    for(let j=0;j<2*edge;j++){
      const w=edge*2/Math.ceil(edge*2)
      block(-edge+w*(j+.5),.185,limit+.27,w-.011,.13,.54,color(marble,.76+rand()*.26))
    }
    block(0,.107,limit-.002,2*width,.044,.036,bronze)
    const rows=side?24:19
    for(let j=0;j<rows;j++){
      for(let k=0;k<4;k++){
        if(!side&&Math.abs(j-9)>6)continue
        const w=side?26/rows:19.08/rows
        block((j-(rows-1)/2)*w,.238,limit+.54+.86*(k+.5),w-.012,.024,.851,color(0xbda589,.66+.26*rand()))
      }
    }
    const line=side?6.9:9.66
    const spacing=side?4.83:4.6
    const count=side?4:3
    for(let j=0;j<=count;j++){
      if(!side&&(j===0||j===count))continue
      const p=at((j-count*.5)*spacing,0,line)
      column(p.x,p.z)
    }
    for(let j=0;j<count;j++){
      const a=(j-(count-1)*.5)*spacing
      const radius=spacing*.5-.399
      const height=3.619
      // Individual voussoirs, deep reveals and shadow joints.
      const arc=(t:number,r:number,s:number)=>at(a+cos(t)*r,height+sin(t)*r,line+s)
      const n=21
      for(let k=0;k<n;k++){
        const t=k*PI/n,u=(k+1)*PI/n
        const c=color(k===10?marble:limestone,.74+.29*rand())
        const tip=radius+.36+(k===10?.11:0)
        for(const d of [-1,1]){
          const e=d*(k===10?.49:.413+.014*rand())
          b.quad(arc(t,radius,e),arc(u,radius,e),arc(u,tip,e),arc(t,tip,e),c)
          b.quad(arc(t,radius+.009,e*1.012),arc(t+.004,radius+.009,e*1.012),
            arc(t+.004,tip,e*1.012),arc(t,tip,e*1.012),color(basalt,.63))
          const s=.393*d
          b.quad(arc(t,radius+.332,s),arc(u,radius+.332,s),
            at(a+cos(u)*(radius+.332),7,line+s),at(a+cos(t)*(radius+.332),7,line+s),color(ochre,.78))
          b.quad(arc(t,radius+.29,e*1.015),arc(u,radius+.29,e*1.015),arc(u,radius+.316,e*1.015),arc(t,radius+.316,e*1.015),bronze)
        }
        b.quad(arc(t,radius,-.43),arc(u,radius,-.43),arc(u,radius,.43),arc(t,radius,.43),color(c,.71))
      }
      for(const d of [-1,1]){
        block(a+d*(spacing*.5-.045),5.31,line,.091,3.38,.79,color(ochre,.7))
      }
      // Deep outer gallery, mineral plaster panels and high bronze grilles.
      const outer=limit+4
      block(a,3.6,outer,spacing,.68+6,.15,0x8f694f)
      block(a,1.07,outer-.095,spacing-.015,1.57,.08,0x2d5558)
      block(a,1.9,outer-.125,spacing,.145,.14,bronze)
      block(a,2.03,outer-.128,spacing,.071,.135,marble)
      block(a,3.26,outer-.117,spacing-.16,2.29,.09,0x9e553a)
      block(a,3.24,outer-.18,1.82,2.14,.08,basalt)
      const glass=(j+(sign===1?0:1))%3===1?color(basalt,.42):glow
      block(a,3.24,outer-.233,1.57,1.98,.08,glass)
      // Bronze fanlight and stepped archivolt.
      for(let i=0;i<18;i++){
        const pt=(index:number,r:number,d:number)=>{
          const angle=PI*index/18
          return at(a+r*cos(angle),4.22+r*sin(angle),outer-d)
        }
        b.tri(pt(0,0,.28),pt(i,.8,.28),pt(i+1,.8,.28),glass)
        b.quad(pt(i,.799,.29),pt(i+1,.799,.29),pt(i+1,.986,.29),pt(i,.986,.29),color(limestone,i%2?.72:.59))
        b.rod(pt(i,.34,.315),pt(i+1,.34,.315),.022,bronze,.022,5)
        if(i%2===0)b.rod(pt(i,0,.31),pt(i,.8,.31),.024,bronze,.024,5)
      }
      block(a,4.21,outer-.33,1.99,.076,.19,marble)
      block(a,2.19,outer-.34,2.06,.097,.24,marble)
      for(const s of [-1,1]){
        block(a+s*1.05,2.43,outer-.25,.145,4.29,.18,limestone)
        block(a+s*1.46,1.15,outer-.15,.52,1.15,.06,0x95432c)
        block(a+s*1.46,1.15,outer-.19,.42,.97,.033,0x23393a)
        block(a+s*1.46,3.17,outer-.19,.42,1.88,.033,0x753927)
      }
      for(let f=-3;f<=3;f++)block(a+f*.214,3.24,outer-.295,.052,2.06,.067,bronze)
      for(let f=-3;f<=3;f++)block(a,3.24+f*.221,outer-.285,1.66,.049,.055,bronze)
      const p=at(a,5.97,outer-.09)
      b.rod(p,at(a,5.97,outer-.18),.59,limestone,.43,24)
      const jamb=at(a+spacing*.34,.25,line+.19)
      for(let u=0;u<4;u++)fern(move(jamb,rand()-.5,0,rand()-.5),.24+.73*rand())
      if(rand()<.72){
        const root=at(a-spacing*.38,6.41,line-.5)
        for(let i=0;i<9;i++)vine(move(root,rand()*.65-.35,0,rand()*.69-.35),.37+rand()**2*4.43,2)
        for(let i=0;i<5;i++)fern(move(root,rand()-.5,0,rand()-.5),.41+rand()*.48)
      }
      if(rand()<.63){
        const root=at(a-spacing*.37,.25,line-.03)
        urn(root.x,root.z,.56+rand()*.51)
      }
    }
    for(const [y,h,w,c] of [[6.15,.09,.93,marble],[6.28,.19,.98,0x455450],[6.43,.11,1.08,limestone],[6.51,.08,1.17,bronze],[6.81,.46,1.22,0xae805e]]){
      block(0,y,line,count*spacing,h,w,c)
    }
  }
  // A single elliptical skylight. The masonry extends well beyond the
  // footprint. No blended sun cards overlap the physical rim.
  const rim=(a:number,s:number,h:number)=>v(ox+(rx+s)*cos(a),h,oz+(rz+s)*sin(a))
  for(let j=0;j<100;j++){
    const a=j*2*PI/100,d=(j+1)*2*PI/100
    for(const [inner,outer,h,c] of [[0,.22,6.96,marble],[.219,.3,6.974,bronze],[.29,.55,6.98,limestone],[.54,24,7,0x995e43]]){
      b.quad(rim(a,inner,h),rim(d,inner,h),rim(d,outer,h),rim(a,outer,h),color(c,.78+rand()*.21))
    }
    b.quad(rim(a,0,6.96),rim(d,0,6.96),rim(d,0,7.105),rim(a,0,7.105),marble)
  }
  for(const a of [.33,1.93,3.15,3.38,4.8]){
    for(let i=0;i<10;i++)vine(rim(a+rand()*.23,-.06,7.1),.17+rand()**2*1.29,3)
  }
  return {masonry:b.geometry(false),basin:pool.geometry(false)}
}

export function createCistern(scene:Scene,caustics:(p:Node<'vec3'>)=>Node<'float'>){
  const {masonry,basin}=architecture()
  const time=uniform(0)
  const weathered=new MeshBasicNodeMaterial({side:DoubleSide})
  weathered.colorNode=aged({p:positionWorld,eye:cameraPosition,c:attribute('color','vec3'),t:time}) as Node<'vec3'>
  const inlaid=new MeshBasicNodeMaterial({side:DoubleSide})
  const normal=facing({p:positionWorld,eye:cameraPosition}) as Node<'vec3'>
  inlaid.colorNode=shadeMosaic(positionWorld,normal,caustics(positionWorld))
  const columns=new Mesh(masonry,weathered)
  columns.name='Cistern gallery'
  const lining=new Mesh(basin,inlaid)
  lining.name='Bath mosaic'
  scene.add(columns,lining)
  return {
    update(t:number){time.value=t},
    cameraFloor(x:number,z:number){return Math.max(.24,Math.min(.73,Math.max(abs(x)-5.4,abs(z)-8.4)+.25))},
    dispose(){
      for(const m of [columns,lining]){
        m.removeFromParent()
        m.geometry.dispose()
        m.material.dispose()
      }
    },
  }
}
