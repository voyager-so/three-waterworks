import {
  BackSide,BufferAttribute,BufferGeometry,DoubleSide,Mesh,MeshBasicNodeMaterial,
  type Node,type Scene,SphereGeometry,type StorageBufferAttribute,Vector3,Vector4,
} from 'three/webgpu'
import {
  attribute,cameraPosition,float,normalWorld,positionGeometry,positionWorld,storage,
  texture,uint,uniform,uv,varying,vec3,vec4,wgsl,wgslFn,
} from 'three/tsl'
import {riverLevelWGSL} from '../src/river-surface'
import {fordBed,fordGrade,fordGrid,ramp} from './ford-bed'
import {foliageAtlas,timberline} from './valley-woods'

export const valleySun=new Vector3(-.52,.56,-.65).normalize()
const {abs,sin,cos,max}=Math
const {width,height,dx}=fordGrid
const X=(width-1)*dx*.5,Z=(height-1)*dx*.5
const centre=(z:number)=>ramp((abs(z)-Z)/25)*(10.8*sin(.078*z)+3.5*sin(.115*z))
const road=(x:number)=>ramp((abs(x)-X)/25)*7.8*sin(.092*x)

export function valleyBed(x:number,z:number){
  const d=max(0,abs(x)-X,abs(z)-Z)
  if(!d)return fordBed(x,z)
  const influence=ramp(d/8),q=abs(x-centre(z)),offset=abs(z-road(x))
  const channel=ramp((q-3.4)/7.8)
  const verge=ramp((offset-2.68)/(5.9+.29*max(0,abs(x)-12)))
  const ribs=.49*sin(.13*x+.27*z)+.23*cos(.63*z-.11*x)+.15*sin(.71*x-.81*z)+.084*cos(1.37*x+.68*z)
  const rise=max(0,q-11)*(.27+.11*sin(.12*x+.14*z)+.044*cos(.28*z-.33*x))
  const grade=.95+.062*max(0,d-10)+.81*influence*sin(.06*x)
  const bank=grade+verge*(ribs+rise)+.026*sin(5*z+3*x)
  const base=-.61-fordGrade*z+.18*ribs
  const land=base+(bank-base)*channel+max(0,abs(z)-83)*.57
  return influence===1?land:fordBed(x,z)*(1-influence)+land*influence
}

// Densest along the actual boundary vertices. Do not include triangles
// from the ford itself. A single indexed ring prevents cracks at corners.
export function valleyApron(){
  const side=54,n=width+2*side,m=height+2*side
  const p:number[]=[],faces:number[]=[],indices=new Int32Array(n*m)
  const axis=(i:number,count:number)=>{
    const u=i-side,v=max(0,-u,u-count+1)
    return (u-(count-1)*.5)*dx+Math.sign(u)*.031*v*v
  }
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
    const x=axis(i,width),z=axis(j,height)
    const k=i+j*n
    if(abs(x)<X&&abs(z)<Z)continue
    indices[k]=p.length/3
    p.push(x,valleyBed(x,z),z)
    if(i===0||j===0||i>side&&i<side+width&&j>side&&j<side+height)continue
    const a=indices[k-n-1],b=indices[k-n],c=indices[k-1],d=indices[k]
    faces.push(a,c,b,c,d,b)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array(p),3))
  g.setIndex(faces)
  g.computeVertexNormals()
  return g
}

function skyline(){
  const p:number[]=[],faces:number[]=[]
  const count=748
  for(const rear of [0,1]){
    for(let j=0;j<=26;j++){
      const f=j/26
      for(let i=0;i<=count;i++){
        const a=i*2*Math.PI/count
        const q=a+.31*rear+.048*f+.024*sin(6*a+f)
        const ridge=abs(sin(7*q)+.31*cos(24*q)+.12*sin(53*q))+.083*cos(94*q)+.052*sin(168*q)
        const high=(rear?112:57)*(.49+.59*ridge)
        const r=72+96*rear+52*f+14*cos(9*q)+8*sin(24*q)+3.4*cos(47*q)+2*cos(83*q)
        const k=p.length/3
        p.push(r*cos(a),high*f-11*(1-f)+.97*sin(113*q+16*f),r*sin(a))
        if(i&&j)faces.push(k-count-2,k-count-1,k,k-count-2,k,k-1)
      }
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array(p),3))
  g.setIndex(faces)
  return g
}

