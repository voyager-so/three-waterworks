import {bindLighting,crestMedium,environment,type WaterLightingOptions} from './lighting.js'
import { Mesh, MeshBasicNodeMaterial, type Node, type Scene, type WebGPURenderer } from 'three/webgpu'
import {
  cameraPosition, float, positionGeometry, positionWorld, reflect, texture, uint, uniform, varying, vec3, wgsl, wgslFn,
} from 'three/tsl'
import type { SurfPool } from './surf-pool.js'
import { breakerChart } from './breaker-chart.js'
import { rows, stride, stripGeometry } from './breaker-shape.js'
import { createRipples } from './detail/ripples.js'
import { SUN, swellWGSL } from './waves.js'
import { frothTexture } from './spectral/froth.js'
import { opticsWGSL } from './optics.js'

const read=wgslFn(`fn surfVertex(chart:texture_2d<f32>,cell:vec2f)->vec4f{
  return textureLoad(chart,vec2i(cell),0);
}`)

const clearance=wgslFn(`fn surfClearance(pos:vec3f,t:f32)->f32{
  let p=pos.xz;
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  return pos.y-swell.x*(1.-smoothstep(-3.,5.5,p.y));
}`)

const optics=wgsl(opticsWGSL('reef'))
const labels=wgslFn(`fn surfLabels(x:f32,run:f32,t:f32)->vec2f{
  return vec2f(x-.15*t+.084*sin(1.53*run+.49*x),run+.11*sin(.98*x-.72*t));
}`)

// Gravity-capillary slopes and their unresolved second moment share the
// material labels of the moving chart. Evaluate once for sky and water.
const surface=wgslFn(`fn surfSurface(face:vec3f,uv:vec2f,edge:f32,waves:texture_2d<f32>,smp:sampler)->vec4f{
  let s=textureSample(waves,smp,uv/1.73);
  let n=normalize(face);
  let across=normalize(vec3f(1.,0.,0.)-n.x*n);
  let along=cross(across,n)*select(-1.,1.,edge>=0.);
  let lee=.69+.31*sin(3.1*uv.x+1.74*uv.y+.86*sin(4.1*uv.y));
  let gain=.44+1.32*lee+.74*(1.-smoothstep(.03,.36,abs(edge)))+1.29*smoothstep(.02,.53,-edge);
  let chop=textureSample(waves,smp,vec2f(1.07*uv.y+.74*uv.x,.74*uv.y-1.07*uv.x));
  let slopes=s.xy+.57*vec2f(.57*chop.x-.82*chop.y,.82*chop.x+.57*chop.y);
  let slope=(across*slopes.x+along*slopes.y)*gain;
  let variance=max(0.,s.w-dot(s.xy,s.xy))+.325*max(0.,chop.w-dot(chop.xy,chop.xy));
  return vec4f(normalize(n+slope),variance*gain*gain);
}`)

