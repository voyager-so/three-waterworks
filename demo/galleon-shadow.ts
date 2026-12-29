import {DepthTexture, DoubleSide, Matrix4, MeshBasicNodeMaterial, OrthographicCamera, RenderTarget,
  Vector3, WebGPUCoordinateSystem, type Group, type Mesh, type Node, type WebGPURenderer} from 'three/webgpu'
import {positionWorld, texture, uniform, vec4, wgslFn} from 'three/tsl'

// Compare a rotated disc in the light's orthographic projection. The
// centre tap is biased a few centimetres behind the illuminated surface.
const occlusion=wgslFn(`fn shipShadow(projected:vec4f,depth:texture_depth_2d)->f32{
  let uv=projected.xy*vec2f(.5,-.5)+.5;
  if(projected.z>=1. || projected.z<=0. || any(abs(uv-.5)>vec2f(.495))){return 1.;}
  let size=vec2f(textureDimensions(depth));
  let p=uv*size;
  var covered=0.;
  for(var i=0;i<12;i++){
    let a=f32(i)*2.4;
    let q=p+vec2f(cos(a),sin(a))*sqrt(f32(i))*.88;
    let z=textureLoad(depth,vec2i(q),0);
    covered+=smoothstep(.00054,.0021,projected.z-z);
  }
  return 1.-covered/12.*(1.-smoothstep(.78,.98,projected.z));
}`)

export function rigShadow(root:Group){
  const camera=new OrthographicCamera(-26,26,26,-26,1,81)
  camera.coordinateSystem=WebGPUCoordinateSystem
  camera.updateProjectionMatrix()
  const projection=uniform(new Matrix4())
  const target=new RenderTarget(1536,1536,{depthTexture:new DepthTexture(1536,1536)})
  const center=new Vector3()
  const light=occlusion(projection.mul(vec4(positionWorld,1)),texture(target.depthTexture!)) as Node<'float'>
  const casters=new Map<MeshBasicNodeMaterial,MeshBasicNodeMaterial>()
  const restore=new Map<Mesh,MeshBasicNodeMaterial>()
  return {
    light,
    draw(renderer:WebGPURenderer,sun:Vector3){
      center.copy(root.position)
      center.y+=11
      camera.position.copy(center).addScaledVector(sun,41)
      camera.lookAt(center)
      camera.updateMatrixWorld()
      projection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      const saved=renderer.getRenderTarget()
      try{
        for(const obj of root.children){
          const mesh=obj as Mesh
          const material=mesh.material as MeshBasicNodeMaterial
          if(material.transparent){
            if(mesh.visible){
              mesh.visible=false
              restore.set(mesh,material)
            }
            continue
          }
          let caster=casters.get(material)
          if(!caster){
            caster=new MeshBasicNodeMaterial({side:DoubleSide,colorWrite:false})
            caster.positionNode=material.positionNode
            casters.set(material,caster)
          }
          restore.set(mesh,material)
          mesh.material=caster
        }
        renderer.setRenderTarget(target)
        renderer.render(root,camera)
      }finally{
        renderer.setRenderTarget(saved)
        for(const [mesh,material] of restore){
          mesh.material=material
          if(material.transparent)mesh.visible=true
        }
        restore.clear()
      }
    },
    dispose(){
      for(const material of casters.values())material.dispose()
      target.dispose()
    },
  }
}
