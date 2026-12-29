import {
  AdditiveBlending, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, Vector3, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld,
  uniform, uv, varying, wgslFn,
} from 'three/tsl'
import { lighthouseHeading, lighthouseLamp } from './lighthouse'

/** Project a line of Gaussian volumes. Spacing follows the optical spread
 * so both the near and distant shaft have nearly constant overlap. The
 * quadrature weight ds/(sqrt(2pi)*sigma) yields unit side-on density. */
export function beamSlices(){
  const count=112,range=184,start=.74
  const source=.238,spread=.0226
  const step=Math.log((source+spread*range)/(source+spread*start))/count
  const slices=new InstancedBufferAttribute(new Float32Array((count+1)*4),4)
  for(let i=0;i<count;i++){
    const sigma=(source+spread*start)*Math.exp((i+.5)*step)
    const s=(sigma-source)/spread
    const ds=2*Math.sinh(step*.5)*sigma/spread
    // The illuminated volume grows as sigma². Its side projection grows
    // as sigma. Lay extinction over the remaining inverse-width falloff.
    const loss=source/sigma*Math.exp(-s*.008)*Math.max(0,Math.min(1,(range-s)*.028))
    slices.setXYZW(i,s,sigma,loss*ds/(Math.sqrt(2*Math.PI)*sigma),0)
  }
  // A separate low-energy aerosol lobe around the actual glass housing.
  slices.setXYZW(count,0,1.08,1,1)
  return slices
}

const scatter=wgslFn(`fn beamScatter(q:vec3f,slice:vec4f,lamp:vec3f,axis:vec3f,cam:mat4x4f,eye:vec3f)->vec4f{
  let center=lamp+axis*slice.x;
  let towardEye=eye-center;
  let distanceToEye=max(.001,length(towardEye));
  let view=towardEye/distanceToEye;
  let mu=clamp(dot(view,axis),-1.,1.);
  let forward=max(.0,mu);
  // Henyey-Greenstein with a weak isotropic background from multiple
  // scattering. Limit the gain near axial views, where many slices overlap.
  let g=.46;
  let phase=(1.-g*g)*inverseSqrt(pow(1.+g*g-2.*g*mu,3.));
  let projection=sqrt(max(.004,1.-mu*mu));
  let gain=(.49+.78*phase)*(.038+.96*projection);
  let visibility=exp(-.0054*distanceToEye)*smoothstep(.29,1.74,distanceToEye);
  let halo=slice.w>.5;
  let fog=select(.369*gain*slice.z,.047+.216*pow(forward,6.)+.39*pow(forward,73.),halo);
  let offset=(cam[0].xyz*q.x+cam[1].xyz*q.y)*slice.y*6.48;
  return vec4f(center+offset+view*select(0.,.93,halo),fog*visibility);
}`)

const fleck=wgslFn(`fn beamMist(p:vec3f,uv:vec2f,t:f32,halo:f32)->f32{
  let q=(uv-.5)*6.48;
  let d2=dot(q,q);
  let wind=p.xz-t*vec2f(4.8,3.6);
  let drift=sin(dot(wind,vec2f(.38,.19))+.27*p.y);
  let wave=sin(dot(wind,vec2f(.52,-.58))+.54*p.y+.97*drift);
  let veil=.97+.148*drift+.116*wave+.056*sin(.72*wind.y+1.56*p.y-.58*wave);
  let kernel=exp(-.5*d2)*(1.-smoothstep(7.,10.49,d2));
  let aureole=kernel*(.38+.62*exp(-1.18*d2));
  return mix(kernel*veil,aureole,halo);
}`)

/** Transparent shaft only. The tower owns the rotating glass optic and
 * an external sea shader can use the same angle to light the water. */
export function createLighthouseBeam(scene:Scene,gain=1){
  const g=new InstancedBufferGeometry(),plane=new PlaneGeometry()
  const slices=beamSlices()
  g.setAttribute('position',plane.attributes.position)
  g.setAttribute('uv',plane.attributes.uv)
  g.setIndex(plane.index)
  g.setAttribute('beamSlice',slices)
  g.instanceCount=slices.count
  const axis=uniform(new Vector3(0,0,1)),clock=uniform(0)
  const slice=attribute('beamSlice','vec4')
  const glow=scatter({q:positionGeometry,slice,lamp:uniform(lighthouseLamp.clone()),
    axis,cam:cameraWorldMatrix,eye:cameraPosition}) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({
    color:0xffcf83,transparent:true,depthWrite:false,blending:AdditiveBlending,fog:false,
  })
  material.positionNode=glow.xyz
  const density=fleck({p:positionWorld,uv:uv(),t:clock,halo:varying(slice.w)}) as Node<'float'>
  material.opacityNode=density.mul(varying(glow.w)).mul(gain)
  const beam=new Mesh(g,material)
  beam.frustumCulled=false
  beam.name='Beacon in sea mist'
  beam.renderOrder=2
  scene.add(beam)
  let disposed=false
  return {
    update(t:number){
      if(disposed)throw Error('Beacon beam disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid beacon clock')
      const a=lighthouseHeading(t)
      axis.value.set(Math.sin(a),0,Math.cos(a))
      clock.value=t
    },
    dispose(){
      if(disposed)return
      disposed=true
      beam.removeFromParent()
      g.dispose()
      material.dispose()
    },
  }
}
