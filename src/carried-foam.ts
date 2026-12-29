import {
  Color,CustomBlending,DoubleSide,HalfFloatType,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,
  LinearMipmapLinearFilter,LinearMipmapNearestFilter,MaxEquation,OneFactor,OrthographicCamera,PlaneGeometry,RenderTarget,
  Scene,StorageBufferAttribute,Vector3,Vector4,
  type Camera,type Node,type Texture,type WebGPURenderer,
} from 'three/webgpu'
import {Fn,If,Loop,instanceIndex,mix,positionGeometry,storage,texture,uint,uniform,varying,vec2,vec4,wgslFn} from 'three/tsl'

type Quality='medium'|'high'|'ultra'|'full'
type FoamStyle='film'|'river'|'silt'|'tide'|'whitewater'
type Grid={width:number;height:number;dx:number}

// Each slot has its own lifetime and origin. Derive the birth tick from
// the clock so even a cold start has a distribution of remaining lives.
const seed=wgslFn(`fn foamSeed(id:u32,tick:u32,span:vec2f,old:vec4f)->vec4f{
  let key=id*747796405u+2891336453u;
  // Short-lived clots replenish divergent jets before the flow evacuates
  // them. The longer population carries the film left by the roller.
  let life=select(57u+(key>>17u)%96u,12u+(key>>17u)%21u,id%3u==0u);
  let age=(tick+(key^(key>>16u))%life)%life;
  if(tick>0u&&age>0u&&old.w>0.){return vec4f(old.xyz,f32(age+1u)/f32(life));}
  var r=vec2u(key,key^0x912fa835u)+(tick-age)*vec2u(1597334677u,3812015801u);
  r=(r^(r>>vec2u(16u)))*2246822519u;
  r=(r^(r>>vec2u(13u)))*3266489917u;
  return vec4f(span*(vec2f(r^(r>>vec2u(16u)))*(1./4294967296.)-.5),0.,-f32(age+1u)/f32(life));
}`)

