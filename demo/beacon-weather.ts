import {weatherSkies} from './panorama'
import {makeOceanSky} from '../src/spectral/sky'
import {frontLight} from '../src/spectral/front'
import {waveBands} from '../src/spectral/bands'
import {spindriftPattern} from '../src/spindrift'
import {
  BackSide, Color, DoubleSide, Mesh, MeshBasicNodeMaterial, SphereGeometry,
  type Node, type Scene, type StorageBufferAttribute, type WebGPURenderer, Vector3,
} from 'three/webgpu'
import { cameraPosition, normalWorld, positionWorld, positionGeometry, storage, uniform, varying,
  wgsl, wgslFn, uint, vec3, vec4, float, texture, attribute } from 'three/tsl'
import { BufferAttribute,BufferGeometry } from 'three/webgpu'
import {headland,platformRadius,skerryRock,towerX} from './beacon-bed'

export const stormSun=new Vector3(-.6,.32,-.73).normalize()
const weather=wgsl(`
fn galeHash(p:vec2f)->f32{
  var q=fract(p.xyy*vec3f(.103,.113,.137));
  q+=dot(q,q.zxy+31.4);
  return fract((q.y+q.x)*q.z);
}
fn galeNoise(p:vec2f)->f32{
  let a=floor(p);let b=fract(p);let f=b*b*(3.-2.*b);
  return mix(mix(galeHash(a),galeHash(a+vec2f(1.,0.)),f.x),
    mix(galeHash(a+vec2f(0.,1.)),galeHash(a+1.),f.x),f.y);
}
fn squallSky(r:vec3f,t:f32,sun:vec3f)->vec3f{
  let c=saturate(dot(r,sun));
  let high=smoothstep(-.06,.62,r.y);
  let sky=mix(vec3f(.42,.57,.66),vec3f(.043,.115,.214),high);
  let fire=vec3f(1.24,.85,.45);
  let uv=r.xz/max(.045,r.y)-vec2f(.012,.006)*t;
  let f=galeNoise(uv*.8);
  let v=uv*vec2f(1.1,2.5)+.52*f;
  let density=.49*f+.27*galeNoise(v*1.4)+.14*galeNoise(v*3.7)+.07*galeNoise(v*9.)+.03*galeNoise(v*23.);
  let bank=smoothstep(.27,.76,density+.13-.25*pow(c,12.))*smoothstep(.014,.185,r.y);
  let grey=mix(vec3f(.48,.58,.69),vec3f(.047,.068,.1),smoothstep(.25,.78,density));
  let broad=pow(c,13.);
  return mix(sky+fire*(.88*broad+5.*pow(c,520.)+17.*smoothstep(.9999,.99997,c)),
    grey+fire*broad*(1.-bank),bank);
}
fn towerSun(p:vec3f,sun:vec3f)->f32{
  let q=p.xz-vec2f(-2.,0.);
  let l=max(0.,-dot(q,sun.xz)/dot(sun.xz,sun.xz));
  let h=p.y+sun.y*l;
  return mix(smoothstep(1.99-.048*h,2.73-.048*h,length(q+sun.xz*l)),1.,smoothstep(15.,17.,h));
}
`)
const sky=wgslFn(`fn beaconSky(p:vec3f,eye:vec3f,t:f32,sun:vec3f)->vec3f{
  return squallSky(normalize(p-eye),t,sun);
}`,[weather])
const shade=wgslFn(`fn beaconShadow(p:vec3f,sun:vec3f)->f32{
  return towerSun(p,sun);
}`,[weather])
const stone=`fn skerryStone(p:vec3f,eye:vec3f,n:vec3f,t:f32,sun:vec3f,wet:f32)->vec3f{
  let q=p.xz-vec2f(-2.,0.);
  let platform=1.-smoothstep(5.14,5.21,length(q));
  let wall=platform*(1.-step(2.55,p.y));
  let coord=p.xz+vec2f(.46,.79)*p.y;
  let mottled=galeNoise(coord*.86);
  let weathered=galeNoise(coord*6.+mottled)+.57*galeNoise(coord*22.);
  let course=select(length(q)*1.9,p.y*2.74,wall>.5);
  let angle=atan2(q.x,q.y)*.15915494;
  let seams=abs(fract(vec2f(course,angle*select(144.,42.,wall>.5)+floor(course)*.5))-.5);
  let grout=smoothstep(.432,.493,max(seams.x,seams.y));
  let strata=sin(coord.x*12.-coord.y*5.+mottled*5.+weathered*1.34);
  let mineral=mix(vec3f(.084,.081,.076),vec3f(.21,.162,.109),smoothstep(.38,.82,mottled));
  let slate=mineral*(.56+.5*weathered+.16*strata);
  let block=galeHash(vec2f(floor(course),floor(angle*42.+floor(course)*.5)));
  let streak=galeNoise(p.xz*6.2+.28*p.y+.24*weathered);
  let salt=smoothstep(.52,.85,streak)*smoothstep(1.,2.5,p.y);
  let concrete=vec3f(.31,.28,.216)*(.66+.44*weathered-.52*grout)
    *mix(1.,.51+.47*block+.48*salt,wall);
  let view=normalize(eye-p);
  let normal=normalize(n+vec3f(.08*strata,0.,.11*(weathered-.65)));
  let key=towerSun(p,sun)*max(0.,dot(normal,sun));
  let channels=smoothstep(.14,.69,wet+.19*streak-.1);
  let puddle=max(mix(wet,channels,wall),1.-smoothstep(-.08,1.45,p.y));
  let base=mix(slate,concrete,platform)*mix(1.,.36,puddle);
  let ray=reflect(-view,normal);
  let sheen=.021+mix(.6,.24,platform)*pow(1.-saturate(dot(view,normal)),5.);
  return base*(vec3f(.45,.54,.65)*(.57+.43*n.y)+key*vec3f(2.,1.55,1.15))
    +puddle*sheen*squallSky(ray,t,sun);
}`
const rock=wgslFn(stone,[weather])

