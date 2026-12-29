import {
  FloatType, NearestFilter, StorageBufferAttribute, StorageTexture, type Node, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, float, instanceIndex, invocationLocalIndex, storage, texture, textureLoad, textureStore, uint, uniform,
  uvec2, vec2, vec3, vec4, wgsl, wgslFn, workgroupId,
} from 'three/tsl'
import { BREAKER_EXTENT } from './breaker-profile.js'
import { bead, rows, segments, steps, stride, writeStrips } from './breaker-shape.js'

// Carrier waves move relative to the water. Their envelopes travel at
// half the phase speed. A pair of crossing swells bends the shorter trains.
const packets=wgsl(`
fn packet(p:vec2f,t:f32,k:vec2f,phase:f32)->f32{
  let w=sqrt(9.81*length(k));
  let q=dot(p,k);
  let group=.29*q-.145*w*t+phase;
  let crossSea=dot(p,k.yx*vec2f(.23,-.23));
  let energy=.52+.28*sin(group)+.20*cos(crossSea+.47*group);
  return energy*sin(q-w*t+phase+.92*sin(crossSea));
}
fn packetHeight(p:vec2f,t:f32)->f32{
  let swell=packet(p,t,vec2f(2.1,-5.3),1.2);
  let chop=packet(p,t,vec2f(-3.7,4.6),4.1);
  let q=p+vec2f(.125*chop,.123*swell);
  let shortWave=packet(q,t,vec2f(7.2,-8.8),.54);
  let crossWave=packet(q,t,vec2f(-5.7,12.1),2.13);
  let rip=packet(q,t,vec2f(-14.3,-9.2),5.4);
  return .041*swell+.031*chop+.019*shortWave+.014*crossWave+.008*rip;
}
`)

// The inner chart measures distance from the heel, the outer one from
// the crown. Using the free edge as origin would drag the whole wall down
// as the lip fell. Integrate reciprocal speed for a linearly accelerating
// current so a material interval lengthens as it approaches the tip.
const sample=wgslFn(`fn surfSample(x:f32,t:f32,arc:vec2f,s:vec4f,a:vec2f,b:vec2f,c:vec2f,d:vec2f,
    lo:vec4f,hi:vec4f,roof:vec2f)->vec4f{
  if(s.y<.001){return vec4f(s.x,-.8,0.,0.);}
  let dist=arc.y*hi.w;
  let upper=dist>lo.w;
  let lengths=select(lo,hi,upper);
  let pair=select(0u,2u,dist>lengths.y);
  let i=pair+select(0u,1u,dist>lengths[pair]);
  let start=select(select(0.,lo.w,upper),lengths[max(1u,i)-1u],i>0u);
  let u=(select(0.,4.,upper)+f32(i)+(dist-start)/max(.000001,lengths[i]-start))*.125;
  let v=1.-u;
  let p=a*v*v*v+3.*u*v*(v*b+u*c)+d*u*u*u;
  let slope=v*v*(b-a)+2.*u*v*(c-b)+u*u*(d-c);
  let n=vec2f(-slope.y,slope.x)*inverseSqrt(max(1e-12,dot(slope,slope)));
  let j=i32(arc.x);
  var local=dist;
  var edge=0.;
  switch j {
    case 0: {local-=hi.w;edge=local-roof.x;}
    case 1: {edge=dist-hi.w;}
    case 2: {local=roof.x+dist;edge=dist-hi.w;}
    case 3: {local=-roof.y+dist-hi.w;edge=dist;}
    case 4: {local-=hi.w;edge=dist;}
    default: {edge=dist+roof.y;}
  }
  let inner=j>=3;
  let run=select(-local,local,inner);
  let travel=select(run,-log(1.+.37*max(0.,-run))/.37,run<0.);
  let label=travel+1.28*t;
  let q=vec2f(x-.15*t+.084*sin(1.53*label+.49*x),label+.11*sin(.98*x-.72*t));
  let neck=smoothstep(.04,.64,abs(edge));
  let span=smoothstep(.12,.84,s.y)*smoothstep(-.21,.48,p.y);
  // Short transverse trains climb out of the trough into the lee.
  // Keep the steeper crests off the two sides of the thinning lip.
  let ridge=packet(q,t,vec2f(2.9,-10.2),3.8);
  let wavelet=packet(q+.058*ridge,t,vec2f(-5.1,-16.5),.64);
  let band=smoothstep(.22,.76,edge)*(1.-smoothstep(.83,2.3,local));
  let bumps=packetHeight(q,t)+band*(.032*ridge+.013*wavelet);
  let displacement=bumps*neck*span*select(1.,smoothstep(-3.,-.25,local),j==0);
  // Adjacent sides of the draining jet share one lateral wobble.
  // Fade it out on the bead so the emitter remains exactly on the rim.
  let lip=smoothstep(.035,.15,abs(edge))*(1.-smoothstep(.21,.78,abs(edge)));
  let film=vec2f(1.56*x-.24*t,2.25*abs(edge)+1.7*t);
  let flutter=.024*packet(film,t,vec2f(-6.4,-7.3),1.9)+.017*packet(film,t,vec2f(8.3,-2.7),.6);
  let pos=p+n*displacement+vec2f(.71,.13)*flutter*lip*span*s.z;
  return vec4f(pos.x,pos.y-.7*(1.-smoothstep(.012,.16,s.y)),label,edge);
}`,[packets])

