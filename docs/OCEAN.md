# Analytic and spectral oceans

Use `createOcean` for a boat near shore or `createBluewater` for open sea. The first has a synchronous base surface sampler. The second can build a CPU probe from the same spectra used for rendering.

## Analytic ocean

`createHelm` is a simple kinematic controller. Let it update the pose before stepping the water so that the bow spray, wake and rendered hull agree. The hull points along local +Z. Here `scene`, `boat`, `camera` and `renderer` belong to the game.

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

One wake grid covers 64 × 64 m centred at the origin by default. For open water, set `moving: true` and [follow the boat](WAKE-WINDOW.md) before each step. Engine-driven boats can supply their own poses. Use the faster `elevation` for the background height alone, or `sample` for the height, normal and velocity. Neither includes local wakes. For a raft reacting to wakes, batch points with [`createInteractionQueries`](../src/interaction-query.ts) and combine the returned offsets with base samples taken at submission time. Avoid waiting for GPU reads in the render loop.

The helm accepts `rocks`, `bounds` (half-width in metres) and `maxSpeed` (1–12 m/s, default 8). Heading turns from +Z toward +X. Throttle and rudder clamp to [−1, 1]. Negative throttle brakes.

For multiple boats, set `hullCapacity` from 1 to 8 and pass `{ boat: [lead, null, escort] }`. Keep each boat in a stable slot. A jump of four metres starts a new track.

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

Rebuild the terrain bake after changing geometry, transforms, wave spectrum or library version.

For separate maps use `bakeWaterline([pier], size)` to slice closed meshes at sea level, and `bakeShoaling((x, z) => -height(x, z))` to bend swell over a depth map. Pass `{ waterline, size, shoaling }` to the ocean. Rebuild after terrain edits. Dispose the shoaling atlas after its last ocean.

## Precompute a level

For large meshes, move rasterization and the phase solve out of the game loop entirely. Run this in a Node build step after loading the same level geometry used in the game.

```ts
import { writeFile } from 'node:fs/promises'
import { bakeCoastalTerrain, encodeCoastalTerrain } from 'three-waterworks'

const terrain = bakeCoastalTerrain(seabed)
const bytes = encodeCoastalTerrain(terrain)
terrain.dispose()
await writeFile('public/reef.coast', new Uint8Array(bytes))
```

Load the file once on the client. Decoding makes an independent copy. To generate a level in a worker, transfer the encoded buffer with `postMessage(bytes, [bytes])` instead.

```ts
import { decodeCoastalTerrain, createOcean } from 'three-waterworks'

const response = await fetch('/reef.coast')
if (!response.ok) throw Error(response.statusText)
const terrain = decodeCoastalTerrain(await response.arrayBuffer())
const sea = createOcean(scene, { ...terrain, style: 'sunset' })
// At teardown
sea.dispose()
terrain.dispose()
```

## Spectral ocean

Use one initialized Three.js WebGPU renderer with ACES filmic tone mapping and exposure 1. Y is up and distances are in metres. The library adds the sky, water and airborne spray to your scene.

```ts
import { createBluewater, createSpectralProbe, createInteractionField } from 'three-waterworks'

const patch = createInteractionField({ size: 257, style: 'storm', swellScale: 0 })
const ocean = createBluewater(scene, {
  size: 256, seed: 1, windSpeed: 14, direction: 1.04, fetch: 140000,
  depth: 100, choppiness: 1.35, sky: 'storm', interaction: patch,
  swell: { direction: -.45, windSpeed: 11, fetch: 200000 },
  ripples: true,
})
const probe = createSpectralProbe(ocean.waves.bands.map(b => b.spectrum))

let t = 0
function frame(dt: number) {
  t += Math.min(.05, dt)
  patch.step(renderer, dt)
  ocean.update(renderer, t)
  const sample = probe.sample(4, 2, t)
  ocean.prepare(renderer, camera)
  renderer.render(scene, camera)
  return sample.height
}
function dispose() {
  ocean.dispose()
  patch.dispose()
}
```

The interaction patch is optional and separately owned. It covers ±32 m around the origin. Call `patch.splash(x,z,strength)` to enqueue a disturbance. The local solver adds height, gradients and foam at displaced world positions. It does not modify the underlying wind spectrum. Set whitewater and spindrift with `ocean.update(renderer, t, { foam: .8, spray: false })`. Change weather with `ocean.sky.update(renderer, t, { style: 'sunset' })`. Wind direction in radians rotates from +X toward +Z. Recreate the ocean for new spectrum parameters.

### Crossing seas

