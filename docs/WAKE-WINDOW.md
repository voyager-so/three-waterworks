# A wake window for open ocean

A moving interaction field follows a vessel across open water. The patch still covers 64 × 64 metres. Water outside that square has no stored wake, so the simulation cost is independent of distance travelled.

## With createOcean

```ts
import { createOcean, type BoatState } from 'three-waterworks'

const ocean = createOcean(scene, { moving: true, foamHistory: true, reflections: true })

function frame(dt: number, lead: BoatState) {
  ocean.simulation.follow(renderer, lead.x, lead.z)
  ocean.step(renderer, dt, { boat: lead })
  renderer.render(scene, camera)
}
```

Track the lead boat each tick, even if you temporarily disable its wake. Follow before sampling heights or adding spray at a new location. Leave the mesh transform alone. The dense mesh and swell envelope follow the focus while wave phase, foam patterns, spray and reflections stay in world space. The interaction fades from 23 to 28 m along the farther axis. Background swell stays at full amplitude through 36 m and fades out at 88 m. The CPU methods `sample` and `elevation` apply the same swell fade.

By default the patch stays at the origin. Moving oceans reject static rocks, waterlines, shoaling maps, shoreline profiles and plankton. Keep gameplay collisions in world space, for example with the [helm](OCEAN.md#analytic-ocean). Solid scenery will block the boat only if you add collision shapes, and will not block this moving wake.

## With createBluewater

```ts
import { createBluewater, createInteractionField, type BoatState } from 'three-waterworks'

const pool = createInteractionField({
  size: 257, style: 'storm', swellScale: 0,
  moving: true,
  foamHistory: true,
  hullCapacity: 2,
})
const ocean = createBluewater(scene, { interaction: pool })

function frame(dt: number, t: number, lead: BoatState, other: BoatState) {
  pool.follow(renderer, lead.x, lead.z)
  pool.step(renderer, dt, { boat: [lead, other] })
  ocean.update(renderer, t)
  renderer.render(scene, camera)
}

// Once the scene is retired
ocean.dispose()
pool.dispose()
```

Use the same initialized WebGPU renderer throughout. Call `follow` before the simulation step, including when the target changes during a pause. Pass world-space X and Z in metres. World-space hull trajectories and queued splashes are translated after interpolation, so a grid shift introduces no apparent vessel velocity. Preserve slot indices with nulls when removing a hull. Impacts outside the window at consumption are discarded. The window supports open water only. Static rocks, waterlines and sheet inflow are rejected.

## Storage and presentation

The grid centre is the read-only TSL uniform `pool.origin`. Its value is a Vector2 containing world X and Z. The spacing is `64 / (size - 1)`. At size 257, a cell is 25 cm across. Sample cell (i, j) at `origin + (i, j) * spacing - 32`. Use `pool.focus` for a continuously tracking presentation centre. The built-in offshore shader fades over 23–28 metres from the focus along the more distant axis. This keeps the visible region inside the grid throughout a move. Custom readers must account for the origin themselves.

`follow` returns true if either tracked coordinate has moved at least 3 metres from the grid centre. That axis recentres to the nearest whole-cell chunk of approximately 2 metres. Origins are computed from integer lattice coordinates to avoid accumulating roundoff. A shift triggers one submission of two ordered GPU passes. The first gathers all overlapping water and optional history cells into the existing scratch buffers, filling newly exposed cells with zeros. The second publishes to the original public buffers. The history's X/Z displacements remain in metres, and the synthetic foam current keeps its world-space phase. Teleporting beyond all overlap clears the grid. There is no readback, extra storage allocation or resampling on the game path.

For float32 subcell precision, the maximum absolute tracking coordinate is 2²² cell widths (1,048,576 m at size 257). Rebase larger worlds before passing coordinates in. A stationary field retains its zero-centred coordinates, original 28–32 m edge fade and two ordinary solver dispatches per tick.

## Directional strokes

Use `InteractionField.stroke(x, z, dx, dz, strength = 1)` for a paddle, swimming kick or short jet. Position is world XZ in metres. The vector points in the direction the blade pushes the **water**. Its length has no effect. A forward-moving kayak typically pushes water backwards.

```ts
// A blade moving towards -Z. Enqueue once at blade entry.
ocean.simulation.stroke(blade.position.x, blade.position.z, 0, -1, .9)
// Advance as usual. The stroke runs inside the existing two passes.
ocean.step(renderer, dt, { boat: hull })
```

For a pull lasting multiple simulation ticks, move the contact point along the blade path and divide the impulse over those ticks. Avoid sending a fixed-strength impulse on every display frame. Gameplay handles any reaction force on the vessel.

## Rotor downwash

An optional rotor source pushes water away from the region under a hovering hub. The existing interaction solver transports the wave and whitewater. The response works with a stationary patch or a moving wake window and can coexist with boat wakes and local splashes.

```ts
import { createBluewater, createInteractionField } from 'three-waterworks'

const pool = createInteractionField({
  size: 257, style: 'storm', swellScale: 0,
  moving: true, foamHistory: true, downwash: true,
})
const ocean = createBluewater(scene, { interaction: pool })

function advance(dt: number, t: number, hub: { x: number, z: number, vx: number, vz: number, clearance: number }) {
  pool.follow(renderer, hub.x, hub.z)
  pool.setDownwash({
    x: hub.x, z: hub.z, height: hub.clearance,
    vx: hub.vx, vz: hub.vz, radius: 6.7, intensity: 1,
  })
  pool.step(renderer, dt)
  ocean.update(renderer, t)
}
```

Pass world X/Z and height above mean water level in metres, horizontal velocity in m/s and a disc radius in metres. Intensity scales nominal thrust, from zero to twice nominal. Its default is 1. Radius defaults to 6.7 m. The range checks allow radius 0.25–50 m, height 0–500 m and horizontal speed up to 120 m/s. Choose a footprint that fits inside the 64 m interaction patch with room for the waves to travel. The demo scale assumes a 7–16 m hover.

The source persists until changed. Supply the latest pose before stepping. During short catch-up intervals the field interpolates the frame-end poses in world space. A large positional jump starts a fresh track. Call `pool.setDownwash(null)` to stop forcing. Existing waves and foam continue evolving.

### Sampling the footprint

The last simulated footprint is available as `pool.downwash`. It is null before the first simulation tick and after shutdown. To place spray without a GPU readback, use `sampleDownwash(footprint, x, z)` in world coordinates. The output includes horizontal wind components, air speed, estimated vertical spray speed (`lift`), normalized agitation (`foam`) and X/Z water acceleration. Velocities are in m/s. Foam is a local source estimate. The actual accumulated foam and water elevation live in the GPU buffers. Pass a fourth argument equal to cell spacing to sample the staggered pressure differences used by the solver.

For standalone effects, `downwashFootprint(hub, seconds)` evaluates the same model without a field. The returned centre includes a travel-time lag. Sample along the ring at the returned radius with radial variation proportional to its width.

### Airborne spray

Pass the same wind and interaction field to the surface and spray. The two emitters in `mist.particles` share a single transparent composite in `mist.objects`. Set `quality` to `medium` or `low` to reduce the particle count and use a half-resolution field.

```ts
import { createBluewater, createRotorSpray } from 'three-waterworks'

const wind = { windSpeed: 7, direction: Math.PI/2 - 0.8 }
const sea = createBluewater(scene, { interaction: pool, ...wind })
const mist = createRotorSpray(scene, sea, { ...wind, interaction: pool })
// After pool.follow(), setDownwash() and step() on each simulation frame
sea.update(renderer, t, { spray: true })
mist.update(renderer, t, { enabled: true })
sea.prepare(renderer, camera)
renderer.render(scene, camera)
// Release in reverse order when leaving this scene
mist.dispose()
sea.dispose()
pool.dispose()
```