export function breakerChart(sun:Node<'vec3'>){
  const data=new StorageBufferAttribute(2*stride*(segments+1),4)
  const lookup=storage(data,'vec4').toReadOnly()
  const layout=new StorageBufferAttribute(rows,2)
  let row=0
  for(const [arc,n] of steps.entries())for(let i=0;i<n;i++)layout.setXY(row++,arc,i/n)
  layout.setXY(row,5,1)
  const arcs=storage(layout,'vec2').toReadOnly()
  const time=uniform(0)
  const chart=new StorageTexture(rows,2*(segments+1))
  chart.type=FloatType
  chart.minFilter=chart.magFilter=NearestFilter
  const pass=Fn(()=>{
    const r=instanceIndex.mod(uint(rows)),column=instanceIndex.div(uint(rows))
    const x=float(column.mod(uint(segments+1))).mul(2*BREAKER_EXTENT/segments).sub(BREAKER_EXTENT)
    const arc=arcs.element(r),j=uint(arc.x)
    const offset=column.mul(uint(stride))
    const columnAt=(i:number)=>lookup.element(offset.add(uint(i)))
    const point=(i:number)=>lookup.element(offset.add(j.mul(uint(3))).add(uint(i))).xy
    const metric=offset.add(j.mul(uint(2))).add(uint(20))
    const value=sample({x,t:time,arc,s:columnAt(0),a:point(1),b:point(2),c:point(3),d:point(4),
      lo:lookup.element(metric),hi:lookup.element(metric.add(uint(1))),roof:vec2(columnAt(23).w,columnAt(29).w)}) as Node<'vec4'>
    textureStore(chart,uvec2(r,column),value).toWriteOnly()
  })().compute(rows*(segments+1)).setName('Resample and displace surf sections')
  // The mirror and the main view see the same thickness and sun paths.
  // Trace once per displaced column, sharing its samples across the rays.
  const map=texture(chart)
  const paths=new StorageBufferAttribute(2*(segments+1)*rows*2,4)
  const out=storage(paths,'vec4')
  const groups=[segments+1,1,1]
  const trace=Fn(()=>{
    const cell=vec2(invocationLocalIndex,workgroupId.x)
    const p=textureLoad(chart,uvec2(cell)).xy
    const face=(normal({chart:map,cell,p}) as Node<'vec3'>).toVar()
    const rays=(opposite({chart:map,cell,p,face,sun}) as Node<'mat3'>).toVar()
    const lengths=rays.mul(vec3(0,1,0))
    const i=instanceIndex.mul(uint(2))
    out.element(i).assign(vec4(face,lengths.y))
    out.element(i.add(uint(1))).assign(vec4(rays.mul(vec3(1,0,0)),lengths.x))
  })().compute(groups,[rows]).setName('Trace surf sections')
  const passes=[pass,trace]
  return {
    time,map,lookup,paths:storage(paths,'vec4').toReadOnly(),
    update(t:number,renderer?:WebGPURenderer){
      time.value=t
      const second=writeStrips(data.array as Float32Array,t)
      const count=(second?2:1)*(segments+1)
      data.clearUpdateRanges()
      data.addUpdateRange(0,count*stride*4)
      data.needsUpdate=true
      pass.count=rows*count
      groups[0]=count
      renderer?.compute(passes)
      return second
    },
    dispose(){
      for(const resource of [data,layout,chart,paths,...passes])resource.dispose()
    },
  }
}

