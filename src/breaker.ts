import {bindLighting,crestMedium,environment,type WaterLightingOptions} from './lighting.js'
import {
  Mesh, MeshBasicNodeMaterial,
  StorageBufferAttribute, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, float, vec3, vec4, positionGeometry, positionWorld, storage, texture, uint, uniform, varying, wgsl, wgslFn,
} from 'three/tsl'
import { segments, stride, stripGeometry, writeStrips } from './breaker-shape.js'
import { SUN, swellWGSL } from './waves.js'
import { frothTexture } from './spectral/froth.js'
import { opticsWGSL } from './optics.js'

const curve=wgslFn(`fn surfCurve(a:vec4f,b:vec4f,c:vec4f,d:vec4f,u:f32)->vec4f{
  let v=1.-u;
  return a*v*v*v+3.*u*v*(v*b+u*c)+d*u*u*u;
}`)

const deform=wgslFn(`fn surfPosition(x:f32,q:vec4f,h:f32)->vec3f{
  return vec3f(x,q.y-.7*(1.-smoothstep(.012,.16,h)),q.x);
}`)

// Differentiate the cubic in strip coordinates and use the interpolated
// transverse derivatives for the other tangent at the same vertex.
const orientation=wgslFn(`fn surfNormal(a:vec4f,b:vec4f,c:vec4f,d:vec4f,u:f32,q:vec4f)->vec3f{
  let v=1.-u;
  let slope=v*v*(b.xy-a.xy)+2.*u*v*(c.xy-b.xy)+u*u*(d.xy-c.xy);
  let tangent=vec3f(0.,slope.yx);
  let across=vec3f(1.,q.wz);
  return normalize(cross(tangent,across)+vec3f(0.,1e-9,0.));
}`)

const clearance=wgslFn(`fn surfClearance(pos:vec3f,t:f32)->f32{
  let p=pos.xz;
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  return pos.y-swell.x*(1.-smoothstep(-3.,5.5,p.y));
}`)

const optics=wgsl(opticsWGSL('reef'))
const surfaceArgs='light:vec4f,p:vec3f,eye:vec3f,u:f32,s:vec4f,t:f32,pores:texture_2d<f32>,smp:sampler'
const surface=`
  let v=normalize(eye-p);
  let face=light.xyz;
  let n=face*inverseSqrt(max(1.e-14,dot(face,face)))*select(-1.,1.,dot(face,v)>0.);
  let height=saturate(p.y/max(.025,s.y));
  let rim=1.-smoothstep(.028,.152,abs(u-.5));
  let tube=s.z*smoothstep(.512,.62,u)*(1.-smoothstep(.697,.864,u));
  let impact=smoothstep(.615,.716,s.w);
  // Material climbs the face, stretches along the underside and falls
  // with the jet. Compress the return bend to its actual circumference.
  let distanceAlong=13.*(u-.5)-11.*clamp(u-.5,-.022,.022);
  let run=distanceAlong+1.37*t;
  let st=vec2f(p.x-.072*t,run);
  let swell=textureSample(pores,smp,st*vec2f(.096,.043)).rg-.5;
  // Stretch fluid labels over the crown. Lateral shear breaks up the
  // long arcs without pinning the smaller bubbles to world space.
  let lanes=st+vec2f(.084,.18)*swell;
  let chop=textureSample(pores,smp,lanes*vec2f(.49,.195)).rg-.5;
  let labels=lanes+vec2f(.013,.11)*chop;
  let ribs=textureSample(pores,smp,labels*vec2f(1.44,.132));
  let grains=textureSample(pores,smp,labels*vec2f(4.6,.31));
  let ruffle=textureSample(pores,smp,vec2f(lanes.x+.12*swell.y,lanes.y+.27*t)*vec2f(1.8,1.57));
  let capillary=textureSample(pores,smp,(lanes+.016*chop)*vec2f(9.24,6.51));
  // Acceleration up the wall stretches the short waves in the flow
  // direction. Preserve cross-stream slopes and their narrow glints.
  let shear=smoothstep(.43,.59,s.w)*(1.-impact);
  let rough=1.-.51*shear;
  let slope=swell*.13+chop*vec2f(.18,.073)+vec2f(.31,.083)*(ribs.rg-.5)
    +vec2f(.18,.064)*(grains.rg-.5)+rough*((.15+.17*rim)*(ruffle.rg-.5)+.09*(capillary.rg-.5));
  let along=normalize(vec3f(.001,n.z,-n.y));
  let across=cross(along,n);
  let normal=normalize(n+across*slope.x+along*slope.y);
  let reflection=reflect(-v,normal);`