// The four wet columns give both the path velocity and its Jacobian.
// A small divergence-free perturbation breaks up parallel tracks in
// turbulent water. It vanishes at rest and in uniform clear flow.
const advance=(style:FoamStyle)=>wgslFn(`fn moveFoam(p:vec4f,a:vec4f,b:vec4f,c:vec4f,d:vec4f,f:vec2f,air:vec4f,t:f32,dx:f32)->vec4f{
  let water=mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
  let velocity=water.yz/max(.007,water.x);
  let speed=length(velocity);
  let u=a.yz/max(.018,a.x);
  let r=b.yz/max(.018,b.x);
  let w=c.yz/max(.018,c.x);
  let z=d.yz/max(.018,d.x);
  let gx=mix(r-u,z-w,f.y)/dx;
  let gz=mix(w-u,z-r,f.x)/dx;
  let shear=abs(gx.y-gz.x)+.38*length(vec2f(gx.x-gz.y,gx.y+gz.x));
  let rapid=smoothstep(.54,1.24,speed*inverseSqrt(9.81*max(.06,water.x)));
  let strip=smoothstep(.26,2.65,shear)*smoothstep(.24,1.56,speed);
  // Counter-rotating cells convect through the shear layer. Two unequal
  // wavelengths let adjacent eddies merge and pull apart downstream.
  let q=p.xy*vec2f(5.1,3.6)-vec2f(.78,6.4)*t;
  let h=p.xy*vec2f(2.9,2.3)+vec2f(1.31,-4.7)*t;
  let eddy=vec2f(sin(q.y)*cos(q.x),-1.417*cos(q.y)*sin(q.x))
    +.71*vec2f(sin(h.y)*cos(h.x),-1.261*cos(h.y)*sin(h.x));
  let v=velocity+min(.088,.028*speed)*max(strip,.36*air.w)*eddy;
  // Restore bubbles from the slower solver film as well as entraining
  // new air in the roller. Drain faster when the water leaves the bed.
  let breaker=rapid*smoothstep(.46,4.2,length(gx)+length(gz));
  let core=.5+.5*sin(q.y+.86*cos(h.x)+1.26*sin(h.y))*cos(q.x+.87*sin(h.y));
  let burst=smoothstep(.24,.77,core);
  let source=max(max(air.w,.34*air.x),max(.30*strip,.84*breaker));
  // Split the weak wake into discrete rafts. Strong breaking sources
  // continue to feed the crest between shedding events.
  let duty=mix(burst,.47+.53*burst,smoothstep(.39,.86,source));
  // A receding vortex sheds bubbles first on one shoulder and then
  // the other. Leave the quiet side to drain until the next vortex.
  let turbulent=smoothstep(.015,.19,strip+breaker+air.w);
  let shed=smoothstep(-.4,.56,sin(q.y+.77*sin(h.x)+.54*cos(h.y))+.61*cos(q.x+.64*h.y));
  let lobe=mix(shed,1.,smoothstep(.48,.95,source));
  let supply=source*mix(1.,lobe*duty,turbulent);
  let wet=smoothstep(.002,.032,water.x);
  let decay=mix(.893,.969-.064*turbulent*(1.-lobe),wet);
  ${style==='river'||style==='whitewater'?`
  // Once a submerged roller discharges into deeper water, the thin
  // background film no longer generates a continuous streak. Release
  // clots at the shear layer and let the quiet gaps travel with them.
  let wake=smoothstep(.52,.78,water.x)*(1.-smoothstep(.24,.45,air.w))
    *smoothstep(.025,.12,air.x)*smoothstep(.84,1.4,speed);
  let pulse=smoothstep(-.36,.53,sin(4.18*p.y-7.97*t+.67*sin(h.x+h.y))+.38*cos(5.2*p.x-2.3*t));
  let refill=mix(supply,source*pulse*(.69+.89*strip),wake);
  let drain=mix(decay,.89+.089*pulse,wake);
  let mass=mix(p.z*drain,1.,min(1.,refill)*wet*select(.129,.74,p.w<0.));`:`
  let mass=mix(p.z*decay,1.,supply*wet*select(.129,.74,p.w<0.));`}
  ${style==='whitewater'?`
  // Young surface bubbles turn back over the jet at a hydraulic jump.
  // Release them into the main flow as they drain through the roller.
  let toe=smoothstep(.98,4.35,-gz.y)*smoothstep(.41,1.53,velocity.y);
  let top=smoothstep(.08,.24,abs(p.w))*(1.-smoothstep(.37,.63,abs(p.w)));
  let slip=toe*top*vec2f(.42*eddy.x,-1.32*v.y);
  return vec4f(p.xy+(v+slip)/60.,mass,abs(p.w));`:`
  return vec4f(p.xy+v/60.,mass,abs(p.w));`}
}`)

const deform=wgslFn(`fn foamShape(p:vec4f,old:vec4f,a:vec4f,b:vec4f,c:vec4f,d:vec4f,f:vec2f,dx:f32)->vec4f{
  if(p.w<0.){
    // Start each lip across the local stream, including on the ebb.
    let flow=mix(mix(a.yz,b.yz,f.x),mix(c.yz,d.yz,f.x),f.y);
    let along=select(vec2f(0.,1.),flow/max(.001,length(flow)),length(flow)>.001);
    return vec4f(along.y,-along.x,along);
  }
  let u=a.yz/max(.018,a.x);
  let v=b.yz/max(.018,b.x);
  let w=c.yz/max(.018,c.x);
  let z=d.yz/max(.018,d.x);
  let grad=mat2x2f(mix(v-u,z-w,f.y),mix(w-u,z-v,f.x))*(1./(60.*dx));
  // Relax strain in the rotating frame. Bound the singular values
  // through the length of the first column and the area of the patch.
  let x=old.xy+clamp(grad*old.xy,vec2f(-.21),vec2f(.21));
  let y=old.zw+clamp(grad*old.zw,vec2f(-.21),vec2f(.21));
  let len=max(.001,length(x));
  let dir=x/len;
  let across=vec2f(-dir.y,dir.x);
  let stretch=clamp(mix(len,1.,.022),.46,2.5);
  let shear=clamp(dot(y,dir)*.969,-1.45,1.45);
  let breadth=clamp(mix(dot(y,across),1.,.022),max(.42,.48/stretch),min(2.2,1.84/stretch));
  return vec4f(stretch*dir,shear*dir+breadth*across);
}`)