// Differentiate the actual displaced chart. Unit secants avoid a kink at
// a join between a centimetre bead sample and a much wider face sample.
const section=wgsl(`
fn surfUnit(v:vec2f)->vec2f{return v*inverseSqrt(max(dot(v,v),1.e-13));}
fn surfAcross(chart:texture_2d<f32>,q:vec2i)->vec2f{
  let l=textureLoad(chart,max(vec2i(0),q-vec2i(0,1)),0).xy;
  let r=textureLoad(chart,vec2i(q.x,min(${2*segments+1},q.y+1)),0).xy;
  return (r-l)*${segments/(4*BREAKER_EXTENT)}.;
}
fn surfOrientation(tan:vec2f,across:vec2f)->vec3f{
  let normal=vec2f(-tan.y,tan.x);
  return normalize(vec3f(-dot(across,normal),normal.yx)+vec3f(0.,1.e-9,0.));
}
`)

const normal=wgslFn(`fn surfNormal(chart:texture_2d<f32>,cell:vec2f,p:vec2f)->vec3f{
  let q=vec2i(cell);
  let a=textureLoad(chart,max(vec2i(0),q-vec2i(1,0)),0).xy;
  let b=textureLoad(chart,vec2i(min(${rows-1},q.x+1),q.y),0).xy;
  return surfOrientation(surfUnit(p-a)+surfUnit(b-p),surfAcross(chart,q));
}`,[section])

// Ray / polyline intersection in the local vertical plane. Find the first
// outward crossing, not an arbitrary point on the back of the wave. The
// fragment stage corrects this distance against the tilted exit plane.
const opposite=wgslFn(`fn surfExit(chart:texture_2d<f32>,cell:vec2f,p:vec2f,face:vec3f,sun:vec3f)->mat3x3f{
  profile[i32(cell.x)]=p;
  workgroupBarrier();
  if(p.y<-.24){return mat3x3f(-face,vec3f(7.,6.,0.),face);}
  let r=i32(cell.x);
  let column=i32(cell.y);
  let inner=r>=${bead};
  let last=select(${rows-1},${bead},inner);
  let n=surfUnit(face.zy);
  let lateral=vec2f(n.y,-n.x);
  // Estimate incident attenuation in a cone toward the sun, refracted
  // through the mean upper slope. Its support changes continuously at
  // grazing incidence, where a single shadow ray would flicker.
  let light=vec2f(.75*sun.z,sqrt(.4375+.5625*sun.y*sun.y));
  let axis=vec2f(-light.y,light.x);
  var sunPath=0.;
  var dist=7.;
  var rear=-face;
  var a=profile[0]-p;
  var u=dot(a,lateral);
  for(var j=1;j<=last;j++){
    let b=profile[j]-p;
    let v=dot(b,lateral);
    if((inner || j>${bead}) && u>=0. && v<0.){
      let w=-u/(v-u);
      let hit=-dot(mix(a,b,w),n);
      if(hit>.002 && hit<dist){
        dist=hit;
        let dx=mix(surfAcross(chart,vec2i(j-1,column)),surfAcross(chart,vec2i(j,column)),w);
        rear=surfOrientation(b-a,dx);
      }
    }
    if(j<=${bead}){
      sunPath=max(sunPath,dot(b,light)-1.15*abs(dot(b,axis)));
    }
    a=b;
    u=v;
  }
  return mat3x3f(rear,vec3f(dist,sunPath/dot(light,light),0.),face);
}`,[section,wgsl(`var<workgroup> profile:array<vec2f,${rows}>;`)])