// The last physical row may be completely still. Continue its height
// through a curved skirt and only then develop the full incident swell.
const swell=wgsl(`
fn ringWeight(p:vec2f)->f32{
  let d=length(max(abs(p)-25.5,vec2f(0.)));
  let span=6.8+1.1*cos(.37*p.x-.19*p.y)+.71*sin(.53*p.y+.24*p.x);
  return smoothstep(.01,span,d);
}
fn galeSwell(q:vec2f,t:f32)->vec4f{
  let u=.36*q.x+.12*q.y-.21*t;
  let w=.24*q.x+.2*q.y-.34*t;
  let a=.47*q.y-2.12*t+.94*cos(u)+.15*q.x;
  let b=.77*q.y-.41*q.x-2.94*t+.61*sin(w);
  let h=.74*sin(a)+.34*sin(b);
  let slopes=.74*cos(a)*(vec2f(.15,.47)-.94*sin(u)*vec2f(.36,.12))
    +.34*cos(b)*(vec2f(-.41,.77)+.61*cos(w)*vec2f(.24,.2));
  return vec4f(h,slopes,-.348*cos(a)-.26*cos(b));
}`)
const seaWave=wgslFn(`fn outerSwell(p:vec3f,t:f32,cell:vec4f)->f32{
  return mix(cell.x+cell.w,galeSwell(p.xz,t).x,ringWeight(p.xz));
}`,[swell])
const crossSea=wgslFn(`fn outerSea(p:vec3f,cell:vec4f,offset:vec3f)->vec3f{
  let h=vec3f(0.,cell.x+cell.w,0.);
  return p+mix(h,offset,ringWeight(p.xz));
}`,[swell])
const air=wgsl(frontLight)
const skylight=wgslFn(`fn galeReflection(ray:vec3f,sun:vec3f)->vec3f{
  return frontAir(ray,sun,.12);
}`,[air])
const whitecaps=wgslFn(`fn galeWater(p:vec3f,eye:vec3f,t:f32,sun:vec3f,amount:f32,band:vec4f,high:f32)->vec3f{
  let v=normalize(eye-p);
  let l=length(eye-p);
  let wave=galeSwell(p.xz,t);
  let q=p.xz-vec2f(.56,1.6)*t;
  let fine=galeNoise(q*vec2f(.7,1.4));
  let scale=1.-smoothstep(48.,155.,l);
  let noise=galeNoise(q*vec2f(2.1,6.1)+fine);
  // Full-amplitude analytic normals on a flattened transition would
  // reflect the horizon as a white strip. Both sides of the join use
  // actual surface tangents, then hand off to smooth open-sea normals.
  let plane=cross(dpdx(p),dpdy(p));
  let geometric=plane.xz*sign(plane.y)/max(abs(plane.y),1.e-10);
  let slope=mix(clamp(geometric,vec2f(-1.),vec2f(1.)),mix(-wave.yz,band.xy,high),ringWeight(p.xz));
  let ripple=vec2f(.29*(fine-.5),.33*scale*(noise-.5));
  let n=normalize(vec3f(slope.x+ripple.x,1.,slope.y+ripple.y));
  let r=reflect(-v,n);
  let glint=pow(saturate(dot(r,sun)),280.);
  // Use the phase of the outer swell for the windward cap, never the
  // height of the last simulated row. High waves crossing that boundary
  // would otherwise paint a straight white stripe on the horizon.
  let crest=wave.x;
  let leading=wave.w;
  let cap=mix(smoothstep(.38,.94,crest)*smoothstep(.035,.36,leading),smoothstep(.15,.44,band.z),high);
  let tail=mix(smoothstep(.29,1.03,crest+.18*(fine-.5)),band.w,high);
  let air=sprayLace(q,vec2f(.74*cap,.64*tail)*ringWeight(p.xz),vec2f(.21,.48));
  let f=.024+.78*pow(1.-saturate(length(vec2f(.079,max(0.,dot(v,n))))),5.);
  if(high>.5){
    let mist=frontAir(normalize(vec3f(-v.x,.01,-v.z)),sun,0.);
    let sky=frontAir(r,sun,.12);
    let foam=saturate(amount*(air.x+.26*cap*noise*ringWeight(p.xz)));
    let water=vec3f(.014,.062,.078)*(.57+.64*fine)+vec3f(.031,.138,.132)*foam;
    let surface=mix(water,sky,f)+glint*vec3f(.52,.63,.75);
    let color=mix(surface,vec3f(.72,.88,.95)*air.y,foam);
    return mix(color,mist,smoothstep(24.,174.,l));
  }
  let horizon=squallSky(vec3f(normalize(-v.xz).x,.02,normalize(-v.xz).y),t,sun);
  let surface=mix(vec3f(.014,.069,.093)*(.78+.51*fine),squallSky(r,t,sun),f)+glint*vec3f(7.,4.2,2.);
  return mix(mix(surface,vec3f(.77,.91,1.07)*air.y,saturate(amount*air.x*scale)),horizon,smoothstep(35.,218.,l));
}`,[weather,spindriftPattern,swell,air])

