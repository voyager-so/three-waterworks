import {barrelClearance} from './barrel-clearance.js'
import {fold,metrics} from './barrel-profile.js'
import {barrelGrid} from './barrel-grid.js'
import {StorageBufferAttribute,type Node,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,Loop,mix,float,instanceIndex,storage,uint,varying,vec2,vec4,wgslFn} from 'three/tsl'
import {lean} from './front.js'
import type {CoastField} from './field.js'

// Each moving front sample votes for an oriented line through the jump.
// Averaging its equation defines a continuous signed coordinate across
// the crest, without choosing a dominant grid axis.
const detect=wgslFn(`fn barrelEdge(c:vec4f,w:vec4f,e:vec4f,n:vec4f,s:vec4f)->vec2f{
  let g=vec2f(w.x+w.w-e.x-e.w,n.x+n.w-s.x-s.w)*2.5;
  return g*smoothstep(.11,.32,min(min(w.x,e.x),min(n.x,s.x)))*smoothstep(.28,.61,c.x);
}`)
const measure=wgslFn(`fn barrelMeasure(d:vec2f,g:f32,c:vec4f,hi:vec4f,lo:vec4f)->vec4f{
  let top=hi.x+hi.w;
  let bottom=lo.x+lo.w;
  let slope=(lo.w-hi.w)*.5;
  let push=dot(hi.yz,d)/max(.01,hi.x);
  let drop=top-bottom;
  let plunge=smoothstep(.045,.092,slope)*(1.-smoothstep(.22,.34,slope));
  let quality=plunge*smoothstep(.24,.72,push)*smoothstep(.42,.89,drop)*smoothstep(.11,.43,lo.x);
  let weight=quality*smoothstep(.16,.48,g)*min(2.,g*g);
  return vec4f(top,bottom,c.w,1.)*weight;
}`)

