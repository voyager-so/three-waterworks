# Three-dimensional tank

See [static obstacles and the impact flume](PARTICLE-SOLIDS.md) for fixed boxes, spheres and capsules.

Use the particle field for a small volume with a moving obstacle, overturning water and detached drops. The axis-aligned bounds are fixed when the field is created. For a navigable sea or river, use the spectral or shallow-water systems.

Open `?scene=tank` for the dam break. In Controls, select **Ball drop** to [launch a free sphere](PARTICLE-REACTION.md) or set **Surface fit** to Ellipsoids. Changing either option restarts the experiment. In Dam break, grab the orange sphere and drag it up through the water. Drag elsewhere to orbit. Use Controls → Restart dam break to refill the tank. During development, `?scene=tank&coarse` uses 22 cm spacing for software validation. The number of initial layers is rounded at each spacing, so the water volume can differ.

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

The default dam occupies the negative X end of a 6 × 4 × 4 m chamber centred at (0, 2, 0). All six sides constrain particles, including the ceiling at Y = 4. The initial condition fills the other end to 44 cm. A kinematic sphere of radius 62 cm travels through the wave. Call `field.setImpactor(x, y, z)` to guide its centre toward a world position at up to 5 m/s and `field.releaseImpactor()` to resume the scripted path. By default the sphere follows its target regardless of fluid load. Enable [sphere reaction](PARTICLE-REACTION.md) to measure impulses or drive a delayed dynamic response. Set `impactor: false` at construction for an unobstructed tank.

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

Run `node --import tsx --test tests/container.test.ts` for lattice, validation and lifetime checks. Run `CHROME=/path/to/chrome node tests/container-probe.mjs` to compare translated boxes 4,096 m apart along X, follow a single accelerated particle and step the vessel above.

## Numerical model

At 11 cm spacing there are 28,512 particles. Choose spacing in [0.09, 0.4] metres and 1–8 pressure iterations. Halving spacing roughly octuples the count. Each step predicts motion under gravity, applies unilateral density constraints and publishes corrected positions. The default three iterations cost fourteen compute dispatches per step. Each iteration rebuilds linked lists with atomic cell insertion and searches 27 neighbouring cells for pairs inside twice the rest spacing. There is no fixed neighbour count. A very dense cell can be expensive, and parallel insertion order means floating-point reductions need not reproduce exactly.

Density uses a compact Wendland kernel calibrated on an interior cubic lattice. Boundary terms approximate missing fluid with local planes. The last iteration adds velocity smoothing and prevents inward velocity at contact. Gravity, pressure relaxation, speed limits and smoothing are tuned for the demo. This is a visual solver with approximate volume preservation.

## Check the implementation

Run `npm run smoke:tank` with a WebGPU browser, setting `CHROME` to its executable if needed. Set `SOFTWARE=1` for Chromium with SwiftShader. The test compares a deliberately dense neighbourhood to a brute-force calculation, then advances a coarse tank for one simulated second. It checks displacement, contact, bounds, density and buffer release. `FULL=1` selects the default spacing and a single step. Set `FRAMES=120` to run a full second at that density.

## Draw a continuous surface

```ts
import { createParticleRenderer } from 'three-waterworks'

const water = createParticleRenderer(field.positions, { spacing: field.spacing, aeration: field.aeration })
function draw() {
  water.render(renderer, scene, camera)
}
function close() {
  water.dispose()
  field.dispose()
}
```

Call this in place of the final scene render. Put opaque geometry including the impactor in the scene. The renderer captures linear colour and depth, intersects spheres for the nearest liquid surface and integrates thickness on a half-width, half-height grid. Four one-dimensional passes compare depth against the local tangent plane. This smooths rows of particles on slopes while preserving discontinuities and the silhouette. It reconstructs the normal from the filtered depth and samples the captured scene for reflections and transmission. Occluded or off-screen geometry cannot be recovered from that image. Thickness from several layers is combined, so light passing through detached droplets and a second sheet is approximate.

Use a standard perspective camera outside the liquid with conventional WebGPU depth. The composite replaces the whole viewport and does not provide a depth buffer for subsequent draws. The internal render size is limited to 4,194,304 pixels and 4,096 pixels along either axis. Render targets belong to the particle renderer. The input storage attribute remains owned by its producer.

## Refraction around submerged objects

For clear water around obstacles or above a patterned floor, pass `tracedRefraction: true` to `createParticleRenderer`. This follows the transmitted direction into the opaque depth buffer using a water index of 1.333. Where a crossing is found, the colour lookup and absorption distance use that intersection. The search stops at 4 metres or earlier for thin layers. Misses fall back to bounded UV displacement. Where the depth or the final bilinear footprint indicates a nearer occluder, the renderer fades to the original pixel to avoid duplicating that object. A texture seam can remain at the transition on a patterned floor.

The option adds up to 10 search taps, one fallback depth tap and 5 refinement taps per covered pixel in the existing composite. It allocates no new render targets. This is a single-interface screen-space approximation. Thin objects can fall between taps and a nearby depth discontinuity can obscure the true receiver. The GPU smoke test places a coloured stripe at the predicted Snell intersection below a tilted bed of particles, then checks foreground rejection and a submerged occluder.

## Optional ellipsoid reconstruction

Try `?scene=tank&anisotropy=1` or `?scene=flume&layout=piles&anisotropy=1`. Set the flag to 0 for spherical splats. Use the same simulation tick when comparing the two.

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