// Four expanding strips share the exact first row of physical vertices.
// Only those cells seed the outer swell. The horizon never injects flux.
export function offshoreRing(){
  const {width:n,dx}=headland
  const p:number[]=[],ids:number[]=[],indices:number[]=[]
  const half=(n-1)*dx/2
  for(let side=0;side<4;side++){
    for(let j=0;j<=76;j++){
      const extent=half+.18*j+.00051*j**3
      for(let i=0;i<n;i++){
        let x=i,z=0
        for(let k=0;k<side;k++)[x,z]=[n-1-z,x]
        p.push((x*2/(n-1)-1)*extent,0,(z*2/(n-1)-1)*extent)
        const a=ids.length
        ids.push(z*n+x)
        if(j&&i)indices.push(a-n-1,a-n,a,a-n-1,a,a-1)
      }
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array(p),3))
  g.setAttribute('sourceCell',new BufferAttribute(new Uint32Array(ids),1))
  g.setIndex(indices)
  return g
}

// Keep the numerical surface intact up to the perimeter. Blend only
// outgoing radiance to match the horizon, even for oblique views.
const combine=wgslFn(`fn galeTransition(p:vec3f,inner:vec3f,outer:vec3f,
  eye:vec3f,t:f32,sun:vec3f,high:f32)->vec3f{
  let edge=max(abs(p.x),abs(p.z));
  let base=inner*vec3f(.81,.67,.87)+vec3f(.008,.009,.015);
  let blue=mix(base,inner*vec3f(.86,.91,.94),high);
  // A sea-level mirror cannot project the tower onto a film 2.6 m
  // above it. Recover the wet coping as the overtopping bore drains.
  let depth=p.y-2.6;
  if(depth>=0. && depth<.29 && length(p.xz-vec2f(${towerX},0.))<${platformRadius}){
    let deck=skerryStone(vec3f(p.x,2.595,p.z),eye,vec3f(0.,1.,0.),t,sun,1.);
    return mix(deck,blue,smoothstep(.048,.29,depth));
  }
  return mix(blue,outer,smoothstep(15.5,25.49,edge));
}`,[weather,wgsl(stone)])

