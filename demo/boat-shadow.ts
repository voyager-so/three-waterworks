import {
  DepthTexture,DoubleSide,Matrix4,Mesh,MeshBasicMaterial,MeshBasicNodeMaterial,
  OrthographicCamera,RenderTarget,Scene,Vector3,WebGPUCoordinateSystem,
  type Node,type Object3D,type WebGPURenderer,
} from 'three/webgpu'
import {normalWorld,positionWorld,texture,uniform,wgslFn} from 'three/tsl'

// A small sun camera travels with the hull. Filter comparisons, not
// depths, to preserve the shadows of stays thinner than a pixel.
const shade=wgslFn(`fn rigLight(p:vec3f,n:vec3f,sun:vec3f,m:mat4x4f,map:texture_depth_2d)->vec3f{
  let size=vec2f(textureDimensions(map));
  let normal=n*sign(dot(n,sun));
  let clip=m*vec4f(p+.009*normal+.003*sun,1.);
  let texel=(clip.xy*vec2f(.5,-.5)+.5)*size-.5;
  let cell=vec2i(floor(texel));
  let f=fract(texel);
  var light=0.;
  for(var j=-1;j<=2;j++){
    for(var i=-1;i<=2;i++){
      let w=max(vec2f(0.),2.-abs(vec2f(f32(i),f32(j))-f));
      let depth=textureLoad(map,cell+vec2i(i,j),0);
      light+=w.x*w.y*step(clip.z,depth);
    }
  }
  return mix(vec3f(.4,.5,.63),vec3f(1.),light/16.);
}`)

/** Render just the opaque moving pieces. Share the dynamic geometry
 * with the visible rig, including the current trim, pose and reef lines. */
export function boatShadow(root:Object3D,direction:Vector3){
  const sun=uniform(direction.clone().normalize()),matrix=uniform(new Matrix4())
  const camera=new OrthographicCamera(-4.5,4.5,7,-7,.1,26)
  camera.coordinateSystem=WebGPUCoordinateSystem
  camera.updateProjectionMatrix()
  const target=new RenderTarget(1536,2304,{depthTexture:new DepthTexture(1536,2304)})
  const light=shade(positionWorld,normalWorld,sun,matrix,texture(target.depthTexture!)) as Node<'vec3'>
  const scene=new Scene(),depth=new MeshBasicMaterial({side:DoubleSide,colorWrite:false})
  const parts:{mesh:Mesh,proxy:Mesh}[]=[]
  const shaded=new Set<MeshBasicNodeMaterial>()
  root.traverse(mesh=>{
    if(!(mesh instanceof Mesh)||mesh.material.transparent)return
    const proxy=new Mesh(mesh.geometry,depth)
    proxy.matrixAutoUpdate=false
    scene.add(proxy)
    parts.push({mesh,proxy})
    const paint=mesh.material
    if(paint instanceof MeshBasicNodeMaterial&&paint.colorNode&&!shaded.has(paint)){
      paint.colorNode=(paint.colorNode as Node<'vec3'>).mul(light)
      shaded.add(paint)
    }
  })
  const center=new Vector3()
  return {
    update(renderer:WebGPURenderer){
      root.updateWorldMatrix(true,true)
      for(const {mesh,proxy} of parts)proxy.matrix.copy(mesh.matrixWorld)
      center.set(0,3.7,0).applyMatrix4(root.matrixWorld)
      camera.position.copy(center).addScaledVector(sun.value,13)
      camera.lookAt(center)
      camera.updateMatrixWorld()
      matrix.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      const previous=renderer.getRenderTarget()
      try{
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
      }finally{renderer.setRenderTarget(previous)}
    },
    dispose(){target.dispose();depth.dispose()},
  }
}
