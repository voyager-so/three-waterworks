# Foam and spray

## Ocean foam

Set `foamHistory: true` on `createOcean` to carry fine surface patterns with the local flow. For custom shaders, `createInteractionField({ foamHistory: true })` exposes the history buffer. The field owns it.

Sample history at the same grid coordinates as the water field. X holds fresh foam, YZ hold material displacement in metres and W holds suspended air. Subtract YZ from world XZ when shading the moving pattern.

The fresh fraction halves every 0.32 s and the submerged component every 2.39 s. The option adds 32 bytes per grid point across two buffers. It uses the same simulation passes.

Bluewater creates fresh whitecaps on compressed crests. The foam breaks into patches that ride the swell and drift downwind as they fade. Adjust the visible amount with `sea.update(renderer, time, { foam: .8 })`. For [scripted surf](SURF.md), `foam: 0` hides the roller and `spray: false` hides droplets, mist and entrained pockets.

## Rock impacts

```ts
import { createOcean, createRockSpray } from 'three-waterworks'
const ocean = createOcean(scene, {
  style: 'storm', rocks: [{ x: -6, z: 1, radius: 2 }],
})
const spray = createRockSpray(scene, ocean.simulation.distance, { style: 'storm' })

function frame(dt: number) {
  ocean.step(renderer, dt)
  spray.update(renderer, ocean.time)
  renderer.render(scene, camera)
}
function release() {
  spray.dispose()
  ocean.dispose()
}
```

Supply your own rock meshes in the same positions. The fan uses one instanced draw for the main sheets, airborne droplets and windblown mist. Pass `{ enabled: false }` to `spray.update(renderer, time, inputs)` to hide the draw. There is no two-way coupling. The existing interaction solver controls surface foam independently.

`createSlams(sdf, { style, swellScale })` returns an object with `sample(time)` for absolute simulation time in seconds. It reads the CPU copy of the obstacle distance field. Callers that edit that array directly must set `sdf.needsUpdate = true` to invalidate sampled contacts. `field.setRocks` does this automatically.

For each event, `x,z` are metres from the centre of the interaction field. `nx,nz` point from the obstacle into the water. `y` is the nominal swell height at `birth`, excluding the GPU interaction field. Use the supplied `seed` to vary plume motion and `strength` to scale it. Both values lie between 0 and 1. Ages start at zero and expire at 1.85 seconds. Birth times can be negative on the first frame because the sampler reconstructs recent wave history.

## Waterfalls

Supply a WebGPU renderer initialized by the host. Coordinates use metres, Y up, X across the lip and +Z downstream. The pool is at y=0.

```ts
import { createCascade, createFeeder, createOcean } from 'three-waterworks'

const config = { height: 9.5, width: 8, lipZ: -5, speed: 3.6 }
const pool = createOcean(scene, { swellScale: .1, transmission: true })
const feeder = createFeeder(scene, config)
const fall = createCascade(scene, config)

function frame(dt: number, discharge = 1) {
  fall.drive(pool.simulation, { discharge })
  pool.step(renderer, dt)
  feeder.update(renderer, pool.time, { discharge })
  fall.update(renderer, pool.time, { discharge })
  renderer.render(scene, camera)
}

function dispose() {
  fall.dispose()
  feeder.dispose()
  pool.dispose()
}
```

The optional feeder accepts circular rock footprints in its `rocks` option. Use the same dimensions, clock and discharge for the feeder and fall. The last metre of the feeder shares the launch profile of the sheet. A change in discharge takes about 1.4 seconds to reach the pool at the default height.

`fall.impactZ` gives the nominal landing line at `lipZ + speed * sqrt(2 * height / 9.81)`. Each of 128 bins launches water at 60 Hz. Each packet carries its own velocity and volume. Its descending trajectory intersects the previous local pool height, excluding the ocean swell. Use a near-flat pool and keep the landing area inside the interactive grid of ±32 m on X and Z.

Call `drive` before stepping the pool. The source persists until another inflow replaces it, the fall switches pools, or you dispose of the fall. To stop the source while keeping both objects, call `pool.simulation.setInflow(0, fall.impactZ, config.width, 0)` and stop calling `drive`. To replay a changing flow exactly, start with a fresh pool and fall and replay the same fixed steps and controls. A standalone fall reconstructs recent arrivals over a flat surface on a seek.

## Detail and impact spray

Use `quality: 'low'` on the cascade to reduce curtain and roller tessellation,
airborne strands, submerged bubbles, mist and drops. Both settings share the
same pool forcing. The default is `'high'`. The turbulent sheet follows launch
time, and foam spreads downstream. Submerged plumes render before the water.
Enable transmission on the pool to see them through its surface.

The sheet thins as it stretches. Strips and fine drops separate near the
edges and where adjacent paths diverge. Impacts add volume, momentum and
entrained air to the pool. The short-lived air lifts the boil while the
foam drifts downstream. High quality resolves foam rafts with a cellular
texture. The drops and drifting mist share one optical depth field, rendered
at three quarters of the view resolution on High and half on Low. Mist scatters
light around the anti-solar cone, so a faint bow can appear with the sun
behind the viewer. Set `spray: false` to hide the airborne impact effects or
`foam: 0` to hide the surface rafts and submerged plume independently.

For an independent emitter, use the `impactSpray` vertex node on an instanced
2 × 2 plane with identity world transform. Pass TSL nodes for each drop's
birth sample. Keep the same seed, wind, position, velocity and energy during
flight. Use seconds and metres, with positive Y up. The velocity describes the
outgoing jet. The host owns particle allocation, lifetime and impact detection.

```ts
import { impactSpray } from 'three-waterworks'
import { InstancedBufferAttribute, InstancedMesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu'
import { attribute, uniform, uv, varying, vec3 } from 'three/tsl'

const material = new MeshBasicNodeMaterial()
const age = uniform(0)
const count = 128
const geometry = new PlaneGeometry(2, 2)
const seeds = Float32Array.from({ length: count * 3 }, () => Math.random())
geometry.setAttribute('dropSeed', new InstancedBufferAttribute(seeds, 3))
const drop = impactSpray({
  origin: vec3(0, 0, 0), velocity: vec3(0, 4, 1), wind: vec3(1, 0, 0),
  energy: uniform(.85), age,
  seed: attribute('dropSeed', 'vec3'),
})
material.transparent = true
material.depthWrite = false
material.positionNode = drop.xyz
material.opacityNode = varying(drop.w).mul(uv().sub(.5).length().mul(2).oneMinus().max(0))
const burst = new InstancedMesh(geometry, material, count)
burst.frustumCulled = false
scene.add(burst)

// Set birthTime to your animation clock when an impact occurs.
function presentBurst(seconds: number, birthTime: number) {
  burst.visible = seconds >= birthTime && seconds - birthTime < 2
  age.value = Math.max(0, seconds - birthTime)
}
```

Energy controls opacity from 0 to 1. Larger drops retain more momentum.
Drops fade as they return to launch elevation. Recycle them after landing.
Set bounds for the full trajectory or disable frustum culling on the emitter.
