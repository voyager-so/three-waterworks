# Adding water to a game

Use the [starter](../examples/starter) as a complete scene. Keep one Three.js r188 instance. Import your renderer, scene and camera from `three/webgpu` and initialize the renderer before constructing a frame loop. WebGPU needs HTTPS or localhost. Sea level is Y = 0 and positions are in metres.

## Give a boat a wake

The [helm](HELM.md) is a simple kinematic controller. Let it update the pose before stepping the water so that the bow spray, wake and rendered hull agree. The hull points along local +Z. Here `scene`, `boat`, `camera` and `renderer` belong to the game.

```ts
import { createHelm, createOcean } from 'three-waterworks'

const ocean = createOcean(scene, { foamHistory: true })
const helm = createHelm({ x: 0, z: 0, speed: 3, heading: 0 })

function update(dt: number, throttle: number, rudder: number) {
  const seconds = Math.min(dt, 0.05)
  const pose = helm.step(renderer, seconds, { throttle, rudder })
  ocean.step(renderer, seconds, { boat: pose })
  boat.position.set(pose.x, ocean.elevation(pose.x, pose.z), pose.z)
  boat.rotation.y = pose.heading
  renderer.render(scene, camera)
}
```

One wake grid covers 64 × 64 m centred at the origin by default. For open water, set `moving: true` and [follow the boat](wake-window.md) before each step. Engine-driven boats can supply their own poses. Use the faster `elevation` for the background height alone, or `sample` for the height, normal and velocity. Neither includes local wakes. For a raft reacting to wakes, batch points with [`createInteractionQueries`](../src/interaction-query.ts) and combine the returned offsets with base samples taken at submission time. Avoid waiting for GPU reads in the render loop.

## Import a coastline

For breaking waves and run-up, use [`createCoast`](COAST.md). For a boat scene with analytic swell and local wakes, bake the shoreline as shown below.

Use the terrain subtree, excluding boats, overhead bridges and vegetation. The highest visible triangle at each XZ point supplies the bed. For open terrain, bake before hiding the collision proxy.

```ts
import { bakeCoastalTerrain, createOcean } from 'three-waterworks'

const coast = bakeCoastalTerrain(terrain, { size: 257, fallbackDepth: 18 })
const sea = createOcean(scene, { ...coast, style: 'reef', foamHistory: true })
const distance = sea.simulation.shoreDistanceAt(2, -4)
if (distance !== null && distance > 0) sea.splash(2, -4, 1.5)

// When the last consumer unloads the level
sea.dispose()
coast.dispose()
```

Clearance is signed horizontal distance to a static obstacle. Positive means water. Outside the grid the result is null. Baked water-side distances saturate at 2.5 m. Check hull depth and moving obstacles separately. Terrain bends incident waves and blocks wakes, while the local solver retains a constant effective depth. Draw the land itself to hide water beneath it.

For large levels, save `encodeCoastalTerrain(coast)` as binary during a build and pass the downloaded ArrayBuffer to `decodeCoastalTerrain` at runtime. Rebuild after changing geometry, transforms, wave spectrum or library version.

## Budget the frame

- Leave reflections off until the base scene fits your frame budget. A mirror requires a second scene pass.
- Lower `meshDensity` to reduce geometry cost and `reflectionScale` to reduce mirror resolution. Check glints at the waterline and near silhouettes after each change.
- Select `createBluewater` for long camera travel, `createRiverField` for river and flood flow, and `createParticleField` for a bounded 3D splash. The overturning surf demo uses a repeating profile.
- Stop stepping a system before calling its `dispose()`. Release a shared terrain bake after the last ocean that borrows it.
