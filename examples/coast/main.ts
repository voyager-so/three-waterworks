import {
  ACESFilmicToneMapping, DirectionalLight, HemisphereLight, Mesh, MeshStandardNodeMaterial,
  PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer,
} from 'three/webgpu'
import { mix, mx_noise_float, positionWorld, vec3 } from 'three/tsl'
import { createCoast, createOceanSky, initWaterRenderer } from 'three-waterworks'

const renderer = await initWaterRenderer(new WebGPURenderer({ antialias: true }))
renderer.toneMapping = ACESFilmicToneMapping
const scene = new Scene()
const camera = new PerspectiveCamera(49, 1, .1, 1500)
camera.position.set(7, 2.3, 11)
camera.lookAt(-5, .45, 3)
const sun = new DirectionalLight(0xffe4bd, 3.5)
sun.position.set(-8, 3.8, -3)
scene.add(sun, new HemisphereLight(0xd7ecff, 0xffd9a8, 1.25))
const sky = createOceanSky(scene, { style: 'day', lighting: { sun } })

// One height function supplies both the solver and the visible beach.
function bed(x: number, z: number) {
  const shore = 7 + 1.6 * Math.sin(x * .29) + .55 * Math.cos(x * .68)
  const reef = 1.65 * Math.exp(-((x + 4) ** 2 + 2 * (z - 2) ** 2) / 6)
  return .16 * (z - shore) + reef * (1 + .08 * Math.sin(5 * x + z))
}
const coast = createCoast(scene, bed, { quality: 'high', lighting: { sun, environment: sky.haze } })
const ground = new PlaneGeometry(112, 80, 560, 400).rotateX(-Math.PI / 2)
const p = ground.attributes.position
for (let i = 0; i < p.count; i++) p.setY(i, bed(p.getX(i), p.getZ(i)))
ground.computeVertexNormals()
const sand = new MeshStandardNodeMaterial()
const wet = coast.wetnessAt(positionWorld.xz)
const grain = mx_noise_float(positionWorld.mul(18)).mul(.11).add(1)
sand.colorNode = mix(vec3(.76,.54,.31), vec3(.32,.18,.095), wet).mul(grain)
sand.roughnessNode = wet.mul(-.62).add(.9)
scene.add(new Mesh(ground, sand))

function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
window.addEventListener('resize', resize)
// Give the first swell time to reach the beach.
for (let i = 0; i < 60; i++) coast.step(renderer, .05)
document.body.append(renderer.domElement)
let last = performance.now()
renderer.setAnimationLoop(now => {
  coast.step(renderer, Math.max(0, (now - last) / 1000))
  sky.update(renderer, coast.time)
  renderer.render(scene, camera)
  last = now
})
