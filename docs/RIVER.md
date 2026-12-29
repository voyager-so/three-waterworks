# Rivers and floods

## Bring your own bed

Use metres and seconds, +Y up, +Z downstream. Stage is the elevation of the free surface. Depth is the distance from the bed to that surface. The solver, surface and spray accept rectangular grids of square cells centered at the origin. Defaults are 128 by 256 cells, 25 cm apart. Pass the same `width`, `height` and `dx` to all three. The packed buffers contain no shape metadata, so two layouts with the same area cannot be distinguished automatically.

```ts
import { createRiverState, createRiverField, createRiverSurface, createRiverSpray } from 'three-waterworks'

const grid = {width: 96, height: 160, dx: .4}
const {width, height, dx} = grid
const bed = new Float32Array(width * height)
const stage = bed.slice()
for (let i = 0; i < bed.length; ++i) {
  const x = ((i % width) + .5 - width / 2) * dx
  const z = (Math.floor(i / width) + .5 - height / 2) * dx
  bed[i] = .6 * (x / 5) ** 4 - .02 * z
  stage[i] = .6 - .02 * z
}
const river = createRiverField(createRiverState(bed, stage, { velocityZ: 1.5 }), {
  ...grid, inletStage: 1.24, inletSpeed: 1.5,
})
const layout = { upstreamExtension: 10, downstreamExtension: 14 }
const water = createRiverSurface(scene, river, {
  ...layout, grade: .02, stage: .6,
})
const droplets = createRiverSpray(scene, river, layout)

function frame(dt: number) {
  river.step(renderer, dt)
  water.update(renderer, river.time, { foam: 1 })
  droplets.update(renderer, river.time, { enabled: true })
  droplets.prepare(renderer, camera)
  renderer.render(scene, camera)
}
function dispose() {
  droplets.dispose()
  water.dispose()
  river.dispose()
}
```

Provide matching opaque terrain, lighting and sky. The demo shares one bed function between the solver and terrain. Grade is positive for a downstream fall. It sets the incline of the reflection plane and the visual extensions at each end. Each extension repeats the terminal section along the optional `centerline(z)` for a distance in metres, defaulting to 20 m. A fractional cell at either outer end preserves the requested length. The reflection plane is an approximation on steep drops.

For a closed basin, omit `inletStage` and set `outletClosed: true` in the solver. Give both drawing layers `upstreamExtension: 0, downstreamExtension: 0`. Zero removes the extra rows and preserves advected foam coordinates and spray at that end. It does not change the hydraulic boundary. The mesh spans cell centres, so overlap a closed wall or bank by half a cell to meet the mesh.

Both drawing layers require at least two cells along each axis, at most 4,194,304 simulation cells, and at most 8,388,608 vertices including extensions. Spacing must be finite and positive. The two buffers must contain one float32 vec4 per cell. Width and height count cells, not metres.

## Standing waves and foam

Set `detailedRapids: true` on `createRiverSurface` to raise the front of a surge and the pillow of water upstream of a rock. The surface compares flow speed with the shallow-water wave speed and uses the slope along the current to locate a jump. Turbulence and advected foam from the field control bubble clouds and rafts. The accelerating tongue upstream of the jump looks smoother. Patches move with the hydraulic velocity and deform under local shear. Counter-rotating eddies disturb their paths in turbulent cells. Short-lived patches replenish fast jets. Longer-lived patches spread across the current as the wake breaks into rafts.

Set `detailedRapids: 'whitewater'` for the raised jumps, standing waves and crest spray used in Amber Rapids. This mode is for clear, steep reaches flowing toward +Z. You can pass `staticBanks: () => true` to reuse the bank reflection while the camera is stationary. Return `false` whenever reflected scene content changes.

