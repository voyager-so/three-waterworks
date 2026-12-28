import {bluewaterPreset, createBluewater, type WaterQuality} from 'three-waterworks'
import type {WebGPURenderer} from 'three/webgpu'
import type {world} from './world'

export function water({scene, camera, lighting}: ReturnType<typeof world>, quality: WaterQuality,
    options: {windSpeed?: number, fetch?: number, sky?: 'sunset'} = {}) {
  camera.position.set(0, 3.4, 8)
  camera.lookAt(0, .8, -7)
  const sea = createBluewater(scene, {...bluewaterPreset('atlantic', quality), ...options, lighting})
  return {
    step(renderer: WebGPURenderer, dt: number) { sea.update(renderer, sea.time + dt) },
    dispose: sea.dispose,
  }
}