const common=wgsl(`
fn gorgeGrain(q:vec2f)->f32{
  let f=fract(q);
  let u=f*f*(3.-2.*f);
  let h=fract(dot(floor(q),vec2f(.17917,.471997))+vec4f(0.,.17917,.471997,.651167));
  let n=fract(83.7*h*(h+19.87));
  return mix(mix(n.x,n.y,u.x),mix(n.z,n.w,u.x),u.y);
}
fn larchAir(p:vec3f,eye:vec3f,col:vec3f)->vec3f{
  let d=distance(p,eye);
  let s=saturate(dot(normalize(p-eye),normalize(vec3f(-.52,.56,-.65))));
  let horizon=mix(vec3f(.43,.56,.76),vec3f(1.28,.94,.57),pow(s,5.));
  let attenuation=max(0.,d-16.)*(.004+.0037*pow(s,6.));
  return mix(col,horizon,1.-exp(-attenuation));
}
fn larchSky(v:vec3f)->vec3f{
  let alignment=saturate(dot(v,normalize(vec3f(-.52,.56,-.65))));
  let zenith=mix(vec3f(.94,1.,1.05),vec3f(.087,.265,.584),smoothstep(.025,.78,v.y));
  let q=v.xz*vec2f(1.3,2.1)/max(v.y,.074);
  let cumulus=gorgeGrain(q)+.48*gorgeGrain(q*2.52)+.24*gorgeGrain(q*5.14)+.12*gorgeGrain(q*11.);
  let wisps=smoothstep(.91,1.37,cumulus)*smoothstep(.084,.42,v.y);
  let sun=vec3f(1.,.77,.42)*(1.4*pow(alignment,11.)+2.6*pow(alignment,161.)+21.*smoothstep(.99981,.99992,alignment));
  return mix(zenith,vec3f(1.46,1.34,1.18),wisps)+sun;
}
`)
const atmosphere=wgslFn(`fn mountainSky(v:vec3f)->vec3f{return larchSky(normalize(v));}`,[common])
export const valleySky=(direction:Node<'vec3'>)=>atmosphere(direction) as Node<'vec3'>
const massif=wgslFn(`fn peaks(p:vec3f,eye:vec3f,sun:vec3f)->vec3f{
  let view=normalize(eye-p);
  let face=normalize(cross(dpdx(p),dpdy(p)));
  let n=face*sign(dot(face,view));
  let uv=p.xz*.29+p.y*vec2f(.16,-.08);
  let folds=gorgeGrain(uv*.36)+.59*gorgeGrain(uv*1.4)+.28*gorgeGrain(uv*4.3);
  let ledges=gorgeGrain(uv*vec2f(1.3,4.)+folds*.74);
  let drift=p.y*.019+.57*max(0.,n.y)+.36*folds+.17*ledges;
  let snow=smoothstep(1.76,1.99,drift);
  let base=mix(vec3f(.15,.157,.19)*(.33+.64*folds),vec3f(1.31,1.36,1.46),snow);
  let irradiance=vec3f(.34,.44,.66)+vec3f(2.7,1.84,1.14)*max(0.,dot(n,sun));
  return larchAir(p,eye,base*irradiance*(.61+.56*ledges));
}`,[common])
const soil=wgslFn(`fn fordHills(p:vec3f,eye:vec3f,normal:vec3f,sun:vec3f,shade:f32)->vec3f{
  let q=p.xz+p.y*vec2f(-.3,.17);
  let folds=gorgeGrain(q*.48);
  let rock=gorgeGrain(q*2.34+.68*folds);
  let sand=gorgeGrain(q*15.4);
  let pebbles=(gorgeGrain(q*38.3)-.5)*(1.-smoothstep(.017,.074,length(fwidth(q))));
  let road=abs(p.z-7.8*sin(.092*p.x)*smoothstep(19.9375,44.9375,abs(p.x)));
  let path=(1.-smoothstep(2.88,3.41,road+.71*(rock-.5)))*smoothstep(10.,17.,abs(p.x));
  let shore=1.-smoothstep(.09,1.04,p.y+.019*p.z+.27*(rock-.5));
  let base=mix(vec3f(.16,.20,.07)*(.47+1.14*folds),vec3f(.33,.242,.159),path);
  let cliff=max(shore,smoothstep(.21,.57,1.-normal.y+.22*rock));
  let albedo=mix(base,vec3f(.125,.128,.118)*(.51+.86*rock),cliff);
  let n=normalize(normal+.19*vec3f(rock-.5,pebbles,sand-.5));
  let light=vec3f(.38,.50,.68)*(.64+.36*shade)+vec3f(2.1,1.56,1.06)*shade*saturate(dot(n,sun));
  return larchAir(p,eye,light*albedo*(.42+.42*rock+.65*sand+.64*pebbles));
}`,[common])
const granite=wgslFn(`fn fordStones(p:vec3f,eye:vec3f,base:vec3f,sun:vec3f)->vec3f{
  let n=normalize(cross(dpdx(p),dpdy(p)));
  let face=n*sign(dot(n,eye-p));
  let veins=gorgeGrain(p.xz*4.+p.y*vec2f(13.,8.));
  let fleck=gorgeGrain(p.xz*19.+p.y*20.);
  let moss=smoothstep(.34,.81,veins*max(.27,face.y)+.35*fleck);
  let dry=smoothstep(.01,.3,p.y+.019*p.z+.08*(veins-.5));
  let tint=mix(base,vec3f(.157,.169,.068),moss)*(.37+.71*dry)*(.57+.47*veins+.38*fleck);
  let lit=vec3f(.31,.41,.5)+vec3f(1.94,1.42,.93)*saturate(dot(face,sun));
  return larchAir(p,eye,tint*lit);
}`,[common])
const autumn=wgslFn(`fn larches(p:vec3f,eye:vec3f,leaves:vec4f,tone:vec3f,sun:vec3f)->vec3f{
  let s=pow(saturate(dot(normalize(p-eye),sun)),4.);
  let glow=s*tone.z*(.67+.81*max(0.,tone.y));
  let painted=leaves.rgb/max(.25,leaves.a);
  let sum=painted.r*.75+painted.g*.25;
  let tint=mix(painted,sum*vec3f(.42,.46,.112),saturate(-tone.y));
  let gap=gorgeGrain(p.xz*.63+p.y*vec2f(.29,.12));
  let dapple=.64+.49*gap+.34*gorgeGrain(p.xz*2.8+p.y);
  let light=vec3f(.27,.39,.59)+vec3f(1.33,1.05,.67)*(tone.x+glow)*dapple;
  return larchAir(p,eye,tint*light);
}`,[common])