const shade=wgslFn(`fn surfShade(p:vec3f,eye:vec3f,s:vec4f,tip:vec2f,face:vec3f,detail:vec4f,exit:vec4f,sunPath:f32,edge:f32,
  uv:vec2f,pores:texture_2d<f32>,smp:sampler,foamAmount:f32,sunDir:vec3f,sunTint:vec3f,direct:vec3f,
  deep:vec3f,tint:vec3f,extinction:vec3f,widthExtra:f32,skyLight:vec3f)->vec4f{
  let v=normalize(eye-p);
  let n=detail.xyz;
  let reflection=reflect(-v,n);
  let cosine=saturate(dot(n,v));
  let fresnel=.0204+.9796*pow(1.-cosine,5.);
  let section=normalize(face);
  let rear=normalize(exit.xyz+vec3f(.00001,0.,0.));
  let incident=refract(-v,n,.7502);
  let outCos=dot(incident,rear);
  // Intersect the refracted ray with the measured exit tangent plane.
  // Bound grazing corrections where the plane is no longer local.
  let plane=max(.01,-dot(section,rear));
  let distance=exit.w*clamp(plane/max(.06,outCos),.57,2.8);
  let through=exp(-extinction*distance*vec3f(1.6,2.45,3.6));
  let sunCos=saturate(dot(rear,sunDir));
  // Near the vault the opposite face, rather than the distant hump
  // of the crest, limits the sun path through the water.
  let vault=s.z*smoothstep(.24,.72,p.y)*(1.-smoothstep(.63,2.31,abs(edge)));
  let depth=mix(sunPath,min(sunPath,exit.w*1.34),vault)*(1.+.24*abs(dot(n,sunDir)));
  let lit=exp(-extinction*depth*vec3f(1.15,2.65,4.2));
  let blur=.084+min(.15,fwidth(outCos))+sqrt(detail.w);
  let escape=smoothstep(.661-blur,.661+blur,outCos);
  let root=sqrt(saturate(1.-1.777*(1.-outCos*outCos)));
  let ray=1.333*(incident-rear*outCos)+rear*root;
  let exitF=.0204+.9796*pow(1.-max(.22,root),5.);
  let daylight=smoothstep(-.18,.32,ray.y);
  let back=pow(saturate(dot(-v,sunDir)),4.);
  let alignment=pow(saturate(dot(ray,sunDir)),37.);
  let jet=1.-smoothstep(.18,1.8,abs(edge));
  let trapped=reflect(incident,rear);
  let pool=deep+tint*vec3f(.11,.16,.26);
  let cavity=mix(deep,pool,.52+.47*trapped.y);
  let sun=direct*(.44+.56*mix(.36,sunCos,jet));
  let transmitted=mix(pool,vec3f(.068,.25,.23)+direct*(.035+.51*alignment),daylight);
  let farLight=mix(cavity,transmitted,escape*(1.-exitF));
  let facing=saturate(1.-distance*.67);
  let focus=pow(.77+.48*dot(n,sunDir)+.18*dot(rear,-n)*facing,3.);
  let shaft=.31+.53*pow(saturate(dot(trapped,sunDir)),6.);
  // Small changes in exit slope concentrate backlight into oblique
  // windows. Retain contrast over the shoulders away from the sun.
  let guide=normalize(vec3f(-sunDir.x,.42,-sunDir.z));
  let lens=pow(saturate(.39+.61*dot(n,guide)+.34*dot(n-section,sunDir)),4.);
  let window=pow(saturate(.38+.93*dot(-n,sunDir)+.33*dot(rear,sunDir)*facing),4.);
  let bounce=tint*lit*direct*(.035+.13*vault);
  let scatter=bounce+tint*lit*(.076+sun*(.13+.58*back+.31*focus+.29*shaft*facing+.32*lens+.28*window));
  // On the outside the sun path starts at the surface, even for
  // thick water. Attenuate backlight across the actual sheet instead.
  let outer=smoothstep(.0,.16,-edge);
  let path=max(distance,.72*exit.w);
  let thin=exp(-path*vec3f(4.1,2.42,2.1));
  let rimLight=.36+.64*back;
  let core=deep*(.64+.37*sunCos)+tint*vec3f(.11,.18,.19)*lit;
  let shell=core+thin*(scatter*rimLight+(farLight-deep)*.38);
  let body=mix(deep+through*(farLight-deep)*(.08+.78*jet)+scatter,shell,outer);
  let sky=select(atmosphere(reflection,sunDir,sunTint),skyLight,skyLight.x>=0.);
  // The opening to the sky shrinks as the edge outruns the heel.
  let toward=tip-p.zy;
  let beyond=(toward.y*reflection.z-toward.x*reflection.y)*inverseSqrt(.03+dot(toward,toward));
  let hollow=s.z*smoothstep(.055,.29,edge)*(1.-smoothstep(-.17,.36,beyond));
  let horizon=.08+1.29*blur;
  let opening=smoothstep(-horizon,horizon,reflection.y)*(1.-.93*hollow);
  let sheen=smoothstep(.23,.96,reflection.y+.43*reflection.z);
  let scatterSky=saturate(.12+2.35*sqrt(detail.w)+.20*hollow);
  let reflected=mix(pool+tint*(.16*jet+.19*sheen+.12*hollow),sky,opening*(1.-scatterSky));
  let skyView=smoothstep(-.21,.31,reflection.y);
  let outside=mix(pool,sky,skyView);
  var color=mix(body,mix(reflected,outside,outer),fresnel+outer*(1.-fresnel)*.043);
  // A shallow, aerated edge scatters the light travelling along
  // the fold. Otherwise grazing reflections show a dark contour.
  let bead=(1.-smoothstep(.018,.122,abs(edge)))*smoothstep(.05,.65,s.z);
  let aerated=smoothstep(.505,.585,s.w);
  let fold=deep*.67+tint*mix(vec3f(.65),lit,aerated)*(.53+.09*n.y)+direct*vec3f(.11,.18,.2)*aerated;
  color=mix(color,fold,bead*.84);
  // Broaden the sun image over the unresolved slopes. A second
  // opposing highlight leaves bright curls inside the shaded tube.
  let power=980./(1.+610.*(detail.w+widthExtra*widthExtra)+160.*bead);
  color+=sunTint*pow(saturate(dot(reflection,sunDir)),power)*power*.006*(1.-.93*hollow)*(1.-.94*bead);
  // Carry islands in the current and pull smaller lobes across their
  // edges. The underlying bubbles scatter before the surface goes white.
  let st=uv*vec2f(.52,.39);
  let tuft=textureSample(pores,smp,st);
  let foam=textureSample(pores,smp,st*3.12+.19*tuft.gr);
  let grain=textureSample(pores,smp,st*9.8+.19*foam.rg);
  let bubbles=.48-grain.b+.49*grain.a+.34*(foam.g-.5);
  let impact=smoothstep(.613,.699,s.w);
  let fall=smoothstep(.49,.617,s.w)*s.z;
  let rim=(1.-smoothstep(.0,.28,abs(edge)))*fall;
  let aeration=.33*rim+.125*jet*fall+impact*(.52-.24*smoothstep(.2,1.95,p.y));
  let island=.58*(tuft.r-.5)+.37*(foam.g-.5)+.17*(grain.r-.5)+.086*bubbles;
  let supply=island+aeration;
  let air=foamAmount*(.15+.85*max(jet,impact));
  let veil=saturate(air*smoothstep(.11,.84,supply));
  let density=1.-exp(-air*2.57*smoothstep(.32,1.12,supply));
  let tone=.69+.31*grain.r+.21*bubbles+.28*(foam.r-.5);
  let light=.48+.24*tuft.g+.27*saturate(dot(n,sunDir));
  let white=foamLight(vec3(.24,.39,.43),direct*.76,vec3(.82,.95,.99),density,tone,light,back);
  color=mix(color,vec3(.16,.45,.44)+.22*tint*lit,veil*.71);
  color=mix(color,white,density);
  return vec4f(color,1.-smoothstep(20.,25.8,abs(p.x)));
}`,[optics])