const project=wgslFn(`fn foamQuad(p:vec4f,shape:vec4f,q:vec2f,region:vec4f,near:f32,radius:f32,seed:f32,view:vec4f)->vec4f{
  let age=p.w;
  let weight=smoothstep(.012,.128,age)*(1.-smoothstep(.74,.99,age));
  // The patch spreads sideways as the jet sheds its clots. Conserve
  // their integrated mass as the footprint expands.
  let spread=1.+1.52*smoothstep(.13,.79,age);
  let r=radius*(.068+.212*seed*sqrt(seed));
  let m=mat2x2f(shape.xy,shape.zw);
  // Project the unit disk bounding the envelope. The far map is never
  // read inside the near plateau (.38*12 m), even with bilinear filtering.
  // Keep massless patches: the highest individual fold still shades water.
  let extent=r*sqrt(shape.xy*shape.xy*spread*spread+shape.zw*shape.zw);
  let inner=abs(p.xy-region.zw);
  let edge=mix(abs(p.xy-region.xy),inner,near)-extent;
  let offset=p.xy-region.xy+8.*view.xy;
  let side=abs(dot(offset,vec2f(view.y,-view.x)));
  if(weight==0.||max(edge.x,edge.y)>mix(16.,6.,near)
      ||(near==0.&&all(inner+extent<vec2f(4.5)))
      ||side*view.w-dot(offset,view.xy)*view.z>length(extent)+2.){
    return vec4f(2.,2.,0.,0.);
  }
  let uv=(p.xy+r*(m*vec2f(q.x*spread,q.y))-mix(region.xy,region.zw,near))/mix(32.,12.,near);
  let load=weight/(spread*max(.47,determinant(m)));
  return vec4f(uv.x+near-.5,-2.*uv.y,load,age);
}`)

// Bake only the age-independent part of each stamp. The three dependent
// grain lookups now run once per atlas texel. Each seed selects a fixed
// tile, so a parcel can stretch and drain without switching textures.
// Pack signed quantities around .5 in RGBA8. The resolve restores contrast
// lost to filtering both the atlas and the blended map.
const bake=(style:FoamStyle,side:number)=>wgslFn(`fn bakeFoam(xy:vec2f,grain:texture_2d<f32>,smp:sampler)->vec4f{
  let uv=${side/2}.*(vec2f(1.,-1.)*xy+1.);
  let index=floor(uv);
  let seed=(index.x+${side}.*index.y+.5)/${side*side}.;
  let q=(fract(uv)-.5)*(64./28.);
  let offset=fract(vec2f(13.17,7.47)*seed);
  let a=textureSampleLevel(grain,smp,.148*q+offset,0.);
  let b=textureSampleLevel(grain,smp,.32*q+.042*a.rg+offset.yx,.55);
  let pore=textureSampleLevel(grain,smp,.67*q+.06*b.rg+offset,1.46);
  ${style==='silt'||style==='tide'?`
  let r=q+.49*(a.rg-.5)+.103*(b.rg-.5);
  let edge=dot(r,r)+.094*(pore.g-.5);
  // Island edge, body noise, signed height and peak noise.
  let height=1.49*(a.g-.5)+.63*(b.g-.5)+.33*(pore.g-.5);
  return vec4f(edge,b.r,.5+.43*height,a.r);`:`
  let delta=q+.76*(a.rg-.5)+.28*(b.rg-.5);
  let bubbles=.52*b.a-.45*b.b+.6*(b.g-.5);
  let signal=a.r+.47*(b.r-.5)+1.22*bubbles;
  // Warped radius, signed height, pore signal and lip position.
  let height=2.6*(a.g-.5)+1.8*(b.r-.5)+1.32*(pore.r-.5)+.77*(pore.a-pore.b+.1);
  return vec4f(dot(delta,delta),.5+.22*height,.25+.5*signal,.5+.36*(delta.y+.32*delta.x*delta.x));`}
}`)