// Continue the first and last wet rows, borrowing their exact solver
// stencil when available. All remaining vertices are visual only.
export function streamEnds(){
  const p:number[]=[],source:number[]=[],indices:number[]=[]
  const size=144
  for(const sign of [-1,1]){
    for(let j=0;j<=94;j++){
      const z=sign*(Z+j*(dx+.0075*j))
      for(let i=0;i<size;i++){
        const k=source.length,x=centre(z)+(i-(size-1)*.5)*dx
        p.push(x,-fordGrade*z,z)
        source.push((sign>0?height-1:0)*width+i+(width-size)/2)
        if(j&&i)indices.push(k-size-1,k-size,k-1,k-size,k,k-1)
      }
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array(p),3))
  g.setAttribute('bankIndex',new BufferAttribute(new Uint32Array(source),1))
  g.setIndex(indices)
  return g
}
const border=wgslFn(riverLevelWGSL)
const continuation=wgslFn(`fn fordRiffle(p:vec3f,cell:vec4f,t:f32)->vec2f{
  let d=abs(p.z)-13.9375;
  let swell=.031*sin(3.1*p.x+.71*p.z-1.9*t)+.016*cos(5.2*p.z-5.8*t);
  let y=p.y+swell*smoothstep(0.,3.,d);
  let fade=smoothstep(0.,2.5,d);
  return vec2f(mix(cell.x-.019*sign(p.z)*d,y,fade),mix(cell.w,1.,fade));
}`)
const current=wgslFn(`fn greenWater(p:vec3f,eye:vec3f,t:f32,sun:vec3f,shade:f32)->vec3f{
  let v=normalize(eye-p);
  let q=p.xz-vec2f(0.,t*1.06);
  let broad=gorgeGrain(q*vec2f(2.1,.79));
  let riffle=gorgeGrain(q*vec2f(3.4,6.9)+.91*broad);
  let grain=gorgeGrain(q*vec2f(14.,9.)+.82*riffle);
  let n=normalize(vec3f(.25*(broad-.5)+.084*sin(3.1*p.x+.71*p.z-1.9*t),1.,
    .31*(riffle-.5)+.093*cos(5.2*p.z-5.8*t)+.1*(grain-.5)));
  let ray=reflect(-v,n);
  let banks=gorgeGrain(p.xz*.25+ray.xz*6.4);
  let mirror=mix(vec3f(.064,.096,.06)*(.33+banks),larchSky(ray),smoothstep(.12,.45,ray.y+.29*(banks-.5)));
  let glint=pow(saturate(dot(ray,sun)),427.);
  let f=.027+.89*pow(1.-saturate(dot(n,v)),5.);
  let under=vec3f(.034,.192,.154)*(.53+.21*broad+.27*riffle)*(.32+.68*shade);
  let surface=mix(under,mirror,f)+vec3f(8.,5.,2.)*shade*glint;
  let air=smoothstep(.64,.89,.43*broad+.37*riffle+.2*grain);
  return larchAir(p,eye,mix(surface,vec3f(.95,1.1,1.14)*(.53+.46*shade),air));
}`,[common])
const crossfade=wgslFn(`fn fordEnd(p:vec3f,c:vec3f,outer:vec3f)->vec3f{
  return mix(c,outer,smoothstep(11.43,13.93,abs(p.z)));
}`)

