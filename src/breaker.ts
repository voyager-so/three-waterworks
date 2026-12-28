import {bindLighting,crestMedium,environment,type WaterLightingOptions} from './lighting.js'
import {
  DoubleSide, Mesh, MeshBasicNodeMaterial,
  StorageBufferAttribute, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, float, vec3, positionGeometry, positionWorld, storage, uint, uniform, varying, wgsl, wgslFn,
} from 'three/tsl'
import { segments, stride, stripGeometry, writeStrips } from './breaker-shape.js'
import { SUN, swellWGSL } from './waves.js'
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
const lighting=wgslFn(`fn surfLighting(a:vec4f,b:vec4f,c:vec4f,d:vec4f,u:f32,q:vec4f,pos:vec3f,t:f32)->vec4f{
  let v=1.-u;
  let slope=v*v*(b.xy-a.xy)+2.*u*v*(c.xy-b.xy)+u*u*(d.xy-c.xy);
  let tangent=vec3f(0.,slope.yx);
  let across=vec3f(1.,q.wz);
  let normal=normalize(cross(tangent,across)+vec3f(0.,1e-9,0.));
  let p=pos.xz;
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  let clearance=pos.y-swell.x*(1.-smoothstep(-3.,5.5,p.y));
  return vec4f(normal,clearance);
}`)

const optics=wgsl(opticsWGSL('reef'))
const surfaceArgs='light:vec4f,p:vec3f,eye:vec3f,u:f32,s:vec4f,t:f32'
const surface=`
  let v=normalize(eye-p);
  let face=light.xyz;
  let n=face*inverseSqrt(max(1.e-14,dot(face,face)))*select(-1.,1.,dot(face,v)>0.);
  let curl=s.z;
  let thrown=smoothstep(.47,.64,s.w);
  let impact=smoothstep(.615,.715,s.w);
  let height=saturate(p.y/max(.025,s.y));
  let lip=1.-smoothstep(.018,.18,abs(u-.5));
  let tube=curl*smoothstep(.508,.61,u)*(1.-smoothstep(.714,.855,u));
  // An intrinsic coordinate runs over the crown, around the rim and
  // under the overhang. Gravity stretches material leaving the crest.
  let run=u*10.8-1.6*min(.18,max(0.,u-.32))-t*1.53;
  let sheet=vec2f(p.x-.09*t,run);
  let flow=waterNoiseGrad(sheet*vec2f(1.32,.86));
  let eddy=waterNoiseGrad(sheet*vec2f(2.58,1.4)+.39*flow.yz);
  let uv=sheet+vec2f(.067,.113)*flow.yz+.041*eddy.yz;
  let mask=waterNoiseGrad(uv*vec2f(4.8,3.6)+.36*flow.x);
  let streak=waterNoiseGrad(uv*vec2f(12.,4.6)+.12*mask.yz);
  let pixel=max(length(dpdx(uv)),length(dpdy(uv)));
  let detail=1.-smoothstep(.011,.052,pixel);
  let dust=1.-smoothstep(.003,.022,pixel);
  let grain=mix(.5,waterNoise(uv*36.+streak.yz*.22),detail);
  let beads=mix(.5,waterNoise(uv*83.+mask.yz*.37),dust);
  let frost=.33*mask.x+.21*streak.x+.21*eddy.x+.13*grain+.12*beads;
  let ring=1.-smoothstep(.01,.083,abs(streak.x+.17*(mask.x-.5)-.52));
  let normal=normalize(n+.065*vec3f(mask.y,streak.z,mask.z)+detail*.058*vec3f(streak.yz,0.));
  let reflection=reflect(-v,normal);`