The fit rebuilds the neighbourhood grid and measures a weighted covariance over two particle spacings. Dense sheets flatten along their thinnest axis. Isolated droplets stay spherical. A centre moves by at most 0.18 spacings. Relative principal radii multiply to one and stay between 0.70 and 1.43. The renderer intersects camera rays with each oriented ellipsoid for depth and optical thickness. These changes only affect the image. The simulation, collisions and caustic projection use the original particles. The sum of the individual ellipsoid volumes is preserved, but overlaps can change the apparent outline or create gaps.

Budget three additional compute dispatches per displayed tick and 48 bytes of GPU storage per particle (1.31 MiB for 28,512 particles), plus the additional vertex and ray work. The cheaper sphere path is the default.

Run `node tests/ellipsoids-probe.mjs` and `node tests/ellipsoid-render-probe.mjs` with `CHROME` set for WebGPU. The first checks a tilted sheet and translated vessel. The second checks analytic ray depths, path lengths, rotations, near clipping and occlusion.

## Optional aeration

Set `aeration: true` when constructing the field and pass `aeration: field.aeration` to the renderer. The field owns the scalar float32 buffer, with one value in [0, 1] per particle. A value of one indicates saturated visual whitewater. The tracer is passive and has no effect on fluid mass, pressure or particle velocity.

The source combines neighbour-relative velocity variance with the asymmetry of the local density kernel. Missing neighbours at solid boundaries are compensated by the same wall term as the pressure solve. Coherent ballistic flight alone generates no foam. The tracer moves with each particle, exchanges with its neighbours and decays faster when submerged. The final velocity pass stages new values in its unused fourth lane, then the publish pass updates the history. This avoids reading partially updated neighbours and adds no dispatches. At default spacing, aeration adds 114,048 bytes of storage and the last pressure sweep uses eight storage bindings.

Run `AERATION=1 CHROME=/path/to/chrome node tests/tank-probe.mjs` for quiet-start, entrainment, passive-pressure, dissolution and resource checks.

## Optical bubbles

Enable via `createParticleRenderer(field.positions,{spacing:field.spacing,aeration:field.aeration,microbubbles:true})`. It needs a field created with `aeration:true`. Omitting either option leaves the ordinary thickness pass and material intact.

Three candidate clusters share an axis seeded from each particle ID. The cluster centres translate in world space with the particle, forming a broader cloud near it, a streak farther out and a small spray tip. Relative density spreads the clusters around isolated particles. The whole effect fades with the solver's gas fraction. A camera-facing footprint uses three independently filtered scales of irregular clumps, folded strands and tiny sparkling tips. The opaque scene clips the clusters. The reconstructed liquid depth attenuates buried grains. Bubbles alter the transmitted color before reflection and glints. A modest broad gas tint replaces fully opaque blue-white extinction.

This is surface detail driven by the solver, with no secondary pressure solve. Individual bubbles have no independent lifetime, velocity, collision or lighting query. Their randomized axes aren't derived from flow direction. Tips may cross an invisible tank wall or extend beyond the liquid. Very close or steep side views can reveal the camera-facing texture of a cluster. IDs should remain stable across frames.

Enabled cost is one additive RG16F pass and one texel read in the final composite. The attachment takes 4 bytes per working pixel, roughly 8 MiB at 1080p, with no depth buffer. At 28,512 particles, the extra draw has 85,536 indexed candidate quads (342,144 distinct vertices). Low-air quads are collapsed before rasterization, so vertex work still scales with the particle count. There is no extra compute dispatch, CPU per-particle work, history texture or readback. The demo enables this pass. Profile it on the target GPU before enabling it in a game.

A 0.95 s checkpoint at rest spacing 0.11 m had 6,125 primary clusters, 3,839 streaks and 3,051 tips above their optical threshold. About 15% of candidate quads reached rasterization before view clipping. These counts describe only this fixture.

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

Run `CHROME=/path/to/chrome npm run smoke:container` for the translated tank and numerical lighting checks. These include a flat slab, reversing wave crests, an oblique source, repeatability and night fade.

## Ballast tank

Open `?scene=ballast`. The tank is 8 × 2.2 metres in plan and 3 metres high. At rest it holds a 1.2 m layer of water, represented by 21,120 particles at 10 cm spacing. Use **Controls → Ship motion** to vary the drive. The lowest setting eases the deck to level. The water keeps its momentum. **Reset ballast** recreates the initial layer and restarts the drive.

The solver works in deck coordinates. It rotates gravity and the incoming light into the ship frame every fixed step, and the horizon moves relative to the deck. The primary forcing frequency is 86% of the lowest linear slosh mode, with a second axis and a smaller modulation. This is a prescribed tilt experiment. It omits the other accelerations of a rotating frame, vessel displacement and fluid feedback on the ship. The outside sea is an analytic backdrop. The tank has a solid upper bound, even though the inspection faces are open for visibility.

For games with changing gravity, the aeration model uses a minimum reference acceleration of 1 m/s² and attenuates the directional rise term below that value. This bounds the gain at zero gravity. The actual force still goes continuously to zero.

The custom lattice counts candidate sites in the tank frame, including near integer cell boundaries and tangencies to the excluded sphere. A one-particle-thick axis cannot separate a coincident pair. The collision fallback chooses from the other axes when they admit multiple centres. These rules improve stability in thin chambers. They do not turn the three-dimensional density kernel into a calibrated two-dimensional solver.