const stamp=(style:FoamStyle,side:number)=>wgslFn(`fn foamStamp(q:vec2f,clip:vec2f,life:vec2f,air:f32,seed:f32,
    atlas:texture_2d<f32>,smp:sampler)->vec4f{
  let d=max(length(dpdx(q)),length(dpdy(q)));
  if(dot(q,q)>=1.||clip.x*(clip.y-.5)<0.){return vec4f(0.);}
  // Each 64 texel tile has a four texel gutter. Stop at mip three,
  // where a bilinear footprint at the edge just fits inside that gutter.
  let id=floor(seed*${side*side}.);
  let uv=vec2f(id%${side}.,floor(id/${side}.))+.5+.4375*q;
  // Broad silt sheets use a fixed footprint per map. Keep the near
  // grain sharp and average four texels in the far field.
  let t=textureSampleLevel(atlas,smp,uv/${side}.,${style==='silt'?'1.-clip.y':'min(3.,log2(d*11.))'});
  ${style==='silt'||style==='tide'?`
  let edge=t.r+.31*life.y;
  let puff=1.-smoothstep(.28,.71,edge);
  // Stagger the large rafts among the small bubbles. In backwash
  // most clots dissolve early, exposing water between survivors.
  let survive=smoothstep(.21,.44,fract(seed*73.83));
  let strength=${style==='tide'?'mix(.04,1.04,smoothstep(.73,.87,fract(seed*73.83)))':'mix(.28,1.,survive)'};
  let mask=strength*life.x*(1.-smoothstep(.54,1.,dot(q,q)));
  let body=air*mask*puff*(1.16+.41*(t.g-.5));
  let height=body*(.95+2.55*(t.b-.5));
  let peak=mask*puff*(.18+.82*air)*(.86+.8*(t.a-.5)+.19*(t.g-.5));
  return vec4f(body,height,body*life.y,peak);`: `
  let envelope=life.x*(1.-smoothstep(.28,1.,dot(q,q)));
  let puff=1.-smoothstep(.18,.93,t.r);
  let signal=2.1*t.b-.535;
  // Drain each pore continuously, leaving the last thin rim.
  let cells=smoothstep(.18,.53,signal-.49*life.y);
  let rim=smoothstep(.44,.78,life.y)*(1.-smoothstep(.02,.11,abs(cells-.34)));
  // With fewer patches on medium, temper the brief flash of each
  // exposed rim so it does not obscure the motion of the sheet.
  let body=air*envelope*puff*(.08+1.86*cells+${side===16?.62:1.04}*rim);
  let grainHeight=5.*(t.g-.5)+.015;
  let height=body+air*envelope*puff*grainHeight;
  let lip=2.778*(t.a-.5)+.62*life.y-.27;
  let roll=exp(-7.*lip*lip)*(.95+.113*grainHeight);
  let crest=envelope*puff*(.33+.67*air)*(.235+roll+.274*(signal-.5));
  return vec4f(body,height,body*life.y,crest);`}
}`)

