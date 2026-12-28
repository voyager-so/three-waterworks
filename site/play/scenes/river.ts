import {createRiverField, createRiverSpray, createRiverState, createRiverSurface, type WaterQuality} from 'three-waterworks'
import {Color as Sky, Fog, Mesh, MeshStandardMaterial, PlaneGeometry, type Scene as RiverScene, type WebGPURenderer} from 'three/webgpu'
import type {world} from './world'

// The standalone scene substitutes a simple stone channel for the wooded valley.
function channel(scene: RiverScene) {
  scene.background = new Sky(0xbddeed)
  scene.fog = new Fog(0xbddeed, 12, 36)
  const centerline = (z: number) => 3.9 * Math.sin(.14 * z + .45)
  function bed(x: number, z: number) {
    const bank = Math.min(4, ((x - centerline(z)) / 5) ** 4)
    const rock = (a: number, b: number) => Math.exp(-((x - a) ** 2 + (z - b) ** 2))
    return 1.5 - 3 * z / 64 + bank + 1.4 * (rock(1, 2) + rock(3, -2) + rock(-2, -6))
      + .14 * Math.sin(3 * x + z) * Math.cos(4 * z)
  }
  const ground = new PlaneGeometry(40, 80, 320, 640).rotateX(-Math.PI / 2)
  const p = ground.attributes.position
  for (let i = 0; i < p.count; i++) p.setY(i, bed(p.getX(i), p.getZ(i)))
  ground.computeVertexNormals()
  const stone = new MeshStandardMaterial({color: 0x827661})
  scene.add(new Mesh(ground, stone))
  return {bed, centerline, dispose() { ground.dispose(); stone.dispose() }}
}

export function water({scene, camera, lighting}: ReturnType<typeof world>, quality: WaterQuality, speed = 2, landscape = channel) {
  camera.position.set(6, 5.8, 12)
  camera.lookAt(0, 2, 0)
  const land = landscape(scene)
  const width = quality === 'low' ? 96 : 128
  const dx = 32 / width, height = width * 2
  const bottom = new Float32Array(width * height), stage = bottom.slice()
  for (let i = 0; i < bottom.length; i++) {
    const z = (Math.floor(i / width) + .5) * dx - 32
    bottom[i] = land.bed((i % width + .5) * dx - 16, z)
    stage[i] = 2.45 - 3 * z / 64
  }
  const field = createRiverField(createRiverState(bottom, stage, {velocityZ: speed}),
    {width, height, dx, inletStage: 3.6, inletSpeed: speed})
  const surface = createRiverSurface(scene, field, {
    lighting, grade: 3 / 64, stage: 2.45, centerline: land.centerline, reflections: quality !== 'low',
  })
  const spray = createRiverSpray(scene, field)
  return {
    step(renderer: WebGPURenderer, dt: number) {
      field.step(renderer, dt)
      spray.prepare(renderer, camera)
      surface.update(renderer, field.time)
      spray.update(renderer, field.time)
    },
    dispose() {
      spray.dispose()
      surface.dispose()
      field.dispose()
      land.dispose()
    },
  }
}
