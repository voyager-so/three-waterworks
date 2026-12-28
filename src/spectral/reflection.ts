import { planarFilter } from '../planar-filter.js'
import { Vector4, type Node } from 'three/webgpu'
import { cameraPosition, cameraViewMatrix, float, positionWorld, reflector, screenSize, screenUV, uniform, vec3, wgslFn } from 'three/tsl'

/** Cull horizon leakage, screen borders and taps beyond the far side of
 * the vessel. The reflected sky still comes from the atmosphere shader. */
const project=wgslFn(`fn vesselReflection(
    p:vec3f,eye:vec3f,n:vec3f,view:mat4x4f,uv:vec2f,hull:vec4f,dimensions:vec4f,
    size:vec2f,width:f32
  )->vec4f{
  let ray=p-eye;
  let distance=length(ray);
  let right=vec2f(view[0].x,view[2].x);
  let forward=vec2f(view[0].z,view[2].z);
  let slope=vec2f(dot(right,n.xz),dot(forward,n.xz));
  let shift=slope*vec2f(.16,.24)-vec2f(0.,(p.y-dimensions.z)/max(3.,distance));
  let toBoat=hull.xy-eye.xz;
  let along=dot(normalize(toBoat+vec2f(.0001)),p.xz-hull.xy);
  let nearSide=1.-smoothstep(0.,max(.01,dimensions.x*.65),along);
  let visible=select(1.,nearSide,dimensions.x>0.);
  return planarTap(uv,shift,size,width,visible*(1.-smoothstep(.28,.78,length(slope))));
}`,[planarFilter])

// Interpolate visibility, never the depth across a hull/sky boundary.
const coverage=wgslFn(`fn vesselCoverage(uv:vec2f,depth:texture_depth_2d)->f32{
  let pixel=uv*vec2f(textureDimensions(depth))-.5;
  let p=vec2i(floor(pixel));
  let f=fract(pixel);
  let z=vec4f(textureLoad(depth,p,0),textureLoad(depth,p+vec2i(1,0),0),
              textureLoad(depth,p+vec2i(0,1),0),textureLoad(depth,p+vec2i(1),0));
  let mask=select(vec4f(0.),vec4f(1.),z<vec4f(.99999));
  return mix(mix(mask.x,mask.y,f.x),mix(mask.z,mask.w,f.x),f.y);
}`)

// Hull is (world X,Z, sin heading, cos heading). Dimensions are the
// waterline half length, half beam, current waterline height, reserved.
const contact=wgslFn(`fn vesselShadow(p:vec3f,hull:vec4f,dimensions:vec4f)->f32{
  if(dimensions.x<=0.){return 0.;}
  let r=p.xz-hull.xy;
  let u=dot(r,hull.zw)/dimensions.x;
  let v=dot(r,vec2f(hull.w,-hull.z))/dimensions.y;
  let beam=1.-.55*smoothstep(.22,1.05,u);
  let edge=max(abs(u),abs(v)/beam);
  return (1.-smoothstep(.8,1.73,edge))*(1.-smoothstep(1.,3.,abs(p.y-dimensions.z)));
}`)

export function createVesselReflection(normal:Node<'vec3'>,enabled:boolean,resolutionScale=.5,width:Node<'float'>=float(0)){
  const hull=uniform(new Vector4()), dimensions=uniform(new Vector4(0,0,0,0))
  const shadow=contact(positionWorld,hull,dimensions) as Node<'float'>
  const mirror=enabled?reflector({resolutionScale,bounces:false,depth:true,generateMipmaps:true}):null
  const tap=project(positionWorld,cameraPosition,normal,cameraViewMatrix,screenUV.flipX(),hull,dimensions,screenSize.mul(resolutionScale),width) as Node<'vec4'>
  if(mirror){
    mirror.target.rotation.x=-Math.PI/2
    mirror.uvNode=tap.xy
    mirror.levelNode=tap.w
  }
  return {
    mirror,shadow,
    rgb:mirror?.rgb??vec3(0),
    weight:mirror?tap.z.mul(coverage(tap.xy,mirror.getDepthNode()) as Node<'float'>):float(0),
    set(x:number,z:number,heading:number,waterline:number,length:number,beam:number){
      if(![x,z,heading,waterline,length,beam].every(Number.isFinite)||length<0||beam<0||(length>0&&beam===0))
        throw RangeError('Invalid vessel footprint')
      hull.value.set(x,z,Math.sin(heading),Math.cos(heading))
      dimensions.value.set(length*.5,beam*.5,waterline,0)
      if(mirror)mirror.target.position.y=waterline
    },
    dispose(){mirror?.dispose()},
  }
}
