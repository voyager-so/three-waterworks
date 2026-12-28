# Multiple boats

`?scene=race&camera=follow` places the camera behind the third racing boat. The three trajectories intersect at different times. Each follower crosses its leader's path four times per lap. Try the overhead view for wake intersections, or disable the wakes to see the original swell.

## Use one ocean for several boats

```ts
import { createOcean, type BoatState } from 'three-waterworks'

const sea = createOcean(scene, {
  hullCapacity: 3,
  sprayCapacity: 32768,
  foamHistory: true
})

const boats: (BoatState | null)[] = [
  { x: -8, z: 0, vx: 0, vz: 6 },
  null,
  { x: 7, z: 3, vx: -4, vz: 0 },
]

function frame(dt: number) {
  // The host can instead supply poses from its own vehicle physics.
  for (const b of boats) {
    if (!b) continue
    b.x += b.vx * dt
    b.z += b.vz * dt
  }
  sea.step(renderer, dt, { boat: boats })
  renderer.render(scene, camera)
}
```

Positions are world meters on XZ and velocities are meters per second. Set hullCapacity from 1 to 8 at creation. Keep each hull in its original slot and set empty slots to null. A shorter array clears unused slots. A single boat still uses slot zero. The simulation interpolates each continuous path to fixed ticks. A jump of four meters or more starts a new track. Supply motion every frame, including frames shorter than one simulation step.

Each slot adds a uniform and a wake evaluation per wet cell. No extra solver dispatches are required. Choose the smallest capacity you need. The field adds directed pressure and momentum contributions before limiting the combined speed and foam. Crossing wakes can saturate. The optional [foam history](FOAM.md) also runs once for the shared field. All boats share one mean hull scale, a 64 m patch and a finite spray pool. With a small pool, later droplets overwrite earlier ones. The CPU never reads the wake height for boat motion.

The original reflection mask and refracted bed shadow track the first boat only. Other slots have local contact shading. The host is responsible for drawing the hulls and for collisions. The [racing study](../demo/race.ts) keeps the contact masks active when forcing is disabled.

## Verification

The GPU test checks two isolated tracks against the sum of separate single-boat fields before the wakes overlap. It also swaps the order and uses nonadjacent slots in an eight-boat field. The CPU tests cover discontinuities, missing hulls, overflow, invalid poses, crossing times and clearance.
