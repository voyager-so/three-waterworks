import {shadowOriginZ} from './town-light'
import {coveSun} from './tidal-bed'
import {
  DepthTexture, HalfFloatType, LinearMipmapLinearFilter, LinearSRGBColorSpace, NoToneMapping,
  Matrix4, NodeMaterial, QuadMesh, RenderTarget, Vector2, Vector3, type DataTexture, type Node, type PerspectiveCamera, type WebGPURenderer,
} from 'three/webgpu'
import {float, renderOutput, texture, uniform, uv, vec3, vec4, wgslFn} from 'three/tsl'
import {SUN} from '../src/waves'
import type {StudyID} from './studies'

// Stops relative to the scene's linear light. Keep the dark adaptation
// of the harbour and hold some headroom for sunlit spray.
const stops:Partial<Record<StudyID,number>>={
  sail:.12,reef:-.13,tide:-.095,port:.13,night:.09,race:-.018,coast:-.17,
  rescue:.13,passage:.14,river:-.13,cascade:-.08,dive:.05,surf:-.14,flats:-.18,
}

const keys:Partial<Record<StudyID,readonly [number,number,number]>>={
  sail:[-.6,.42,-.48],reef:SUN.reef,sunset:SUN.sunset,race:SUN.sunset,tide:coveSun,
}

// Extract light before the reduction. Thresholding the reduced image
// would switch a bright subpixel reflection on and off as it moves.
const gather=wgslFn(`fn scatterLight(st:vec2f,image:texture_2d<f32>,exposure:f32)->vec3f{
  let size=vec2i(textureDimensions(image,0));
  let origin=2*vec2i(st*vec2f((size+1)/2));
  var result=vec3f(0.);
  for(var i=0;i<4;i++){
    let p=clamp(origin+vec2i(i%2,i/2),vec2i(0),size-1);
    let c=max(vec3f(0.),textureLoad(image,p,0).rgb)*exposure;
    let l=dot(c,vec3f(.24,.67,.09));
    result+=c*smoothstep(.63,2.35,l)/(1.+.036*l);
  }
  return .25*result;
}`)

// Single scattering in the sea spray layer. March from the eye to the
// first resolved surface and project each step onto the static sun map.
// Depth and sun use view space. Reconstruct metres before integration.
const shafts=wgslFn(`fn marineMist(st:vec2f,depths:texture_depth_multisampled_2d,projection:vec3f,
    world:mat4x4f,sun:vec3f,originZ:f32,layer:vec3f,scatter:vec3f,heights:texture_2d<f32>,smp:sampler)->vec4f{
  let size=vec2f(textureDimensions(depths));
  let depth=textureLoad(depths,vec2i(st*size),0);
  let z=projection.x/(1.-depth*projection.y);
  let slope=(st-.5)*size*projection.z;
  let ray=vec3f(slope.x,-slope.y,-1.);
  let heading=normalize(ray);
  let delta=(world*vec4f(heading,0.)).xyz;
  let key=(world*vec4f(sun,0.)).xyz;
  let ds=min(26.,z*length(ray))/32.;
  let phase=layer.z+.048*pow(1.065-dot(heading,sun),-1.5);
  var incident=0.;
  var transmit=1.;
  for(var i=0;i<32;i++){
    let p=world[3].xyz+delta*(f32(i)+.5)*ds;
    let uv=(p.xz-key.xz*(p.y/key.y)+vec2f(24.,-originZ))/64.;
    let top=textureSampleLevel(heights,smp,uv,0.).r*22.-2.;
    let margin=min(uv,1.-uv);
    let lit=1.-smoothstep(-.04,.21,top-p.y)*smoothstep(0.,.04,min(margin.x,margin.y));
    let opacity=1.-exp(-layer.x*ds*exp(-.33*max(0.,p.y-layer.y)));
    incident+=transmit*lit*opacity;
    transmit*=1.-opacity;
  }
  let sky=vec3f(.24,.31,.39)*(1.-transmit);
  return vec4f(sky+scatter*phase*incident,transmit);
}`)

