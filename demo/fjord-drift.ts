import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, type Node, type Scene, type Vector3 } from 'three/webgpu'
import { attribute, cameraWorldMatrix, positionGeometry, uniform, uv, varying, wgslFn } from 'three/tsl'

const loft=wgslFn(`fn snowStream(p:vec3f,peak:vec3f,seed:vec4f,
  cam:mat4x4f,t:f32)->vec4f{
  let life=1.87+seed.y*2.56;
  let age=fract(t/life+seed.x);
  let length=age*life;
  let puff=sin(3.141592*age);
  let gust=.61+.39*sin(1.46*t+.72*peak.y+.36*peak.z);
  let size=(.87+2.23*age+.65*seed.z);
  let rise=(1.37+1.54*seed.w)*puff+age*1.21;
  let along=vec3f(.89,.0,-.46);
  let center=peak+along*length*(3.6+2.38*seed.z)+vec3f(0.,rise+.22,2.91*(seed.y-.5));
  let stretch=vec2f(dot(along,cam[0].xyz),dot(along,cam[1].xyz));
  let q=p.xy+stretch*dot(p.xy,stretch)*(1.57+1.43*seed.w);
  let offset=size*(q.x*cam[0].xyz+q.y*cam[1].xyz);
  return vec4f(center+offset,puff*gust*.147);
}`)

const density=wgslFn(`fn snowVeil(uv:vec2f,seed:vec4f,t:f32)->f32{
  let q=uv-.5;
  let warp=sin(18.*q.x+7.*seed.w-2.6*t);
  let strand=sin(26.*q.y+4.17*q.x+warp+seed.z*13.);
  return (1.-smoothstep(0.,.243,dot(q,q)))*(.71+.28*strand);
}`)

/** Detached wind plumes from the higher summits. Positions use the
 * absolute clock, so pausing or seeking never resets a particle pool. */
export function ridgeDrift(scene:Scene,peaks:readonly Vector3[]){
  const g=new InstancedBufferGeometry()
  const plane=new PlaneGeometry()
  g.setAttribute('position',plane.attributes.position)
  g.setAttribute('uv',plane.attributes.uv)
  g.setIndex(plane.index)
  const count=peaks.length*13
  const peak=new InstancedBufferAttribute(new Float32Array(count*3),3)
  const seed=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let state=8523
  const rand=()=> (state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296
  for(let i=0;i<count;i++){
    const p=peaks[Math.floor(i/13)]
    peak.setXYZ(i,p.x,p.y,p.z)
    seed.setXYZW(i,((i%13)+rand())/13,rand(),rand(),rand())
  }
  g.setAttribute('summit',peak)
  g.setAttribute('plume',seed)
  g.instanceCount=count
  const t=uniform(0)
  const r=attribute('plume','vec4')
  const stream=loft({p:positionGeometry,peak:attribute('summit','vec3'),seed:r,
    cam:cameraWorldMatrix,t}) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,color:0xfff7f2})
  material.positionNode=stream.xyz
  const feather=density({uv:uv(),seed:varying(r),t}) as Node<'float'>
  material.opacityNode=feather.mul(varying(stream.w))
  const mesh=new Mesh(g,material)
  mesh.name='Ridge spindrift'
  mesh.frustumCulled=false
  scene.add(mesh)
  return {
    update(time:number,enabled:boolean){t.value=time;mesh.visible=enabled},
    dispose(){mesh.removeFromParent();g.dispose();material.dispose()},
  }
}