export function createValley(scene:Scene,state?:StorageBufferAttribute){
  if(state&&(state.itemSize!==4||state.count!==width*height||!(state.array instanceof Float32Array)))
    throw RangeError('Expected a matching ford state')
  const {map,forest,rocks}=timberline(valleyBed,centre,road)
  const atlas=foliageAtlas()
  const t=uniform(0),sun=uniform(valleySun.clone()),eye=cameraPosition,p=positionWorld
  const sunAt=(point:Node<'vec3'>)=>texture(map,point.xz.div(128).add(.5)).x
  const meshes:Mesh<BufferGeometry,MeshBasicNodeMaterial>[]=[]
  function add(name:string,g:BufferGeometry,color:Node<'vec3'>){
    const m=new MeshBasicNodeMaterial({side:DoubleSide})
    m.colorNode=color
    const o=new Mesh(g,m)
    o.name=name
    meshes.push(o)
    scene.add(o)
    return o
  }
  const sky=add('Alpine air',new SphereGeometry(410,28,14),valleySky(p.sub(eye)))
  sky.material.side=BackSide
  sky.material.depthWrite=false
  sky.material.positionNode=positionGeometry.add(eye)
  sky.renderOrder=-2000;sky.frustumCulled=false
  add('Snowfields',skyline(),massif(p,eye,sun) as Node<'vec3'>)
  add('Gravel banks',valleyApron(),soil(p,eye,normalWorld,sun,sunAt(p)) as Node<'vec3'>)
  add('Talus',rocks,granite(p,eye,attribute('color','vec3'),sun) as Node<'vec3'>)
  const leaves=texture(atlas,uv())
  const trees=add('Timberline',forest,autumn(p,eye,leaves,attribute('tone','vec3'),sun) as Node<'vec3'>)
  trees.material.alphaTest=.31
  trees.material.alphaToCoverage=true
  trees.material.opacityNode=leaves.a
  const outer=current(p,eye,t,sun,sunAt(p)) as Node<'vec3'>
  const water=add('Distant current',streamEnds(),outer)
  const g=positionGeometry
  let edge:Node<'vec4'>=vec4(g.y,0,0,1)
  if(state){
    const i=uint(attribute('bankIndex','uint'))
    const row=float(i.div(uint(width)))
    const field=storage(state,'vec4').toReadOnly()
    const at=(x:number,z:number)=>field.element(uint(row.add(z).clamp(0,height-1).mul(width).add(float(i.mod(uint(width)))).add(x)))
    const layout=uniform(new Vector4(width,height,dx,0))
    edge=border(g.xz,float(0),layout,at(0,0),at(-1,0),at(1,0),at(0,1),at(0,-1),at(1,-1),at(-1,1)) as Node<'vec4'>
  }
  const sample=continuation(g,edge,t) as Node<'vec2'>
  water.material.positionNode=vec3(g.x,sample.x,g.z)
  water.material.opacityNode=varying(sample.y).greaterThan(.018).select(1,0)
  water.material.alphaTest=.012
  let disposed=false
  return {
    shade:(point:Node<'vec3'>,inner:Node<'vec3'>)=>crossfade(point,inner,outer) as Node<'vec3'>,
    sunAt,
    update(seconds:number){t.value=seconds},
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of meshes){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      map.dispose();atlas.dispose()
    },
  }
}
