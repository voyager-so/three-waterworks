# Read a small set of river samples

Call `createRiverQueries` with the live state buffer of a [river](RIVER.md) and the same centred grid. Use this for CPU gameplay, sounds, a buoyancy controller or a crossing-depth indicator. For a large population of props, [river debris](RIVER.md) already runs on the GPU.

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

Run `CHROME=/path/to/chrome SOFTWARE=1 node tests/flood-probe.mjs query` to compare a sloping cell, a nonplanar quad, a shoreline and a live splash against a full state readback.
