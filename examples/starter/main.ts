import {
  ACESFilmicToneMapping, BoxGeometry, DirectionalLight, ExtrudeGeometry, Group,
  HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Plane,
  Raycaster, Scene, Shape, Vector2, Vector3, WebGPURenderer,
} from 'three/webgpu'
import { createHelm, createOcean, initWaterRenderer } from 'three-waterworks'

const hud = document.querySelector('output')!
const renderer = new WebGPURenderer({ antialias: true })
renderer.toneMapping = ACESFilmicToneMapping
try {
  await initWaterRenderer(renderer)
} catch (error) {
  hud.parentElement!.textContent = 'Open on localhost or HTTPS in a browser with WebGPU enabled.'
  throw error
}
document.body.append(renderer.domElement)
const scene = new Scene()
const camera = new PerspectiveCamera(49, 1, 0.1, 1000)
function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
window.addEventListener('resize', resize)

// Sea level is Y=0. The hull faces local +Z and stays inside the wake patch.
const ocean = createOcean(scene, { style: 'reef', reflections: true, foamHistory: true })
const helm = createHelm({ x: -9, z: 0, speed: 4.5, heading: 0 })
const boat = new Group()
const sun = new DirectionalLight(0xffefd2, 3)
sun.position.set(-6, 6.4, -4.8)
scene.add(boat, sun, new HemisphereLight(0xeaf8ff, 0x4e8596, 2))

// A little launch, modelled in metres with its waterline at the origin.
const hull = new Shape().moveTo(-.7, -2.2).lineTo(.7, -2.2).lineTo(.7, .95)
  .quadraticCurveTo(.6, 1.85, 0, 2.25).quadraticCurveTo(-.6, 1.85, -.7, .95).closePath()
const shell = new ExtrudeGeometry(hull, { depth: .63, bevelSize: .06, bevelThickness: .08 })
shell.rotateX(Math.PI / 2).translate(0, .37, 0)
boat.add(new Mesh(shell, new MeshStandardMaterial({ color: 0xf95112 })))
function box(color: number, w: number, h: number, d: number, y: number, z: number) {
  const part = new Mesh(new BoxGeometry(w, h, d), new MeshStandardMaterial({ color }))
  part.position.set(0, y, z)
  boat.add(part)
}
box(0xfff8e4, 1.25, .32, 2, .58, 0)
box(0x143447, 1.1, .52, 1.34, .98, .1)
box(0xfff8e4, 1.3, .1, 1.58, 1.28, .1)
box(0xf95112, .27, .16, .44, 1.41, .1)
box(0x172e39, .56, .8, .46, .26, -2.3)

const keys = new Set<string>()
let cruising = true
window.addEventListener('keydown', event => {
  if (/^(Key[WASD]|Arrow(Left|Right|Up|Down))$/.test(event.code)) {
    cruising = false
    keys.add(event.code)
  }
})
window.addEventListener('keyup', event => keys.delete(event.code))
window.addEventListener('blur', () => keys.clear())
const down = (letter: string, arrow: string) => Number(keys.has(letter) || keys.has(arrow))

// Estimate the impact point on the horizontal mean-water plane.
const ray = new Raycaster(), plane = new Plane(new Vector3(0, 1, 0)), hit = new Vector3()
renderer.domElement.addEventListener('pointerdown', event => {
  const cursor = new Vector2(2 * event.clientX / innerWidth - 1, 1 - 2 * event.clientY / innerHeight)
  ray.setFromCamera(cursor, camera)
  if (ray.ray.intersectPlane(plane, hit)) ocean.splash(hit.x, hit.z, 1.5)
})

let previous = performance.now()
renderer.setAnimationLoop(now => {
  const dt = Math.min(.05, Math.max(0, (now - previous) / 1000))
  previous = now
  const pose = helm.step(renderer, dt, {
    throttle: cruising ? .415 : down('KeyW', 'ArrowUp') - down('KeyS', 'ArrowDown'),
    rudder: cruising ? .4 : down('KeyA', 'ArrowLeft') - down('KeyD', 'ArrowRight'),
  })
  ocean.step(renderer, dt, { boat: pose })

  const { x, z, heading, speed } = pose
  const u = Math.sin(heading), v = Math.cos(heading)
  // Span the hull to soften the effect of individual short crests.
  const bow = ocean.elevation(x + 1.6*u, z + 1.6*v)
  const stern = ocean.elevation(x - 1.6*u, z - 1.6*v)
  const across = ocean.elevation(x + .7*v, z - .7*u) - ocean.elevation(x - .7*v, z + .7*u)
  boat.position.set(x, (bow + stern) / 2, z)
  boat.rotation.set(Math.atan2(stern - bow, 3.2), heading, Math.atan2(across, 1.4), 'YXZ')
  camera.position.set(x - 7*u + 3*v, 3.3, z - 7*v - 3*u)
  camera.lookAt(x + 1.4*u, .45, z + 1.4*v)
  hud.value = (cruising ? 'CRUISE' : 'HELM') + '  /  ' + speed.toFixed(1) + ' m/s'
  renderer.render(scene, camera)
})
