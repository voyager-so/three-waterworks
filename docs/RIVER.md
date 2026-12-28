# Amber Rapids

Build a bed from [level meshes](MESH-BED.md) or [sample the live current](RIVER-QUERIES.md) for gameplay.

Open `?scene=river`. Switch to Upriver for a moving view, or Overhead for the effect of changing discharge. Run the clock for a while after moving the slider. Only the upstream boundary changes immediately. A pulse takes time to travel downstream. Taps push the local fluid outward without adding depth. Picking uses the approximate initial stage to avoid reading back GPU state.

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

Run `node --import tsx --test tests/sluice.test.ts` for the CPU checks and `CHROME=/path/to/chrome node tests/river-layout.mjs` for GPU readback against the CPU reference. The optional `node --import tsx scripts/flood-stress.ts` runs 30 seconds of the town fixture on the CPU with repeated releases, throttling and corner impacts. It checks the stability bound, dry building footprints and arrival at the outlet.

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

This is one-way transport. Drag and shear use local discharge, with a velocity limit of 0.8 cell per tick. Nearby circles repel softly, so interpenetration is possible under compression. Pair work scales quadratically. For contact, a disc slides against raised bed cells above its bottom, allowing gentle slopes. Place thin barriers at least one cell wide or use the sluice. The current does not react to props. Run `node --import tsx --test tests/debris.test.ts` and the GPU layout test above to check grounding, wall handling and release.

## Solver

- State stores depth, x and z momentum per unit density, and bed elevation. Cells are row-major with x increasing first. The separate tracer buffer holds foam, two material coordinates in metres, and turbulence. The renderer borrows both buffers. It never reads them back to the CPU.
- Each substep reconstructs water columns above the higher bed at each face. Rusanov fluxes with a hydrostatic pressure correction preserve a flat free surface over varying bed heights. A semi-implicit Manning term dissipates momentum. Nearly dry cells retain their mass and lose momentum below 0.1 mm depth.
- Side walls reflect. Upstream reflects by default. Set an inlet stage and speed for a prescribed upstream state. The outlet extrapolates by default. Set `outletStage` for a tailwater level or `outletClosed` for a reflecting wall. A prescribed state controls the numerical flux indirectly. Discharge in the demo is a multiplier on inlet depth and its square root scales speed.
- Two 1/120 s passes per 1/60 s tick return the result to the same bound buffer. Each call accepts up to 50 ms of elapsed time. The CPU function `stepRiver` advances a single step into distinct output storage. Use `riverTimeStep` on representative CPU states for the CFL time bound. The GPU checks initial conditions and rejects excessive inlet settings but does not adapt the time step or track the current maximum speed. Keep a safety margin for acceleration, taps and converging flows.
- Compression and vorticity create a decaying turbulence signal that seeds whitewater. Foam and material coordinates travel with the flow. Coordinates relax back to world space to bound distortion. Rendered spray uses the current cell state for the whole trajectory and can shift under sudden changes. A single depth cannot represent overturning, cavities or two independent surfaces above one cell.

## Verification

Run `npm test` for closed-basin mass, lake-at-rest balance, dry-bed dam break convergence, uniform stream drag, open boundaries, initial stability and ownership. The smoke test checks the WebGPU result against the CPU reference in both an interrupted lake and a moving channel with a mid-run inlet change. Readbacks occur only in tests. The local SwiftShader run matched the lake exactly and the moving state within 4.8e-7 after fourteen substeps. The browser also exercises the river after the waterfall and returns to the reef.

## Empty cells and inactive spray

The solver reconstructs the four boundary states before checking for an entirely dry stencil. A dry cell with any wet neighbor still participates in the flux solve. Tracers read the upwind neighbor on each axis plus the center. Flat-colored vegetation reuses a local vertex only when both position and tint agree.

Call `spray.prepare(renderer, camera)` **after** the last hydraulic step and **before** the first view each frame. This optional pass clears an indirect draw count, then appends each cell above the existing energy threshold. Three instances share each source cell. Random phases use the original grid ID, so atomic append order cannot change a droplet's trajectory. The reflected view can reuse the list.

When skipping disabled spray, call prepare again before showing it. If you never call prepare, the initial identity list covers the whole field. Once you have prepared a list, it stays active until replaced. This path uses GPU indirect drawing, with no per-frame CPU readback. The draw call count is unchanged. Savings depend on coverage and the cost of two extra dispatches.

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

## Black arch

Select Black arch or load `?scene=tide`. In Controls, adjust Swell to change the next pulses at the ocean boundary. Try the overhead view as the wave runs past the arch. The dark patches on the beach behind the retreating foam are the wetness history. Click water to disturb it. Picking uses a still-water approximation.

The example simulates a 192 × 144 grid at 18 cm spacing with a closed landward boundary. The topography includes the arch feet, an off-centre channel and a depression. The arch span sits above the simulated flow. A 38 m visual extension connects the simulated inlet to the distant ocean. The visible sand shares solver elevations at cell centres, with an additional apron beyond the grid.

