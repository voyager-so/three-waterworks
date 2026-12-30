import {imageAsset} from './first-assets'
import {opening} from './preload'
import {
  Color,DataTexture,DepthTexture,LinearFilter,HalfFloatType,LinearMipmapLinearFilter,Matrix4,Mesh,OrthographicCamera,
  RenderTarget,RepeatWrapping,Scene,SRGBColorSpace,Texture,Vector3,WebGPUCoordinateSystem,
  type Camera,MeshBasicNodeMaterial,type Node,type Object3D,type WebGPURenderer,
} from 'three/webgpu'
import {cameraPosition,positionWorld,texture,uniform,varying,wgsl,wgslFn} from 'three/tsl'
import {swellWGSL} from '../src/waves'

const slope=wgslFn(`fn shoalSlope(p:vec2f,t:f32)->vec2f{
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  return swell.yz;
}`)

// The straight-on view of the boat includes its submerged silhouette,
// off-screen rig and the space between the rudder and square transom.
// Intersect the first depth layer from each water fragment. Refine the
// crossing and reject steps through empty space behind a thin edge.
const body=wgsl(`
fn rigRay(o:vec3f,d:vec3f,range:f32,z:texture_depth_2d,rgb:texture_2d<f32>,s:sampler)->vec4f{
  let size=vec2f(textureDimensions(z));
  var lo=0.;
  for(var i=1;i<=13;i++){
    let u=f32(i)/13.;
    var hi=range*u*u;
    let q=o+d*hi;
    if(any(abs(q.xy)>vec2f(1.))){break;}
    let at=q.xy*vec2f(.5,-.5)+.5;
    let front=textureLoad(z,vec2i(at*size),0);
    if(q.z>=front && q.z-front<.016+(hi-lo)*abs(d.z)){
      for(var j=0;j<3;j++){
        let mid=.5*(lo+hi);
        let p=o+d*mid;
        let uv=p.xy*vec2f(.5,-.5)+.5;
        if(p.z>=textureLoad(z,vec2i(uv*size),0)){hi=mid;}else{lo=mid;}
      }
      let hit=o+d*hi;
      let uv=hit.xy*vec2f(.5,-.5)+.5;
      let delta=hit.z-textureLoad(z,vec2i(uv*size),0);
      let value=textureSampleLevel(rgb,s,uv,clamp(.91+hi*.94,.0,4.7));
      let coverage=1.-smoothstep(.005,.019,delta);
      return vec4f(value.rgb,coverage*value.a);
    }
    lo=hi;
  }
  return vec4f(0.);
}
fn shoalDepth(p:vec2f)->f32{
  return 4.5-.39*sin(.48*p.x+.28*p.y+cos(.61*p.y))-.16*sin(.83*p.y-.73*p.x);
}`)
const bed=wgslFn(`fn shoalLight(p:vec3f,eye:vec3f,s:vec2f,normal:vec3f,project:mat4x4f,sea:vec3f,
    stones:texture_2d<f32>,smp:sampler,depth:texture_depth_2d,hull:texture_2d<f32>,linear:sampler,
    mirror:f32,t:f32)->vec3f{
  let view=normalize(eye-p);
  let broad=normalize(vec3f(-s.x,1.,-s.y));
  let ray=refract(-view,normalize(mix(broad,normal,.46)),1./1.333);
  // Resolve the ray in the wave frame. Cross-slope differences scatter
  // the outline, while pitch spreads the image along the viewing axis.
  let forward=view.xz/max(.01,length(view.xz));
  let tilt=normal.xz-broad.xz;
  let k=vec3f(dot(p.xz,vec2f(4.,12.)),dot(p.xz,vec2f(-18.,7.)),dot(p.xz,vec2f(21.,13.)));
  let phase=k-t*sqrt(vec3f(12.65,19.31,24.70)*9.81);
  let packet=cos(phase)*(1.-smoothstep(vec3f(.35),vec3f(2.1),fwidth(k)));
  let toe=packet.x*vec2f(.024,.072)+packet.y*vec2f(-.049,.019)+packet.z*vec2f(.038,.024);
  let slope=broad.xz+.69*tilt+toe+.55*forward*dot(forward,toe);
  let facet=normalize(vec3f(slope.x,mix(broad.y,normal.y,.69),slope.y));
  let reflected=reflect(-view,facet);
  let scatter=length(fwidth(reflected));
  let facing=saturate(dot(normal,view));
  let fresnel=.021+.979*pow(1.-facing,5.);
  // Iterate the intersection with the gently varying bottom. Filter the
  // refracted footprint before combining extinction and diffuse return.
  let path=ray.xz/max(.2,-ray.y);
  let guess=p.xz+path*(p.y+shoalDepth(p.xz));
  let travel=(p.y+shoalDepth(guess))/max(.2,-ray.y);
  let hit=p.xz+ray.xz*travel;
  let gravel=textureSample(stones,smp,hit*.218).rgb;
  let bank=textureSample(stones,smp,hit.yx*.048).rgb;
  let visibility=smoothstep(.27,.8,view.y)*smoothstep(.2,.72,facing)*(1.-smoothstep(18.,30.,length(hit)));
  let beer=exp(-vec3f(.64,.41,.44)*travel);
  let sand=gravel*(bank*2.1+.28);
  var color=sea+visibility*beer*sand*(1.-fresnel);
  let origin=(project*vec4f(p,1.)).xyz;
  let border=(1.-smoothstep(.78,.99,abs(origin.x)))*smoothstep(.07,.22,origin.z);
  if(border>0. && origin.z<.67){
    if(origin.z>.28){
      let below=rigRay(origin,(project*vec4f(ray,0.)).xyz,2.1,depth,hull,linear);
      let wet=below.rgb*vec3f(.34,.68,.73)+vec3f(.003,.048,.057);
      color=mix(color,wet,below.a*(1.-fresnel)*.78*border);
    }
    if(mirror>0. && reflected.y>0.){
      let above=rigRay(origin,(project*vec4f(reflected,0.)).xyz,10.,depth,hull,linear);
      // Replace the reflected fraction, preserving the transmitted light.
      // A footprint spanning several short waves loses directional contrast.
      let contrast=1./(1.+3.9*scatter);
      let near=smoothstep(.0,.12,reflected.y)*(1.-smoothstep(.42,.64,origin.z));
      let weight=above.a*near*border*contrast;
      let returnLight=above.rgb*(.048+1.06*fresnel);
      color=mix(color,color*(1.-fresnel)+returnLight,weight);
    }
  }
  return color;
}`,[body])

