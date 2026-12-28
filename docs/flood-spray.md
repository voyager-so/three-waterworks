# Flood spray

`createFloodSpray` is an optional layer for rapidly advancing water. A moving front can leave a cell in under one frame. This layer stores the launch time, velocity and water height so each burst finishes its arc after the front moves on.

```ts
import { createFloodSpray } from 'three-waterworks'

const spray = createFloodSpray(scene, field, {
  sunAt: town.sunAt, // optional scalar node, 0 in shade and 1 in sunlight
})

// Use simulation seconds. After all hydraulic steps, before any draws
spray.update(renderer, simulationTime, { enabled })
spray.prepare(renderer, camera)

// When retiring this scene
spray.dispose()
```

Use matching grid dimensions in the solver and renderer. The active list is shared across all cameras and reflection draws. Disabled and repeated paused frames skip computation. Rewind and reactivation reset the list. After a gap longer than 250 ms, the first draw distributes new burst ages over up to 55% of their lifetimes. It estimates missed emissions from the current field. To reproduce identical motion during capture, run the same prepare steps in the same order.

## What drives a burst

- Fast, thinning water launches a broken sheet at the advancing edge. Converging flow and the turbulence tracer add whitewater at hydraulic jumps.
- A bed step above the wet cell marks a wall. Normal momentum often vanishes at the face, so the launch also checks an upstream sample about a metre away. Tangential shear creates weaker spindrift along the sides.
- Each active cell carries one billow, two sheet fragments and five stretched drops with different launch speeds. Gravity and horizontal drag act after launch. Cool diffuse light persists in shadow, with forward scattering in direct sun.

The effect is visual. It does not subtract mass, collide airborne droplets with geometry or feed pressure back into the river. It assumes a static bed and metre units. It can mistake a tall bed step for a vertical wall, and the upstream query can sample across very thin obstacles. It uses one transparent indirect draw. Dense bursts can increase overdraw.

## Cost and checks

Two compute dispatches clear the indirect instance count and classify one thread per cell. The layer owns two vec4 records and one uint index per cell, or 1.90 MiB for 192 × 288 cells, plus a 20-byte draw command and a repeating noise texture. It borrows both solver buffers. No production readback is needed.

`node --import tsx --test tests/flood-spray.test.ts` checks lifecycle and update ordering. `node tests/flood-probe.mjs` runs the browser probe with the same Chromium settings as the river tests. It measures a uniform stream, a moving edge, a head-on wall, lingering bursts after drainage and a rewind. A readback of the two rendered images checks that the wall jet rises higher than the edge spray.
