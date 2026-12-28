# Static obstacles in particle tanks

Add up to eight fixed shapes to `createParticleField`. The bounds and shape coordinates are world metres. This configuration places a submerged sill, a sphere and an angled round bar across a flume.

```ts
import { createParticleField, type ParticleSolid } from 'three-waterworks'

const solids: ParticleSolid[] = [
  { type: 'box', min: [-1, 0, -1.7], max: [-.6, .8, 1.7] },
  { type: 'sphere', center: [.5, 1.2, .45], radius: .47 },
  { type: 'capsule', a: [2, .7, -.95], b: [2, 1.5, .95], radius: .24 },
]
const water = createParticleField({
  domain: { min: [-4, 0, -1.7], max: [4, 4, 1.7] },
  fill: [{ min: [-4, 0, -1.7], max: [-1.5, 3, 1.7] }],
  spacing: .12,
  solids,
})
```

Draw matching opaque meshes separately. A box is axis aligned. The capsule endpoints are the two hemisphere centres. Its straight section spans the distance between endpoints, and coincident endpoints give a sphere. The solver removes initial sites closer than half a spacing to the solid. The initial volume decreases by the excluded particles. A nonempty list without a fill starts half full in the specified or default domain. An empty list preserves the standard [tank](PARTICLES.md) defaults.

## Clearance

- Every box dimension must be at least one spacing. A rounded solid needs at least half a spacing of radius.
- Keep the whole shape inside the tank. Box faces may sit flush against tank walls. All other wall gaps, including the gaps to rounded shapes, must be at least 1.05 spacings.
- Separate each pair of axis-aligned bounding boxes by at least 1.05 spacings on one or more axes. This check is conservative. It can reject angled objects that would miss each other. It avoids pinching centres between contacts during projection.
- The moving impactor is disabled with static obstacles. Explicitly combining both is rejected.

## Contacts and performance

Prediction and each pressure correction move penetrating centres outward along the signed distance gradient. The solver uses its existing half-space approximation for the missing density and gradient near each solid. This approximates convex edges and curved surfaces with tangent planes. The velocity pass removes inward normal motion, leaving tangential slip. Shapes are fixed and receive no reaction forces.

The shader specializes to the obstacle list at creation. Rebuild the field to change the list. Additional work scales with particle count, obstacle count and solver iterations. There are no additional dispatches, storage buffers or neighbour lists. For a moving tank use `setGravity` to vary the load in tank coordinates.

Run `node --import tsx --test tests/solids.test.ts` to check initialization, distances, clearances and dispatch reuse. Run `CHROME=/path/to/chrome SOFTWARE=1 node tests/solids-probe.mjs` for a software WebGPU check. It measures impact position, density and immediate release under reversed gravity for each shape. A second test checks a moving liquid volume against all three shapes.

## Check spill through a flume

`CHROME=/path/to/chrome SOFTWARE=1 node tests/flume-probe.mjs` drives the crossbar, pile array and slotted gate for 96 solver ticks without rendering. It checks every twelfth tick for leaks and penetration. At 0.8 seconds it measures underflow, overtopping, transit through the gate slots, downstream travel and normalized density. The default 22 cm lattice has 3,360 particles. Set `FULL=1` to use the 11 cm lattice with 25,110 particles.

A serial CPU reference gave the following fractions of centres downstream of X = 0.30 m. The test uses broad ranges because GPU summation order and precision vary. These values describe the prescribed initial column and are not calibrated discharge predictions.

| Layout | 22 cm | 11 cm |
| --- | ---: | ---: |
| Crossbar | 29.4% | 29.6% |
| Pile array | 29.5% | 30.1% |
| Slotted gate | 12.8% | 13.5% |

## Impact flume

Open `?scene=flume&layout=piles` and choose **Obstacle** under Controls. Changing the layout resets time, the particles and the camera. Use **Downstream** to watch the jets separate, or **Overhead** to compare the emerging fronts from above.

The 8 m tank starts with 25,110 particles on an 11 cm lattice, moving downstream at 2.25 m/s. All three layouts use the same incoming column. Each visible test piece is built from its collision description. The fine support wires, load cells and lab equipment are visual only. The rendered water uses [depth-guided refraction](PARTICLES.md#refraction-around-submerged-objects). A regular camera cannot see every object along a bent ray, particularly behind a thin edge.

For a matched comparison, capture all layouts from above at the same tick. Use a fresh destination for each run.

```sh
for layout in sill piles sluice
do
  npm run capture -- "overhead-$layout" "scene=flume&layout=$layout&camera=aerial" 1 48 24 960 540
done
```

The development-only `?coarse` switch uses 21 cm spacing for the browser smoke suite. The independent transport test above uses 22 cm for its small reference case.
