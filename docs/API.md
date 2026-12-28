# Three Waterworks API

Import these names from `three-waterworks`. The package shares the application's Three.js r188 renderer. World distances are in metres, Y is up, velocity is in metres per second, and angles are in radians unless specified otherwise.

## Frame lifecycle

| Call | When to use it |
| --- | --- |
| `createX(source, options?)` or `createX(scene, source, options?)` | Construct and keep one handle per system. Scene effects attach their meshes when constructed. Pass passive meshes to the scene yourself when their factory takes a source only. |
| `step(renderer, dt, inputs?)` | Advance physics by nonnegative elapsed seconds. Use the same initialized renderer through the life of a GPU simulation. Each solver documents its catch-up limit and tick size. |
| `update(renderer, time, inputs?)` | Present absolute seconds. Supply named controls such as `spray`, `foam` or `enabled`. The interaction and river solvers retain their history. Seeking procedural presentation leaves that history in place. |
| `prepare(renderer, camera)` | Prepare the draw lists after updating and placing the camera. Prepare offshore spray for each distinct camera XZ. River lists can be shared by reflected views. Wheel spray and impact plumes can prepare on each hydraulic tick to preserve intermediate events. |
| `render(renderer, scene, camera)` | Draw through a dedicated pass, such as the submerged composite or particle renderer. |
| `sample(…)` | Query world XZ or a batch of points. Batched GPU queries are asynchronous and describe the state at submission. |
| `dispose()` | Release the resources owned by the handle. Repeated calls are safe. Dispose consumers before their borrowed sources. |

```ts
import { createBluewater, createInteractionField } from 'three-waterworks'

const patch = createInteractionField({ size: 257, swellScale: 0 })
const sea = createBluewater(scene, { interaction: patch, reflections: true })

function frame(dt: number, time: number) {
  patch.step(renderer, dt)
  sea.update(renderer, time, { spray: true, foam: .8 })
  sea.prepare(renderer, camera)
  renderer.render(scene, camera)
}

function dispose() {
  sea.dispose()
  patch.dispose()
}
```

The main draw object is `mesh` for water surfaces and scene effects. Multi-layer spray exposes the other draws in `objects`. The `time` getter is in seconds. For solvers it reports the clock advanced by stepping. For presentation-only effects it reports the latest update time. `createOcean` and `createCoast` present the simulation time during `step`. A separate `update` can select an absolute presentation time. Where available, `foam` is the local shader uniform. `size` counts samples along a square grid edge, `capacity` counts retained items or batch points, and `meshDensity` is mesh cells per metre. `reflectionScale` is a multiplier on linear render resolution.

## Ocean and shore