For a silty flood, combine `detailedRapids: true` and `sediment: true`. The surface retains short reflective ripples across steep slopes and transmits more light at thin backlit crests. The extra crest lift is 21% of the clear rapids setting. The roller leans toward the inlet by at most 0.74 cells. Fresh caps gather into cream sheets that darken with age. Thin gaps reveal the water below, and fine grain fades with distance. Set the scattering and absorption in `lighting` to match the suspended material. The sediment switch has no effect without detailed rapids or when detailed swash takes precedence.

The added displacement is visual. Hydraulic samples, vehicle forces and floating cargo keep using the original stage.

Each solver tick updates a pool of patches on the GPU, including between draws. A single draw sums density, thickness and age-weighted mass over two overlapping squares of 12 and 32 metres near the camera. Its fourth channel keeps the tallest individual fold, so overlapping patches retain relief even under full coverage. The shader compares heights along the light direction at 3.6 and 14.6 cm to shade gaps between folds. Beyond these the surface uses the coarser hydraulic tracer. The first draw bakes the grain into a mipmapped atlas. Each patch keeps its grain pattern as it stretches and drains.

The default high setting uses 131,072 patches and a 1920 × 960 half-float target. Silty rapids use a 1536 × 768 target for their broader sheets. Set `quality` to `'medium'` for 49,152 patches and 1536 × 768 or `'ultra'` for 196,608 patches and 4096 × 2048.

For repeatable playback, create the surface before stepping the field and replay the same solver inputs from the start. If you supply raw buffers without a field, call `update` at 60 Hz. A seek on raw buffers reconstructs up to 152 ticks using the current buffers, so it cannot recover past changes in flow.

If a backwash film and `detailedSwash` are also enabled, the shoreline treatment takes precedence. Use `lighting.absorption` to set attenuation per metre and `lighting.scattering` to tint deeper water. For clear shallows, provide opaque bed geometry and keep transmission enabled.

## Sliding sluice

Set `sluice` when constructing a river. The barrier spans the grid between two rows and has one adjustable opening along X. The zero-based `row` names the first downstream row, so the transverse wall sits at `z = (row - height / 2) * dx`. Choose an interior row from 1 through `height - 1`. Both endpoints are in metres relative to the grid centre. Equal endpoints close the gate.

```ts
import { createRiverState, createRiverField } from 'three-waterworks'

const width = 96, height = 160, dx = .25, row = 40
const bed = new Float32Array(width * height)
const stage = new Float32Array(bed.length).fill(1.5, 0, row * width)
const field = createRiverField(createRiverState(bed, stage), {
  width, height, dx, outletClosed: true, sluice: { row, left: 0, right: 0 },
})
function advance(opening: number, dt: number) {
  // A full stroke uncovers the middle four metres.
  field.setSluice(-2 * opening, 2 * opening)
  field.step(renderer, dt)
}
```

Call `setSluice` before stepping. For the CPU reference, pass the current `sluice` in the options to `stepRiver`. Both adjacent cells use the same fraction of open face for water transport, including openings narrower than a cell. The blocked fraction reflects normal momentum. The GPU also masks foam transport and velocity differences across the closed face. Closing retains the water already downstream. No mass is inserted to animate the gate.

The barrier has zero hydraulic thickness and blocks the full water column. Draw the wall and leaves separately. Overlap the two adjacent rows by half a cell to conceal surface interpolation. Account for the time step limit during closure, when reflected flow can increase the maximum wave speed.

## Floating cargo

Use `createRiverDebris` to move a small set of props without reading water heights back to JavaScript. Create it from the river's initial state before the first dispatch. Pass the same grid, outlet mode and optional sluice as the solver.

```ts
import { createRiverDebris } from 'three-waterworks'
import { storage, instanceIndex } from 'three/tsl'

const debris = createRiverDebris(river.state, { ...grid, props: [
  { x: 1, z: -2, yaw: .4, radius: .45, draft: .16 },
  { x: 2, z: -1, yaw: 0, radius: .12, draft: .07 },
] })
const pose = storage(debris.poses, 'vec4').toReadOnly().element(instanceIndex)
const motion = storage(debris.motion, 'vec4').toReadOnly().element(instanceIndex)

function advance(dt: number) {
  river.step(renderer, dt)
  debris.step(renderer, dt)
}
```

