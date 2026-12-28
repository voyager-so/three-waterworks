# Basalt Falls

Open `?scene=cascade` in the lab. Orbit exposes the gaps between sheets. Flyby shows how their silhouettes change against the gorge. Overhead shows the approach past the two rocks. For a close comparison, pause at Waterline, toggle spray, then set foam to zero. Moving discharge changes coverage and intensity immediately. Resume to see pool momentum respond.

## Coupling a fall to an existing scene

Supply a WebGPU renderer initialized by the host. Coordinates use metres, Y up, X across the lip and +Z downstream. The pool is at y=0.

```ts
import { createCascade, createFeeder, createOcean } from 'three-waterworks'

const config = { height: 9.5, width: 8, lipZ: -5, speed: 3.6 }
const pool = createOcean(scene, { swellScale: .1, transmission: true })
const feeder = createFeeder(scene, config)
const fall = createCascade(scene, config)

function frame(dt: number, discharge = 1) {
  const t = pool.time + Math.min(dt, .05)
  feeder.update(renderer, t, { discharge })
  fall.update(renderer, t, { discharge })
  fall.drive(pool.simulation, { discharge })
  pool.step(renderer, dt)
  renderer.render(scene, camera)
}

function dispose() {
  fall.dispose()
  feeder.dispose()
  pool.dispose()
}
```

The optional feeder accepts circular rock footprints in its `rocks` option. The demo supplies the actual banks, bed and obstacles. Use a near-flat receiving surface. Changing the pool's swell multiplier affects the underlying waves and spray birth heights while leaving the local field active.

The impact line is at `lipZ + speed * sqrt(2 * height / 9.81)`. The fall sets one persistent forcing region on the pool. To remove it while keeping the pool, call `pool.simulation.setInflow(0, fall.impactZ, config.width, 0)`. Later calls replace the source. The interactive grid covers ±32 m on X and Z. Place the landing line inside that area.

## Limits

The visual layers model stretching, breakup, aeration, droplets and mist. The pool receives a localized current and foam, with no added water volume. Flow is a dimensionless multiplier from 0.25 to 1.5. It controls the apparent discharge independently of speed. A sharp change can reposition existing particles. Smooth interactive changes in the host for continuity. The Spray toggle hides impact spray and mist. Foam controls the pool froth and bubbles. Feeder streaks and sheet coloration are intrinsic. Fine strands remain part of the falling sheet. Rock wakes upstream are procedural. The drop cannot collide with arbitrary intermediate ledges or back up under a rising downstream stage.