export function barrelField({state,size,dx,half,tick,air,direction}:CoastField,apron:number){
  const axis=vec2(Math.sin(direction),-Math.cos(direction))
  const count=size*size
  const buffer=()=>new StorageBufferAttribute(count,4)
  const ridge=buffer(),levels=buffer(),row=buffer(),data=buffer(),curve=buffer(),shape=buffer()
  const water=storage(state,'vec4').toReadOnly(),foam=storage(air,'vec4').toReadOnly()
  const marks=storage(ridge,'vec4'),heights=storage(levels,'vec4')
  const point=vec2(instanceIndex.mod(uint(size)),instanceIndex.div(uint(size)))
  function at(q:Node<'vec2'>){
    const uv=q.round().clamp(0,size-1)
    return uint(uv.x.add(uv.y.mul(size)))
  }
  const grid=barrelGrid(size,apron,dx,ridge,water)
  const scan=Fn(()=>{
    const i=instanceIndex,p=point.toVar(),c=water.element(i)
    const get=(x:number,y:number)=>water.element(at(p.add(vec2(x,y))))
    const g=(detect(c,get(-1,0),get(1,0),get(0,-1),get(0,1)) as Node<'vec2'>).toVar()
    marks.element(i).assign(vec4(0))
    heights.element(i).assign(vec4(0))
    If(g.length().greaterThan(.16),()=>{
      const d=g.normalize().toVar()
      const h=(measure(d,g.length(),c,water.element(at(p.sub(d.mul(5)))),water.element(at(p.add(d.mul(5))))) as Node<'vec4'>).toVar()
      marks.element(i).assign(vec4(d,d.dot(p.mul(dx).sub(half)),1).mul(h.w))
      heights.element(i).assign(h)
    })
  })().compute(count).setName('Locate breaking fronts')
  function filter(second:boolean){
    const a=storage(second?row:ridge,'vec4').toReadOnly(),b=storage(second?data:levels,'vec4').toReadOnly()
    const result=storage(second?curve:row,'vec4'),values=storage(second?shape:data,'vec4')
    return Fn(()=>{
      const p=point.toVar(),sum=vec4(0).toVar(),h=vec4(0).toVar()
      Loop(31,({i})=>{
        const offset=float(i).sub(15).toVar()
        const weight=offset.mul(offset).mul(-.019).exp().toVar()
        const j=at(p.add(second?vec2(0,offset):vec2(offset,0))).toVar()
        sum.addAssign(a.element(j).mul(weight))
        h.addAssign(b.element(j).mul(weight))
      })
      result.element(instanceIndex).assign(sum)
      values.element(instanceIndex).assign(h)
    })().compute(count).setName('Fit breaking fronts')
  }
  const front=storage(curve,'vec4').toReadOnly(),stage=storage(shape,'vec4').toReadOnly()
  // The first pass no longer needs ridge and levels after both filters.
  // Keep the previous parameters separately for the history lookup.
  const coords=ridge,params=buffer(),heave=levels
  const banks=new StorageBufferAttribute(barrelClearance(state.array,size,dx),1)
  const clear=storage(banks,'float').toReadOnly()
  const extent=storage(heave,'vec4')
  const xyz=storage(coords,'vec4'),info=storage(params,'vec4')
  const current=storage(params,'vec4').toReadOnly()

  function interp(grid:typeof front,p:Node<'vec2'>){
    const root=p.floor().toVar(),uv=p.fract().toVar()
    const tap=(a:number,b:number)=>grid.element(at(root.add(vec2(a,b))))
    return mix(mix(tap(0,0),tap(1,0),uv.x),mix(tap(0,1),tap(1,1),uv.x),uv.y).toVar()
  }
  const sample=wgslFn(`fn barrelSample(p:vec2f,l:vec4f,h:vec4f,c:vec4f,prev:vec4f,axis:vec2f)->vec4f{
    let mag=length(l.xy);
    let d=l.xy/max(.0001,mag);
    let x=dot(p,d)-l.z/max(.0001,mag);
    let coherence=smoothstep(.90,.982,mag/max(.0001,l.w));
    let border=1.-smoothstep(${(half-6).toFixed(1)},${(half-3).toFixed(1)},max(abs(p.x),abs(p.y)));
    let w=coherence*border*smoothstep(.1,.37,c.x)*smoothstep(1.9,12.,h.w);
    let bed=h.z/max(.0001,h.w);
    // Break progressively along a front. The envelope is fixed in the
    // cross-shore basis so advection does not slide it along the crest.
    let side=dot(p-x*d,axis);
    let peel=-.109*sin(.36*side+.19*sin(.17*side)-.06);
    let targetAge=peel+(bed+1.32+.4*(h.x/max(.0001,h.w)-.5))/.71;
    let valid=smoothstep(.66,.98,dot(d,prev.xy))*(1.-smoothstep(.28,.7,abs(prev.z)));
    let age=mix(targetAge,prev.w+.012,valid*.93);
    return vec4f(d*w,x,age);
  }`)
  // Reuse the horizontal pass scratch after the vertical pass. A tangent
  // stencil below fits a cubic B-spline through successive phase controls.
  const controls=storage(row,'vec4'),source=storage(row,'vec4').toReadOnly()
  const track=Fn(()=>{
    const i=instanceIndex,p=point.mul(dx).sub(half).toVar(),c=water.element(i)
    const line=front.element(i).toVar()
    const d=line.xy.div(line.xy.length().max(.0001)).toVar()
    const offset=d.dot(p).sub(line.z.div(line.xy.length().max(.0001))).clamp(-2.45,2.45)
    const centre=point.sub(d.mul(offset.div(dx))).toVar()
    // Trace back one 60 Hz step at a shallow-water celerity of 3.36 m/s.
    // Blend depth-derived age back in to prevent a standing hump winding up.
    const h=interp(stage,centre)
    const history=interp(current,centre.sub(d.mul(.28)))
    const q=(sample(p,interp(front,centre),h,c,history,axis) as Node<'vec4'>).toVar()
    const clearance=clear.element(i)
    // A disappearing fit would retract both the throw and the fine
    // lattice in a few frames. Limit release at the same lattice site,
    // only while the current crest still agrees with its predecessor.
    const previous=current.element(i).toVar()
    const facing=q.xy.div(q.xy.length().max(.001)).toVar()
    const release=previous.xy.dot(facing).sub(.071).max(0)
      .mul(previous.z.sub(q.z).abs().smoothstep(.11,.31).oneMinus())
    const strength=q.xy.length().mul(clearance).max(release.min(clearance))
    controls.element(i).assign(vec4(facing.mul(strength),q.zw))
    extent.element(i).assign(h.div(h.w.max(.0001)))
  })().compute(count).setName('Track breaker phase')
  const limit=wgslFn(`fn barrelLimit(a:vec4f,c:vec4f,b:vec4f)->vec4f{
    let align=min(dot(a.xy,c.xy),dot(b.xy,c.xy));
    let valid=smoothstep(.02,.62,align);
    // Reject steep phase changes instead of joining unrelated crests.
    let jump=max(abs(c.w-a.w),abs(c.w-b.w));
    let ease=1.-valid*smoothstep(.146,.29,jump);
    let left=clamp(a.w,c.w-.116,c.w+.116);
    let right=clamp(b.w,c.w-.116,c.w+.116);
    let age=mix(c.w,(left+4.*c.w+right)/6.,valid);
    let dir=mix(c.xy,(a.xy+4.*c.xy+b.xy)/6.,valid);
    return vec4f(dir*ease,c.z,age);
  }`)
  // Carry a moving bore and a slower bubble wake independently of the
  // crest fit. The jump often falls below the detector threshold just
  // after impact. Reusing its confidence would restore the unbroken face.
  const memory=buffer(),last=storage(memory,'vec4').toReadOnly()
  const broken=storage(memory,'vec4'),next=storage(data,'vec4')
  const update=wgslFn(`fn barrelWake(c:vec4f,q:vec4f,old:vec4f,trail:vec4f,roller:f32)->vec4f{
    let live=smoothstep(.009,.085,c.x);
    let hit=smoothstep(.55,.69,q.w)*(1.-smoothstep(.85,1.05,q.w));
    let splash=hit*smoothstep(.018,.39,length(q.xy))*(1.-smoothstep(.85,1.68,abs(q.z-.65)));
    let decay=mix(.963,.996,smoothstep(.08,.82,dot(c.yz,old.xy)/max(.04,c.x)));
    // Keep the bore locked to an advancing compression even as its speed
    // changes on the shoal. No spontaneous activation on a spilling front.
    let renew=smoothstep(.32,.91,roller)*smoothstep(.067,.43,old.z);
    let power=max(mix(old.z*decay,1.,.19*renew),splash)*live;
    let heading=mix(old.xy,q.xy,splash);
    let residue=max(trail.w*.989,power)*smoothstep(.002,.019,c.x);
    return vec4f(heading/max(.01,length(heading))*smoothstep(.001,.05,power),power,residue);
  }`)
  const carry=Fn(()=>{
    const i=instanceIndex,c=water.element(i),q=source.element(i)
    const flow=c.yz.div(c.x.max(.04)).toVar()
    const dir=mix(axis.yx.mul(vec2(-1,1)),last.element(i).xy,last.element(i).xy.length().min(1))
    const speed=c.x.mul(9.81).sqrt().add(flow.dot(dir).mul(.76)).clamp(2.96,4.08)
    const motion=mix(dir.mul(speed),flow,.09).div(dx*60)
    const old=interp(last,point.sub(motion))
    const trail=interp(last,point.sub(flow.div(dx*60)))
    next.element(i).assign(update(c,q,old,trail,foam.element(i).w))
  })().compute(count).setName('Advect broken water')
  const wake=storage(data,'vec4').toReadOnly()
  const level=storage(heave,'vec4').toReadOnly()
  const deform=Fn(()=>{
    const i=instanceIndex,p=point.mul(dx).sub(half).toVar(),c=water.element(i)
    const control=source.element(i).toVar()
    const tangent=control.yx.mul(vec2(2.5,-2.5))
    // No tangent means both samples land back on this cell and the
    // alignment weight is zero. Only active fronts need the spline.
    const q=vec4(control).toVar()
    If(control.xy.dot(control.xy).greaterThan(0),()=>{
      q.assign(limit(interp(source,point.sub(tangent)),control,interp(source,point.add(tangent))))
    })
    const get=(k:number)=>water.element(uint(float(i).add(k).clamp(0,count-1)))
    const height=(k:number)=>get(k).x.add(get(k).w)
    const slope=vec2(height(1).sub(height(-1)),height(size).sub(height(-size))).div(2*dx)
    const base=lean(p,vec4(c.x.add(c.w),slope,c.x),c,foam.element(i),float(1),tick)
    xyz.element(i).assign(fold(p,q,level.element(i),base,axis))
    info.element(i).assign(q)
    broken.element(i).assign(wake.element(i))
  })().compute(count).setName('Overturn coastal mesh')
  const passes=[scan,filter(false),filter(true),track,carry,deform]
  const pos=storage(coords,'vec4').toReadOnly()
  return {
    grid,coords,axis,memory,water,
    at(i:Node<'uint'>){return {vertex:pos.element(i),section:current.element(i),levels:level.element(i)}},
    step(renderer:WebGPURenderer){renderer.compute(passes)},
    surface(base:Node<'vec3'>,edge:Node<'float'>,at:(x:number,z:number)=>Node<'vec4'>){
      const q=grid.sample(current)
      const h=grid.sample(level)
      const history=grid.sample(last)
      const stage=(u:number,z:number)=>{
        const c=at(u,z)
        return c.x.add(c.w)
      }
      const pool=stage(-3,0).add(stage(3,0)).add(stage(0,-3)).add(stage(0,3)).mul(.25)
      const bore=barrelBore(base,grid.p,history,pool,tick,at(0,0).x) as Node<'vec3'>
      const v=fold(grid.p,q,h,bore,axis) as Node<'vec4'>
      const weight=v.w.mul(edge)
      const m=metrics(grid.p,q,h,weight,axis) as Node<'vec4'>
      // Let froth spread sideways past the rock clearance mask without
      // carrying the displacement of the bore onto the bank.
      const x=Math.round(.84*Math.sin(direction)/dx),z=Math.round(-.84*Math.cos(direction)/dx)
      const lateral=grid.sample(last,x,z).zw.max(grid.sample(last,-x,-z).zw)
      const fringe=history.zw.max(lateral.mul(.49))
      return {position:mix(base,v.xyz,edge),wake:varying(fringe),weight:varying(weight),section:varying(q),metric:varying(m)}
    },
    dispose(){
      grid.dispose()
      for(const item of [...passes,banks,ridge,levels,row,data,curve,shape,params,memory])item.dispose()
    },
  }
}

