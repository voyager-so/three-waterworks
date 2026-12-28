import { ACESFilmicToneMapping, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import { createOcean, initWaterRenderer, oceanPreset } from 'three-waterworks'

const renderer = await initWaterRenderer(new WebGPURenderer({ antialias: true }))
renderer.toneMapping = ACESFilmicToneMapping
const scene = new Scene()
const camera = new PerspectiveCamera(48, 1, .1, 1500)
camera.position.set(0, 1.75, 9)
camera.lookAt(-8, 0, -6)
document.body.append(renderer.domElement)
const ocean = createOcean(scene, oceanPreset('sunset', 'ultra'))
const resize = () => {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
window.addEventListener('resize', resize)
let last = performance.now()
renderer.setAnimationLoop(now => {
  ocean.step(renderer, Math.min(.05, Math.max(0, (now - last) / 1000)))
  renderer.render(scene, camera)
  last = now
})