export function sailBed(material:MeshBasicNodeMaterial,scale:number,root:Object3D,reflections:boolean,normal:Node<'vec3'>){
  const t=uniform(0),project=uniform(new Matrix4())
  const url=new URL('./assets/bay-pebbles.webp',import.meta.url)
  const map=new DataTexture(new Uint8Array([124,121,107,255]),1,1)
  map.magFilter=map.minFilter=LinearFilter
  map.needsUpdate=true
  map.colorSpace=SRGBColorSpace
  map.wrapS=map.wrapT=RepeatWrapping
  const target=new RenderTarget(1024,1280,{type:HalfFloatType,generateMipmaps:true,
    minFilter:LinearMipmapLinearFilter,depthTexture:new DepthTexture(1024,1280)})
  const camera=new OrthographicCamera(-5.2,5.2,6.5,-6.5,.1,24.1)
  camera.coordinateSystem=WebGPUCoordinateSystem
  camera.updateProjectionMatrix()
  const scene=new Scene(),clear=new Color(),center=new Vector3()
  // Proxies borrow the visible rig's geometry, transforms and live shaders.
  root.traverse(part=>{
    if(!(part instanceof Mesh)||part.material.transparent)return
    // The local ray pass owns the rig. The ocean's flat mirror camera
    // sits below sea level and should capture just the scenery behind it.
    if(reflections&&part.material instanceof MeshBasicNodeMaterial)part.material.maskNode=cameraPosition.y.greaterThanEqual(0)
    const proxy=new Mesh(part.geometry,part.material)
    proxy.matrixAutoUpdate=false
    proxy.matrix=part.matrixWorld
    scene.add(proxy)
  })
  const image=texture(map),hull=texture(target.texture)
  let disposed=false
  opening(imageAsset(url).then(bitmap=>{
    if(disposed)return
    const surface=new Texture(bitmap)
    surface.needsUpdate=true
    surface.colorSpace=SRGBColorSpace
    surface.wrapS=surface.wrapT=RepeatWrapping
    image.value=surface
    map.dispose()
  },()=>{}))
  const swell=slope(positionWorld.xz,t) as Node<'vec2'>
  material.colorNode=bed(positionWorld,cameraPosition,varying(swell.mul(scale)),normal,project,material.colorNode!,
    image,image,texture(target.depthTexture!),hull,hull,Number(reflections),t) as Node<'vec3'>
  return {
    render(renderer:WebGPURenderer,eye:Camera,time:number){
      t.value=time
      root.updateWorldMatrix(true,true)
      center.copy(root.position)
      center.y=4
      const offset=camera.position.subVectors(eye.position,center)
      offset.y=0
      if(offset.lengthSq()<.0001)offset.z=1
      offset.setLength(12.1).add(center)
      camera.lookAt(center)
      camera.updateMatrixWorld()
      project.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      const previous=renderer.getRenderTarget(),alpha=renderer.getClearAlpha()
      renderer.getClearColor(clear)
      try{
        renderer.setClearColor(0,0)
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
      }finally{
        renderer.setRenderTarget(previous)
        renderer.setClearColor(clear,alpha)
      }
    },
    dispose(){disposed=true;image.value.dispose();target.dispose()},
  }
}
