import {createOcean, oceanPreset, type WaterQuality} from 'three-waterworks'
import {Mesh, MeshStandardMaterial, PlaneGeometry, type WebGPURenderer} from 'three/webgpu'
import type {world} from './world'

export function water({scene, camera, lighting}: ReturnType<typeof world>, quality: WaterQuality,
    options: {swellScale?: number} = {}) {
  camera.position.set(0, 2.6, 6)
  camera.lookAt(0, 0, -1)
  const sand = new Mesh(new PlaneGeometry(90, 90), new MeshStandardMaterial({color: 0xffdba4}))
  sand.rotation.x = -Math.PI / 2
  sand.position.y = -1.7
  scene.add(sand)
  const sea = createOcean(scene, {...oceanPreset('tropical', quality), ...options, transmission: true, lighting})
  let next = 0
  return {
    step(renderer: WebGPURenderer, dt: number) {
      if (sea.time >= next) {
        sea.splash(1.7 * Math.sin(next), 0, 1.3)
        next += 2.5
      }
      sea.step(renderer, dt)
    },
    dispose() {
      sea.dispose()
      sand.geometry.dispose()
      sand.material.dispose()
    },
  }
}
