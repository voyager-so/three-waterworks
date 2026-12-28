import {
  ACESFilmicToneMapping, BoxGeometry, DirectionalLight, ExtrudeGeometry, Group, HemisphereLight,
  Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Shape, Vector3, WebGPURenderer,
} from 'three/webgpu'
import {
  addInteraction, createFloat, createInteractionQueries, createOcean, initWaterRenderer, oceanPreset, type InteractionSample,
} from 'three-waterworks'

const renderer = await initWaterRenderer(new WebGPURenderer({ antialias: true }))
renderer.toneMapping = ACESFilmicToneMapping
document.body.append(renderer.domElement)
const scene = new Scene()
const camera = new PerspectiveCamera(49, 1, .15, 1500)
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
window.addEventListener('resize', resize)

const sun = new DirectionalLight(0xffe0ac, 3.6)
sun.position.set(2, 1.75, -10)
scene.add(sun, new HemisphereLight(0xe7f5ff, 0x487c85, 1.8))

// Replace this Group with gltf.scene. The imported hull should use metres and +Z forward.
const boat = new Group()
const crate = new Group()
scene.add(boat, crate)
boat.position.set(-8, -.02, -4)
crate.position.set(0, .02, -1.6)
function box(group: Group, color: number, w: number, h: number, d: number, x: number, y: number, z: number) {
  const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshStandardMaterial({ color }))
  mesh.position.set(x, y, z)
  group.add(mesh)
}
const outline = [[-.72,-2.15],[.72,-2.15],[.72,.84],[.46,1.65],[0,2.18],[-.46,1.65],[-.72,.84]] as const
const shape = new Shape()
shape.moveTo(...outline[0])
for (const [x, z] of outline.slice(1)) shape.lineTo(x, z)
shape.closePath()
const hull = new ExtrudeGeometry(shape, { depth: .6, bevelSize: .055, bevelThickness: .075 })
hull.rotateX(Math.PI / 2).translate(0, .33, 0)
boat.add(new Mesh(hull, new MeshStandardMaterial({ color: 0xe85b26 })))
box(boat, 0xffe7ba, 1.31, .12, 3.05, 0, .36, -.37)
box(boat, 0x143e52, 1.10, .55, 1.25, 0, .67, .14)
box(boat, 0xf8eed6, 1.32, .10, 1.46, 0, .97, .12)
box(boat, 0x19343d, .5, .62, .48, 0, .2, -2.28)
box(boat, 0xf8eed6, .045, .68, .045, .35, 1.19, -.2)
box(boat, 0xe65b26, .38, .19, .035, .52, 1.43, -.2)
box(crate, 0xb4773b, .9, .58, .78, 0, 0, 0)
for (const x of [-.32,.32]) {
  box(crate, 0xf3c17e, .1, .64, .83, x, 0, 0)
}
box(crate, 0x244b5b, .35, .018, .27, 0, .3, 0)

const launch = createFloat(boat, {
  mass: 465, dragCoefficient: .36, mask: outline,
  pontoons: [-.57,.57].flatMap(x => [-1.36,1.1].map(z => ({center: {x, y:.04, z}, radius:.39}))),
})
const cargo = createFloat(crate, {
  mass: 120,
  pontoons: [-.29,.29].flatMap(x => [-.25,.25].map(z => ({center: {x, y:0, z}, radius:.25}))),
})
const ocean = createOcean(scene, { ...oceanPreset('tropical', 'high'), lighting: { sun },
  mask: launch.mask, swellScale: .52, transmission: false, volumetricSky: true })
const queries = createInteractionQueries(ocean.simulation, { capacity: 8 })
const output = document.querySelector('output')!

// Latest completed GPU offset at each pontoon. Base swell is always sampled at the new position.
let readback: {points: Vector3[]; offsets: InteractionSample[]; time: number} | undefined
const wake = [0, 0]
function sample(offset: 0 | 4) {
  return (x: number, z: number, pontoon: number) => {
    const base = ocean.sample(x, z)
    const i = offset + pontoon
    const point = readback?.points[i]
    if (!readback || !point || ocean.time - readback.time > .18 || Math.hypot(x - point.x, z - point.z) > .85) return base
    const local = readback.offsets[i]
    wake[offset / 4] = Math.max(wake[offset / 4], Math.abs(local.height))
    return addInteraction(base, local)
  }
}
const sampleBoat = sample(0), sampleCrate = sample(4)

// Drive horizontal motion along a loop. Buoyancy still supplies heave, pitch, roll and local drift.
const heading = new Vector3(), up = new Vector3()
let previous = performance.now()
renderer.setAnimationLoop(now => {
  const dt = Math.min(.05, Math.max(0, (now - previous) / 1000))
  previous = now
  const angle = ocean.time * .52 - 1.42
  const targetX = 9 * Math.sin(angle), targetZ = -5 + 6 * Math.cos(angle)
  const vx = 4.68 * Math.cos(angle) + (targetX - boat.position.x) * 1.1
  const vz = -3.12 * Math.sin(angle) + (targetZ - boat.position.z) * 1.1
  const blend = 1 - Math.exp(-4 * dt)
  launch.velocity.x += (vx - launch.velocity.x) * blend
  launch.velocity.z += (vz - launch.velocity.z) * blend
  heading.set(0, 0, 1).applyQuaternion(boat.quaternion)
  const turn = Math.atan2(vx * heading.z - vz * heading.x, vx * heading.x + vz * heading.z)
  launch.angularVelocity.y += (turn * 3 - launch.angularVelocity.y) * blend

  ocean.step(renderer, dt, { boat: launch.wake() })
  wake.fill(0)
  launch.step(dt, sampleBoat)
  cargo.step(dt, sampleCrate)
  if (!queries.pending) {
    const points = [...launch.worldPontoons(), ...cargo.worldPontoons()].map(p => p.clone())
    const time = ocean.time
    void queries.sample(renderer, points).then(offsets => { readback = {points, offsets, time} }).catch(error => {
      void renderer.setAnimationLoop(null)
      output.value = error.message
    })
  }
  const target = boat.position.clone().lerp(crate.position, .48)
  camera.position.set(target.x - 5, 3.25, target.z + 10)
  camera.lookAt(target.x, 1.25, target.z)
  output.dataset.launchWake = String(wake[0])
  output.dataset.cargoWake = String(wake[1])
  output.dataset.upright = String(up.set(0, 1, 0).applyQuaternion(boat.quaternion).y)
  output.value = readback
    ? `Wake elevation • launch ${(wake[0] * 100).toFixed(1)} cm · cargo ${(wake[1] * 100).toFixed(1)} cm`
    : 'Sampling wake'
  renderer.render(scene, camera)
})