Use one instance per input in list order. Pose contains world X, bottom elevation, world Z and yaw in radians about +Y. Set model origins at the bottom. Motion contains X and Z velocity in m/s, spin in rad/s and a floating fraction from 0 to 1. The first pose comes from the CPU-side initial bed and depth. After dispatch, use the GPU attributes. If a gate is configured, call both `river.setSluice(left,right)` and `debris.setSluice(left,right)` before stepping. Dispose the graphics first, then `debris.dispose()`, then the river.

A fixed 60 Hz update uses two dispatches and 40 bytes per prop. For closest synchronization, interleave the solver and debris once per 1/60 s tick. A longer debris update reuses the last water state. Each call accepts at most 50 ms of simulation time. Start between 1 and 512 props clear of solids, fully inside the grid, with a circular radius up to eight cells. The upstream and side boundaries confine props. At an open downstream end props leave the simulation at Y = −10000 after the footprint clears the domain.

This is one-way transport. Drag and shear use local discharge, with a velocity limit of 0.8 cell per tick. Nearby circles repel softly, so interpenetration is possible under compression. Pair work scales quadratically. For contact, a disc slides against raised bed cells above its bottom, allowing gentle slopes. Place thin barriers at least one cell wide or use the sluice. Props can add foam without changing the current.

### Optional foam wakes

Include `wakeFoam: river.foam` alongside `props` and the grid options in `createRiverDebris` to enable wakes. Supply the same `RiverField` that owns the state and advance debris after the water each tick. Omit `wakeFoam` to leave the river untouched. The prop field borrows this buffer, so dispose the props before the river.

The local current minus the resolved prop velocity sets trail direction and strength. A drifting piece matching the current is quiet. A pinned crate can shed a broad wake as water streams past it. Each emitting prop checks a small square of cells around its footprint, skipping dry cells and rejecting straight paths through a closed part of the sluice. The river then carries the deposited foam and lets it fade.

## Solver

- State stores depth, x and z momentum per unit density, and bed elevation. Cells are row-major with x increasing first. The separate tracer buffer holds foam, two material coordinates in metres, and turbulence. The renderer borrows both buffers. It never reads them back to the CPU.
- Each substep reconstructs water columns above the higher bed at each face. Rusanov fluxes with a hydrostatic pressure correction preserve a flat free surface over varying bed heights. A semi-implicit Manning term dissipates momentum. Nearly dry cells retain their mass and lose momentum below 0.1 mm depth.
- Side walls reflect. Upstream reflects by default. Set an inlet stage and speed for a prescribed upstream state. The outlet extrapolates by default. Set `outletStage` for a tailwater level or `outletClosed` for a reflecting wall. A prescribed state controls the numerical flux indirectly. Discharge in the demo is a multiplier on inlet depth and its square root scales speed.
- Two 1/120 s passes per 1/60 s tick return the result to the same bound buffer. Each call accepts up to 50 ms of elapsed time. The CPU function `stepRiver` advances a single step into distinct output storage. Use `riverTimeStep` on representative CPU states for the CFL time bound. The GPU checks initial conditions and rejects excessive inlet settings but does not adapt the time step or track the current maximum speed. Keep a safety margin for acceleration, taps and converging flows.
- Compression and vorticity create a decaying turbulence signal that seeds whitewater. Foam and material coordinates travel with the flow. Coordinates relax back to world space to bound distortion. Rendered spray uses the current cell state for the whole trajectory and can shift under sudden changes. A single depth cannot represent overturning, cavities or two independent surfaces above one cell.

## Wet edges