// A symmetric stage stencil spreads the peak into the trough. Suppress
// the forward lean, then corrugate the lower surface in travelling
// coordinates. This only moves the render surface, never solver mass.
const barrelBore=wgslFn(`fn barrelBore(base:vec3f,p:vec2f,h:vec4f,pool:f32,t:f32,depth:f32)->vec3f{
  let w=smoothstep(.055,.49,h.z)*smoothstep(.085,.35,depth);
  let a=sin(9.1*p.x+6.7*p.y-17.*t);
  let b=sin(13.*p.y-4.3*p.x-23.*t+1.6*a);
  let c=sin(11.7*p.x-8.4*p.y+12.*t+b);
  let stage=base.y+clamp(.86*(pool-base.y),-.31,.21)+.04*a+.052*b+.038*c+.017;
  let xz=p+h.xy*(.13+.047*b+.04*c);
  return mix(base,vec3f(xz.x,stage,xz.y),w);
}`)

// At eye level the opaque-scene buffer behind an overhang can contain
// sky. Exclude that false bed hit inside the tube. Preserve the original
// trace for the shallows, the shoulder and the overhead view.
export const barrelBed=wgslFn(`fn barrelBed(b:vec4f,p:vec3f,eye:vec3f,q:vec4f,w:f32)->vec4f{
  let horizontal=1.-smoothstep(.36,.78,normalize(eye-p).y);
  let cover=horizontal*(1.-smoothstep(.89,1.41,q.z))*smoothstep(.015,.48,w);
  return vec4f(b.rgb,mix(b.w,16.,cover));
}`)

