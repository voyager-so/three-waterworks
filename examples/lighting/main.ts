import {
  ACESFilmicToneMapping, Color, DirectionalLight, PerspectiveCamera, Scene,
  Vector3, WebGPURenderer, type Node,
} from 'three/webgpu'
import {
  cameraPosition, fog, mix, mx_fractal_noise_float, positionWorld, positionWorldDirection, rangeFogFactor,
  uniform, vec3,
} from 'three/tsl'
import { createOcean, initWaterRenderer } from 'three-waterworks'

const renderer=new WebGPURenderer({antialias:true})
renderer.toneMapping=ACESFilmicToneMapping
await initWaterRenderer(renderer)
document.body.append(renderer.domElement)

const scene=new Scene()
const camera=new PerspectiveCamera(48,1,.1,1000)
camera.position.set(0,1.65,7)
camera.lookAt(0,.6,-7)
function resize(){
  renderer.setSize(innerWidth,innerHeight)
  camera.aspect=innerWidth/innerHeight
  camera.updateProjectionMatrix()
}
resize()
window.addEventListener('resize',resize)

const sun=new DirectionalLight(0xffd7a6,1.2)
sun.position.set(0,.18,-1).normalize()
scene.add(sun,sun.target)
const direction=uniform(sun.position)
const radiance=uniform(new Color())
const haze=uniform(new Color())

// One linear HDR environment. Only the background needs a resolved solar
// disk because the water already evaluates a directional specular lobe.
function air(ray:Node<'vec3'>){
  const y=ray.y.max(0)
  const mu=ray.dot(direction).saturate()
  const cloud=mx_fractal_noise_float(ray.mul(vec3(3,14,3)),4).smoothstep(.02,.5)
  const blue=vec3(.023,.095,.29)
  const sky=mix(blue,haze.rgb.mul(.91),cloud.mul(.7))
  return mix(haze.rgb,sky,y.mul(6).negate().exp().oneMinus())
    .add(radiance.rgb.mul(mu.pow(20).mul(.26).add(mu.pow(380).mul(.9))))
}
const disk=positionWorldDirection.dot(direction).smoothstep(.99988,.99994)
scene.backgroundNode=air(positionWorldDirection).add(radiance.rgb.mul(disk).mul(35))
scene.fogNode=fog(air(positionWorld.sub(cameraPosition).normalize()),rangeFogFactor(14,125))

const lighting={
  sun,environment:air,deepColor:new Color(.003,.026,.049),
  scattering:new Color(.035,.21,.19),roughness:.028,foam:.55,
}
const ocean=createOcean(scene,{sky:false,lighting,style:'sunset',windRipples:true,swellScale:.76})
const dawn=new Color(1,.29,.085),day=new Color(1,.86,.62)
const horizon=new Color(.81,.29,.15),mist=new Color(.61,.86,1.02)
const east=new Vector3(1,0,0)
let last=0
renderer.setAnimationLoop(ms=>{
  const t=ms*.00023-1.23
  const height=.5+.5*Math.sin(t)
  sun.position.set(0,.055+.21*height,-1).addScaledVector(east,Math.min(.52,.31*camera.aspect)*Math.cos(t)).normalize()
  sun.color.copy(dawn).lerp(day,height)
  sun.intensity=.72+height
  radiance.value.copy(sun.color).multiplyScalar(sun.intensity)
  haze.value.copy(horizon).lerp(mist,height)
  ocean.step(renderer,Math.min(.05,(ms-last)/1000))
  last=ms
  renderer.render(scene,camera)
})