| Exports | Main operations | Guide |
| --- | --- | --- |
| `createOcean(scene, options?)` | `step(renderer, dt, { boat })`, `update(renderer, time, { spray, foam })`, `splash`, `elevation`, `sample`. Owns the interaction field, surface and spray. | [Gameplay](GAMEPLAY.md) |
| `createCoast(scene, terrain, options?)` | Advance wet/dry shore flow with `step`, present with `update(renderer, time, { spray, foam })`, and use `sample(renderer, points)` for wet height, depth, flow and normal. | [Coast](COAST.md) |
| `createInteractionField(options?)` | `step(renderer, dt, { boat })`, `follow(renderer, x, z)`, `splash`, `stroke`, `setRocks`, `setPressureHull`, `setDownwash`. Enable `moving` for `follow`. | [Wake window](wake-window.md) |
| `createBluewater(scene, options?)`, `createSpectralProbe(spectra, options?)` | Ocean `update` and `prepare`. Build a probe from `sea.waves.bands.map(b => b.spectrum)`. Probe `sample(x, z, time, { modeLimit })` is synchronous. | [Spectral ocean](OCEAN.md) |
| `sampleWaves`, `sampleWavesAt`, `createInteractionQueries`, `addInteraction` | Analytic swell height or full surface sample, sparse GPU offsets, and composition of base and local samples. | [Buoyancy](BUOYANCY.md) |
| `bakeWaterline`, `bakeShoaling`, `bakeCoastalTerrain`, `encodeCoastalTerrain`, `decodeCoastalTerrain` | Build signed shoreline distances, a depth and refraction atlas, or a reusable combined terrain cache. | [Shoaling](SHOALING.md) |
| `createSurf(scene, options?)`, `breakerProfile`, `breakerLip`, `swashFront` | `update(renderer, time, { spray, foam, swellTime })` and analytic crest and run-up queries. | [Surf](SURF.md) |
| `createRockSpray(scene, sdf, options?)`, `createSlams(sdf, options?)` | Present rock impacts with `update(renderer, time, { enabled })` or query their active events with `sample(time)`. | [Rock impacts](ROCKS.md) |
| `createRotorSpray(scene, sea, { interaction, windSpeed, direction })`, `downwashFootprint`, `sampleDownwash` | Present airborne downwash and query its analytic footprint. Borrow the spectral sea and interaction field. | [Downwash](downwash.md) |
| `createContactMap(options?)` | `clear`, `stamp`, `upload`, and `shade(color, { direction })` or `shade(color, { lighting })`. | [Ice](ICE.md) |
| `createPlankton(field)` | `step(renderer, dt)`, then sample the borrowed light attribute in a material. | [Plankton](PLANKTON.md) |
| `createHelm(initial, options?)`, `createFloat(object, options?)`, `sphereBuoyancy`, `accumulateBuoyancy`, `createHydrostatics` | Steering, floating objects and hydrostatic loads from hull geometry. The CPU helm accepts the renderer as its first step argument. | [Helm](HELM.md), [Buoyancy](BUOYANCY.md) |

## Rivers, cascades and basins

| Exports | Main operations | Guide |
| --- | --- | --- |
| `createRiverState(bed, surface, { velocityZ })`, `createRiverField(initial, options?)`, `meshBed`, `stepRiver`, `riverTimeStep` | Initialize the packed river grid, advance the GPU solver, or use the CPU reference functions with typed arrays. | [River](RIVER.md), [Mesh bed](MESH-BED.md) |
| `createRiverSurface(scene, source, options?)`, `createRiverSpray(scene, source, options?)` | Draw the shared river grid, set the surface foam and prepare spray. A `RiverField` supplies its grid dimensions and both buffers. Use a `RiverSource` for externally owned buffers. | [River](RIVER.md) |
| `createRiverQueries(state, options)` | `sample(renderer, points)` resolves to samples with depth, flow and the reconstructed triangle normal, or `null` for dry or out-of-grid points. | [River queries](RIVER-QUERIES.md) |
| `createBackwash`, `backwashLace`, `createWetness`, `createSpindrift` | Advance bed wetting, foam deposition and surface detail after stepping the river. | [River](RIVER.md), [Plumes](PLUMES.md) |
| `createFloodSpray`, `createImpactPlumes`, `createWheelSpray` | `update(renderer, time, { enabled })` and `prepare(renderer, camera)`. Wheel spray also takes `vehicle` in its frame inputs. | [Flood spray](flood-spray.md), [Plumes](PLUMES.md), [Wheel spray](WHEEL-SPRAY.md) |
| `createRiverDebris(state, { props, … })`, `createRiverDrag(state, { sections, … })` | `step(renderer, dt)` moves floating props. `apply(renderer, { body })` injects rigid-body momentum before a river tick. | [River](RIVER.md), [Wheel spray](WHEEL-SPRAY.md) |
| `createCascade(scene, options?)`, `createFeeder(scene, options?)`, `impactZ` | Present with `update(renderer, time, { discharge })`. Use `cascade.drive(pool, { discharge })` before stepping the receiving pool. | [Cascade](CASCADE.md) |
| `createBasinField`, `createBasinReference`, `createBasinSurface`, `createCrowns` | GPU and CPU confined-water solvers, a passive draw surface, and separate deterministic tap crowns. | [Basin](BASIN.md) |