export const barrelNormal=wgslFn(`fn barrelNormal(p:vec3f,s:vec4f,orig:vec3f,w:f32,q:vec4f,m:vec4f)->vec3f{
  let raw=cross(dpdy(p),dpdx(p));
  let face=raw/max(length(raw),1e-10);
  let d=q.xy/max(.001,length(q.xy));
  let analytic=vec3f(d.x*m.x,m.y,d.y*m.x);
  let n=mix(face,analytic,smoothstep(.15,.81,w));
  let ripple=orig.xz/max(.14,orig.y)+s.yz;
  let fine=vec3f(ripple.x,.18*ripple.y,ripple.y);
  return normalize(mix(orig,normalize(n+fine+.0001),smoothstep(.02,.88,w)));
}`)

export const barrelLight=wgslFn(`fn barrelLight(col:vec3f,n:vec3f,w:f32,q:vec4f,m:vec4f,p:vec3f,key:vec3f,sun:vec3f,
    eye:vec3f,t:f32,foam:f32,axis:vec2f,wake:vec2f,froth:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>,linear:sampler)->vec4f{
  let u=q.z;
  let side=dot(p.xz,axis);
  // Compute gradients before the early return. Keep the extra foam
  // and transmission work local to the moving breaker.
  let along=dot(p.xz,vec2f(-axis.y,axis.x));
  let roll=vec2f(side,p.y-.63*along+.96*t);
  let uv=vec2f(side,m.w+1.27*t);
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let rx=dpdx(roll);
  let ry=dpdy(roll);
  if(w<=0. && wake.x<.035){return vec4f(col,1.);}
  let a=textureSampleGrad(froth,smp,uv*.43,dx*.43,dy*.43);
  let grain=textureSampleGrad(froth,smp,uv*2.66+.094*a.rg,dx*2.66,dy*2.66);
  // A second, finer scale of rivulets on the returning underside.
  // Keep the streaks attached to the travelling crest as it pitches.
  let fall=smoothstep(.31,.57,q.w)*(1.-smoothstep(.63,.76,q.w));
  let curtainUV=vec2f(2.35*side,.43*m.w-.22*t);
  let scale=vec2f(2.35,.43);
  let drip=textureSampleGrad(froth,smp,curtainUV,dx*scale,dy*scale);
  let fringe=smoothstep(.35,.79,drip.r+.33*(drip.g-.5)+.39*(grain.y-.5));
  let run=fall*(.057+.235*fringe);
  let edge=abs(m.w);
  let crest=1.-smoothstep(.012,.24,edge);
  let shade=smoothstep(-.39,-.07,u-.69*run)*(1.-smoothstep(.54,1.27,u));
  let plunge=smoothstep(.47,.74,q.w)*(1.-smoothstep(.87,1.52,abs(u)));
  let mat=textureSampleGrad(cells,linear,uv*.73+.04*a.rg,dx*.73,dy*.73);
  let dots=textureSampleGrad(cells,linear,uv*3.7,dx*3.7,dy*3.7);
  let pores=.52-mat.b+.61*(mat.a-.27);
  let ribs=.31*(a.y-.5)+.16*(grain.x-.5);
  let streak=vec2f(side+.065*(a.x-.5)*edge,m.w+.97*t)*vec2f(2.1,.135);
  let stretch=vec2f(2.1,.135);
  let strand=textureSampleGrad(froth,smp,streak,dx*stretch,dy*stretch).r;
  let view=normalize(eye-p);
  let beam=max(0.,dot(sun,-view));
  let path=m.z/max(.34,abs(dot(n,view)));
  let transmission=exp(-vec3f(5.8,2.3,2.)*path);
  let glow=vec3f(.18,.58,.39)*key*transmission*(.49+.53*beam);
  let rim=pow(1.-saturate(dot(view,n)),4.);
  let back=vec3f(.003,.033,.029)*(.51+.64*key)+vec3f(.014,.082,.086)*rim;
  let front=vec3f(.012,.162,.137)*(.45+.65*key)+glow*.35;
  let skin=mix(front,back,shade)+glow*crest*.81+vec3f(.06,.13,.14)*rim*(1.-shade);
  let sparkle=pow(saturate(dot(n,normalize(view+sun+vec3f(.0001)))),96.);
  let glass=mix(col,skin,smoothstep(.04,.81,w))*max(.44,1.+ribs)+key*.72*sparkle;
  let fleck=.81*(a.x-.5)+.48*(grain.y-.5)+.21*(grain.r-.5);
  let flecks=smoothstep(.79,.94,.47*grain.y+.69*dots.a+.27*pores);
  let trace=smoothstep(.75,.9,strand+.22*(a.y-.5));
  let curtain=smoothstep(.16,.63,.41*crest+.51*plunge+.91*fleck+.46*pores+.27*(dots.r-.5));
  let clear=1.-smoothstep(.03,.19,edge);
  let white=foam*(1.-.82*clear)*(curtain*(1.-smoothstep(-.42,-.21,u-run))+.27*flecks+.026*trace);
  let light=vec3f(.29,.43,.55)*(.72+.28*n.y)+key*(.21+.78*max(0.,dot(n,sun))+.46*ribs+.69*fleck);
  let thin=(1.-smoothstep(.017,.114,edge))*(1.-smoothstep(.06,.23,abs(u+.44-.64*run)));
  let fray=smoothstep(.37,.55,q.w)*(1.-smoothstep(.62,.74,q.w))*smoothstep(.58,.91,w);
  let holes=smoothstep(.46,.72,.41*mat.r+.38*dots.g+.26*grain.x-.71*edge);
  // Keep the core nearly opaque. The separate falling film can open
  // holes without revealing the cliffs through both sides of the fold.
  let hole=fray*thin*holes;
  let alpha=1.-.12*hole;
  // The collapsed face is near vertical. XZ alone stretches bubbles
  // into stripes. Project up the front, letting aerated water roll over
  // the crest and disperse into the two advected shore foam phases.
  var bore=col;
  if(wake.x>.035){
    let cloud=textureSampleGrad(froth,smp,roll*.37,rx*.37,ry*.37).rg-.5;
    let bubbles=textureSampleGrad(cells,linear,roll*.36+.053*cloud,rx*.36,ry*.36);
    let mist=textureSampleGrad(cells,linear,roll*1.31+.15*cloud,rx*1.31,ry*1.31);
    let frothDepth=dot(bubbles.rg,vec2f(.49,.33))+dot(mist.rg,vec2f(.21,.13));
    let boil=smoothstep(.035,.47,wake.x)*smoothstep(.012,.21,wake.y);
    let rough=.49*cloud.x+.39*cloud.y+.24*(.57-bubbles.b)+.22*(.57-mist.b);
    let cover=smoothstep(-.15,.29,.78+rough-frothDepth);
    let lather=vec3f(.26,.38,.44)+key*(.31+.19*max(n.y,0.)+.67*rough+.19*cover);
    bore=mix(col,lather,saturate(foam*boil*(.48+.67*cover)));
  }
  return vec4f(mix(bore,mix(mix(glass,back,.63*hole),light,saturate(white+.06*thin*foam)),saturate(w)),saturate(alpha));
}`)

