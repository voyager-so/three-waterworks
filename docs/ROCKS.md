# Windward rock spray

In Northern Swell, watch the seaward faces of the rocks. Spray switches the large sheets and the existing smaller droplets together. The effect is opt-in for game scenes.

```ts
import { createOcean, createRockSpray } from 'three-waterworks'
const ocean = createOcean(scene, {
  style: 'storm', rocks: [{ x: -6, z: 1, radius: 2 }],
})
const spray = createRockSpray(scene, ocean.simulation.distance, { style: 'storm' })

function frame(dt: number) {
  ocean.step(renderer, dt)
  spray.update(renderer, ocean.time)
  renderer.render(scene, camera)
}
function release() {
  spray.dispose()
  ocean.dispose()
}
```

Supply your own rock meshes in the same positions. The fan uses one instanced draw for the main sheets, airborne droplets and windblown mist. Pass `{ enabled: false }` to `spray.update(renderer, time, inputs)` to hide the draw. There is no two-way coupling. The existing interaction solver controls surface foam independently.

## Wave impacts on rocks

`createSlams(sdf, { style, swellScale })` returns an object with `sample(time)` for absolute simulation time in seconds. It reads the CPU copy of the obstacle distance field. Callers that edit that array directly must set `sdf.needsUpdate = true` to invalidate sampled contacts. `field.setRocks` does this automatically.

For each event, `x,z` are metres from the centre of the interaction field. `nx,nz` point from the obstacle into the water. `y` is the nominal swell height at `birth`, excluding the GPU interaction field. Use the supplied `seed` to vary plume motion and `strength` to scale it. Both values lie between 0 and 1. Ages start at zero and expire at 1.85 seconds. Birth times can be negative on the first frame because the sampler reconstructs recent wave history.

At 24 Hz the sampler looks for a rising wave with horizontal orbital velocity directed into a rock. It discounts sheltered faces, retains spatial and temporal peaks and imposes a local cooldown over 3.1 m for 20 ticks. Up to 24 live impacts are returned in birth order. Rewinds, large time jumps and obstacle updates reconstruct a bounded window of about 2.75 seconds. No GPU readback is involved. This model does not detect impacts due solely to a boat wake, a splash or a local depth change.

## Visual checks

Use storm swell at unit scale, a 46° vertical FOV and a 16:9 aspect ratio. Coordinates are in metres, with Y up. Times are measured from scene start.

| Eye | Target | Times (s) | Expected feature |
| --- | --- | --- | --- |
| (9, 5, 14) | (0, 0.85, 0) | 0, 3.3, 5.2 | Several separated plumes on the distant rocks |
| (-9, 3.4, -9) | (-14.5, 1.5, -2) | 0.75, 1.8, 5.15 | Two strong contacts on the western rock face at 0.292 and 4.708 seconds, plus a smaller hit farther east at 1.333 seconds |
| (11, 4, -13) | (17, 1.7, -6) | 3.2, 6.9 | Eastern headland strikes at 2.75 and 6.417 seconds |

The CPU camera test projects storm events above 0.45 strength over the first ten seconds. It counts projected plume centres, so it does not measure actual pixel coverage or guarantee that scenery leaves each plume unobstructed. A separate ray check against the storm coast at estimated plume tips gave a mean of 3.43 unobstructed tall events in the default view. The same geometry with reef swell produced only 0.29 projected weak events on average over twenty seconds.