export function createCarriedFoam(state:StorageBufferAttribute,air:StorageBufferAttribute,
    {width,height,dx}:Grid,quality:Quality,grain:Texture,style:FoamStyle='film'){
  const medium=quality==='medium',ultra=quality==='ultra'
  const count=medium?49152:ultra?196608:style==='whitewater'?65536:131072
  const size=ultra?2048:medium||style==='silt'||style==='whitewater'?768:960
  const side=medium?16:32
  const scale=Math.sqrt(width*height*dx*dx*64/count)
  const view=uniform(new Vector4())
  const region=uniform(new Vector4())
  const radius=Math.max(.57,Math.min(2.5,scale))
  const points=new StorageBufferAttribute(count,4),shapes=new StorageBufferAttribute(count,4)
  const tick=uniform(0,'uint')
  const records=storage(points,'vec4'),axes=storage(shapes,'vec4')
  const water=storage(state,'vec4').toReadOnly(),tracer=storage(air,'vec4').toReadOnly()
  const pass=Fn(()=>{
    const i=instanceIndex
    const p=(seed(i,tick,vec2(width*dx,height*dx),records.element(i)) as Node<'vec4'>).toVar()
    // Recycle more slots at active sources. Otherwise the fast, divergent
    // jets above rocks sweep their entire patch population downstream.
    If(p.w.lessThan(0),()=>{
      const trial=p.xy.div(vec2(width*dx,height*dx)).add(.5).toVar()
      const strength=(uv:Node<'vec2'>)=>{
        const x=uv.x.mul(width).floor().min(width-1)
        const z=uv.y.mul(height).floor().min(height-1)
        const k=uint(x.add(z.mul(width)))
        const a=tracer.element(k)
        const c=water.element(k)
        const v=c.yz.div(c.x.max(.03))
        const east=water.element(uint(x.add(1).min(width-1).add(z.mul(width))))
        const south=water.element(uint(x.add(z.add(1).min(height-1).mul(width))))
        const strain=east.yz.div(east.x.max(.03)).sub(v).length().add(south.yz.div(south.x.max(.03)).sub(v).length())
        return a.w.add(a.x.mul(.16)).add(strain.mul(.42).mul(v.length().smoothstep(.36,2)))
      }
      const best=strength(trial).toVar()
      Loop(medium?3:7,()=>{
        trial.assign(trial.add(vec2(.75487767,.56984029)).fract())
        const score=strength(trial).toVar()
        If(score.greaterThan(best.max(.07)),()=>{
          best.assign(score)
          p.xy.assign(trial.sub(.5).mul(vec2(width*dx,height*dx)))
        })
      })
    })
    const st=p.xy.div(dx).add(vec2(width,height).sub(1).mul(.5)).clamp(vec2(0),vec2(width-1,height-1)).toVar()
    const f=st.fract().toVar()
    const at=(x:number,z:number)=>uint(st.x.add(x).min(width-1)).add(uint(st.y.add(z).min(height-1)).mul(uint(width)))
    const indices=[at(0,0),at(1,0),at(0,1),at(1,1)].map(index=>index.toVar())
    const cells=indices.map(index=>water.element(index).toVar())
    const [a,b,c,d]=indices.map(index=>tracer.element(index))
    const foam=mix(mix(a,b,f.x),mix(c,d,f.x),f.y)
    axes.element(i).assign(deform(p,axes.element(i),...cells,f,dx))
    records.element(i).assign(advance(style)(p,...cells,f,foam,tick.toFloat().div(60),dx))
  })().compute(count).setName('Carry surface foam')

  // Rasterize in metres. Only the resolve depends on the eye. A snapped
  // origin leaves stationary water on the same texels as the view moves.
  const target=new RenderTarget(2*size,size,{depthBuffer:false,type:HalfFloatType})
  const camera=new OrthographicCamera(),scene=new Scene()
  const material=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false,side:DoubleSide,
    blending:CustomBlending,blendSrc:OneFactor,blendDst:OneFactor,blendEquationAlpha:MaxEquation,transparent:true,forceSinglePass:true})
  const plane=new PlaneGeometry(2,2)
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.instanceCount=count*2
  const slot=instanceIndex.div(uint(2)),near=instanceIndex.mod(uint(2)).toFloat()
  const particle=storage(points,'vec4').toReadOnly().element(slot)
  const shape=storage(shapes,'vec4').toReadOnly().element(slot)
  const q=positionGeometry.xy
  const random=slot.mul(uint(2654435761)).shiftRight(uint(8)).toFloat().div(16777216)
  const point=project(particle,shape,q,region,near,slot.mod(uint(3)).equal(uint(0)).select(radius*1.37,radius),random,view) as Node<'vec4'>
  material.vertexNode=vec4(point.xy,0,1)
  const atlas=new RenderTarget(64*side,64*side,{depthBuffer:false,generateMipmaps:true,
    minFilter:style==='silt'?LinearMipmapNearestFilter:LinearMipmapLinearFilter})
  const imprint=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false})
  const original=texture(grain)
  imprint.vertexNode=vec4(q,0,1)
  imprint.fragmentNode=bake(style,side)(varying(q),original,original) as Node<'vec4'>
  const quad=new Mesh(plane,imprint)
  quad.frustumCulled=false
  let baked=false
  const tile=texture(atlas.texture)
  material.fragmentNode=stamp(style,side)(varying(q),varying(vec2(point.x,near)),varying(point.zw),varying(particle.z),varying(random),tile,tile) as Node<'vec4'>
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  scene.add(mesh)
  const saved=new Color(),centre=new Vector3(),forward=new Vector3(),next=new Vector4()
  const ray=new Vector3(),cone=new Vector4()
  let dirty=true
  return {
    points,shapes,region,map:texture(target.texture),
    step(renderer:WebGPURenderer,frame:number){
      tick.value=frame
      renderer.compute(pass)
      dirty=true
    },
    resolve(renderer:WebGPURenderer,eye:Camera){
      eye.getWorldPosition(centre)
      eye.getWorldDirection(forward)
      const snap=(n:number,span:number)=>Math.round(n*size/span)*span/size
      next.set(snap(centre.x+forward.x*8,32),snap(centre.z+forward.z*8,32),
        snap(centre.x+forward.x*5.86,12),snap(centre.z+forward.z*5.86,12))
      // Bound all four perspective rays in XZ, independent of water
      // elevation. Keep the whole map for orthographic and overhead views.
      // The extra two metres cover displaced crests and neighbouring taps.
      cone.set(0,0,0,0)
      if(eye.projectionMatrix.elements[11]===-1){
        let slope=0
        for(const x of [-1,1])for(const y of [-1,1]){
          ray.set(x,y,.5).unproject(eye).sub(centre)
          const depth=ray.x*forward.x+ray.z*forward.z
          slope=depth>0?Math.max(slope,Math.abs(ray.x*forward.z-ray.z*forward.x)/depth):Infinity
        }
        if(Number.isFinite(slope)){
          const norm=Math.hypot(forward.x,forward.z)*Math.hypot(1,slope)
          cone.set(forward.x,forward.z,slope/norm,1/norm)
        }
      }
      if(!dirty&&next.equals(region.value)&&cone.equals(view.value))return
      view.value.copy(cone)
      region.value.copy(next)
      const output=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
      const auto=renderer.autoClear,color=renderer.autoClearColor,alpha=renderer.getClearAlpha(),mrt=renderer.getMRT()
      renderer.getClearColor(saved)
      try{
        renderer.setMRT(null)
        renderer.setClearColor(0,0)
        renderer.autoClear=renderer.autoClearColor=true
        if(!baked){
          renderer.setRenderTarget(atlas)
          renderer.render(quad,camera)
          baked=true
        }
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
        dirty=false
      }finally{
        renderer.setRenderTarget(output,face,level)
        renderer.setMRT(mrt)
        renderer.autoClear=auto;renderer.autoClearColor=color
        renderer.setClearColor(saved,alpha)
      }
    },
    dispose(){
      pass.dispose();points.dispose();shapes.dispose()
      imprint.dispose();plane.dispose();atlas.dispose()
      geometry.dispose();material.dispose();target.dispose()
    },
  }
}