// Keep the original ballistic ring. Its birth point follows the deformed
// crest, then advances to the impact line when the tip reaches the trough.
export const barrelJet=wgslFn(`fn barrelJet(v:vec4f,q:vec4f,jet:vec4f,id:u32,t:f32)->vec4f{
  let edge=1.-smoothstep(.06,.38,abs(q.z+.44));
  let impact=smoothstep(.49,.7,q.w);
  let noise=fract(sin(f32(id%14311u)*.143+t*22.1)*4632.2);
  let amount=v.w*edge*(.84+.16*impact);
  let d=q.xy/max(.001,length(q.xy));
  let motion=d*(4.2-1.58*impact);
  let launch=vec4f(motion.x,mix(-.96,4.61,impact),motion.y,.52+.44*impact);
  return select(jet*(1.-v.w),launch,noise<amount);
}`)

export const barrelRoll=wgslFn(`fn barrelRoll(v:vec4f,q:vec4f,lobe:vec4f)->vec4f{
  // Keep rollers out of the hollow until the falling rim reaches the
  // foot. Release the forward lobe first, then the whole closing face.
  let strike=smoothstep(.54,.69,q.w)*smoothstep(-.04,.76,q.z);
  let tube=smoothstep(.01,.24,max(v.w,length(q.xy)));
  return lobe*(1.-tube*(1.-strike));
}`)

export type Barrel=ReturnType<typeof barrelField>
