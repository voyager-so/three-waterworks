# Particle water

Use the particle field for a small volume with a moving obstacle, overturning water and detached drops. The axis-aligned bounds are fixed when the field is created. For a navigable sea or river, use the spectral or shallow-water systems.

## Simulate without reading back

```ts
import { createParticleField } from 'three-waterworks'

await renderer.init() // keep this renderer for the lifetime of the field
const field = createParticleField({ spacing: 0.11, iterations: 3, aeration: true })
function advance(dt: number) {
  field.step(renderer, Math.min(dt, 0.05))
  const { x, y, z, radius } = field.impact()
  ball.position.set(x, y, z)
  ball.scale.setScalar(radius) // unit sphere
}
// Dispose the field after the final consumer of its storage buffer.
```

The default dam occupies the negative X end of a 6 × 4 × 4 m chamber centred at (0, 2, 0). All six sides constrain particles, including the ceiling at Y = 4. The initial condition fills the other end to 44 cm. A kinematic sphere of radius 62 cm travels through the wave. Call `field.setImpactor(x, y, z)` to guide its centre toward a world position at up to 5 m/s and `field.releaseImpactor()` to resume the scripted path. By default the sphere follows its target regardless of fluid load. Enable [sphere reaction](PARTICLES.md#sphere-reaction) to measure impulses or drive a delayed dynamic response. Set `impactor: false` at construction for an unobstructed tank.

`field.positions` remains the same storage attribute across steps. Each vec4 contains world XYZ in metres and a normalized density estimate from the last constraint evaluation, before the final projection. Bind it read-only in other GPU passes. Its CPU array only describes the initial state. Use `field.time` for the simulation clock. Intervals in [0, 1] seconds accumulate into 120 Hz steps. A long frame can therefore submit substantial work. Limit the interval in a live loop.

## Rectangular containers and slosh

A tank can start with one or more boxes of liquid at rest or in motion. This example seeds an 8 × 3 × 2.2 m vessel with 1.2 m of liquid, giving 21,120 particles at 10 cm spacing.

```ts
import { createParticleField } from 'three-waterworks'

const tank = createParticleField({
  spacing: .1,
  domain: { min: [-4, .5, -1.1], max: [4, 3.5, 1.1] },
  fill: [{ min: [-4, .5, -1.1], max: [4, 1.7, 1.1], velocity: [0, 0, 0] }],
  gravity: [0, -9.81, 0],
})
function slosh(dt: number) {
  const roll = .31 * Math.sin(2 * tank.time)
  tank.setGravity(9.81 * Math.sin(roll), -9.81 * Math.cos(roll), 0)
  tank.step(renderer, Math.min(.05, dt))
}
```

Use world coordinates in metres. Custom boxes select centres on a single lattice anchored half a spacing from the lower walls. A box includes its lower bound and excludes its upper bound. The first box covering a site supplies its velocity in m/s, and overlaps never duplicate particles. Each box must lie entirely inside the domain. A custom domain without a fill starts about half full. A fill without a domain uses the original chamber bounds. Either option disables the sphere unless `impactor: true` is specified. When enabled, the scripted path is translated with the tank and constrained to leave a particle spacing between sphere and wall. The initial fill excludes the sphere.

Custom integration uses tank-local positions held in the existing working buffers. Only the published coordinates include the world offset. The renderer still receives float32 world positions. Rebase large worlds for visual precision. Changing gravity applies a uniform acceleration in the tank frame, a useful approximation for slow roll. This does not rotate the collision geometry or model centrifugal, Coriolis or angular-acceleration terms. Set gravity before the step that should feel it. Zero gravity is supported.

Each axis must admit at least one layer. The optional sphere requires at least twice its radius plus two spacings along every axis. Use 1–64 fill boxes covering at least one site in total. Allocation limits are 262,144 particles and 2,097,152 padded grid cells. The centre must lie within 2²⁰ spacings of the origin per axis. Initial speeds are limited to the smaller of 12 m/s and 0.87 spacings per 1/120 s. The gravity magnitude limit is 100 m/s².

## Numerical model

At 11 cm spacing there are 28,512 particles. Choose spacing in [0.09, 0.4] metres and 1–8 pressure iterations. Halving spacing roughly octuples the count. Each step predicts motion under gravity, applies unilateral density constraints and publishes corrected positions. The default three iterations cost fourteen compute dispatches per step. Each iteration rebuilds linked lists with atomic cell insertion and searches 27 neighbouring cells for pairs inside twice the rest spacing. There is no fixed neighbour count. A very dense cell can be expensive, and parallel insertion order means floating-point reductions need not reproduce exactly.

Density uses a compact Wendland kernel calibrated on an interior cubic lattice. Boundary terms approximate missing fluid with local planes. The last iteration adds velocity smoothing and prevents inward velocity at contact. Gravity, pressure relaxation, speed limits and smoothing are tuned for the demo. This is a visual solver with approximate volume preservation.

### Demo solvers and limits

| Scene | High | Medium and below |
| --- | --- | --- |
| Impact flume | PIC/FLIP, 256,476 particles at 5.15 cm | Particle constraints |
| Dam break | PIC/FLIP, 186,252 particles at 5.88 cm | Particle constraints |
| Ballast tank | Particle constraints, 21,120 particles at 10 cm | Particle constraints |
| Ball drop and GPU ball drop | Particle constraints | Particle constraints |

Ballast tank and both two-way sphere experiments use the same solver and surface rendering as `createParticleField`. All six walls constrain that solver. The public spacing and allocation limits above apply at every quality level.

Only the two dense demo scenes use the internal grid solver. It transfers momentum to a grid, applies six pressure sweeps per 1/120 s tick and transfers the velocity correction back to particles. The glass ends at the rim. Particles above it follow ballistic paths. Those that spill outside return near the bed with zero velocity. This keeps the particle count constant. Volume conservation is approximate, and the grid solver does not provide two-way rigid coupling.

## Draw a continuous surface

```ts
import { createParticleRenderer } from 'three-waterworks'

const water = createParticleRenderer(field.positions, {
  spacing: field.spacing,
  aeration: field.aeration,
  ellipsoids: field.ellipsoids,
  microbubbles: 'spray',
  tracedRefraction: true,
  glass: { min: [-3, 0, -2], max: [3, 4, 2], runoff: true, get time(){ return field.time } },
})
function draw() {
  field.updateEllipsoids(renderer)
  water.render(renderer, scene, camera)
}
function close() {
  water.dispose()
  field.dispose()
}
```

Call this in place of the final scene render. Put opaque geometry including the impactor in the scene. The renderer captures linear colour and depth, intersects spheres for the nearest liquid surface and integrates thickness on a half-width, half-height grid. The dense demo fields cap the front surface at 921,600 pixels before rounding, skip interior particles for this pass and use one third of its width and height for thickness. The opaque scene, spray and final shading keep their full resolution. Four one-dimensional passes compare depth against the local tangent plane. This smooths rows of particles on slopes while preserving discontinuities and the silhouette. It reconstructs the normal from the filtered depth and samples the captured scene for reflections and transmission. Occluded or off-screen geometry cannot be recovered from that image. Thickness from several layers is combined, so light passing through detached droplets and a second sheet is approximate.

Use a standard perspective camera outside the liquid with conventional WebGPU depth. The composite replaces the whole viewport and does not provide a depth buffer for subsequent draws. The internal render size is limited to 4,194,304 pixels and 4,096 pixels along either axis. Render targets belong to the particle renderer. The input storage attribute remains owned by its producer.

## Glass walls

Pass the simulation bounds as `glass` to draw four transparent sides. The top remains open for the camera. Set `time` to the simulation clock in seconds to let beads drain down the panes. A paused or omitted clock keeps the glass still.

Bounds are copied during setup. The renderer flattens normals at wet contact with the near wall. Two channels of the half-resolution thickness target estimate how much water lies in successive intervals behind the visible surface. An unsupported sheet bends light only slightly. Absorption includes water farther along the ray. This is an estimate and can merge layers separated by less than a few particle spacings.

With ellipsoids, sparse sheets contract across their shortest axis and ligaments narrow across both transverse axes. This reduces the visible thickness while leaving the fitted buffers and simulated volume unchanged. Each depth filter fits a line through connected samples and stops at gaps. Pane highlights and the default drainage are analytic. The pane effects share the final composite and do not model glass thickness.

Enable `glass.runoff` with a live clock to wet the glass where particles hit it. The renderer records the top of the water in 128 strips per pane and tracks two descending fronts for the sheet and the slower trail of beads. It runs two compute dispatches once per changed clock value. A rewind clears the history. This is a visual approximation sampled at render time, so large time jumps skip intermediate splashes. This option leaves simulation boundaries unchanged.

When tracing refraction, pass an opaque scene object or group as `submerged` alongside `tracedRefraction: true` to separate its image from the background. The renderer draws the scene once more with the object hidden and stores a full resolution color and depth target. A refracted ray must hit the nearer layer to see the object. This prevents a second outline where the bent ray misses. A single camera still cannot see around to the back of the object. The renderer borrows the object and restores its visibility after the extra draw.

With glass, aeration and `microbubbles: 'spray'`, entrained gas scatters light and small bubbles drift up relative to their carriers. Detached drops follow the particles and have no independent collision or trajectory. Only the dense demos use velocity blur for these drops. Opaque objects in front of a side pane occlude the glass and the water together.

## Refraction around submerged objects

For clear water around obstacles or above a patterned floor, pass `tracedRefraction: true` to `createParticleRenderer`. This follows the transmitted direction into the opaque depth buffer using a water index of 1.333. Where a crossing is found, the colour lookup and absorption distance use that intersection. The search stops at 4 metres or earlier for thin layers. Misses fall back to bounded UV displacement. Where the depth or the final bilinear footprint indicates a nearer occluder, the renderer fades to the original pixel to avoid duplicating that object. A texture seam can remain at the transition on a patterned floor.

## Optional ellipsoid reconstruction

```ts
import { createParticleField, createParticleRenderer } from 'three-waterworks'

const field = createParticleField({ spacing: .11, anisotropy: true })
const surface = createParticleRenderer(field.positions, {
  spacing: field.spacing,
  ellipsoids: field.ellipsoids,
})
function draw(dt: number) {
  field.step(renderer, Math.min(dt, .05))
  field.updateEllipsoids(renderer)
  surface.render(renderer, scene, camera)
}
```

Fit after the last physics step for a frame, including the first paused frame. One fit covers all cameras at that tick. Calling it again at the same tick does no work. Dispose the surface before the field. The field owns the display buffers.

## Optional aeration

Set `aeration: true` when constructing the field and pass `aeration: field.aeration` to the renderer. The field owns the scalar float32 buffer, with one value in [0, 1] per particle. A value of one indicates saturated visual whitewater. The tracer is passive and has no effect on fluid mass, pressure or particle velocity.

With `aeration` bound, set `microbubbles: true` on the renderer for fine bubbles. Use `microbubbles: 'spray'` to render detached parcels as beads outside the continuous liquid surface. These effects leave particle motion unchanged.

## Floor caustics

Use the same light vector for the liquid and the refracted light pool on its floor. The projector borrows particle positions. It owns its storage texture and intermediate buffers.

```ts
import { createParticleCaustics } from 'three-waterworks'
import { positionWorld } from 'three/tsl'

const light = createParticleCaustics(field.positions, { spacing:field.spacing, ...domain })
// During material construction, in a TSL graph
floor.colorNode = ambient.add(direct.mul(light.sample(positionWorld)))

// Once per changed particle state or light direction, before surface.render
surface.setSun(sun)
light.update(renderer, field.time, { direction: sun })
```

The six compute passes estimate the top interface and liquid thickness from the light's viewpoint, filter the field in two axes, refract four samples per pixel and resolve accumulated flux onto the horizontal receiver. Outside the tank the multiplier is one. Light slopes clamp to 0.65 to bound the working set. The effect fades at grazing angles and skips dispatches below a normalized light elevation component of 0.18. It models one refracting interface. It misses internal reflections, multiple sheets of spray and shadows cast by solids. Dispose with `light.dispose()` after removing the receiving material.

## Static obstacles

Add up to eight fixed shapes to `createParticleField`. The bounds and shape coordinates are world metres. This configuration places a submerged sill, a sphere and an angled round bar across a flume.

```ts
import { createParticleField, type ParticleSolid } from 'three-waterworks'

const solids: ParticleSolid[] = [
  { type: 'box', min: [-1, 0, -1.7], max: [-.6, .8, 1.7] },
  { type: 'sphere', center: [.5, 1.2, .45], radius: .47 },
  { type: 'capsule', a: [2, .7, -.95], b: [2, 1.5, .95], radius: .24 },
]
const water = createParticleField({
  domain: { min: [-4, 0, -1.7], max: [4, 4, 1.7] },
  fill: [{ min: [-4, 0, -1.7], max: [-1.5, 3, 1.7] }],
  spacing: .12,
  solids,
})
```

Draw matching opaque meshes separately. A box is axis aligned. The capsule endpoints are the two hemisphere centres. Its straight section spans the distance between endpoints, and coincident endpoints give a sphere. The solver removes initial sites closer than half a spacing to the solid. The initial volume decreases by the excluded particles. A nonempty list without a fill starts half full in the specified or default domain. An empty list preserves the standard [tank](PARTICLES.md) defaults.

### Clearance

- Every box dimension must be at least one spacing. A rounded solid needs at least half a spacing of radius.
- Keep the whole shape inside the tank. Box faces may sit flush against tank walls. All other wall gaps, including the gaps to rounded shapes, must be at least 1.05 spacings.
- Separate each pair of axis-aligned bounding boxes by at least 1.05 spacings on one or more axes. This check is conservative. It can reject angled objects that would miss each other. It avoids pinching centres between contacts during projection.
- The moving impactor is disabled with static obstacles. Explicitly combining both is rejected.

## Sphere reaction

```ts
import { createParticleField, createImpactorBody } from 'three-waterworks'

const field = createParticleField({
  domain: { min: [-3, 0, -2], max: [3, 4, 2] },
  fill: [{ min: [-3, 0, -2], max: [3, 1.65, 2] }],
  impactor: true,
  reaction: true,
  fluidDensity: 1000,
})
const body = createImpactorBody(field, {
  mass: 650,
  velocity: [-1.5, 0, 0],
  gravity: [0, -9.81, 0],
})

function frame(dt: number) {
  body.step(renderer, Math.min(.05, dt))
  const p = field.impact()
  ballMesh.position.set(p.x, p.y, p.z)
  surface.render(renderer, scene, camera)
}

// At teardown, release consumers before their source.
body.dispose()
surface.dispose()
field.dispose()
```

Use an initialized WebGPU renderer and the [particle surface](#draw-a-continuous-surface) bound to the field. Add an opaque sphere of radius `field.impact().radius` in the same scene. A fresh field starts at the usual scripted position, subject to tank clearance. For custom fills or domains request both `impactor: true` and `reaction: true`. Static tank solids remain incompatible with the moving sphere.

The controller owns field stepping, sphere targets and the initial gravity setting. It advances the body and fluid together at 120 Hz, including when a display frame spans several ticks. Use `body.applyImpulse(x, y, z)` in N·s for game events. Read `body.velocity` in m/s. Disposing the controller releases the sphere back to the built-in trajectory and leaves the field alive. The sphere speed limit remains 5 m/s. Tank walls stop the centre one radius plus one particle spacing from the wall.

Use `distribute: true` to smooth delayed feedback over several steps. `maxAge` defaults to 0.1 seconds. Monitor `body.expired` for discarded samples and `body.error` for readback failures.

## Use another physics engine

Create the field with `reaction: true` and drive it directly, omitting the controller. Call `field.setImpactor(x, y, z)` with each target, then advance the field normally. The source of truth for collisions is the sphere returned by `field.impact()`. If an external body exceeds the speed or tank limits, its pose can separate from the actual collider.

```ts
// After submitting the frame's simulation ticks.
void field.readReaction(renderer).then(sample => {
  if (!sample) return
  const age = field.time - sample.time + sample.duration
  if (age <= .1) rigidBody.applyCentralImpulse(...sample.impulse)
}).catch(reportReadbackError)
```

A sample contains a world-space impulse triple in N·s, an interval mean force triple in N, the end time and duration in simulation seconds. Each successful submission drains the accumulated ticks since the previous submission. Concurrent requests and requests with no new ticks resolve to `null`. A failed mapping after submission loses that interval. Later ticks continue accumulating separately. Treat the impulse as an integrated momentum change. Do not multiply it by frame time or additionally apply the mean force.

A GPU consumer can instead call `field.flushReaction(renderer)`. When it returns true, the one-element `field.reaction` storage buffer contains `vec4(impulseXYZ, duration)` for that interval. Consume it in queue order before the next flush. A false result means the buffer was unchanged. Flushing and reading drain the same accumulator. Disabled fields have no reaction buffer, return false from flush and null from read.

## GPU sphere

Use `gpuBody` for a dynamic sphere whose pose stays on the GPU. The body advances at the same 120 Hz as the fluid. One display frame can submit several ticks without waiting for a reaction sample. The existing [CPU controller](PARTICLES.md#sphere-reaction) is useful when a gameplay system needs the pose on the host.

```ts
import {createParticleField, createParticleRenderer} from 'three-waterworks'
import {Mesh, MeshBasicNodeMaterial, SphereGeometry} from 'three/webgpu'
import {positionGeometry, storage, uint} from 'three/tsl'

const field = createParticleField({
  fill: [{min: [-3, 0, -2], max: [3, 1.58, 2]}],
  gpuBody: {mass: 610, velocity: [-1.28, 0, .31]},
})
const water = createParticleRenderer(field.positions, {spacing: field.spacing})
const pose = storage(field.gpuBody!, 'vec4').toReadOnly().element(uint(0))
const paint = new MeshBasicNodeMaterial({color: 0xff5025})
paint.positionNode = positionGeometry.mul(pose.w).add(pose.xyz)
const ball = new Mesh(new SphereGeometry(1, 48, 24), paint)
ball.frustumCulled = false
scene.add(ball)

function launch() {
  field.applyImpactorImpulse(-1500, 1800, 0)
}
function frame(dt: number) {
  field.step(renderer, Math.min(.05, dt))
  water.render(renderer, scene, camera)
}

function dispose() {
  ball.removeFromParent()
  ball.geometry.dispose()
  paint.dispose()
  water.dispose()
  field.dispose()
}
```

Initialize the renderer before the first frame. The sphere mesh above should have an identity world transform. Its vertex shader places the sphere in world space. CPU frustum culling and raycasts still see a unit sphere at the origin. The lab also feeds the GPU pose to its deck lighting, so the shadow and visible ball move together.

### Storage and controls

The field owns `gpuBody`, a storage attribute with three vec4 entries. Consumers should bind it read-only. The CPU array only describes the starting state.

| Index | XYZ | W |
| --- | --- | --- |
| 0 | World position in metres | Radius in metres |
| 1 | Velocity in m/s after fluid feedback | Zero |
| 2 | Measured fluid impulse in N·s for the latest tick | Tick duration in seconds, initially zero |

`applyImpactorImpulse(x, y, z)` queues a world-space impulse in N·s. Multiple calls add together. A partial tick leaves it queued. The next completed tick consumes it once. The result of index 2 is measured before response limiting and excludes these external commands. It is one tick of telemetry, even when the frame spans multiple ticks.

The sphere starts at the same position as the scripted impactor and retains a radius of 0.62 m. Gravity from `setGravity` affects both sphere and water. Settings default to 650 kg, zero velocity, 0.36 s⁻¹ damping, 0.18 wall restitution and a 60 m/s² cap on acceleration from the liquid. The 5 m/s speed limit and one-spacing wall clearance of the scripted sphere still apply. A custom fill excludes the initial sphere.

GPU control is exclusive. It implies an active impactor and cannot be combined with static particle obstacles, `impactor: false`, or `reaction: true`. The host functions `impact`, `setImpactor`, and `releaseImpactor` reject calls. No host reaction history is accumulated. Calling `readReaction` gives null and `flushReaction` gives false. A diagnostic can inspect `renderer.getArrayBufferAsync(field.gpuBody!)` separately, but simulation and rendering never require that transfer.
