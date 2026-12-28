import {createBasinField, createBasinSurface, type BasinOptics, type WaterQuality} from 'three-waterworks'
import {BoxGeometry, Color as Sky, Mesh, MeshStandardMaterial, type WebGPURenderer} from 'three/webgpu'
import {vec3} from 'three/tsl'
import type {world} from './world'

type Pool = ReturnType<typeof createBasinField>
type Setting = (view: ReturnType<typeof world>, field: Pool, quality: WaterQuality) => {
  optics: BasinOptics
  update?(renderer: WebGPURenderer): void
  dispose(): void
}

// The standalone scene uses a simple tiled pool instead of the vaulted gallery.
const deck: Setting = ({scene}) => {
  scene.background = new Sky(0xb3deff)
  const optics: BasinOptics = {
    bedDepth: 1.8,
    receiver(point, normal) {
      const uv = point.xz.add(point.y).mul(3).fract()
      const tile = uv.x.min(uv.y).smoothstep(0, .11)
      const lane = point.x.abs().sub(1.5).abs().smoothstep(.08, .11)
      const sunlit = point.z.add(point.x.mul(.42)).smoothstep(-2.7, -2.55)
      const paint = vec3(.46,.8,.89).mul(lane.mul(.87).add(.13))
      return paint.mul(tile.mul(.64).add(.36)).mul(normal.y.mul(.6).add(.4)).mul(sunlit.mul(.78).add(.22))
    },
  }
  const stone = new MeshStandardMaterial({color: 0xedd9b0})
  const slab = new BoxGeometry(1, 1, 1)
  for (const side of [-1, 1]) {
    const wall = new Mesh(slab, stone), end = new Mesh(slab, stone)
    wall.scale.set(10, .6, 32)
    wall.position.set(side * 11, -.14, 0)
    end.scale.set(12, .6, 10)
    end.position.set(0, -.14, side * 14)
    scene.add(wall, end)
  }
  // An open colonnade breaks up the reflection on the far wall.
  const trim = new MeshStandardMaterial({color: 0x854426})
  for (let i = -4; i <= 4; i++) {
    const column = new Mesh(slab, stone)
    column.scale.set(.45, 4, .6)
    column.position.set(i * 2, 2, -10)
    scene.add(column)
  }
  const canopy = new Mesh(slab, trim)
  canopy.scale.set(18, .35, 4)
  canopy.position.set(0, 4, -10.5)
  scene.add(canopy)
  return {optics, dispose() { stone.dispose(); trim.dispose(); slab.dispose() }}
}

export function water(view: ReturnType<typeof world>, quality: WaterQuality, splash = 1, setting = deck) {
  const {scene, camera, lighting} = view
  camera.position.set(4, 2.3, 7)
  camera.lookAt(0, .15, -2)
  const field = createBasinField()
  const gallery = setting(view, field, quality)
  const surface = createBasinSurface(field, {...gallery.optics, lighting, reflections: quality !== 'low'})
  scene.add(surface.mesh)
  let next = 0
  return {
    step(renderer: WebGPURenderer, dt: number) {
      if (field.time >= next) {
        field.splash(1.6 * Math.sin(next), Math.cos(2 * next), splash * 2, .3)
        next += .94
      }
      field.step(renderer, dt)
      gallery.update?.(renderer)
    },
    dispose() {
      surface.dispose()
      gallery.dispose()
      field.dispose()
    },
  }
}
