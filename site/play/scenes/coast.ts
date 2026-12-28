import {createCoast, createOceanSky, type WaterQuality} from 'three-waterworks'
import {Mesh, MeshStandardNodeMaterial, PlaneGeometry, type WebGPURenderer} from 'three/webgpu'
import {mix, mx_noise_float, positionWorld, vec3} from 'three/tsl'
import type {world} from './world'

export function water({scene, camera, lighting}: ReturnType<typeof world>, quality: Exclude<WaterQuality, 'ultra'>,
    options: {swellScale?: number} = {}) {
  camera.position.set(7, 3.6, 12)
  camera.lookAt(-5, 0, 3)
  const sky = createOceanSky(scene, {style: 'day', lighting})
  const bed = (x: number, z: number) => .16 * (z - 7 - 1.8 * Math.sin(.33 * x))
  const sea = createCoast(scene, bed, {quality, ...options, lighting: Object.assign(lighting, {environment: sky.haze})})
  const beach = new PlaneGeometry(120, 80, 360, 240).rotateX(-Math.PI / 2)
  const p = beach.attributes.position
  for (let i = 0; i < p.count; i++) p.setY(i, bed(p.getX(i), p.getZ(i)))
  beach.computeVertexNormals()
  const sand = new MeshStandardNodeMaterial()
  const wet = sea.wetnessAt(positionWorld.xz)
  const grain = mx_noise_float(positionWorld.mul(32)).mul(.16).add(1)
  sand.colorNode = mix(vec3(.72,.51,.31), vec3(.35,.21,.12), wet).mul(grain)
  sand.roughnessNode = wet.mul(-.72).add(.94)
  scene.add(new Mesh(beach, sand))
  return {
    step(renderer: WebGPURenderer, dt: number) {
      if (!sea.time) for (let i = 0; i < 75; i++) sea.step(renderer, .05)
      sea.step(renderer, dt)
      sky.update(renderer, sea.time)
    },
    dispose() {
      sea.dispose()
      sky.dispose()
      beach.dispose()
      sand.dispose()
    },
  }
}