const reflected=wgslFn(`fn surfRay(${surfaceArgs})->vec3f{
  ${surface}
  return reflection;
}`,[optics])
const shade=(high:boolean)=>wgslFn(`fn surfShade(${surfaceArgs},chord:f32,inner:vec3f,foamAmount:f32,sunDir:vec3f,sunTint:vec3f,direct:vec3f,
  deep:vec3f,tint:vec3f,frothTint:vec3f,extinction:vec3f,widthExtra:f32,skyLight:vec3f)->vec4f{
  ${surface}
  let back=pow(saturate(dot(-v,sunDir)),4.);
  let diffuse=saturate(dot(normal,sunDir));
  let glint=saturate(dot(reflection,sunDir));
  let grazing=1.-saturate(abs(dot(normal,v)));
  // At the grazing angle only the outward-facing part of the slope
  // distribution sees the sky. Mask unresolved facets under the lip.
  let horizon=pow(grazing,5.);
  let fresnel=.023+(.91-.064*tube)*horizon;
  let facet=chop.y+.54*(ribs.r-.5)+.33*swell.x;
  // The two cubic arcs form a thin paired sheet until the wall turns
  // back toward the bed. Account for refraction on both half paths.
  let fold=smoothstep(.42,.58,s.w)*smoothstep(.25,.42,u)*(1.-smoothstep(.57,.69,u));
  let wall=mix(4.75,.46,pow(height,1.45))*(1.+.24*facet);
  // The chord measures the air gap as well as the falling water
  // once the two arcs separate. Limit the free jet to its envelope.
  let drape=fold*(1.-smoothstep(.48,.57,u));
  let root=1.-smoothstep(.29,.493,u);
  let jet=.045+root*(.85+.54*swell.r);
  let thickness=mix(mix(wall,chord,fold),min(chord,jet),drape);
  let angles=vec2f(dot(normal,v),dot(normal,sunDir));
  let travel=.47*thickness*dot(inverseSqrt(.4375+.5625*angles*angles),vec2f(1.));
  let depth=smoothstep(.09,.84,1.-height);
  let through=exp(-extinction*travel*vec3f(1.26,1.2+.29*depth,1.58));
  let path=exp(-.74*travel);
  let lightwell=.16+.84*smoothstep(.14,1.03,height+.23*facet);
  let shaft=pow(saturate(.65+.58*facet+.24*swell.y+.43*slope.x),3.);
  let glow=.31+.44*diffuse*direct+direct*(.53+1.49*back)*lightwell*(.43+1.61*shaft);
  let water=mix(deep*vec3f(.83,.65,.79),tint*glow,through);
  // Rays reflected down into the hollow see water or churn. Only a
  // narrow window sees clear sky past the falling sheet.
  let sky=select(atmosphere(reflection,sunDir,sunTint),skyLight,skyLight.x>=0.);
  let horizonBlur=.16+.073*horizon;
  let open=smoothstep(-horizonBlur,horizonBlur,reflection.y)*(1.-.92*tube*smoothstep(-.21,.74,-reflection.z));
  let pool=deep+tint*(.05+.23*shaft+.43*impact)+vec3f(.002,.021,.038);
  // A tilted wall reflects the bright reef ahead. Blend the water
  // bounce and sky across the finite angular spread of the chop.
  // Reflected light crosses the blue trough before it reaches
  // the lower wall. The thin roof still transmits the warm key.
  let bounce=smoothstep(.51,.63,u)*depth;
  let environment=mix(pool,sky,open)+bounce*vec3f(.004,.038,.086);
  let interior=water*(1.-.23*tube)+path*path*vec3f(.05,.34,.17)*(.13+shaft+back);
  var color=mix(interior,environment,fresnel)*mix(vec3f(1.),vec3f(.67,.93,.89),bounce);
  ${high?`
  // Narrow reflected opening between the curtain and the reef. Its
  // width is filtered by the slope footprint near the vanishing point.
  let slot=reflection.y+.075+.15*reflection.z+.162*chop.r+.093*(grains.g-.5);
  let blur=min(.22,fwidth(slot));
  let strip=1.-smoothstep(.009,.036+blur,abs(slot));
  let window=strip*tube*smoothstep(.28,.89,reflection.x)*(.038/(.038+blur));
  color+=sunTint*vec3f(.72,.97,1.14)*window*fresnel*1.27*smoothstep(.04,.43,swell.y+.47*chop.g+.23);
  // Break the reflected strip into narrow flashes on the steep
  // side of each ripple where the sun catches the polished vault.
  let flash=strip*strip*shaft*direct*smoothstep(.35,.89,reflection.x);
  color=color*mix(vec3f(1.),vec3f(.76,.91,.78),tube)+tube*flash*(.042/(.042+blur))*.52;
  // In the free sheet the far interface sees the hollow through
  // water. Internal reflections darken its face at oblique incidence.
  let backRay=refract(-v,normal,.7502);
  // Refract again at the paired surface. The critical angle cuts
  // broad transparent windows through the face, split into filaments
  // by the two independent slope fields. Filter the critical cone.
  let rear=normalize(inner+across*(.32*chop.r+.21*(grains.g-.5))+
    along*(.18*swell.g+.14*(ribs.g-.5)));
  let toward=select(rear,-rear,dot(rear,backRay)>0.);
  let exitCos=-dot(toward,backRay);
  let cone=.113+min(.19,fwidth(exitCos));
  let escape=smoothstep(.661-cone,.661+cone,exitCos);
  // Extend the refracted direction tangentially through the
  // critical band rather than switching to a zero-length ray.
  let cosine2=1.-1.777*(1.-exitCos*exitCos);
  let exitY=sqrt(.5*(cosine2+sqrt(cosine2*cosine2+.007)));
  let outRay=normalize(1.333*(backRay+exitCos*toward)-exitY*toward);
  let daylight=smoothstep(-.39,.39,outRay.y);
  let alignment=saturate(dot(outRay,sunDir));
  let beam=direct*(.21*pow(alignment,12.)+2.3*pow(alignment,203.));
  let cavity=deep+.23*pool+.045*tint;
  let farLight=mix(cavity,vec3f(.145,.44,.51)+beam,daylight);
  let volume=tint*direct*(.18+.36*back)*(.5+shaft)*path;
  let transmitted=mix(cavity,farLight,escape)*through+volume;
  let lining=mix(pool,sky,smoothstep(-.24,.24,reflection.y));
  let sheet=mix(transmitted,lining,.032+.95*fresnel);
  color=mix(color,sheet,drape*(1.-.53*rim));
  `:''}
  let power=2100./(1.+500.*widthExtra*widthExtra);
  color+=sunTint*pow(glint,power)*power*.008*(1.-.94*tube);
  // Entrained air follows the stretched labels. Two smaller populations
  // retain their aspect ratio inside the long white filaments.
  let tuft=textureSample(pores,smp,labels*vec2f(3.87,.52)+.024*ribs.rg);
  let flecks=textureSample(pores,smp,labels*vec2f(12.,9.)+.081*tuft.rg);
  let relief=.43*ruffle.r+.26*tuft.r+.16*flecks.r+.15*capillary.g;
  let grain=.5-flecks.b+.64*flecks.a+.61*(capillary.r-.5);
  let lace=1.-smoothstep(.009,.09,abs(ribs.g-.5+.28*chop.x+.105*(tuft.r-.5)));
  let stream=.44*swell.x+.32*chop.y+.44*(ribs.r-.5)+.29*(tuft.g-.5);
  let lifting=smoothstep(.24,.52,s.w);
  // Track narrow threads of entrained air on converging streamlines.
  // Most of the travelling sheet stays clear until its last few cm.
  let core=abs(ribs.r-.5+.23*chop.g+.11*(grains.g-.5));
  let aa=min(.12,fwidth(core));
  let thread=(1.-smoothstep(.003,.023+aa,core))*(.02/(.02+aa));
  let supply=smoothstep(.08,.41,swell.g+.47*chop.r+.27*(tuft.r-.5));
  let strands=thread*supply*(.77+.41*grain);
  let aerated=impact*.48+.28*rim*rim*lifting;
  let pockets=smoothstep(.41,.76,aerated+.72*stream+relief-.5+.071*lace+.125*grain);
  let density=saturate(foamAmount*(strands+pockets*(.09+.83*rim+.81*impact)));
  let froth=mix(frothTint*.46,vec3f(.86,1.14,1.21),saturate(.17+height+.53*impact-.45*tube));
  let tone=.16+relief+.43*grain+.24*lace+.22*(tuft.r-.5);
  let white=foamLight(froth*.47,froth*direct,froth,density,tone,.18+.5*diffuse,back);
  color=mix(color,white,density);
  // Let the drawn-out web give way to the airborne film at its thin
  // edge. Stretch the holes along the same lanes as the entrained air.
  let tear=smoothstep(.26,.76,.5+.99*swell.x+.47*chop.g);
  let margin=1.-smoothstep(.003,mix(.032,.109,tear),abs(u-.5));
  let shred=smoothstep(.46,.548,s.w)*(1.-smoothstep(.63,.684,s.w));
  let mass=.51*stream+.51*(ribs.r-.5)+.34*(tuft.r-.5)+.31*(relief-.5)+.086*grain;
  // Feather the paired faces into the free sheet. A hard silhouette
  // across an intact span reads as a second horizon under the crest.
  let edge=1.-smoothstep(.019,.073,abs(u-.5)+.029*mass);
  let drain=saturate(.99-.58*mass+.31*(grains.r-.5));
  let holes=max(edge*drain,(.27+.73*tear)*smoothstep(.19,.81,margin-.24-mass));
  // Scattering at the aerated rim joins the sheet to the spray.
  color+=shred*edge*direct*vec3f(.13,.33,.26)*(.61+.56*tear);
  // The underside turns away beneath the transparent outer film.
  // Feather the projected edge over the angular spread of the ripples.
  let innerTurn=smoothstep(.521,.538,u)*(1.-smoothstep(.603,.66,u));
  let envelope=innerTurn*(1.-smoothstep(.0,.19,abs(dot(face,v))));
  let end=smoothstep(19.,25.9,abs(p.x)+.62*swell.x+.24*chop.x);
  return vec4f(color*(1.-.34*impact),(1.-end)*(1.-shred*holes)*(1.-envelope));
}`,[optics])