The incoming 6.8-second swell is shaped for a short run-up followed by a longer return flow. Its inlet velocity comes from a shallow-water simple wave with a reference depth of 1.5 m. This test represents a beach swash cycle. It does not model an astronomical tide, overturning waves or undercut rocks. The prescribed boundary can reflect outgoing energy. The planar reflection uses a fixed sea-level plane.

### Shared lighting

Give `createRiverSurface` a nonzero finite `sun` vector pointing toward the light. The surface copies and normalizes it. A `sunAt(positionWorld)` callback can return a scalar TSL node for direct visibility at the displaced water position. Supply the same callback to [flood spray](flood-spray.md) and to the bank material to keep shadows aligned. Omit it for full sun.

## Floodgate

Open `?scene=flood&flow=1.5&camera=follow` to track a surge through a market. Press **G** with the canvas active to close or reopen the gate. The Gate slider requests an aperture between 0 and 100 percent. The default flow of 1 requests 60 percent. A full stroke takes 48 simulation ticks (0.8 seconds). Closing the gate lets the street drain. **Drain and restart** resets the water and all cargo immediately and preserves the selected aperture.

The 32 × 48 m domain uses 192 × 288 cells. The upper boundary feeds the reservoir, the lower boundary drains it. Raised curbs, crossings and building footprints share coordinates with the mesh. A wetness field darkens the pavement. Compare the first advancing front from orbit at tick 112 and switch to follow at tick 232 to inspect the reflection and spray against the shops.

The water carries eight crates, six spars and forty oranges. These objects sample the current and bed. They do not displace water, dam the gate or resolve collisions against each other. Doors, shop fittings and small street details are decorative. The simulation represents a single water height per cell. [Spray](flood-spray.md) adds airborne motion without changing the conserved volume.

### Optional foam wakes

Include `wakeFoam: river.foam` alongside `props` and the grid options in `createRiverDebris` to enable wakes. Supply the same `RiverField` that owns the state and advance debris after the water each tick. Omit `wakeFoam` to leave the river untouched. The prop field borrows this buffer, so dispose the props before the river.

The local current minus the resolved prop velocity sets trail direction and strength. A drifting piece matching the current is quiet. A pinned crate can shed a broad wake as water streams past it. Each emitting prop checks a small square of cells around its footprint, skipping dry cells and rejecting straight paths through a closed part of the sluice. The river then carries the deposited foam and lets it fade.

This costs one extra storage binding in the existing contact pass, with no extra dispatches or history allocations. Only foam coverage and churn energy change. Nonnegative float32 values in these lanes have the same order as their unsigned bit representations. Atomic maximum retains the strongest overlapping source, including any existing foam. The two material coordinates, depth and discharge remain unchanged. This optical wake exerts no force on the water.

For water flowing between tall structures set `reflectionHeight` to a typical positive receiver height above the mean plane in metres. The mirror then projects reflected rays from the displaced surface toward that height and filters the result with mipmaps. The projection assumes a perspective camera. Floodgate uses four metres. It cannot sample occluded surfaces or recover accurate parallax for structures at every distance. Leave the option out for the original slope offset with no mip chain.

### A film for advancing and receding water

Black arch uses `createBackwash(field.state)` in place of the basic wetness tracker. Pass `backwash: history.film` when constructing the river surface. Seed the initial bed with `history.step(renderer, 0)`, then call `history.step(renderer, dt)` after each hydraulic update. The first call takes a depth snapshot even when given a nonzero interval. This prevents the initial fill from being interpreted as a wave.

The borrowed state must be a fixed bed. The owned vec4 stores moisture, aeration, deposited foam and previous depth. A shallow moving sheet excites the aeration channel. As the sheet drains, its depth change and residual air deposit foam that fades more slowly. Returning water clears the residue. Moisture dries separately over `drySeconds` (default 5.1). The history is visual and does not affect flow, water volume or collisions. Dispose the history after the surface and any receiving materials.

For a matching beach, sample the history and material coordinates at the same vertices as the river. The demo uses the same triangle diagonal and a small vertical offset. `backwashLace(positionWorld.xz, film, labels)` takes the interpolated history and `field.foam.yz` material labels. It returns coverage, relative foam brightness and a shallow edge cutoff in metres. The foam follows the moving labels in deeper water and anchors to sand as depth approaches zero. The wet-sand shader approximates the arch reflection with a silhouette. This part is specific to the demo.

The optional path adds one history update per hydraulic step with no neighbor reads. A 192 × 144 field requires 432 KiB for the history, 324 KiB more than a scalar wetness buffer. The procedural edge pattern runs on both water and sand. Other river surfaces omit this shading path by default. The browser check `node tests/backwash-probe.mjs` verifies still water, a draining pulse, a paused update and drying.