// Independent polar strips keep the normal discontinuity at the coping.
// The battered foot covers one diagonal cell of stair-stepping at the toe.
// Retain wet history by sampling the nearest original simulation cell.
function foundation(){
  const {width,height,dx}=headland
  const n=160,grid=width*height
  const profile=[[platformRadius+Math.SQRT2*dx,-2],[5.08,2.36],[5.08,2.43],[5.1,2.46],
    [5.1,2.55],[5.04,2.595],[4.99,2.595]]
  for(let i=0;i<=13;i++)profile.push([platformRadius-i*dx,2.595])
  const count=grid+n*profile.length
  const positions=new BufferAttribute(new Float32Array(3*count),3)
  const cells=new Uint32Array(count)
  const indices=new Uint32Array(6*((width-1)*(height-1)+n*(profile.length-1)))
  let cursor=0
  function quad(a:number,b:number,c:number,d:number){
    indices[cursor++]=a;indices[cursor++]=b;indices[cursor++]=c
    indices[cursor++]=c;indices[cursor++]=b;indices[cursor++]=d
  }
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const k=j*width+i,x=(i+.5-width/2)*dx,z=(j+.5-height/2)*dx
    positions.setXYZ(k,x,skerryRock(x,z)-.005,z)
    cells[k]=k
    if(i&&j)quad(k-width-1,k-1,k-width,k)
  }
  for(let j=0;j<profile.length;j++)for(let i=0;i<n;i++){
    const [r,y]=profile[j],a=2*Math.PI*i/n
    const x=towerX+r*Math.cos(a),z=r*Math.sin(a),k=grid+j*n+i
    positions.setXYZ(k,x,y,z)
    // Wall blocks drain from the last cells on top of the coping.
    const radius=Math.min(r,platformRadius-.24)
    const u=towerX+radius*Math.cos(a),v=radius*Math.sin(a)
    cells[k]=Math.floor(v/dx+height/2)*width+Math.floor(u/dx+width/2)
    const next=grid+j*n+(i+1)%n
    if(j)quad(k-n,k,next-n,next)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',positions)
  g.setAttribute('sourceCell',new BufferAttribute(cells,1))
  g.setIndex(new BufferAttribute(indices,1))
  g.computeVertexNormals()
  return g
}

