# Bioluminescent wakes

`createPlankton` turns local interaction energy into a flash and an afterglow. A quiet interaction field stays completely dark even when the underlying analytic swell moves. Boat wakes, reflected flows around rocks, spray and paddle impacts can all excite the light.

```ts
import { createInteractionField, createPlankton } from 'three-waterworks'
import { storage } from 'three/tsl'

const field = createInteractionField({ size: 257, foamHistory: true })
const plankton = createPlankton(field)
const light = storage(plankton.light, 'vec4').toReadOnly()

function tick(dt: number) {
  field.step(renderer, dt, { boat })
  plankton.step(renderer, dt)
}

// In a TSL material, sample at the same grid indices as the wake.
// light.element(i).x is the combined brightness for grid site i.

// Dispose materials first, then plankton.dispose(), then field.dispose().
```

Use an initialized WebGPU renderer and the same delta in seconds for both calls. A zero delta skips work. Both layers cap long intervals at 50 ms. Run once per simulation tick before drawing any camera. The 64 m grid must be stationary. The storage attribute remains stable and contains one vec4 per site, indexed by `ix + iz * field.size`. Map X and Z to floating grid coordinates with `(metres + 32) * (field.size - 1) / 64`. Sample four neighbours and interpolate for smooth light. Mask outside the patch. The outermost sites and negative rock distances emit zero.

| Channel | Range | Suggested use |
| --- | --- | --- |
| R | 0–1 | Combined intensity, G + 0.57 B (1 − G) |
| G | 0–1 | Rapid flash, white-blue highlights |
| B | 0–1 | Slower afterglow, diffuse teal trails |
| A | 0–1 | Current excitation, high-frequency spark mask |

The signal is an artistic response, with no light or force injected into the water solver. Speed and local strain come from staggered face velocities. A coincident displacement and foam pulse starts a flash immediately. Optional foam history allows fresh foam to contribute directly. The two timescales advect at 24% of local velocity using upwind differences. Exponential relaxation gives a release time constant of about 0.21 seconds for G and 1.28 seconds for B. This is exact for a stationary constant drive. With variable inputs, smaller time steps better resolve brief events.

The layer owns two vec4 buffers (32 bytes per site) and uses two compute dispatches per step. No production readback is needed. `node --import tsx --test tests/plankton.test.ts` checks lifetime and update ordering. Run `CHROME=/path/to/chrome SOFTWARE=1 node tests/plankton-probe.mjs` for a GPU test of quiet water, isolated taps, hull response, land exclusion, drift and the analytic decay at two step sizes.

## Built-in ocean material

```ts
import { createOcean } from 'three-waterworks'

const ocean = createOcean(scene, {
  lighting: 'moonlight',
  swellScale: .26,
  foamHistory: true,
  plankton: true,
})
ocean.splash(0, 0, .8)
ocean.step(renderer, 1 / 60)
ocean.glow.value = 1.2
```

The ocean owns the tracer and advances it after water motion. Do not advance it again by hand. Set glow to zero to compare the same surface without emission. Omit the plankton option to avoid its buffers and compute work entirely. The analytic moonlit sky can be used separately. Bright colonies respond only to the interaction field within its 64 m patch. They have no effect on the height or velocity of the water.

## Living light

The night study follows a kayak on a 10 m radius path at 2.1 m/s. Both the course and the arm motion are prescribed. Each blade pushes the water during its submerged arc using [directional strokes](PADDLE.md). The blade speed nearly matches the boat speed, so the lit water lingers near the point of entry as the boat advances. The bow lantern reflects independently of the tracer.

- `?scene=night&camera=low` puts the camera near the water.
- `?scene=night&camera=aerial` reveals the path of the wake.
- Append `&glow=0` to inspect the same surface under moonlight alone.
- Append `&wake=off` to leave the route and paddle animation running without hull or paddle forcing. Tap the water to make isolated flashes.

The hull pressure footprint uses the existing motorboat model at reduced scale. There is no force feedback on the boat or two-way coupling to the arm rig. Switch off hull spray with `hullSpray: false` to keep hand-placed splashes while removing automatic motor spray.