A dry terrain vertex need not pull the water surface up to the top of a boulder. The vertex shader estimates water level at that vertex from the six neighbors connected by triangle edges. The dry-side estimate is capped by local terrain and the interpolated signed depth clips the shoreline. The conservative solver still sees the original bed. This adds two vertex reads. The browser probe covers 258 synthetic cases including a single wet diagonal neighbor. In matched valley captures the abrupt white bars on the large foreground rock shrank. Some foam streaking remains at steep contacts.

## Wet ground after drawdown

```ts
import { createWetness } from 'three-waterworks'
import { storage, uint, varying, vertexIndex } from 'three/tsl'

const film = createWetness(field.state, { drySeconds: 8 })
film.step(renderer, 0)
const wet = varying(storage(film.wetness, 'float').toReadOnly().element(uint(vertexIndex)))
```

Use this node in a bed material to darken the sand or increase its specular response. The example assumes one terrain vertex per cell in the same order as the solver, without rendered extensions. Other meshes need to map their vertices to grid coordinates first.

After each field step call `film.step(renderer, elapsedSimulationSeconds)`. The pass reads the current depth and records one scalar at each fixed location. Ground starts to wet at 18 mm of water and saturates at 50 mm. Water leaves a film that loses half its remaining drying time in four seconds with the default settings. Its coverage then reads 0.25. It reaches zero after eight seconds and immediately replenishes on immersion. Retire the film with `film.dispose()` before disposing of the field. This mask is visual and does not remove water from the simulation.

### A film for advancing and receding water

Use `createBackwash(field.state)` in place of the basic wetness tracker. Pass `backwash: history.film` when constructing the river surface. Seed the initial bed with `history.step(renderer, 0)`, then call `history.step(renderer, dt)` after each hydraulic update. The first call takes a depth snapshot even when given a nonzero interval. This prevents the initial fill from being interpreted as a wave.

The borrowed state must be a fixed bed. The owned vec4 stores moisture, aeration, deposited foam and previous depth. A shallow moving sheet excites the aeration channel. As the sheet drains, its depth change and residual air deposit foam that fades more slowly. Returning water clears the residue. Moisture dries separately over `drySeconds` (default 5.1). The history is visual and does not affect flow, water volume or collisions. Dispose the history after the surface and any receiving materials.

On a close shoreline view, pass `detailedSwash: true` alongside `backwash` to `createRiverSurface`. This adds a raised, rippled wet edge and the same carried foam as detailed rapids. Pass simulation seconds to `surface.update` so this detail stops when you pause the water. The surface leaves flow, film and probe depths unchanged. Without a backwash buffer the option has no effect.

For a matching beach, sample the history and material coordinates at the same vertices as the river. The demo uses the same triangle diagonal and a small vertical offset. `backwashLace(positionWorld.xz, film, labels)` takes the interpolated history and `field.foam.yz` material labels. It returns coverage, relative foam brightness and a shallow edge cutoff in metres. The foam follows the moving labels in deeper water and anchors to sand as depth approaches zero.

## Shared lighting