// R is optical mass, G is raised thickness, B is mass times age and A
// stores the maximum height of a single fold. Sample the sun
// side in metres to shade the thin film beneath a higher neighbouring tuft.
export const carriedWGSL=`
fn patchWeight(st:vec2f)->f32{
  return 1.-smoothstep(.38,.49,max(abs(st.x),abs(st.y)));
}
// Two footprints of the same parcels share a single render pass.
fn patchAt(p:vec2f,region:vec4f,field:texture_2d<f32>,linear:sampler)->vec4f{
  let st=(p-region.xy)/32.;
  let near=(p-region.zw)/12.;
  let w=patchWeight(near);
  var sample=vec4f(0.);
  if(w<1.){sample=(1.-w)*textureSampleLevel(field,linear,vec2f(.25+.5*st.x,.5+st.y),0.);}
  if(w>0.){sample+=w*textureSampleLevel(field,linear,vec2f(.75+.5*near.x,.5+near.y),0.);}
  return sample;
}
fn washSheet(p:vec2f,region:vec4f,mass:f32,young:f32,sun:vec2f,
    field:texture_2d<f32>,linear:sampler)->vec4f{
  let st=(p-region.xy)/32.;
  let weight=patchWeight(st);
  let delta=sun/max(.25,length(sun));
  let m=patchAt(p,region,field,linear);
  let up=patchAt(p+.036*delta,region,field,linear);
  let down=patchAt(p-.036*delta,region,field,linear);
  let rim=patchAt(p+.146*delta,region,field,linear);
  let age=m.b/max(.015,m.r);
  // Remove the mean contribution of overlapping patches, retaining
  // variance as their count rises. Cast a longer shadow across troughs.
  let fine=(m.g-m.r)/sqrt(.19+m.r);
  let slope=(down.g-up.g)/(.84+down.r+up.r);
  let shelter=saturate(max(up.a-m.a,.68*(rim.a-m.a))+.56*max(0.,-slope));
  let cavities=saturate((m.g-.5*(up.g+down.g))/(.42+m.r)+.5)-.5;
  let relief=weight*clamp(.38*slope+.57*(down.a-up.a)+.39*fine+.49*cavities-.43*shelter,-.75,.62);
  let bubbles=m.r*(1.13-.62*age);
  let tuft=smoothstep(.052,.34,m.a+.46*fine);
  let density=mix(mass,.48*bubbles+.21*young,weight);
  let body=1.-exp(-1.6*density);
  let thick=1.-exp(-1.21*mix(mass,max(.0,m.g),weight));
  let aa=.11+.17*smoothstep(.008,.065,length(fwidth(p)));
  let coverage=smoothstep(.27-aa,.27+aa,body)*(.74+.26*thick)*mix(1.,.23+.77*tuft,weight);
  return vec4f(coverage,relief,weight*shelter,thick);
}`

