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

By default the patch stays at the origin. Moving oceans reject static rocks, waterlines, shoaling maps, shoreline profiles and plankton. Keep gameplay collisions in world space, for example with the [helm](HELM.md). Solid scenery will block the boat only if you add collision shapes, and will not block this moving wake.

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

## Checks

Run `node --import tsx --test tests/wake-window.test.ts` for movement, hysteresis, validation and lifetime checks. Run `CHROME=/path/to/chrome node tests/wake-probe.mjs` for channel-by-channel GPU readback, interpolation across a shift, world-space foam drift, bilinear samples at the recentering seam, full reset on teleport and an image comparison across a diagonal shift with foam, reflections and spray.

## Outer passage

Open `?scene=passage&camera=follow&sky=sunset`. The cutter follows a gently meandering channel at a forward speed of 10 m/s along Z. Press B or select Take helm to steer. W opens the throttle, S brakes and A/D steer. On a touch screen use the four independent buttons. Press B again to reset the route. The channel markers are visual references. You can pass through them or leave the marked course.

The cutter's controls and five-station spectral response advance at 30 Hz. Display uses an interpolation one tick behind the control state. The launch history stores 52 samples of the vessel transform, impact and velocity. Thus the airborne spray keeps the direction it had at launch through a turn. It uses the current surface height at the original launch point. Release the throttle and the old jets finish their trajectories before the draw is skipped.

The scene retains five pairs of gate markers, with red on the port side when following the positive Z course. New pairs come into view with distance. Each buoy samples the strongest 1,024 spectral modes eight times per second and interpolates the response. The distant ridges follow the viewer and cannot be reached. This demo does not rebase the world. Long journeys eventually run into floating-point precision limits.