Give `createRiverSurface` a nonzero finite `sun` vector pointing toward the light. The surface copies and normalizes it. A `sunAt(positionWorld)` callback can return a scalar TSL node for direct visibility at the displaced water position. Supply the same callback to [flood spray](RIVER.md#flood-spray) and to the bank material to keep shadows aligned. Omit it for full sun.

For water flowing between tall structures set `reflectionHeight` to a typical positive receiver height above the mean plane in metres. The mirror then projects reflected rays from the displaced surface toward that height and filters the result with mipmaps. The projection assumes a perspective camera. Floodgate uses four metres. It cannot sample occluded surfaces or recover accurate parallax for structures at every distance. Leave the option out for the original slope offset with no mip chain.

## Mesh beds

Use this when the ground, embankments and hydraulic obstacles already exist as meshes. Pass a subtree containing only solids that should affect flow. Bake once, before constructing the river.

```ts
import { meshBed, createRiverState, createRiverField } from 'three-waterworks'

const grid = { width: 160, height: 240, dx: .25 }
const bed = meshBed(levelCollision, {
  ...grid,
  fallback: -2,
  ceiling: 3,
})
const field = createRiverField(createRiverState(bed, 0), grid)
```

All coordinates are in world metres, with +Y up and +Z downstream. This example covers X from −20 to 20 and Z from −30 to 30. A cell at column i and row j stores its highest bed elevation at `bed[j * width + i]`. Its centre is `((i + .5 - width/2) * dx, (j + .5 - height/2) * dx)` in XZ. Move the level into the solver frame before baking if it is offset. The returned Float32Array is CPU data and can also initialize the reference solver.

- **fallback** fills only cells with no surface. Geometry below this elevation still wins. Uncovered cells below the water level become water, so choose an elevated fallback for sealed boundaries.
- **ceiling** ignores hits above that elevation. A bridge can leave room for water underneath while its supports still obstruct flow. A sloped ramp crossing the ceiling is clipped there. Remove roofed objects from the collision subtree if their undersides should also be ignored.
- **conservative** defaults to false. Ordinary sampling tests cell centres against projected triangles and interpolates height. A vertical wall has no projected area and a narrow bank may pass between samples. Set this option to true to clip triangles to each closed cell footprint and take the highest contact, including vertical faces. A wall on a cell boundary occupies both adjacent cells. This raises slopes and can seal narrow channels.

For smooth terrain with thin barriers, bake the barriers separately and combine by maximum. Choose a barrier fallback below the lowest terrain elevation.

```ts
import { meshBed } from 'three-waterworks'

const walls = meshBed(wallGroup, { ...grid, fallback: -100, conservative: true })
for (let i = 0; i < bed.length; i++) bed[i] = Math.max(bed[i], walls[i])
```

Combine before calling `createRiverState`. A high bed step blocks water only until it is overtopped. For an operable gate use the solver's sluice boundary.

## Current queries

Call `createRiverQueries` with the live state buffer of a [river](#bring-your-own-bed) and the same centred grid. Use this for CPU gameplay, sounds, a buoyancy controller or a crossing-depth indicator. For a large population of props, [river debris](RIVER.md) already runs on the GPU.

```ts
import { createRiverQueries, type RiverSample } from 'three-waterworks'

const queries = createRiverQueries(field.state, { width, height, dx, capacity: 8 })
let last: { time: number, water: RiverSample | null } | null = null
let active = true

function frame(dt: number) {
  field.step(renderer, dt)
  if (!queries.pending) {
    const time = field.time
    queries.sample(renderer, [player.position]).then(([water]) => {
      if (active) last = { time, water }
    }).catch(console.error)
  }
  renderer.render(scene, camera)
}

function release() {
  active = false
  queries.dispose()
  field.dispose()
}
```

The returned array follows input order. Each wet sample includes surface `height` and `depth` in metres and `velocity` in m/s with Y set to zero. `normal` is the upward unit normal of the reconstructed triangle. A sample is compatible with the water argument of [sphereBuoyancy](BUOYANCY.md). Dry points, points shallower than the 18 mm rendering threshold, and points beyond the outermost cell centres return null. Visual extensions carry no hydraulic data. The optional foam and backwash patterns can shift the visible edge slightly.

The kernel evaluates the same triangle split, six-neighbour surface and signed shoreline depth as the river mesh. It interpolates physical discharge and divides by interpolated positive depth, avoiding a false speed spike beside dry walls. The velocity is depth averaged. There is no vertical velocity, object displacement or two-way rigid-body coupling.

Use an initialized renderer and keep one batch in flight per query object. The call records the current state, copies the point coordinates before returning and asynchronously reads 32 bytes per point. It can arrive several frames later. Keep the submission tick and discard stale results. Never wait for the GPU inside a fixed-step loop. Reentrant calls reject. Default capacity is 64, maximum 65,536. The compute dispatch and input upload scale with capacity. The result copy scales with the requested count. Disposal releases the owned buffers once a pending read completes, without disposing the field.

## Flood spray

`createFloodSpray` is an optional layer for rapidly advancing water. A moving front can leave a cell in under one frame. This layer stores the launch time, velocity and water height so each burst finishes its arc after the front moves on.

For a muddy surge, set `sediment: true` on `createFloodSpray`. Neighbouring cells launch in bursts. Fast turbulent water keeps shedding spray after the front passes. The shader integrates three slices through each billow. Suspended mist has lower opacity than the dense splashes at the front. This is a rendering option. The solver does not transport sediment.

```ts
import { createFloodSpray } from 'three-waterworks'

const spray = createFloodSpray(scene, field, {
  sunAt: town.sunAt, // optional scalar node, 0 in shade and 1 in sunlight
})

// Use simulation seconds. After all hydraulic steps, before any draws
spray.update(renderer, simulationTime, { enabled })
spray.prepare(renderer, camera)

// When retiring this scene
spray.dispose()
```

Use matching grid dimensions in the solver and renderer. The active list is shared across all cameras and reflection draws. Disabled and repeated paused frames skip computation. Rewind and reactivation reset the list. After a gap longer than 250 ms, the first draw distributes new burst ages over up to 55% of their lifetimes. It estimates missed emissions from the current field. To reproduce identical motion during capture, run the same prepare steps in the same order.

## Impact plumes

Use `const plumes = createImpactPlumes(scene, field, { width, height, dx })` for tall upward steps in a static riverbed. Rebuild the effect after changing the bed.

After advancing the river, call `plumes.update(renderer, simulationSeconds, { enabled })` then `plumes.prepare(renderer, camera)`. For repeatable fast-moving impacts, prepare after each water tick even when skipping displayed frames. A paused update at the same time reuses the existing history. A rewind or a disabled interval resets the history. Call `plumes.dispose()` before disposing the river.

Set `windTorn: true` at construction for exposed ledges. Each wall cell records up to 48 impulses over four seconds. Momentum and run-up set the launch energy. Clumps, detached drops and windblown mist share an initial trajectory, then separate under different drag. The GPU projects them into one reduced-resolution density field and shades the result against the current scene depth. Two depth layers split around the world origin or an optional world-space `focus` node. Each accumulates its own optical thickness and distance. Plumes within one layer can still blend across a foreground object. The composite skips oblique planar reflections.

High (default) and ultra render density at three quarters of each viewport dimension. Medium and low use half dimensions and fewer launches per impulse. Set `returnFoam: true` to deposit falling spray into the coverage channel of the borrowed river foam buffer. The default leaves the field unchanged. Neither mode changes water volume or momentum.

### Dynamic breaker lines

`createSpindrift` adds a GPU foam tracer to `createRiverSurface`. Storm watch uses it for the advancing bore and whitewater left behind after impact. Strong local convergence combined with a steep, moving free surface produces fresh whitecaps. The history follows the water velocity plus an optional wind drift and has a half-life of about 0.86 seconds in deep water. Shallow water clears earlier. This models visible air coverage. It does not displace the surface or modify momentum.

```ts
import { createRiverSurface, createSpindrift } from 'three-waterworks'
import { Vector2 } from 'three/webgpu'

const caps = createSpindrift(field, {
  ...layout, drift: new Vector2(.21, .48),
})
const surface = createRiverSurface(scene, field, {
  ...layout, shade: caps.shade,
})
caps.step(renderer, 0) // Optional initial sample before the first tick
// Within the fixed simulation loop
field.step(renderer, 1 / 60)
caps.step(renderer, 1 / 60)
// Before drawing, using accumulated simulation time
caps.update(renderer, elapsedSeconds, { foam: foamAmount })
surface.update(renderer, elapsedSeconds, { foam: foamAmount })
```

Use the same layout and extension settings for both constructors. Supply `sunAt` to both for light occlusion. To fade into a separate horizon, compose the layers as `shade: (p, c) => horizon(p, caps.shade(p, c))`. The outer pass receives final control at the seam. Do not use the height of the constrained boundary as the outer whitecap signal. In Storm watch, a uniform incoming wave can elevate an entire grid row at once, producing a bright stripe. The outer shader uses phase and steepness of its own swell. Reflection normals come from the displaced surface tangents along the seam, then blend into smooth analytic gradients. This prevents full-height wave normals from reflecting a strip of sky across calm water.

## Wheel spray

`createWheelSpray` records the wake of a two-axle vehicle in a RiverField. Each tire samples local water depth, elevation and discharge near its leading shoulder. Signed speed selects the leading axle and current direction influences the launch. The bow wave and the tire spray share a density field. Drops separate from low clumps as the fans open. Airborne drops keep moving after a stop. A film on each tyre and the adjoining sill continues to shed water for up to 0.91 seconds after leaving the water.

```ts
import { createWheelSpray } from 'three-waterworks'

const spray = createWheelSpray(scene, field.state, {
  ...grid, // width and height in cells, dx in metres, matching the river
  track: 1.60,
  wheelbase: 2.60,
  radius: .42,
  tireWidth: .30,
})

// Each simulation tick, after stepping the river and before rendering
spray.update(renderer, simulationSeconds, {
  vehicle: {
    x: vehicle.position.x,
    z: vehicle.position.z,
    heading: vehicle.rotation.y,
    speed: signedForwardMetresPerSecond,
  },
  enabled: showSpray,
})
spray.prepare(renderer, camera)

// Before retiring the field
spray.dispose()
```

Use the centre between axles, with +Y up and local +Z forward. A heading of π/2 radians drives towards world +X at positive speed. Dimensions default to the example. The field is centred on the world origin. Keep the scene transform at identity.

Use the same initialized WebGPU renderer throughout the effect's lifetime. Sample at 60 simulation ticks per second, including ticks skipped for capture. Medium and low quality use 128 particles per wheel sample at half resolution. High and ultra use 256 at three-quarter resolution. A ring of 96 four-wheel records uses 18 KiB and receives at most 80 samples per second. Repeating an unchanged time reuses the stored contacts. Disabling the effect, moving time backwards, jumping the vehicle or advancing more than 120 ms between samples clears the visible history. Use a continuous clock for slow motion.

## Moving a body through a river

For a physical wake call `createRiverDrag` separately. It forces horizontal momentum under a set of submerged elliptical sections. Changing velocity changes the impulse. Turning or reversing the object changes which side receives the push.

```ts
import { createRiverDrag } from 'three-waterworks'

const drag = createRiverDrag(river.state, { ...grid, sections: [
  { x: 0, z: 0, bottom: .37, width: 1.84, length: 3.8 },
  ...[-.8, .8].flatMap(x => [-1.3, 1.3].map(z =>
    ({ x, z, bottom: 0, width: .31, length: .79 }))),
] })

// Per 60 Hz tick. The caller owns the rigid body and the accumulator.
drag.apply(renderer, { body: { x, y, z, heading, vx, vz, turnRate } })
river.step(renderer, 1 / 60)
spray.update(renderer, time, { vehicle: { x, z, heading, speed } })
spray.prepare(renderer, camera)
```

Use world metres and seconds, local +Z forward, yaw in radians and yaw rate in radians per second. Section coordinates and bottom heights are relative to the body origin. Use full dimensions and one to sixteen sections. A single dispatch covers a bounding patch around the body. Sections below a cell in dry terrain produce no source. A body matching the current produces no impulse. Disable the forcing by skipping `apply` and dispose with `drag.dispose()` before releasing the river.

This is one-way forcing. The method preserves water depth at each impulse. The finite-volume step then pushes water across cell faces. It does not exclude all fluid from inside a hull, calculate the reaction on the driver or model suspension. Excessive velocities are limited locally. The caller must still check the [river stability condition](RIVER.md).