/** A peeling reef breaker on the x axis. Takes absolute simulation time.
 * This does not modify the background shallow-water solver. */
export function createBreaker(scene:Scene,options?:WaterLightingOptions,high=true){
  const live=bindLighting(options),sample=environment(options)
  const time=uniform(0), oceanTime=uniform(0), foamAmount=uniform(1)
  const data=new StorageBufferAttribute(2*stride*(segments+1),4)
  const lookup=storage(data,'vec4').toReadOnly()
  const col=uint(positionGeometry.z)
  const state=lookup.element(col)
  const material=new MeshBasicNodeMaterial({transparent:true})
  const arc=attribute('arc','vec2')
  const start=col.add(uint(arc.x))
  const args={a:lookup.element(start),b:lookup.element(start.add(uint(1))),
    c:lookup.element(start.add(uint(2))),d:lookup.element(start.add(uint(3))),u:arc.y}
  const q=curve(args) as Node<'vec4'>
  const pos=deform({x:positionGeometry.x,q,h:state.y}) as Node<'vec3'>
  const light=varying(vec4(orientation({...args,q}) as Node<'vec3'>,
    clearance({pos,t:oceanTime}) as Node<'float'>))
  material.positionNode=pos
  const map=frothTexture(),pores=texture(map)
  const fragment={light,pores,smp:pores,p:positionWorld,eye:cameraPosition,u:varying(positionGeometry.y),s:varying(state),t:time}
  // Six cubic arcs share endpoints. Pair each arc with its reverse
  // across the rounded tip at u=.5, measuring their separation in metres.
  const opposite=col.add(uint(17).sub(uint(arc.x)))
  const reverse={a:lookup.element(opposite),b:lookup.element(opposite.add(uint(1))),
    c:lookup.element(opposite.add(uint(2))),d:lookup.element(opposite.add(uint(3))),u:arc.y.oneMinus()}
  const other=curve(reverse) as Node<'vec4'>
  const inner=high?varying(orientation({...reverse,q:other}) as Node<'vec3'>):vec3(0)
  const chord=varying(other.xy.sub(q.xy).length())
  const medium=crestMedium(options)
  const tint=shade(high)({...fragment,chord,inner,foamAmount,sunDir:live?.sun??vec3(...SUN.reef).normalize(),
    sunTint:live?.key??vec3(1,.88,.63),direct:live?.key??vec3(1),deep:live?.deep??vec3(.002,.085,.101),
    tint:medium.scattering,frothTint:live?.scatter??vec3(.088,.57,.52),extinction:medium.extinction,
    widthExtra:live?.roughness??float(0),skyLight:sample?sample(reflected(fragment) as Node<'vec3'>):vec3(-1)}) as Node<'vec4'>
  material.colorNode=tint.rgb
  material.opacityNode=light.w.smoothstep(0,.29).mul(tint.w)
  material.alphaTest=.025
  const mesh=new Mesh(stripGeometry(),material)
  mesh.renderOrder=-990
  mesh.frustumCulled=false
  scene.add(mesh)
  function update(t:number,foam=1,swellTime=t){
    if(!Number.isFinite(t)||!Number.isFinite(swellTime))throw new RangeError('Invalid breaker clock')
    if(!Number.isFinite(foam))throw new RangeError('Invalid foam intensity')
    foamAmount.value=Math.max(0,foam)
    oceanTime.value=swellTime
    time.value=t
    // The second sheet only crosses the patch during a cycle boundary.
    // Otherwise all its cubic controls coincide and it has no area.
    const second=writeStrips(data.array as Float32Array,t)
    const divisor=second?1:2
    mesh.geometry.setDrawRange(0,mesh.geometry.index!.count/divisor)
    data.clearUpdateRanges()
    data.addUpdateRange(0,data.array.length/divisor)
    data.needsUpdate=true
  }
  update(0)
  return {mesh,foam:foamAmount,update,dispose(){
    mesh.removeFromParent()
    mesh.geometry.dispose()
    material.dispose()
    data.dispose()
    map.dispose()
  }}
}