/** A peeling reef breaker on the x axis. Takes absolute simulation time. */
export function createBreaker(scene:Scene,options?:WaterLightingOptions,high=true,pool?:SurfPool){
  const live=bindLighting(options),sample=environment(options)
  const oceanTime=uniform(0),foamAmount=uniform(1)
  const sunDir=live?.sun??vec3(...SUN.reef).normalize()
  const chart=breakerChart(sunDir)
  const cell=positionGeometry.yz
  const column=uint(cell.y).mul(uint(stride))
  const state=chart.lookup.element(column)
  const tip=chart.lookup.element(column.add(uint(10))).xy
  const q=read({chart:chart.map,cell}) as Node<'vec4'>
  const pos=vec3(positionGeometry.x,q.y,q.x)
  const index=uint(cell.y).mul(uint(rows)).add(uint(cell.x)).mul(uint(2))
  const entry=chart.paths.element(index)
  const face=entry.xyz
  const exit=chart.paths.element(index.add(uint(1)))
  const uv=labels({x:positionWorld.x,run:varying(q.z),t:chart.time}) as Node<'vec2'>
  const material=new MeshBasicNodeMaterial({transparent:true})
  material.positionNode=pos
  const map=frothTexture(),pores=texture(map)
  const ripples=createRipples({size:high?256:128,tile:1.73,maxWavelength:.31,windSpeed:5.2,direction:-1.24})
  const waves=texture(ripples.slope)
  const edge=varying(q.w)
  const detail=surface({face:varying(face),uv,edge,waves,smp:waves}) as Node<'vec4'>
  const medium=crestMedium(options)
  const skyLight=sample?sample(reflect(positionWorld.sub(cameraPosition).normalize(),detail.xyz)):vec3(-1)
  const tint=shade({p:positionWorld,eye:cameraPosition,s:varying(state),tip:varying(tip),face:varying(face),detail,
    exit:varying(exit),sunPath:varying(entry.w),edge,uv,pores,smp:pores,foamAmount,sunDir,
    sunTint:live?.key??vec3(1,.88,.63),direct:live?.key??vec3(1),deep:live?.deep??vec3(.002,.085,.101),
    tint:medium.scattering,extinction:medium.extinction,widthExtra:live?.roughness??float(0),skyLight}) as Node<'vec4'>
  material.colorNode=tint.rgb
  const free=clearance({pos,t:oceanTime}) as Node<'float'>
  const gap=varying(pool?free.sub(pool.offset(pos.xz)):free)
  // A small, emerging shoulder can clear a swell trough well before
  // it clears the adjacent crest. Fade the whole column into the pool
  // while it is still submerged, then narrow the waterline at full curl.
  const shoulder=varying(state.y.smoothstep(.085,.208))
  const blend=gap.smoothstep(0,shoulder.mul(-.15).add(.235))
  // Reject the submerged part before sampling ripples and foam.
  const coverage=blend.mul(shoulder)
  material.maskNode=coverage.greaterThan(0)
  material.opacityNode=coverage.mul(tint.w)
  material.alphaTest=.025
  const mesh=new Mesh(stripGeometry(),material)
  mesh.renderOrder=-990
  mesh.frustumCulled=false
  scene.add(mesh)
  function update(t:number,foam=1,swellTime=t,renderer?:WebGPURenderer){
    if(!Number.isFinite(t)||!Number.isFinite(swellTime))throw new RangeError('Invalid breaker clock')
    if(!Number.isFinite(foam))throw new RangeError('Invalid foam intensity')
    foamAmount.value=Math.max(0,foam)
    oceanTime.value=swellTime
    const second=chart.update(t,renderer)
    if(renderer)ripples.update(renderer,t)
    mesh.geometry.setDrawRange(0,mesh.geometry.index!.count/(second?1:2))
  }
  update(0)
  return {mesh,foam:foamAmount,lookup:chart.lookup,map,update,dispose(){
    mesh.removeFromParent()
    mesh.geometry.dispose()
    material.dispose()
    chart.dispose()
    ripples.dispose()
    map.dispose()
  }}
}