const reflected=wgslFn(`fn surfRay(${surfaceArgs})->vec3f{
  ${surface}
  return reflection;
}`,[optics])
const shade=wgslFn(`fn surfShade(${surfaceArgs},chord:f32,foamAmount:f32,sunDir:vec3f,sunTint:vec3f,direct:vec3f,
  deep:vec3f,tint:vec3f,frothTint:vec3f,extinction:vec3f,widthExtra:f32,skyLight:vec3f)->vec4f{
  ${surface}
  let glint=saturate(dot(normal,normalize(v+sunDir)));
  let grazing=1.-saturate(dot(normal,v));
  let fresnel=.021+.93*pow(grazing,5.);
  let diffuse=saturate(dot(normal,sunDir));
  let back=pow(saturate(dot(-v,sunDir)),3.);
  // Use the paired sides only where the strip actually folds. Farther
  // down the face the opposite arc is the bed of the following trough.
  let fold=thrown*smoothstep(.28,.41,u)*(1.-smoothstep(.58,.72,u));
  let thickness=mix((3.1-2.36*height)*(.75+.6*flow.x),chord,fold);
  // Average the two half paths to the scattering point. Snell bounds
  // the internal cosine even when the eye or sun grazes the sheet.
  let angles=vec2f(dot(n,v),dot(n,sunDir));
  let travel=.5*thickness*dot(inverseSqrt(.4375+.5625*angles*angles),vec2f(1.));
  let through=exp(-extinction*travel);
  let glow=.43+.37*diffuse*direct+.78*back*direct+.17*eddy.x;
  let depth=deep*(.57+.7*diffuse*direct);
  let rim=vec3f(.008,.051,.063)+vec3f(.065,.34,.29)*frost;
  let sky=mix(rim,select(atmosphere(reflection,sunDir,sunTint),skyLight,skyLight.x>=0.),smoothstep(-.21,.21,reflection.y));
  let clear=mix(tint*glow,min(sky,vec3f(1.)),.61*fold*exp(-5.*travel));
  let transmission=mix(depth,clear,through)*(1.-.66*tube);
  let reflected=sky*(1.-tube*.52);
  var color=mix(transmission,reflected,fresnel);
  let power=mix(58.,386.,detail)/(1.+64.*widthExtra*widthExtra);
  color+=sunTint*pow(glint,power)*(power*.007)*(1.-.8*tube);
  // Lace is seeded in patches by stress at the rim. Old air spreads
  // as the crest drops, keeping the unbroken shoulder largely glassy.
  let crest=smoothstep(.18,.35,u)*(1.-smoothstep(.48,.62,u));
  let toe=smoothstep(.64,.76,u)*(1.-smoothstep(.79,.94,u));
  let vent=.8*flow.x+.2*eddy.x;
  // Streaks run down the sheet, but the smaller clumps of trapped air
  // should keep their size even where the cubic stretches at impact.
  let airUV=vec2f(p.x-.13*t,p.y-.43*run)+.054*mask.yz;
  let span=max(length(dpdx(airUV)),length(dpdy(airUV)));
  let clump=waterNoiseGrad(airUV*5.4+flow.x);
  let fleck=mix(.5,waterNoise(airUV*24.+clump.yz*.25),1.-smoothstep(.012,.055,span));
  let lift=smoothstep(.14,.47,s.w)*(1.-smoothstep(.71,.87,s.w));
  let strain=lift*(.30*crest+.055*height+.32*lip)
    +thrown*(.14*crest+.14*lip)*(1.-impact)+impact*(.31+.27*toe+.31*lip)+.11*toe;
  let churn=.15+.85*max(lift*crest,impact);
  let pockets=.46*(vent-.5)+churn*(.82*(clump.x-.5)+.61*(fleck-.5));
  let amount=strain+pockets+1.36*(frost-.5)+.17*ring*detail;
  let coverage=saturate(foamAmount*smoothstep(.44,.97,amount));
  let emulsion=saturate(foamAmount)*smoothstep(.07,.72,amount)*(1.-.68*tube);
  let froth=mix(vec3f(.014,.224,.245),frothTint,height);
  color=mix(color,froth,.48*emulsion);
  let air=mix(vec3f(.16,.38,.41),vec3f(1.03,1.19,1.18),saturate(height+.4*impact+.4*lip-.44*tube));
  let tone=.05+.51*frost+.33*grain+.22*ring*detail+.5*fleck;
  let white=foamLight(air*.53,air*direct,froth,coverage,tone,.15+.57*diffuse,back);
  color=mix(color,white,coverage);
  let margin=1.-smoothstep(.004,.065,abs(u-.5));
  let shred=smoothstep(.5,.62,s.w)*(1.-smoothstep(.67,.74,s.w));
  let holes=smoothstep(.44,.75,frost+.26*(vent-.5));
  // Thin and feather both shoulders as the strip loses height. Let the
  // background swell show through before the outer columns submerge.
  let end=smoothstep(19.,25.9,abs(p.x)+.62*(flow.x-.5)+.24*(eddy.x-.5));
  return vec4f(color,(1.-end)*(1.-shred*margin*holes));
}`,[optics])

/** A peeling reef breaker on the x axis. Takes absolute simulation time.
 * This does not modify the background shallow-water solver. */
export function createBreaker(scene:Scene,options?:WaterLightingOptions){
  const live=bindLighting(options),sample=environment(options)
  const time=uniform(0), oceanTime=uniform(0), foamAmount=uniform(1)
  const data=new StorageBufferAttribute(2*stride*(segments+1),4)
  const lookup=storage(data,'vec4').toReadOnly()
  const col=uint(positionGeometry.z)
  const state=lookup.element(col)
  const material=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true})
  const arc=attribute('arc','vec2')
  const start=col.add(uint(arc.x))
  const args={a:lookup.element(start),b:lookup.element(start.add(uint(1))),
    c:lookup.element(start.add(uint(2))),d:lookup.element(start.add(uint(3))),u:arc.y}
  const q=curve(args) as Node<'vec4'>
  const pos=deform({x:positionGeometry.x,q,h:state.y}) as Node<'vec3'>
  const light=varying(lighting({...args,q,pos,t:oceanTime}) as Node<'vec4'>)
  material.positionNode=pos
  const fragment={light,p:positionWorld,eye:cameraPosition,u:varying(positionGeometry.y),s:varying(state),t:time}
  // Six cubic arcs share endpoints. Pair each arc with its reverse
  // across the rounded tip at u=.5, measuring their separation in metres.
  const opposite=col.add(uint(17).sub(uint(arc.x)))
  const other=curve({a:lookup.element(opposite),b:lookup.element(opposite.add(uint(1))),
    c:lookup.element(opposite.add(uint(2))),d:lookup.element(opposite.add(uint(3))),u:arc.y.oneMinus()}) as Node<'vec4'>
  const chord=varying(other.xy.sub(q.xy).length())
  const medium=crestMedium(options)
  const tint=shade({...fragment,chord,foamAmount,sunDir:live?.sun??vec3(...SUN.reef).normalize(),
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
  }}
}