## Optics, weather and particles

| Exports | Main operations | Guide |
| --- | --- | --- |
| `createOceanSky(scene, options?)`, `createRain(options?)` | Absolute-time presentation. Sky takes `{ style, direction }` on update. Add the rain mesh and optionally pass the rain handle to the ocean. | [Lighting](LIGHTING.md), [Rain](RAIN.md) |
| `createCaustics(field, options?)`, `createDivePass(options?)` | Update time and sample the reef projector in TSL. Update the dive pass, then render it with a perspective camera. | [Dive](DIVE.md) |
| `createParticleField`, `createImpactorBody` | Step the particle solver. When a CPU impactor body owns the solver, step the body. | [Particles](PARTICLES.md), [Particle reaction](PARTICLE-REACTION.md) |
| `createParticleRenderer(positions, options?)`, `createParticleCaustics(positions, options)` | Render the composite. Update the floor projector with `(renderer, time, { direction })`, then sample it in TSL. | [Particles](PARTICLES.md) |

## Renderer, presets and React

| Exports | Main operations | Guide |
| --- | --- | --- |
| `initWaterRenderer`, `assertWaterRenderer` | Initialize or check a Three.js WebGPU renderer. | [Startup and diagnostics](GETTING-STARTED.md#diagnose-startup) |
| `oceanPreset(look, quality?)`, `bluewaterPreset(look, quality?)` | Build reusable option sets for ocean factories. | [Looks and quality tiers](GETTING-STARTED.md#choose-a-look-and-a-quality-tier) |
| `createWaterRenderer`, `Ocean`, `Bluewater`, `Coast`, `River`, `Float`, `WaterLightingProvider`, `useWater` | Import these from `three-waterworks/react` to render water and floating objects in React Three Fiber. | [React Three Fiber](GETTING-STARTED.md#add-water-to-react-three-fiber-9) |

## Shared types

`WaterSample` carries `height` and `velocity: { x, y, z }`. Spatial queries also provide the upward unit `normal` defined by `SurfaceSample`. The interaction query adds local `foam`, the spectral probe adds inversion `residual`, and the river query adds wet `depth`. `addInteraction` combines a background surface sample with the local offset. Optical `sample` methods take TSL nodes and return TSL values.

| Area | Exported types |
| --- | --- |
| Ocean and lighting | `OceanOptions`, `OceanGridOptions`, `BluewaterOptions`, `SeaState`, `WaterStyle`, `SkyStyle`, `OceanSkyOptions`, `Rain`, `RainOptions`, `DivePassOptions`, `WaterLighting`, `WaterLightingOptions`, `WaterSun`, `WaterEnvironment`, `WaterLamp`, `Shoreline`, `Shoaling`, `CoastalTerrain`, `CoastalTerrainOptions`, `CoastOptions`, `CoastTerrain` |
| Interaction and queries | `InteractionField`, `InteractionFieldOptions`, `InteractionStepInputs`, `BoatInput`, `BoatState`, `Rock`, `HullSections`, `WaterSample`, `SurfaceSample`, `InteractionQueryOptions`, `InteractionPoint`, `InteractionSample`, `ProbeOptions`, `SpectralSample`, `RiverQueryOptions`, `RiverQueryPoint`, `RiverSample` |
| Scene effects | `CascadeSettings`, `FeederOptions`, `FeederRock`, `RockSprayOptions`, `Slam`, `RotorSprayOptions`, `RotorState`, `DownwashFootprint`, `ContactShadeOptions`, `WaterOutline` |
| Boats | `HelmInput`, `HelmOptions`, `HelmPose`, `HelmStart`, `BuoyancyVector`, `BuoyancySphere`, `BuoyancyWater`, `BuoyancyOptions`, `BuoyancySample`, `BuoyancySum`, `HydrostaticOptions`, `HydrostaticResult` |
| Water grids | `RiverField`, `RiverState`, `RiverStateOptions`, `RiverLayout`, `RiverSource`, `RiverOptions`, `RiverOptics`, `SpindriftOptions`, `FloodSprayOptions`, `RiverProp`, `DebrisOptions`, `DragOptions`, `DragPose`, `DragSection`, `WheelPose`, `WheelSprayOptions`, `MeshBedOptions`, `BasinOptions`, `BasinPressure`, `BasinOptics` |
| Particles | `ParticleOptions`, `ParticleEllipsoids`, `ParticleSolid`, `ParticleReaction`, `ParticleRenderOptions`, `ParticleCausticsOptions`, `TankBox`, `FillBox`, `Impactor`, `ImpactorBodyOptions`, `GPUImpactorOptions` |

## Migration from the pre-release API

| Old | New |
| --- | --- |
| `createCoast(scene, { terrain, swell, … })` | `createCoast(scene, terrain, { swellScale, … })` |
| `new InteractionField(size, style, swellScale, options)` | `createInteractionField({ size, style, swellScale, …options })` |
| `new RiverField(initial, options)` | `createRiverField(initial, options)` |
| `makeRiverState(bed, surface, velocityZ)` | `createRiverState(bed, surface, { velocityZ })` |
| `ocean.step(renderer, dt, boat)`, `field.step(renderer, dt, boat)` | `step(renderer, dt, { boat })` |
| CPU helm and basin reference `step(dt, …)` | `step(renderer, dt, …)` |
| `plankton.update(renderer, dt)` | `plankton.step(renderer, dt)` |
| `update(time, spray, foam, …)` and `update(renderer, time, spray)` | `update(renderer, time, { spray, foam, … })`. Standalone spray effects use `enabled`. |
| `cascade.drive(pool, flow)`, feeder `update(time, flow)`, cascade option `flow` | `cascade.drive(pool, { discharge })`, `feeder.update(renderer, time, { discharge })`, option `discharge` |
| `prepareDrift(renderer, eye)`, `prepare(renderer)` | `prepare(renderer, camera)` |
| `createDivePass(renderer, scene, camera, caustics, field, options)` | `createDivePass({ caustics, field, elevation, …options })` |
| Dive `trackLens(time, position, elevation)`, `render(time, elevation)` | `update(renderer, time, { position })`, then `render(renderer, scene, camera)` |
| `caustics.light(position)`, `createSlams(…)(time)` | `caustics.sample(position)`, `createSlams(…).sample(time)` |
| Spectral `sample(x, z, time, modeLimit)` | `sample(x, z, time, { modeLimit })` |
| `createRiverSurface(scene, state, foam, options)` and equivalent spray constructors | `createRiverSurface(scene, river, options)` or pass `{ state, foam }` as the source. Apply the same change to river, flood and impact spray and river spindrift. |
| Positional rocks, bounds, style, lighting, contact-map size, debris props, drag sections and rotor interaction | Use the corresponding named fields in the factory options. |
| `setRocks(rocks, waterline)`, `setPressureHull(matrix, height)`, `drag.apply(renderer, body)` | `setRocks(rocks, { waterline })`, `setPressureHull(matrix, { elevation })`, `drag.apply(renderer, { body })` |
| `ocean.surface.water`, `sea.water`, `ocean.surface.foam`, `ocean.spray.mesh` | `ocean.mesh`, `sea.mesh`, `ocean.foam`, `ocean.spray` |
| `createSurface`, `createSpray` | Use `createOcean`. The standalone shader and emitter builders are internal. |
| `createWaveBands` | Use `createBluewater`. Its `waves.bands` supplies the spectra for `createSpectralProbe`. Standalone FFT dispatch ownership is internal. |
| `BREAKER_PERIOD`, `BREAKER_EXTENT`, `CASCADE_DEFAULTS`, `RIVER_DEFAULTS` | Defaults live with their systems. The guides document configuration and the factories apply defaults when options are omitted. |