The example's `swell` adds a second wave direction. Speed (m/s) and fetch (m) describe the distant wind source. Only the local wind drives ripples and spray. The swell adds independently seeded JONSWAP modes of wavelength 32 m and longer to the 512 m patch during construction. Both systems share depth and choppiness. Their expected variances add, while individual crests can reinforce or cancel. The probe sees the combined coefficients. No extra transforms or textures are needed. This approximates remote swell without modelling travel from the source.

## Sea age

`bluewaterPreset('storm')` pairs `seaAge: 'young'` with 20 km of fetch, a weak crossing swell and low overcast at 21 m/s. For shorter waves use `{ ...bluewaterPreset('storm'), fetch: 10000 }` (10 km), or choose `{ seaAge: 'developed', windSpeed: 21, fetch: 140000 }` (140 km) for longer waves. The sea-age option controls breaker appearance and spray independently of your wind and fetch, while `lowOvercast` controls storm lighting.

For a heavy crossing sea, use `bluewaterPreset('gale')`. A 28 m/s local wind over 95 km rides on swell from a 405 km fetch. The two peaks have periods of about 8.6 and 13.1 seconds. The expected significant height is about 10.6 m. Use the same `sea.waves.bands.map(b => b.spectrum)` for a hull probe. The long waves can move a waterline several metres above or below mean level.

At high and ultra quality the gale also enables `waveShadows` and `stormFront`. The latter opens a backlit gap in the rain clouds. Set `lowOvercast: true` for dark overcast instead. Both lighting options apply only while the sky style is `storm`. Changing sky style leaves the wave spectrum and hull motion intact.

The same two tiers enable `breakingWaves`. Compression on the forward slope feeds a 512² grid of spilling water and entrained air. Fast whitewater travels downwind over the face while bubbles drift more slowly. Two 512² layers follow the displaced mesh. The 512 m layer carries the breaking front and its draining trail. The 64 m layer tracks smaller deposits from wind waves, with faster slip on some slopes. Each tracks a short-lived dense fraction and longer-lived residue so openings form as the foam drains. Short ballistic arcs carry droplets. Near the eye, overlapping searches bracket crest tops. Each lip curls downwind from the displaced surface with upper and lower skins, fading where neighbouring samples find different peaks or the lip approaches the camera. Call `sea.prepare(renderer, camera)` after placing the camera to enable the wet lens when the swell reaches the eye. The lip and spray are visual effects. Use the probe below for hull motion and height queries. Disabling spray retains the attached lip. Keep calling `update` each frame even with `spray: false`. Seeking backwards or advancing more than 0.25 seconds in one call rebuilds an approximate trail from neighbouring wave phases.

## CPU gameplay queries

The probe samples a selected set of travelling modes, then iteratively inverts horizontal displacement. It returns height, an upward normal, the water particle velocity and the remaining horizontal error in metres. Inspect `residual` near a fold where several material points can map to the same horizontal coordinates. Queries exclude the local patch, mesh interpolation and mip filtering.

For several consumers at different fidelity levels, build one probe at the highest desired mode count. Use `probe.sample(x, z, t, { modeLimit: 1024 })` to select a shorter prefix of that ranking for camera clearance. The returned `retainedVariance` on the probe describes its full ranking. A smaller per-call limit changes the sample only. Construction keeps a bounded heap of the most energetic modes and orders equal energies by input position.

## Short waves

Three periodic grids span 512, 64 and 8 m. The base waves use a directional JONSWAP spectrum with finite-depth attenuation. With `ripples` enabled, the short waves use a [measured curvature spectrum](https://doi.org/10.1029/97JC00467).

High and ultra add two rotated gravity-capillary tiles with 0.68 and 2.43 m periods. Set `ripples: true` or `false` to override the default (FFT size ≥256 and mesh density ≥6). Each tile costs one packed inverse FFT, a slope resolve and mip generation per update. The 8 m patch stops at 24 cm. The broad tile spans 6.5–24 cm and the fine tile 1–6.5 cm. Buoyancy and foam birth use only the three displacement grids.

Near the eye, wavelengths down to 5 mm contribute to glints. At a distance, unresolved slopes contribute to roughness. Wind gusts amplify the effect. Wakes and whitecaps damp it.

## Wave shadows and reflected sky

Set `waveShadows: true` on `createBluewater` for a low sun or waterline camera. It reuses the displacement textures without a shadow map. It costs up to 15 pairs of vertex texture samples. Disable it or reduce mesh density first if vertex throughput is a concern. There is no change to the FFT.