export function createStormWeather(scene:Scene,state:StorageBufferAttribute,wet:StorageBufferAttribute,full=false){
  const t=uniform(0),sun=uniform(stormSun)
  const sunAt=(p:Node<'vec3'>)=>shade({p,sun}) as Node<'float'>
  const lighting={p:positionWorld,eye:cameraPosition,t,sun}
  const geometry=foundation()
  const terrain=new MeshBasicNodeMaterial()
  const source=uint(attribute('sourceCell','uint'))
  terrain.colorNode=rock({...lighting,n:normalWorld,wet:varying(storage(wet,'float').toReadOnly().element(source))}) as Node<'vec3'>
  const ground=new Mesh(geometry,terrain)
  ground.name='Storm platform'
  const front=full?makeOceanSky({stormFront:true,direction:stormSun}):null
  const skies=weatherSkies(full)
  if(front)skies?.install(front)
  function simpleSky(){
    const dome=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false})
    dome.colorNode=sky(lighting) as Node<'vec3'>
    return new Mesh(new SphereGeometry(510,48,24),dome)
  }
  const vault=front?.mesh??simpleSky()
  if(full)vault.geometry.scale(17,17,17)
  vault.renderOrder=full?1000:-2000
  vault.name='Squall'
  const sea=new MeshBasicNodeMaterial({side:DoubleSide})
  const cell=storage(state,'vec4').toReadOnly().element(uint(attribute('sourceCell','uint')))
  // The open shelf has its own finite-depth spectrum. Displacement
  // vanishes on the numerical boundary, including its horizontal part.
  const seaState=full?waveBands({windSpeed:22,direction:1.19,depth:25,fetch:42000,choppiness:1.22},true):null
  const high=float(Number(full)),amount=uniform(1)
  const ocean=whitecaps({...lighting,amount,band:vec4(0),high}) as Node<'vec3'>
  if(seaState){
    const [long,chop,short]=seaState.bands.map(({shape,slope,length,size})=>{
      const uv=positionGeometry.xz.div(length).add(.5/size)
      return {d:texture(shape,uv).level(float(0)).xyz,n:texture(slope,varying(uv))}
    })
    const offset=long.d.add(chop.d)
    sea.positionNode=crossSea({p:positionGeometry,cell,offset}) as Node<'vec3'>
    const normal=long.n.xy.add(chop.n.xy).add(short.n.xy)
    const band=vec4(normal,long.n.z.add(chop.n.z).negate().add(2),long.n.w.max(chop.n.w.mul(.56)))
    sea.colorNode=whitecaps({...lighting,amount,band,high}) as Node<'vec3'>
  }else{
    const y=seaWave({p:positionGeometry,t,cell}) as Node<'float'>
    sea.positionNode=vec3(positionGeometry.x,y,positionGeometry.z)
    sea.colorNode=ocean
  }
  const edgeShade=(p:Node<'vec3'>,inner:Node<'vec3'>)=>combine({...lighting,p,inner,outer:ocean,high}) as Node<'vec3'>
  const outer=new Mesh(offshoreRing(),sea)
  outer.name='Outer swell'
  scene.add(vault,ground,outer)
  return {
    ready:skies?.ready,sunAt,shade:edgeShade,
    lighting:full?{
      sun:{direction:stormSun,color:new Color(.46,.53,.61)},
      environment:(ray:Node<'vec3'>)=>skylight({ray,sun}) as Node<'vec3'>,
      scattering:new Color(.015,.072,.082),roughness:.17,
    }:undefined,
    update(time:number,foam=1,renderer?:WebGPURenderer){
      t.value=time
      amount.value=foam
      if(renderer){
        front?.update(renderer,time)
        skies?.update(renderer,time,'storm')
        seaState?.update(renderer,time)
      }
    },
    dispose(){
      skies?.dispose()
      front?.dispose()
      seaState?.dispose()
      for(const mesh of front?[ground,outer]:[ground,vault,outer]){
        mesh.removeFromParent()
        mesh.material.dispose()
        mesh.geometry.dispose()
      }
    }
  }
}