// Refine only the margins of carried rafts. The smaller pores ride on
// the solver's continuous material coordinates. Fade by pixel footprint
// before compression can turn them into streaks or distant shimmer.
export const swashPoresWGSL=`
fn swashPores(mat:vec4f,p:vec2f,label:vec2f,tile:texture_2d<f32>,smp:sampler)->vec4f{
  let q=mix(p,label,.76)*1.38;
  let dx=dpdx(q);
  let dy=dpdy(q);
  let close=1.-smoothstep(.009,.032,max(length(dx),length(dy)));
  if(close<=0.||mat.x<=.001){return mat;}
  // Stretch and interrupt the rims with a broader, rotated eddy.
  let bend=textureSampleGrad(tile,smp,.63*q.yx,.63*dx.yx,.63*dy.yx);
  let warp=vec2f(.019*mat.w,.011*mat.y)+.035*(bend.rg-.5);
  let grain=textureSampleGrad(tile,smp,q+warp,dx,dy);
  let hollow=(smoothstep(.23,.88,grain.b)-.86*grain.a)*(.23+.77*smoothstep(.27,.74,bend.g));
  let edge=.51*(grain.r-.5)+.31*(grain.g-.5)-.42*hollow;
  let cover=smoothstep(.26,.42,mat.x+edge)*smoothstep(0.,.14,mat.x);
  let relief=mat.y*.79+.31*(grain.g-.5)-.32*hollow;
  return mix(mat,vec4f(cover,relief,mat.zw),close);
}`
