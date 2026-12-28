# Coastal shoaling

Use this when a static reef or headland should bend incoming swell. Open
`?scene=reef&camera=aerial&wake=off&shoaling=1` for a top-down view.
Toggle **Reef shoaling** in Controls to restart the reef with or without the depth field. Omit `shoaling` for the original deep-water background.

```ts
import { bakeShoaling, createOcean } from 'three-waterworks'

// Positive water depth in metres. The bottom here rises toward +Z.
const shoaling = bakeShoaling((x, z) => {
  const beach = 2.8 - 0.15 * z
  const island = 0.5 * (Math.hypot(x - 6, z + 4) - 2)
  return Math.min(beach, island)
})
const ocean = createOcean(scene, {
  style: 'reef', shoaling, foamHistory: true,
  rocks: [{ x: 6, z: -4, radius: 2 }],
})
// Advance before drawing. Supply the same renderer on every frame.
ocean.step(renderer, dt)
const contact = ocean.sample(1, -3)

// At teardown release the shared atlas after its last consumer.
ocean.dispose()
shoaling.dispose()
```

Supply a finite depth for every point in the 64 m wake square. Zero or
negative depths are dry. With terrain heights relative to mean sea level,
return `-terrainHeight(x,z)`. No seabed mesh or gameplay collision is
created. Draw land and use `rocks` or a [waterline](WATERLINE.md) to block
local waves. A depth map alone changes the incident sea and breaking foam.

## Import a beach mesh

For an open triangle terrain, one bake supplies both the wave phase field and the signed shoreline used by the wake solver. The geometry need not form a closed solid.

```ts
import { bakeCoastalTerrain, createOcean } from 'three-waterworks'

// Pass the terrain subtree from your level. Keep boats and sky out of it.
const terrain = bakeCoastalTerrain(level.getObjectByName('Seabed')!, {
  size: 257, fallbackDepth: 18,
})
const sea = createOcean(scene, { ...terrain, style: 'reef', foamHistory: true })

// On level unload after the last frame
sea.dispose()
terrain.dispose()
```

World Y=0 is sea level. The centre of the patch is X=Z=0. Transform the terrain into this frame first. Only visible meshes and visible materials contribute. Bake a collision proxy before hiding it. The highest triangle at each XZ position defines the bottom. A point at or above zero is dry. The bake snaps rotation noise within 1e-10 m of zero to sea level, capped at half the fallback depth. The fallback is the depth of uncovered cells, in metres. The result uses the [mesh bed](MESH-BED.md) rasterizer, including parent transforms, instancing, optional `ceiling` and `conservative` sampling. A boat, overhead bridge or tree canopy accidentally included in the terrain can create a false island. Use a separate collision proxy or [slice closed meshes](WATERLINE.md) for piers and arches.

The shoreline uses the chosen solver size. For 129, 257 and other grids aligned to the 129 × 129 phase grid, point samples share one rasterization. Other resolutions and enlarged conservative footprints may require a second rasterization to keep the physical coordinates aligned. The caller owns the result. Reuse the bake for a new ocean on the same level, then dispose it after the final ocean.

The obstacle grid blocks local wakes. It does not cut holes in the rendered sea. Draw the terrain and use [shoreDistanceAt](WATERLINE.md#check-a-spawn-point) for gameplay clearance. In particular, incoming waves blend back toward the open sea beyond 22 m on either axis, including over dry cells. A nonzero elevation there does not imply navigable water. With `ceiling: 0`, the clipper accepts the same tiny positive roundoff as the dry test.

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

A 257 × 257 bake takes 796,716 bytes before compression. CST1 stores the solver width, signed distances and phase atlas in little-endian order. The loader checks the format, lengths and sample bounds. Use the same library revision at build time and runtime. Rebuild after changing terrain, transforms, options or the wave spectrum. The file contains no render geometry, wake history or scene objects.

## Cost and scope

- Bake once at level load. The callback runs at 129 × 129 sites, 0.5 m
  apart. Avoid expensive scene raycasts per site. Rebuild when bathymetry
  changes. Reuse the map across oceans and let the caller own its lifetime.
- A shared 532,512-byte static storage buffer holds two vec4 values per
  site. The water vertex and existing momentum passes each read four sites
  per sample. The momentum shader skips orbital calculations in deep cells
  away from walls. Zero swell avoids both atlas bindings. There are no new
  simulation passes or per-frame depth uploads.
- The stationary analytic ocean supports the effect. The moving wake window,
  offshore FFT, overturning breaker and river systems use different models.
  The wake solve retains its 0.9 m effective layer. It cannot simulate
  flooding, tides or drainage.
- `ocean.sample` and `ocean.elevation` include the modified swell. For a
  separate physics clock, `shoaling.sample(x,z,t,style)` returns the same
  background quantities as `sampleWavesAt`, before the outer ocean and
  shoreline fades. The rock spray uses the local crest height and rise.
  Horizontal velocity follows the refracted wave direction with the same
  deep-water orbital speed approximation as the base ocean. Vertical velocity
  is the derivative at fixed XZ. GPU wake offsets remain [separate](BUOYANCY.md).
- The atlas resolution is independent of both simulation and render grids.
  Coarse triangles can miss short crests between vertices. Increase
  `meshDensity` if floating objects appear to clip through visible crests.

## Approximation

The three longest waves keep their angular frequencies. The bake solves
ω² = g k tanh(k h) for each local wavenumber and sweeps a first-arrival
phase field satisfying |∇φ| = k. On a straight shelf the alongshore
phase gradient stays constant, bending propagation toward the shallow
side. Conserving group energy flux sets the amplitude ratio
√(c<sub>g,offshore</sub> / c<sub>g,local</sub>). A directional attenuation
estimate reduces energy behind dry cells. The remaining shorter waves
retain their offshore directions. The outer 9 m blend back to the original
spectrum using complex amplitudes.

The wave graph and its derivatives use the same bilinear coefficients on
CPU and GPU. The shader adds breaking foam on advancing shallow crests.
A smooth limiter uses a nominal significant height to depth ratio of 0.78
for each sea style. The artistic `swellScale` multiplies displacement after
limiting. This is a visual model with a single arrival direction per band.
It omits ray focusing, multiple paths, full diffraction and breaking energy
transport. A dry pocket with no incident path receives no long-wave swell.

## Reproduce the checks

```sh
node --import tsx --test tests/shoaling.test.ts
CHROME=/path/to/chromium node tests/shoaling-probe.mjs
```

The CPU checks cover dispersion, flux, a straight shelf, a sheltered lee,
normal and velocity derivatives, and shader specialization. The GPU probe
reads 512 off-grid shader samples and 16,384 projected mesh vertices, then
checks for foam and reflected motion in a 24-tick island scenario on a
96 × 96 solver grid. A 65 × 65 still-water case verifies zero swell and a
queued splash across a zero-duration step.