const develop=wgslFn(`fn film(st:vec2f,image:texture_2d<f32>,glow:texture_2d<f32>,smp:sampler,
    depths:texture_depth_multisampled_2d,projection:vec3f,sun:vec3f,exposure:f32,contact:f32,mist:vec4f)->vec3f{
  let size=vec2i(textureDimensions(image,0));
  let p=vec2i(st*vec2f(size));
  let c=max(vec3f(0.),textureLoad(image,p,0).rgb);
  let z=projection.x/(1.-textureLoad(depths,p,0)*projection.y);
  var occlusion=0.;
  if(contact>.5 && z<56.){
    // Opposing horizons cancel on an inclined plane. Fade unrelated
    // foreground silhouettes out over a finite radius in view space.
    let metre=z*projection.z;
    let radius=clamp(.26/metre,4.,22.);
    for(var i=0;i<8;i++){
      let angle=f32(i)*1.2;
      let delta=vec2i(round(vec2f(cos(angle),sin(angle))*(1.5+radius*pow(f32(i)/7.,2.))));
      let run=length(vec2f(delta))*metre;
      let a=textureLoad(depths,clamp(p-delta,vec2i(0),size-1),0);
      let b=textureLoad(depths,clamp(p+delta,vec2i(0),size-1),0);
      let dz=z-projection.x/(1.-vec2f(a,b)*projection.y);
      let horizon=dz*inverseSqrt(dz*dz+run*run);
      let angleSum=horizon.x+horizon.y;
      let range=max(0.,max(dz.x,dz.y));
      occlusion+=max(0.,angleSum-.076)*(1.-smoothstep(.084,.52,range));
    }
    occlusion*=.073*(1.-smoothstep(20.,56.,z));
    // March only the last few centimetres of the shadow ray. The
    // projected offset includes the changing perspective along the ray.
    if(z>.25 && z<32. && dot(sun,sun)>.5){
      let slope=vec2f(sun.x,-sun.y)+(st-.5)*vec2f(size)*projection.z*sun.z;
      var shadow=0.;
      for(var j=1;j<=10;j++){
        let distanceM=.022*f32(j);
        let test=z-sun.z*distanceM;
        let q=p+vec2i(round(slope*(distanceM/(projection.z*test))));
        let sampleZ=projection.x/(1.-textureLoad(depths,clamp(q,vec2i(0),size-1),0)*projection.y);
        let gap=test-sampleZ;
        let bias=.005+metre*1.5+.31*distanceM;
        let blocked=smoothstep(bias,bias+.018,gap)*(1.-smoothstep(.13,.34,gap));
        shadow+=blocked*(1.-.057*f32(j));
      }
      occlusion+=.43*(1.-exp(-.51*shadow))*(1.-smoothstep(17.,32.,z));
    }
  }
  // Small achromatic point spread function, plus two scales of
  // internal scattering. No frame history, including on camera cuts.
  var halo=vec3f(0.);
  let pixel=1./vec2f(size);
  var neighbours=vec3f(0.);
  for(var i=0;i<4;i++){
    let axis=vec2i(i%2*2-1,i/2*2-1);
    let d=vec2f(axis);
    let offset=vec2i(axis.x+axis.y,axis.x-axis.y)/2;
    neighbours+=textureLoad(image,clamp(p+offset,vec2i(0),size-1),0).rgb;
    halo+=textureSampleLevel(glow,smp,st+d*pixel*3.,1.5).rgb*.0065;
    halo+=textureSampleLevel(glow,smp,st+d*pixel*15.,4.).rgb*.004;
  }
  let r=st-.5;
  let falloff=1.-.32*dot(r,r);
  let scene=mix(c,min(neighbours*.25,c+1.),.146);
  let through=scene*(1.-min(.52,occlusion))*mist.a+mist.rgb;
  let x=max(vec3f(0.),(through*exposure+halo)*falloff);
  // Smooth toe and asymptotic shoulder in linear display light. Blend
  // towards a common gain in the toe to hold blue-green shadow detail.
  let l=dot(x,vec3f(.2126,.7152,.0722));
  let gain=(x+.016)/(x*(x+.305)+.078);
  let grey=(l+.016)/(l*(l+.305)+.078);
  let mapped=x*mix(gain,vec3f(grey),.29*(1.-smoothstep(.08,.54,l)));
  return mix(mapped,vec3f(l*grey),.055+.17*smoothstep(.75,3.5,l));
}`)

