# Buoyancy for a game physics engine

Approximate the hull with a small set of non-overlapping spheres. Each call to `sphereBuoyancy` computes the hydrostatic force, drag and application point for one sphere. The host physics engine integrates the body, applies its own gravity, resolves contacts and advances time. The evaluator uses metres, kilograms and seconds, +Y up, and world-space vectors. It does not read GPU buffers or inject a wake.

## Float your own model

[Copy a complete sunset boat page](FIRST-SCENES.md#sunset-with-a-floating-boat) and swap in your glTF.

Supply a mesh, group or loaded GLTF scene. For a rigid hull, position the model root at the center of mass, use metres, and keep parent transforms uniformly scaled and free of shear. The default pontoons come from the object's local mesh bounds. For a long or irregular hull, specify each local center and a sphere radius in world metres. Set the mass in kg so the pontoons have enough displacement to hold it.

```ts
import { createFloat, createOcean, oceanPreset } from 'three-waterworks'

const boat = createFloat(gltf.scene, {
  mass: 410,
  mask: [[-.7, -2], [.7, -2], [.65, .8], [0, 2], [-.65, .8]],
})
const ocean = createOcean(scene, { ...oceanPreset('tropical', 'high'), mask: boat.mask })

// Per frame, before rendering. The damping and buoyancy step uses 120 Hz internally.
ocean.step(renderer, dt, { boat: boat.wake() })
boat.step(dt, ocean.sample)
```

The built-in body integrates gravity and pontoon loads. Set or change `boat.velocity` and `boat.angularVelocity` to drive it. Add a physics engine when you need rigid-body collisions. `mask: true` fits two cross sections of the largest mesh spanning local Y = 0 and follows the taper between them. Use it for a convex hull with the root near the waterline. If no sections are available it falls back to the local bounding box. For a segmented or irregular model, trace a convex outline just inside the hull at its expected draft, in clockwise or counterclockwise XZ order. A footprint wider than the waterline leaves visible gaps around a tapered bow or stern. The material clips water within that footprint and the model's vertical bounds. Use `boat.sync()` after moving a body externally to refresh the mask transform. The mask can also be passed to Bluewater.

### Feed an existing physics engine

For each physics substep, copy the body's current pose to the Three object. Align the object's origin with the body's center of mass. Pass its world linear and angular velocities to `loads`, and feed the resulting point forces to the engine before advancing it. The arrays and vectors are reused by the next call.

```ts
const motion = { velocity: rapierBody.linvel(), angularVelocity: rapierBody.angvel() }
for (const { force, point } of boat.loads(ocean.sample, motion, fixedDt)) {
  rapierBody.applyImpulseAtPoint({
    x: force.x * fixedDt, y: force.y * fixedDt, z: force.z * fixedDt,
  }, point, true)
}
```

- With jolt-physics, reuse a `Jolt.Vec3` for force and a `Jolt.RVec3` for the world point. Copy each load into them with `Set(x, y, z)` and call `bodies.AddForce(id, force, point, Jolt.EActivation_Activate)`. Release both temporary vectors with `Jolt.destroy` on teardown. [Jolt BodyInterface](https://jrouwe.github.io/JoltPhysicsDocs/5.5.0/class_body_interface.html)
- With cannon-es, use two `CANNON.Vec3` values. Set the first to the world force, the second to `point − body.position` in world axes, then call `body.applyForce(force, offset)`. [cannon-es Body](https://github.com/pmndrs/cannon-es/blob/master/src/objects/Body.ts)
- With Rapier, the impulse approach above composes with the caller's other persistent forces. [Rapier rigid bodies](https://www.rapier.rs/docs/user_guides/javascript/rigid_bodies/)

Use `boat.wake(motion)` for the same body's visual wake and leave gravity to the physics engine. Put multiple moving hulls into stable wake slots and set `hullCapacity` accordingly.

### Check the draft

For a 1 × 0.6 × 1 m box centered at its origin, put four 0.25 m radius pontoons at X and Z offsets of ±0.25 m and Y = 0. With water density 1,000 kg/m³, half the combined sphere volume supports 130.90 kg. A box of that mass should settle with its center at sea level and 0.30 m of draft.

### Respond to wakes

`ocean.sample` supplies the fast background swell. The [boat example](../examples/boat/main.ts) batches both the launch's and the crate's pontoon positions into one `createInteractionQueries` call after stepping the water. It adds the latest nearby GPU offset to the current analytic sample with `addInteraction`. A late readback or a moved pontoon uses the analytic sample for that tick. Local wake queries fade toward the edges of the interaction grid at ±32 m.

## Four float points on a raft

Four spheres of radius 25 cm displace about 262 litres when fully submerged. A 131 kg body floats with their centers near the surface in fresh water. Put two on each side of the center of mass to get restoring moments in both roll and pitch. Keep centers at least a diameter apart. Overlaps count the same water more than once.

This adapter uses a caller-owned body and a water sampling function. Map the four body methods to the engine's equivalent operations. Construct the adapter once, then call the returned function before every fixed physics substep.

```ts
import {
  sphereBuoyancy, type BuoyancySample, type BuoyancyVector as Vec,
  type BuoyancyWater,
} from 'three-waterworks'

interface Body {
  mass: number
  worldPoint(local: Vec): Vec
  velocityAt(world: Vec): Vec
  angularVelocity(): Vec
  addForceAtPoint(force: Vec, world: Vec): void
}

function makeRaftForces(body: Body, sample: (x: number, z: number, t: number) => BuoyancyWater) {
  const floats = [-1, 1].flatMap(side => [-1, 1].map(end => ({
    x: .68 * side, y: -.15, z: 1.1 * end,
  })))
  let result: BuoyancySample | undefined
  return function applyWater(t: number, dt: number) {
    const angularVelocity = body.angularVelocity()
    const options = { dt, effectiveMass: body.mass / floats.length }
    for (const local of floats) {
      const center = body.worldPoint(local)
      const sphere = {
        center, radius: .25, velocity: body.velocityAt(center), angularVelocity,
      }
      result = sphereBuoyancy(sphere, sample(center.x, center.z, t), options, result)
      if (result.volume > 0) body.addForceAtPoint(result.force, result.point)
    }
  }
}
```

Pass `probe.sample` from [the spectral ocean](OCEAN.md), or `(x, z, t) => sampleWavesAt(x, z, t, 'reef')` for unscaled coastal waves. If the ocean clock already matches the physics step, `ocean.sample` includes the configured shoreline fade and swell scale. All three queries omit GPU disturbances. A missing fluid velocity means still water. For the spectral sea, use a shorter mode prefix if many floats need samples. Keep the probe clock synchronized with the simulation. The optional output reuses its three nested vectors, so a deferred host must copy the values before the next call.

The velocity is that of the sphere center, including motion from body rotation. If the engine reports only linear velocity at the center of mass, add `angularVelocity × (center - centerOfMass)`. The evaluator then adjusts from the sphere center down to the center of displaced water. Do not apply this second offset in host code.

If your engine accepts a net force and a torque, initialize `sum` with independent zero vectors `force` and `torque` each substep. For each sphere, call `accumulateBuoyancy(sum, result, centerOfMass)`. Apply `sum.force` at the center of mass and `sum.torque` as a world-space torque. This replaces per-point force application. An impulse-only API needs both quantities multiplied by the substep duration.

## Model and tuning

- Cut the sphere by the water height at its center XZ. For submerged height h in [0, 2r], volume is πh²(r − h/3). The application point lies below the center by 3(2r − h)² / [4(3r − h)]. For a hemisphere the offset is 3r/8. A dry sphere returns its lowest point and zero force.
- The returned `force` already includes the upward lift `density × gravity × volume` and the vector `drag`. Fresh water defaults to 1000 kg/m³. Set `density: 1025` for seawater. Match `gravity` to the magnitude of the engine's downward acceleration, default 9.81 m/s².
- Drag opposes the velocity relative to the fluid. Its magnitude is k times speed squared, with k equal to half the density times `dragCoefficient` times a submerged area estimate. The default coefficient is 0.47. Area uses πr² scaled by submerged volume fraction to avoid a discontinuity at entry. Set the coefficient to zero to isolate lift.
- Provide `dt` and `effectiveMass` together for bounded drag. The force uses the exact average over one step of an isolated point mass with frozen fluid velocity and wetted area. Its impulse cannot reverse that point's relative velocity. Omit both for the instantaneous quadratic law. This bound does not stabilize hydrostatic lift, rotational coupling or simultaneous contacts. Use fixed substeps, for example 1/120 s, and reduce the assigned masses for high-leverage contacts on bodies with small rotational inertia. A body's full mass repeated at every float overestimates its resistance to drag.
- The water plane is locally horizontal. A sampled normal does not tilt gravity or the buoyant force. The model omits planing, slamming, trapped air and added mass. Waves shorter than the float diameter can be noisy. Use a coarser water sample for gameplay if needed.

The coastal probe returns an upward unit normal and the graph's time derivative at a fixed point for vertical velocity. The horizontal velocity uses linear deep-water orbital motion at mean sea level. This approximation omits subsurface decay and local interaction waves. The analytic derivatives include crest sharpening and the spatial gradient of the shoreline fade.

## Adding wakes and impacts

The built-in `ocean.sample` and `ocean.elevation` attenuate swell when
`max(abs(x),abs(z))` goes from 36 to 88 metres, like the vertex shader.
Standalone `sampleWavesAt` describes the unbounded spectrum. For local
disturbances, create a batch reader once, using the same optional shoreline
as the ocean. Read after stepping on the same initialized WebGPU renderer.

```ts
import { createInteractionQueries, addInteraction } from 'three-waterworks'

const queries = createInteractionQueries(ocean.simulation, { capacity: 16, shoreline })

// Call once per tick, without awaiting in the render loop.
function submit(points: { x: number, z: number }[]) {
  if (queries.pending) return
  const time = ocean.time
  const base = points.map(p => ocean.sample(p.x, p.z))
  void queries.sample(renderer, points).then(local => {
    const water = local.map((sample, i) => addInteraction(base[i], sample))
    acceptSamples(time, water)
  }).catch(console.error)
}

// At teardown call queries.dispose() before disposing the ocean.
```

Each result is an offset in metres, unit normal, velocity in m/s and
instantaneous foam fraction. `addInteraction` adds **slopes**, preserving
unit normals, and keeps the local foam. Readback copies 32 bytes per point.
The result describes submission time. Skip busy batches, discard stale
results after teleports and use the synchronous base probe for prediction.
The reader borrows the field. Dispose it once and ignore any outstanding
completion after scene teardown.

Height uses the continuous bilinear field, so a coarser rendered triangle
can miss fine detail. Flow averages staggered face velocities at cell
centres. Vertical velocity estimates the local rate of change from flow
divergence before impulsive height injection or clipping. Foam excludes the
history texture. The offsets fade to zero across 28–32 m and outside,
including the same beach attenuation as the coastal mesh. A moving wake
window uses 23–28 m around its presentation focus and accepts no shoreline.
This reads perturbations only, with no land or immersion classification.

## Pressure on a closed hull

[Copy the floating crate](FIRST-SCENES.md#a-floating-crate-with-displacement-and-contact) to use the same dimensions for its render mesh, displacement and contact proxy.

For a built-in rigid-body step, pass the closed displacement mesh as
`createFloat(object, { hull: proxy.geometry, mass: 480, density: 1025 })`.
Keep the object's origin at its centre of mass. The hull takes precedence
over pontoons in `step`. The sample callback's third argument is `-1`
for mesh-hull queries. `pressure(sample)` returns the instantaneous
pressure result without drag or weight. `applyImpulse(point, impulse)`
accepts a world-space contact point and impulse in newton-seconds.

Flat-water pressure is integrated over the clipped triangles. Under waves,
height is linearly interpolated across each proxy triangle. Drag uses a
wetted-area proxy and local relative velocity. `hullDamping` adds linear
and angular damping in inverse seconds, scaled by immersion. The
default inertia is a box estimate. Supply principal moments for an
off-centre payload. The step does not model flooding, slamming, added
mass or planing lift.


For heel, trim and loads from sloped waves, use a watertight low-poly
proxy of the displaced body. Author in metres, +Y up. Keep the visible
boat separate so deck hardware, open rails and interior geometry do not
displace water.

```ts
import { createHydrostatics } from 'three-waterworks'
import { Vector3 } from 'three/webgpu'

const hull = createHydrostatics(proxy.geometry)
const centre = new Vector3()
const sea = { density: 1025, gravity: 9.81 }

// Run once per physics tick, using the same wave time for every sample.
function loadHull() {
  proxy.updateWorldMatrix(true, false)
  centre.copy(localCentreOfMass).applyMatrix4(proxy.matrixWorld)
  const r = hull.evaluate(proxy.matrixWorld, centre, ocean.elevation, sea)
  applyForceAtCentre(r.force)
  applyWorldTorque(r.torque)
}
```

`applyForceAtCentre` and `applyWorldTorque` stand for your rigid-body API.
Apply the force in newtons at the body centre of mass and the moment in
N·m around that centre. Both vectors are world-space and already account
for the pressure distribution. Do not apply the resultant force at the
wetted centroid. That would add a second moment. Body weight, rotational
damping, drag, planing lift and slamming are separate. In calm water,
choose a mass near `density * volume` at the design waterline. A hull can
still capsize if its centre of mass is too high.

The evaluator snapshots the entire indexed or nonindexed position mesh,
ignoring draw ranges, materials, skinning and morph targets. It welds exact
local XYZ duplicates, checks paired edges, vertex fans and outward winding
of each shell. Seal all seams exactly, cap openings, and remove degenerate
faces before construction. Self-intersections, nesting and overlaps are
not detected. Use disjoint outward shells only. A nonsingular affine world
matrix may include reflection or nonuniform scale. The evaluator exposes
`vertexCount`, `triangleCount` and `localVolume` in untransformed units.

Each evaluation samples the synchronous height function once per welded
vertex. The result object and its vectors are overwritten by the next call.
Copy them before deferring work. `wetArea` counts only submerged hull skin
in m², with no waterplane cap. `wetCentroid` is its area-weighted world
position, falling back to the given centre of mass when dry.

The solver clips each triangle by linearly interpolated water depth.
It integrates pressure and its moment exactly over those clipped pieces.
For a planar surface, `volume` is the submerged volume in m³. For a varying
wave it is the signed vertical pressure integral before multiplication by
density and gravity. Coarse triangles can sample different approximations
of the same wave on opposite sides of a hull. Subdivide until volume and
torque converge, especially near the waterline and for wavelengths close
to the hull length. A negative volume indicates an unsuitable approximation
or invalid mesh. There is no persistent fluid state or feedback to the waves.

## A displacement wake from hull sections

Supply between 2 and 16 transverse sections ordered from stern to bow in
local +Z. Each section is an implicitly closed, simple perimeter with
3–128 points at a common Z, in metres. Use finite points within ±16 m
of the local origin on each axis. Use closer stations where the hull
shape changes quickly. The solver copies the lines at construction.

```ts
import { createOcean } from 'three-waterworks'

const ocean = createOcean(scene, { pressureHull: lines, foamHistory: true })

// Each frame after integrating the rigid body, before rendering.
ocean.simulation.setPressureHull(hull.matrixWorld, { elevation: ocean.elevation })
ocean.step(renderer, dt, { boat: { x, z, vx, vz } })
```

Use the same unscaled rigid pose as the buoyancy calculation, with world
transforms up to date. The optional height callback defaults to a calm
plane at y=0. Sample the background at the same clock as the body.
Feeding back a delayed wake readback can make the pressure oscillate.
Call `setPressureHull(null)` to remove the hull. Omitting the setter
retains its last pose. The same setter is available on a standalone
`InteractionField` constructed with `{pressureHull: lines}`.

The section model replaces motor forcing for slot zero. The supplied XZ
velocity drives shoulder foam. Heading and the optical contact mask follow
the pose even at anchor or during sideslip. Other slots retain motor wakes.
Motor droplets default off for the whole ocean with this option. Use
`hullSpray: true` to explicitly restore the velocity-based spray.

The CPU clips each station against the free surface. Its projected wet
area, longitudinal spacing, beam and centroid determine a compact
pressure distribution. A 0.56 factor softens the applied head in the
constant-depth solver and each station is capped at 0.45 m. The momentum
pass applies pressure differences on shared cell faces. Only continuity
redistributes water. This approximates a displacement wake without
feeding resistance back into the rigid body. Pressure support broadens
on coarse grids. No extra compute pass or grid-sized buffer is required.