function quad(node:Node<'vec4'>){
  const material=new NodeMaterial()
  material.fragmentNode=node
  material.depthTest=material.depthWrite=false
  return new QuadMesh(material) as QuadMesh & {material:NodeMaterial}
}

export function createFinish(renderer:WebGPURenderer){
  const frame=new RenderTarget(1,1,{type:HalfFloatType,samples:4,depthTexture:new DepthTexture(1,1)})
  const scatter=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false,
    generateMipmaps:true,minFilter:LinearMipmapLinearFilter})
  const size=new Vector2(),projection=uniform(new Vector3()),exposure=uniform(1)
  const sun=uniform(new Vector3()),contact=uniform(1)
  const image=texture(frame.texture),glow=texture(scatter.texture)
  const lights=quad(vec4(gather({st:uv(),image,exposure}) as Node<'vec3'>,1))
  const world=uniform(new Matrix4()),depths=texture(frame.depthTexture!)
  function print(mist:Node<'vec4'>){
    const color=develop({st:uv(),image,glow,smp:glow,depths,projection,sun,exposure,contact,mist}) as Node<'vec3'>
    return quad(renderOutput(vec4(color,1),NoToneMapping,renderer.outputColorSpace))
  }
  const output=print(vec4(0,0,0,1))
  let air:{map:DataTexture,output:typeof output}|undefined
  return {
    render(camera:PerspectiveCamera,id:StudyID,sky:string,draw:()=>void,sunDepth?:DataTexture){
      if(air&&air.map!==sunDepth){
        air.output.material.dispose()
        air=undefined
      }
      if(sunDepth&&!air){
        const heights=texture(sunDepth)
        // Extinction per metre, spray layer height and diffuse return.
        const [layer,scatter]=[vec3(.009,0,0),vec3(2.48,1.14,.28)]
        const originZ=float(shadowOriginZ(new Vector3(...keys[id]!)))
        const mist=shafts({st:uv(),depths,world,projection,sun,originZ,layer,scatter,heights,smp:heights}) as Node<'vec4'>
        air={map:sunDepth,output:print(mist)}
      }
      renderer.getDrawingBufferSize(size)
      frame.setSize(size.x,size.y)
      scatter.setSize(Math.ceil(size.x/2),Math.ceil(size.y/2))
      projection.value.set(camera.near,1-camera.near/camera.far,2/(size.y*camera.projectionMatrix.elements[5]))
      // The translucent breaker writes depth to mask spray. Its fading
      // edge must not cast a contact shadow across the surface below.
      contact.value=id==='surf'?0:1
      exposure.value=2**(id==='offshore'?sky==='sunset'?-.32:sky==='day'?-.15:.06:stops[id]??0)
      const tone=renderer.toneMapping,space=renderer.outputColorSpace
      const previous=renderer.getRenderTarget()
      const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
      try{
        renderer.toneMapping=NoToneMapping
        renderer.outputColorSpace=LinearSRGBColorSpace
        renderer.setRenderTarget(frame)
        draw()
        const key=keys[id]
        if(key)sun.value.fromArray(key).transformDirection(camera.matrixWorldInverse)
        else sun.value.set(0,0,0)
        renderer.setRenderTarget(scatter)
        lights.render(renderer)
        renderer.setRenderTarget(null)
        if(air){
          world.value.copy(camera.matrixWorld)
          air.output.render(renderer)
        }else output.render(renderer)
      }finally{
        renderer.setRenderTarget(previous,face,level)
        renderer.toneMapping=tone
        renderer.outputColorSpace=space
      }
    },
    dispose(){
      frame.dispose()
      scatter.dispose()
      air?.output.material.dispose()
      lights.material.dispose()
      output.material.dispose()
    },
  }
}
